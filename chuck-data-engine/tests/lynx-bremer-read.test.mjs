import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import dataWorker from '../src/data-engine-worker.js';
import clientWorker from '../../chuck-client-intelligence/src/worker.mjs';
import {collectBremerEvidence} from '../src/features/intelligence/evidenceArchive.js';
import {processArchivedBremerIntelligence} from '../src/features/intelligence/processedIntelligence.js';
import {listBremerMeetings,readBremerMeeting,readBremerConnected,
 listBremerStrategicAssessments} from '../src/features/intelligence/lynxRead.js';

const sql=readFileSync(new URL('../migrations/inj-cb-001-evidence-archive.sql',import.meta.url),'utf8');
const token='R'.repeat(50),identity={
 workspaceId:'T0AGTJJ2562',channelId:'C0BMTE5G97D',
 rootTs:'1792080555.664159'
};
const fixture=[
 {ts:identity.rootTs,user:'U0B4Q20EP71',
  text:'*<https://circleback.ai/meetings/test|*Bremer <> Fives - Introduction*>*'},
 {ts:'1792080555.790929',thread_ts:identity.rootTs,
  user:'U0B4Q20EP71',bot_id:'B0B5ZPWUCBS',
  text:'*Overview*\n• Fives needs aluminum castings, 400 units per year\n'+
   '• Bremer can manufacture aluminum castings\n'+
   '*Action Items*\n• Send drawings to Bremer'}
];
function harness(){
 const sqlDb=new DatabaseSync(':memory:');sqlDb.exec(sql);
 const objects=new Map();
 const bucket={
  async put(k,v){objects.set(k,String(v));return {etag:'x'};},
  async get(k){const v=objects.get(k);return v===undefined?null:{
   json:async()=>JSON.parse(v),text:async()=>v
  };},
  async head(k){return objects.has(k)?{key:k}:null;},
  async list({prefix,limit=1000}){const list=[...objects.keys()].filter(x=>x.startsWith(prefix)).sort();
   return {objects:list.slice(0,limit).map(key=>({key})),truncated:list.length>limit};},
  async delete(keys){for(const k of Array.isArray(keys)?keys:[keys])objects.delete(k);}
 };
 const d1={
  prepare(statement){return {bind(...params){return{
   first:async()=>sqlDb.prepare(statement).get(...params),
   all:async()=>({results:sqlDb.prepare(statement).all(...params)}),
   run:async()=>sqlDb.prepare(statement).run(...params)
  };}};},
  async batch(statements){sqlDb.exec('BEGIN');
   try{for(const stmt of statements)await stmt.run();sqlDb.exec('COMMIT');}
   catch(e){sqlDb.exec('ROLLBACK');throw e;}
  }
 };
 const env={
  CHUCK_INTEL_DB:d1,CHUCK_CB_ARCHIVE:bucket,
  CHUCK_CLIENT_INTELLIGENCE:{fetch:req=>clientWorker.fetch(req)},
  CHUCK_INTEL_ENABLED:'true',CHUCK_CB_EVIDENCE_ENABLED:'true',
  CHUCK_INTEL_PROCESS_ENABLED:'false',
  CHUCK_LYNX_READ_ENABLED:'false',CHUCK_LYNX_READ_TOKEN:token,
  CHUCK_STRATEGY_PILOT_ENABLED:'false',SLACK_BOT_TOKEN:'mock'
 };
 const fetchImpl=async()=>Response.json({
  ok:true,messages:fixture,has_more:false,response_metadata:{next_cursor:''}
 });
 async function archive(){
  const result=await collectBremerEvidence(env,identity,{fetchImpl});
  const source=sqlDb.prepare('SELECT id,thread_hash,source_version FROM intel_cb_meetings')
   .get();
  env.CHUCK_INTEL_ENABLED='false';env.CHUCK_CB_EVIDENCE_ENABLED='false';
  return {result,source};
 }
 function api(route,body={},secret=token){
  return dataWorker.fetch(new Request('https://chuck-data-engine/v1/lynx/bremer/'+route,{
   method:'POST',headers:{'Content-Type':'application/json',
    'x-chuck-lynx-read-token':secret},body:JSON.stringify(body)
  }),env);
 }
 return {env,objects,sqlDb,archive,api};
}
test('LYNX_MI_01: Bremer meeting read routes default OFF and deny missing tokens',async()=>{
 const h=harness();await h.archive();
 assert.equal((await h.api('meetings')).status,404);
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 assert.equal((await h.api('meetings',{},'invalid')).status,404);
 assert.equal((await h.api('meetings',{},'')).status,404);
 assert.equal((await h.api('meetings')).status,200);
 const invalidMethod=await dataWorker.fetch(new Request(
  'https://chuck-data-engine/v1/lynx/bremer/meetings',{method:'GET'}),h.env);
 assert.equal(invalidMethod.status,405);
});
test('LYNX_MI_01: meeting list exposes only completed Bremer source metadata',async()=>{
 const h=harness(),{source}=await h.archive();
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 const response=await h.api('meetings');
 const data=await response.json();
 assert.equal(data.status,'archived');
 assert.equal(data.meetings.length,1);
 assert.equal(data.meetings[0].id,source.id);
 assert.equal(data.meetings[0].sourceHash,source.thread_hash);
 assert(!JSON.stringify(data).includes('aluminum castings'));
 assert.equal(data.clientId,'bremer');
 assert.equal((await h.api('meetings',{offset:-25})).status,503);
});
test('LYNX_MI_01: detail shows true archived Circleback notes, no fabricated speaker',async()=>{
 const h=harness(),{source}=await h.archive();
 const data=await readBremerMeeting(h.env,{meetingId:source.id});
 assert.equal(data.status,'current');
 assert.equal(data.meeting.sourceHash,source.thread_hash);
 assert.equal(data.totalMessages,2);
 assert.equal(data.messages[1].text,fixture[1].text);
 assert.equal(data.messages[1].kind,'circleback_note');
 assert.equal(data.intelligence.status,'not_processed');
 assert(data.messages.every(m=>m.sourceUrl.startsWith('https://slack.com/archives/')));
});
test('LYNX_MI_01: detailed intelligence and evidence excerpts are source verified',async()=>{
 const h=harness(),{source}=await h.archive();
 await processArchivedBremerIntelligence(h.env,{
  ...identity,expectedHash:source.thread_hash
 });
 const data=await readBremerMeeting(h.env,{meetingId:source.id});
 assert.equal(data.intelligence.status,'current');
 assert(data.intelligence.observations.length>0);
 assert(data.intelligence.observations.some(o=>o.predicate==='buyer_requirement'));
 assert(data.intelligence.observations.some(o=>o.evidence?.text));
 assert(data.intelligence.cases.length>0);
 assert.equal(data.meeting.sourceVersion,1);
});
test('LYNX_MI_01: missing archive source or stale D1 prevents private meeting read',async()=>{
 const h=harness(),{source}=await h.archive();
 const obj=[...h.objects.keys()].find(k=>k.startsWith('circleback/')&&
  k.includes('/'+fixture[1].ts+'/'));
 assert(obj);h.objects.delete(obj);
 await assert.rejects(()=>readBremerMeeting(h.env,{meetingId:source.id}),/ARCHIVED_OBJECT_MISSING/);
 const response=await h.api('meeting',{meetingId:source.id});
 assert.equal(response.status,404);
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 assert.equal((await h.api('meeting',{meetingId:source.id})).status,503);
});
test('LYNX_MI_01: old detailed record cannot be shown after source hash changes',async()=>{
 const h=harness(),{source}=await h.archive();
 await processArchivedBremerIntelligence(h.env,{...identity,expectedHash:source.thread_hash});
 h.sqlDb.prepare('UPDATE intel_cb_meetings SET thread_hash=? WHERE id=?')
  .run('f'.repeat(64),source.id);
 await assert.rejects(()=>readBremerMeeting(h.env,{meetingId:source.id}),/ARCHIVED_THREAD_HASH_MISMATCH/);
});
test('LYNX_MI_03: an unpublished strategy returns missing while processing pilot is off',async()=>{
 const h=harness();await h.archive();
 assert.equal((await listBremerStrategicAssessments(h.env)).status,'missing');
 assert.equal((await readBremerConnected(h.env)).status,'missing');
 assert.equal((await h.api('assessments',{},token)).status,404);
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 const result=await (await h.api('assessments')).json();
 assert.equal(result.status,'missing');
 assert.deepEqual(result.items,[]);
});
test('LYNX_MI_01: malformed, unknown, foreign or unallowlisted selectors are denied',async()=>{
 const h=harness(),{source}=await h.archive();
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 for(const [body,status] of [
  [{meetingId:'../secret'},503], [{meetingId:source.id,page:-1},503],
  [{meetingId:source.id,page:100},503],
  [{meetingId:source.id,clientId:'other'},400],
  [{meetingId:source.id,includePrivateSecrets:true},400]
 ])assert.equal((await h.api('meeting',body)).status,status);
 assert.equal((await h.api('meeting',{meetingId:'cb_'+'e'.repeat(40)})).status,200);
 assert.equal((await h.api('assessments',{clientId:'other'})).status,400);
 assert.equal((await h.api('assessment',{assessmentId:'asm_'+'f'.repeat(40),unsafe:true})).status,400);
 assert.equal((await h.api('assessment',{assessmentId:'../../'})).status,503);
});
