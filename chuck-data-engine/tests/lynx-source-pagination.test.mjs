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
function harness(messagesFixture=fixture){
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
  ok:true,messages:messagesFixture,has_more:false,response_metadata:{next_cursor:''}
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

test('MI-05: long archived Circleback note is losslessly readable beyond 16,000 characters',async()=>{
 const text='Original authorized summary notes: '+('Buyer asked for drawings. '.repeat(1600));
 const messages=[fixture[0],{...fixture[1],text}];
 const h=harness(messages),{source}=await h.archive();
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 const detail=await (await h.api('meeting',{meetingId:source.id})).json();
 assert.equal(detail.status,'current');
 assert.equal(detail.messages[1].truncated,true);
 assert.equal(detail.messages[1].text.length,16000);
 let cursor=0,combined='';
 do{
  const response=await h.api('evidence-page',{meetingId:source.id,
   sourceHash:source.thread_hash,sourceVersion:source.source_version,
   unitId:messages[1].ts,cursor});
  assert.equal(response.status,200);
  const p=await response.json();
  assert.equal(p.status,'current');
  assert.equal(p.chunk.length,p.endOffset-p.startOffset);
  assert.equal(p.startOffset,cursor);
  assert.equal(p.totalChars,text.length);
  combined+=p.chunk;
  cursor=p.nextCursor;
 }while(cursor!==null);
 assert.equal(combined,text);
 assert.equal((await h.api('evidence-page',{meetingId:source.id,
  sourceHash:source.thread_hash,sourceVersion:source.source_version,
  unitId:messages[1].ts,cursor:1})).status,503);
});
test('MI-05: source pin rejects edit before serving a stale cursor',async()=>{
 const h=harness(),{source}=await h.archive();
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 h.sqlDb.prepare('UPDATE intel_cb_meetings SET thread_hash=?,source_version=? WHERE id=?')
  .run('f'.repeat(64),source.source_version+1,source.id);
 const r=await (await h.api('evidence-page',{
  meetingId:source.id,sourceHash:source.thread_hash,
  sourceVersion:source.source_version,unitId:fixture[1].ts,cursor:0
 })).json();
 assert.equal(r.status,'stale');
});
test('MI-05: >20 archived replies appear once across bounded meeting pages',async()=>{
 const extras=Array.from({length:22},(_,i)=>({
  ts:String(1792080556+i)+'.790929',thread_ts:identity.rootTs,user:fixture[1].user,
  bot_id:fixture[1].bot_id,text:'Authorized example note '+i
 }));
 const messages=[fixture[0],...extras],h=harness(messages);
 const {source}=await h.archive();
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 const items=[],sizes=[];
 for(let page=0;page<3;page++){
  const result=await (await h.api('meeting',{meetingId:source.id,page})).json();
  assert.equal(result.status,'current');
  sizes.push(result.messages.length);
  items.push(...result.messages.map(m=>m.unitId));
  assert.equal(result.hasMore,page<2);
  assert.equal(result.totalMessages,23);
 }
 assert.deepEqual(sizes,[10,10,3]);
 assert.equal(new Set(items).size,23);
 assert.deepEqual(items,messages.map(m=>m.ts));
});
test('MI-05: processing is not the same as an empty investigation',async()=>{
 const h=harness(),{source}=await h.archive();
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 const pending=await (await h.api('intelligence-page',{
  meetingId:source.id,sourceHash:source.thread_hash,
  sourceVersion:source.source_version,kind:'observations',offset:0
 })).json();
 assert.equal(pending.status,'not_processed');
 assert(!Object.hasOwn(pending,'total'));
 await processArchivedBremerIntelligence(h.env,{...identity,expectedHash:source.thread_hash});
 const current=await (await h.api('intelligence-page',{
  meetingId:source.id,sourceHash:source.thread_hash,
  sourceVersion:source.source_version,kind:'observations',offset:0
 })).json();
 assert.equal(current.status,'current');
 assert(current.total>0);
 assert.equal(current.items.length,Math.min(15,current.total));
 assert.equal(current.hasMore,current.nextOffset!==null);
 assert(current.items.some(x=>x.evidence?.text));
});
test('MI-05: private paging routes enforce read token and selector isolation',async()=>{
 const h=harness(),{source}=await h.archive(),body={meetingId:source.id,
  sourceHash:source.thread_hash,sourceVersion:source.source_version,
  unitId:fixture[1].ts,cursor:0};
 assert.equal((await h.api('evidence-page',body)).status,404);
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 assert.equal((await h.api('evidence-page',body,'invalid')).status,404);
 assert.equal((await h.api('evidence-page',{...body,clientId:'foreign'})).status,400);
 assert.equal((await h.api('intelligence-page',{
  meetingId:source.id,sourceHash:source.thread_hash,
  sourceVersion:source.source_version,kind:'secrets',offset:0
 })).status,503);
 const ok=await (await h.api('evidence-page',body)).json();
 assert.equal(ok.status,'current');
});
