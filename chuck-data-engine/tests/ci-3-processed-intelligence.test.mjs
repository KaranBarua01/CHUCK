import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import clientWorker from '../../chuck-client-intelligence/src/worker.mjs';
import {
  collectBremerEvidence,removeBremerArchive,previewBremerPilot
} from '../src/features/intelligence/evidenceArchive.js';
import {
  assembleArchivedBremerInput,processArchivedBremerIntelligence,
  checkIntelligenceProcessor,CB_INTELLIGENCE_PREFIX
} from '../src/features/intelligence/processedIntelligence.js';
import dataWorker from '../src/data-engine-worker.js';
import {checkCirclebackProcessorBridge} from '../../chuck-automation/src/features/intelligence/circlebackCollector.js';

const schema=readFileSync(new URL('../migrations/inj-cb-001-evidence-archive.sql',import.meta.url),'utf8');
const workspaceId='T0AGTJJ2562',channelId='C0BMTE5G97D';
const rootTs='1792077475.664159',replyTs='1792077475.790929';
const identity={workspaceId,channelId,rootTs};
const parent={ts:rootTs,user:'U0B4Q20EP71',
  text:'*<https://circleback.ai/meetings/bremer-fives-test|*Bremer <> Fives - Introduction*>*'};
const reply={ts:replyTs,thread_ts:rootTs,user:'U0B4Q20EP71',bot_id:'B0B5ZPWUCBS',
  text:'*Overview*\n• Fives requires cylindrical ID/OD grinding\n• Fives rarely buys aluminum castings\n'+
    '*Action Items*\n<@U000000001>: *Send NDA before drawings*'};
const bridgeToken='secret'.repeat(8);
function makeEnv(messages=[parent,reply]){
  const db=new DatabaseSync(':memory:');
  db.exec(schema);
  const objects=new Map();
  const bucket={
    async put(key,body){objects.set(key,typeof body==='string'?body:String(body));return {etag:'mock'};},
    async get(key){const s=objects.get(key);return s===undefined?null:{json:async()=>JSON.parse(s),text:async()=>s};},
    async head(key){return objects.has(key)?{key}:null;},
    async list({prefix,limit=1000}){return {objects:[...objects.keys()].filter(k=>k.startsWith(prefix)).slice(0,limit).map(key=>({key}))};},
    async delete(keys){for(const key of Array.isArray(keys)?keys:[keys])objects.delete(key);}
  };
  const d1={
    prepare(query){
      return {bind(...args){
        return {
          first:async()=>db.prepare(query).get(...args),
          all:async()=>({results:db.prepare(query).all(...args)}),
          run:async()=>db.prepare(query).run(...args)
        };
      }};
    },
    async batch(stmts){
      db.exec('BEGIN');try{for(const stmt of stmts)await stmt.run();db.exec('COMMIT');}
      catch(error){db.exec('ROLLBACK');throw error;}
    }
  };
  const env={CHUCK_INTEL_DB:d1,CHUCK_CB_ARCHIVE:bucket,
    CHUCK_CLIENT_INTELLIGENCE:{fetch:req=>clientWorker.fetch(req)},
    CHUCK_INTEL_BRIDGE_TOKEN:bridgeToken,SLACK_BOT_TOKEN:'test-bot',
    CHUCK_INTEL_ENABLED:'true',CHUCK_CB_EVIDENCE_ENABLED:'true',
    CHUCK_INTEL_PROCESS_ENABLED:'false'};
  const fetchImpl=async()=>Response.json({ok:true,messages,has_more:false,response_metadata:{next_cursor:''}});
  return {env,db,objects,fetchImpl};
}
async function collect(s){
  return collectBremerEvidence(s.env,identity,{fetchImpl:s.fetchImpl});
}
async function process(s,expectedHash){
  return processArchivedBremerIntelligence(s.env,{...identity,expectedHash});
}
function onlyKeys(s,prefix){return [...s.objects.keys()].filter(x=>x.startsWith(prefix));}

test('CI-301/302: reads archived complete source, verifies hashes and assembles intact units',async()=>{
  const s=makeEnv();
  const saved=await collect(s);
  assert.equal(saved.status,'created');
  const assembled=await assembleArchivedBremerInput(s.env,identity);
  assert.equal(assembled.input.meeting.id,saved.meetingId);
  assert.equal(assembled.input.source.units.length,2);
  assert.equal(assembled.input.source.units[1].text,reply.text);
  assert.equal(assembled.input.source.sourceHash,assembled.meeting.thread_hash);
  assert.equal(assembled.input.clientId,'bremer');
  assert.deepEqual(onlyKeys(s,'intelligence/'),[]);
});

