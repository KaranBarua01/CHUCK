import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import dataWorker from '../src/data-engine-worker.js';
import {collectBremerEvidence} from '../src/features/intelligence/evidenceArchive.js';
import {evidenceWindow,pageCollection,readBremerMeetingItems,
 readBremerEvidencePage} from '../src/features/intelligence/lynxPagination.js';

const schema=readFileSync(new URL('../migrations/inj-cb-001-evidence-archive.sql',import.meta.url),'utf8');
const token='E'.repeat(55);
const identity={workspaceId:'T0AGTJJ2562',channelId:'C0BMTE5G97D',rootTs:'1792080555.664159'};
const noteTs='1792080555.790929';
const fixture=[
 {ts:identity.rootTs,user:'U0B4Q20EP71',
  text:'*<https://circleback.ai/meetings/fictional|*Bremer <> Fictional Pilot - Introduction*>*'},
 {ts:noteTs,thread_ts:identity.rootTs,user:'U0B4Q20EP71',bot_id:'B0B5ZPWUCBS',
  text:'*Overview*\n• Fictional buyer mentioned a requirement.\n*Action Items*\n• Verify before claiming demand'}
];
function harness(){
 const db=new DatabaseSync(':memory:');db.exec(schema);
 const objects=new Map();
 const bucket={
  async put(key,value){objects.set(key,String(value));return {etag:'fake'};},
  async get(key){const value=objects.get(key);return value===undefined?null:{
   json:async()=>JSON.parse(value),text:async()=>value};},
  async head(key){return objects.has(key)?{key}:null;},
  async list({prefix,limit=1000}){const entries=[...objects.keys()].filter(x=>x.startsWith(prefix)).sort();
   return {objects:entries.slice(0,limit).map(key=>({key})),truncated:entries.length>limit};},
  async delete(keys){for(const key of Array.isArray(keys)?keys:[keys])objects.delete(key);}
 };
 const d1={prepare(sql){return {bind(...args){return {
  first:async()=>db.prepare(sql).get(...args),
  all:async()=>({results:db.prepare(sql).all(...args)}),
  run:async()=>db.prepare(sql).run(...args)
 };}}}};
 const env={CHUCK_INTEL_DB:d1,CHUCK_CB_ARCHIVE:bucket,
  CHUCK_INTEL_ENABLED:'true',CHUCK_CB_EVIDENCE_ENABLED:'true',
  CHUCK_INTEL_PROCESS_ENABLED:'false',CHUCK_LYNX_READ_ENABLED:'false',
  CHUCK_LYNX_READ_TOKEN:token,SLACK_BOT_TOKEN:'fictional'};
 const fetchImpl=async()=>Response.json({ok:true,messages:fixture,has_more:false,response_metadata:{next_cursor:''}});
 async function archive(){
  await collectBremerEvidence(env,identity,{fetchImpl});
  const row=db.prepare('SELECT id,thread_hash,source_version FROM intel_cb_meetings').get();
  env.CHUCK_INTEL_ENABLED='false';env.CHUCK_CB_EVIDENCE_ENABLED='false';
  return row;
 }
 function api(route,body){return dataWorker.fetch(
  new Request('https://chuck-data-engine/v1/lynx/bremer/'+route,{
   method:'POST',headers:{'Content-Type':'application/json','x-chuck-lynx-read-token':token},
   body:JSON.stringify(body)}),env);}
 return {env,db,objects,archive,api};
}
test('MI-05: bounded chunks recover every character past 16,000 without duplication',()=>{
 const source='x'.repeat(16001)+'z'.repeat(23003);
 let offset=0,recovered='';
 do{
  const part=evidenceWindow(source,offset);
  assert.equal(part.startOffset,offset);
  recovered+=part.text;
  if(!part.hasMore)break;
  offset=part.nextOffset;
 }while(offset<source.length);
 assert.equal(recovered,source);
 assert.equal(evidenceWindow('',0).text,'');
 assert.throws(()=>evidenceWindow(source,1),/OFFSET/);
});
test('MI-05: every array item remains reachable through stable, bounded pages',()=>{
 const items=Array.from({length:81},(_,i)=>({id:'fictional-'+i}));
 let all=[];
 for(let offset=0;offset<items.length;offset+=25){
  const p=pageCollection(items,offset,25);
  all=all.concat(p.items);
  assert.equal(p.totalItems,81);
  assert.equal(p.hasMore,offset+25<81);
 }
 assert.deepEqual(all,items);
});
test('MI-05: new routes remain OFF; archived source chunks and message pages are hash-pinned',async()=>{
 const h=harness(),source=await h.archive();
 const selector={meetingId:source.id,sourceHash:source.thread_hash,
  sourceVersion:source.source_version};
 assert.equal((await h.api('meeting-items',{...selector,kind:'messages',offset:0})).status,404);
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 const listing=await (await h.api('meeting-items',{...selector,kind:'messages',offset:0})).json();
 assert.equal(listing.status,'current');
 assert.equal(listing.totalItems,2);
 assert.equal(listing.items[1].unitId,noteTs);
 assert.equal(listing.hasMore,false);
 const evidence=await (await h.api('evidence-page',{...selector,unitId:noteTs,offset:0})).json();
 assert.equal(evidence.status,'current');
 assert.equal(evidence.text,fixture[1].text);
 assert.equal(evidence.totalChars,fixture[1].text.length);
 assert.equal(evidence.hasMore,false);
 assert(!JSON.stringify(listing).includes('CHUCK_LYNX_READ_TOKEN'));
});
test('MI-05: empty intelligence is not mistaken for zero findings; changed sources fail closed',async()=>{
 const h=harness(),source=await h.archive();
 const input={meetingId:source.id,sourceHash:source.thread_hash,sourceVersion:source.source_version};
 const none=await readBremerMeetingItems(h.env,{...input,kind:'observations',offset:0});
 assert.equal(none.status,'not_processed');
 h.db.prepare('UPDATE intel_cb_meetings SET thread_hash=? WHERE id=?')
  .run('f'.repeat(64),source.id);
 const stale=await readBremerEvidencePage(h.env,{...input,unitId:noteTs,offset:0});
 assert.equal(stale.status,'stale');
 h.env.CHUCK_LYNX_READ_ENABLED='true';
 assert.equal((await h.api('meeting-items',{...input,kind:'other',offset:0})).status,503);
 assert.equal((await h.api('evidence-page',{...input,unitId:'../secret',offset:0})).status,503);
});