test('CI-301/303: one archived meeting processes into separate, validated R2 JSON',async()=>{
  const s=makeEnv();
  const saved=await collect(s);
  const originalKeys=onlyKeys(s,'circleback/');
  const result=await process(s);
  assert.equal(result.status,'processed');
  assert.equal(result.ok,true);
  assert.equal(result.meetingId,saved.meetingId);
  assert(result.processedKey.startsWith(CB_INTELLIGENCE_PREFIX));
  assert.equal(onlyKeys(s,'circleback/').length,originalKeys.length);
  assert.deepEqual(onlyKeys(s,'circleback/'),originalKeys);
  const intelligence=JSON.parse(s.objects.get(result.processedKey));
  assert.equal(intelligence.scope.client_id,'bremer');
  assert.equal(intelligence.source.source_hash,result.sourceHash);
  assert(intelligence.observations.some(x=>x.predicate==='buyer_requirement'));
  assert(intelligence.observations.some(x=>x.predicate==='low_or_no_demand'));
  assert.equal(intelligence.processing.coverage.accounted_line_count,
    intelligence.processing.coverage.source_line_count);
  assert(intelligence.evidence.some(x=>x.unit_id===replyTs));
  assert(!JSON.stringify(intelligence).includes(reply.text));
  assert.equal(onlyKeys(s,CB_INTELLIGENCE_PREFIX).length,2);
});

test('CI-303: identical replay is idempotent and does not call the private engine',async()=>{
  const s=makeEnv();await collect(s);
  const initial=await process(s);
  s.env.CHUCK_CLIENT_INTELLIGENCE={fetch(){throw Error('ENGINE_MUST_NOT_BE_CALLED');}};
  const repeat=await process(s);
  assert.equal(repeat.status,'unchanged');
  assert.equal(repeat.runKey,initial.runKey);
  assert.equal(onlyKeys(s,CB_INTELLIGENCE_PREFIX).length,2);
});

test('CI-303/304: source edit creates a new immutable run and updates only latest pointer',async()=>{
  const s=makeEnv();await collect(s);
  const first=await process(s);
  const changed={...reply,text:reply.text+'\n• Fives needs cast iron castings'};
  s.fetchImpl=async()=>Response.json({ok:true,messages:[parent,changed],
    has_more:false,response_metadata:{next_cursor:''}});
  const updated=await collect(s);assert.equal(updated.status,'updated');
  const second=await process(s);
  assert.equal(second.status,'processed');
  assert.notEqual(second.sourceHash,first.sourceHash);
  assert.notEqual(second.runKey,first.runKey);
  assert(s.objects.has(first.runKey));
  assert(s.objects.has(second.runKey));
  const current=JSON.parse(s.objects.get(second.processedKey));
  assert.equal(current.source.source_version,2);
  assert.equal(current.source.source_hash,second.sourceHash);
});

test('CI-302/304: missing or tampered archived R2 data fails closed with no intelligence writes',async()=>{
  const s=makeEnv();await collect(s);
  const key=onlyKeys(s,'circleback/').find(k=>k.includes('/'+replyTs+'/'));
  const raw=s.objects.get(key);
  s.objects.delete(key);
  await assert.rejects(()=>process(s),/ARCHIVED_OBJECT_MISSING/);
  assert.equal(onlyKeys(s,'intelligence/').length,0);
  s.objects.set(key,raw.replace('grinding','unverified product'));
  await assert.rejects(()=>process(s),/ARCHIVED_MESSAGE_HASH_MISMATCH/);
  assert.equal(onlyKeys(s,'intelligence/').length,0);
});

test('CI-302: no archive, incomplete metadata and missing reply bodies cannot process',async()=>{
  const s=makeEnv();
  await assert.rejects(()=>process(s),/MEETING_NOT_ARCHIVED/);
  const saved=await collect(s);
  s.db.prepare('UPDATE intel_cb_meetings SET completeness=? WHERE id=?').run('incomplete',saved.meetingId);
  await assert.rejects(()=>process(s),/MEETING_NOT_ELIGIBLE/);
  s.db.prepare('UPDATE intel_cb_meetings SET completeness=?,message_count=? WHERE id=?')
    .run('complete',10,saved.meetingId);
  await assert.rejects(()=>process(s),/ARCHIVE_INCOMPLETE/);
});

test('CI-304: changed source hash fails operator preview pin; no stale output',async()=>{
  const s=makeEnv();const saved=await collect(s);
  await assert.rejects(()=>process(s,'a'.repeat(64)),/SOURCE_CHANGED_SINCE_PREVIEW/);
  assert.equal(onlyKeys(s,CB_INTELLIGENCE_PREFIX).length,0);
  const pinned=await process(s,s.db.prepare('SELECT thread_hash FROM intel_cb_meetings WHERE id=?')
    .get(saved.meetingId).thread_hash);
  assert.equal(pinned.status,'processed');
});

test('CI-301/306: missing private binding must not fall back to a public Worker',async()=>{
  const s=makeEnv();await collect(s);
  delete s.env.CHUCK_CLIENT_INTELLIGENCE;
  await assert.rejects(()=>process(s),/PRIVATE_ENGINE_BINDING_UNAVAILABLE/);
  assert.equal(checkIntelligenceProcessor(s.env).ok,false);
  assert.equal(onlyKeys(s,CB_INTELLIGENCE_PREFIX).length,0);
});

test('CI-304: client-title spoofing is rejected even if legacy archive matched Bremer elsewhere',async()=>{
  const wrongParent={...parent,text:'<https://circleback.ai/meetings/test|*Acro Industries <> Bremer - Introduction*>'};
  const s=makeEnv([wrongParent,reply]);await collect(s);
  await assert.rejects(()=>process(s),/FIRST_SLOT_CLIENT_MISMATCH/);
  assert.equal(onlyKeys(s,CB_INTELLIGENCE_PREFIX).length,0);
});

test('CI-306: source revocation also deletes every processed intelligence revision',async()=>{
  const s=makeEnv();await collect(s);await process(s);
  assert.equal(onlyKeys(s,CB_INTELLIGENCE_PREFIX).length,2);
  const removed=await removeBremerArchive(s.env,identity);
  assert.equal(removed.status,'removed');
  assert.equal(onlyKeys(s,CB_INTELLIGENCE_PREFIX).length,0);
  assert.equal(onlyKeys(s,'circleback/').length,0);
});

test('CI-301/305: private Data Engine pilot route authorizes token, requires disabled collection',async()=>{
  const s=makeEnv();const saved=await collect(s);
  const url='https://chuck-data-engine/v1/intelligence/circleback/pilot-process';
  const hash=s.db.prepare('SELECT thread_hash FROM intel_cb_meetings WHERE id=?').get(saved.meetingId).thread_hash;
  const makeRequest=(token)=>new Request(url,{
    method:'POST',headers:{'x-chuck-intel-secret':token,'content-type':'application/json'},
    body:JSON.stringify({...identity,expectedHash:hash})
  });
  const forbidden=await dataWorker.fetch(makeRequest('wrong'),s.env);
  assert.equal(forbidden.status,403);
  const conflict=await dataWorker.fetch(makeRequest(bridgeToken),s.env);
  assert.equal(conflict.status,409);
  s.env.CHUCK_INTEL_ENABLED='false';s.env.CHUCK_CB_EVIDENCE_ENABLED='false';
  const ok=await dataWorker.fetch(makeRequest(bridgeToken),s.env);
  assert.equal(ok.status,200);
  const body=await ok.json();
  assert.equal(body.ok,true);
  assert.equal(body.status,'processed');
  assert.equal(onlyKeys(s,CB_INTELLIGENCE_PREFIX).length,2);
});

test('CI-301: client Worker has no public worker.dev routing in source and rejects bad HTTP',async()=>{
  const get=await clientWorker.fetch(new Request('https://chuck-client-intelligence/internal/v1/intelligence/process'));
  assert.equal(get.status,405);
  const bad=await clientWorker.fetch(new Request('https://chuck-client-intelligence/internal/v1/intelligence/process',{
    method:'POST',body:JSON.stringify({input:{clientId:'not_approved'}})
  }));
  assert.equal(bad.status,422);
  const missing=await clientWorker.fetch(new Request('https://chuck-client-intelligence/'));
  assert.equal(missing.status,404);
});

test('CI-306: no AI, no additional database and manual processing remains OFF by default',async()=>{
  const s=makeEnv();await collect(s);
  assert.equal(checkIntelligenceProcessor(s.env).autoProcessingEnabled,false);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name LIKE 'intel_cb_%'").get().n,4);
  const old=globalThis.fetch;
  try{
    globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN');};
    await process(s);
  } finally {globalThis.fetch=old;}
  assert(!s.env.AI);
});

test('CI-306: read-only authenticated processor readiness through Automation private bridge',async()=>{
  const s=makeEnv();
  const operatorEnv={
    DATA_ENGINE:{fetch:request=>dataWorker.fetch(request,s.env)},
    CHUCK_INTEL_BRIDGE_TOKEN:bridgeToken
  };
  const before=s.objects.size;
  const ready=await checkCirclebackProcessorBridge(operatorEnv);
  assert.equal(ready.ok,true);
  assert.equal(ready.engineBound,true);
  assert.equal(ready.archiveBound,true);
  assert.equal(ready.autoProcessingEnabled,false);
  assert.equal(s.objects.size,before);
  const bad=await checkCirclebackProcessorBridge({...operatorEnv,CHUCK_INTEL_BRIDGE_TOKEN:'bad'});
  assert.equal(bad.ok,false);
});
