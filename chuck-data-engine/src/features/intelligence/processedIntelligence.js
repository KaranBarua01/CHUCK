/**
 * CI-301..306: private R2 -> deterministic intelligence -> same R2 flow.
 * NO Slack fetch, new D1 schema, queue payload body, public raw endpoint or AI.
 * Archive indexes are authorities; all R2 payloads are integrity verified.
 */
import {intelDb,meetingId} from './store.js';
import {
  CB_ARCHIVE_PREFIX,CB_FINGERPRINT_VERSION,eligibilityForBremerPilot,
  sourceMessageFingerprint,sourceThreadFingerprint
} from './evidenceArchive.js';
import {validateIntelligence} from '../../../../shared/intelligence-contract/v1/index.mjs';
import {DEFAULT_REGISTRY} from '../../../../chuck-client-intelligence/src/intelligence/registry.mjs';

export const CB_INTELLIGENCE_PREFIX='intelligence/v1/bremer/';
const TS=/^\d{9,13}\.\d{1,9}$/;
const HASH=/^[a-f0-9]{64}$/;
const CLIENT='bremer';
const MAX_UNITS=1000;
const MAX_TEXT_LENGTH=2000000;
const RULESET_VERSION=DEFAULT_REGISTRY.version;
export const INTELLIGENCE_PROCESSOR_DESCRIPTOR=Object.freeze({
  schema:'CHUCK_MI09_PROCESSOR_DESCRIPTOR/v1',
  parserExtractorVersion:'ci-deterministic-'+RULESET_VERSION,
  rulebookVersion:RULESET_VERSION
});
const PROCESSOR_RECEIPT_KEYS=Object.freeze([
  'ok','status','meetingId','clientId','sourceVersion','sourceHash','rulesetVersion',
  'processedKey','runKey','coverage'
]);
const COVERAGE_KEYS=Object.freeze([
  'source_line_count','accounted_line_count','classified_line_count',
  'unclassified_line_count','structural_line_count'
]);
const read=db=>db.prepare('SELECT id,workspace_id,channel_id,root_ts,title,client_id,thread_hash,source_version,message_count,completeness FROM intel_cb_meetings WHERE id=?');
const latestSql='SELECT meeting_id,message_ts,version,content_hash,r2_key,actor_user_id,actor_bot_id,state FROM intel_cb_message_versions WHERE meeting_id=? ORDER BY message_ts,version DESC';
const fail=reason=>{throw new Error('CB_INTELLIGENCE_'+reason);};
const goodFlags=env=>String(env?.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true'&&
  String(env?.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true';
function validateIdentity(input){
  const identity={
    workspaceId:String(input?.workspaceId||''),
    channelId:String(input?.channelId||''),
    rootTs:String(input?.rootTs||'')
  };
  if(!/^T[A-Z0-9]{3,40}$/.test(identity.workspaceId)||
      identity.channelId!=='C0BMTE5G97D'||!TS.test(identity.rootTs))fail('INVALID_IDENTITY');
  return identity;
}
function bucketFor(env){
  const b=env?.CHUCK_CB_ARCHIVE;
  if(!b?.get || !b?.put || !b?.head || !b?.list || !b?.delete)fail('ARCHIVE_BUCKET_UNAVAILABLE');
  return b;
}
function eligibleSource(meeting,parent){
  if(meeting.client_id!==CLIENT||meeting.channel_id!=='C0BMTE5G97D'||
      meeting.completeness!=='complete'||!HASH.test(String(meeting.thread_hash||''))||
      !Number.isSafeInteger(meeting.source_version)||meeting.source_version<1)fail('MEETING_NOT_ELIGIBLE');
  const decision=eligibilityForBremerPilot(parent,meeting.root_ts);
  if(!decision.eligible||decision.meta.title!==meeting.title)fail('PARENT_NO_LONGER_ELIGIBLE');
  // Archive's older client matcher permits Bremer appearing in a non-client
  // slot. The engine must additionally validate the FIRST < > company slot.
  if(!/^(?:Bremer(?: Manufacturing)?|Brimer)\s*<>\s*\S+/i.test(meeting.title))
    fail('FIRST_SLOT_CLIENT_MISMATCH');
}
function validObject(key,meeting,row,data){
  if(!data||data.schema!=='DATA_COLLECTION_CB/v1'||!data.message||!data.source||
     data.source.workspaceId!==meeting.workspace_id||
     data.source.channelId!==meeting.channel_id||
     data.source.rootTs!==meeting.root_ts||
     !key.startsWith(CB_ARCHIVE_PREFIX+meeting.id+'/')||
     key!==CB_ARCHIVE_PREFIX+meeting.id+'/'+row.message_ts+'/'+row.content_hash+'.json'||
     String(data.message.ts||'')!==row.message_ts||
     String(data.message.user||'')!==String(row.actor_user_id||'')||
     String(data.message.bot_id||'')!==String(row.actor_bot_id||''))
    fail('ARCHIVED_OBJECT_MISMATCH');
}
async function queryCurrent(db,id){
  return read(db).bind(id).first();
}
/** Load each current version, verify exact R2 bodies and canonical fingerprints. */
export async function assembleArchivedBremerInput(env,input){
  const identity=validateIdentity(input);
  const b=bucketFor(env),db=intelDb(env);
  const id=await meetingId(identity.workspaceId,identity.channelId,identity.rootTs);
  const meeting=await queryCurrent(db,id);
  if(!meeting)fail('MEETING_NOT_ARCHIVED');
  if(meeting.id!==id || meeting.workspace_id!==identity.workspaceId||
    meeting.channel_id!==identity.channelId||meeting.root_ts!==identity.rootTs)
    fail('D1_IDENTITY_MISMATCH');
  if(meeting.client_id!==CLIENT||meeting.completeness!=='complete')fail('MEETING_NOT_ELIGIBLE');
  if(meeting.message_count<1||meeting.message_count>MAX_UNITS)fail('SOURCE_TOO_LARGE');
  const history=await db.prepare(latestSql).bind(id).all();
  const latest=new Map();
  for(const row of history.results||[]){
    if(!TS.test(String(row.message_ts||'')))fail('D1_MESSAGE_TS_INVALID');
    if(!latest.has(row.message_ts))latest.set(row.message_ts,row);
  }
  const present=[...latest.values()].filter(row=>row.state==='present');
  if(present.length!==meeting.message_count||!present.some(row=>row.message_ts===identity.rootTs))
    fail('ARCHIVE_INCOMPLETE');
  const records=[],units=[];
  let total=0;
  for(const row of present){
    if(!Number.isSafeInteger(row.version)||row.version<1||
      !HASH.test(String(row.content_hash||''))||!row.r2_key)fail('D1_VERSION_INVALID');
    const obj=await b.get(row.r2_key);
    if(!obj)fail('ARCHIVED_OBJECT_MISSING');
    let data;
    try{data=await obj.json();}catch{fail('ARCHIVED_OBJECT_INVALID_JSON');}
    validObject(row.r2_key,meeting,row,data);
    const calculated=await sourceMessageFingerprint(data.message);
    if(calculated!==row.content_hash)fail('ARCHIVED_MESSAGE_HASH_MISMATCH');
    if(typeof data.message.text!=='string')fail('ARCHIVED_BODY_MISSING');
    total+=data.message.text.length;
    if(total>MAX_TEXT_LENGTH)fail('SOURCE_TOO_LARGE');
    records.push(data.message);
    units.push({
      unitId:row.message_ts,version:row.version,contentHash:row.content_hash,
      threadTs:row.message_ts===identity.rootTs?undefined:String(data.message.thread_ts||''),
      userId:String(data.message.user||''),botId:String(data.message.bot_id||''),
      text:data.message.text
    });
  }
  records.sort((a,b)=>Number(a.ts)-Number(b.ts));
  units.sort((a,b)=>Number(a.unitId)-Number(b.unitId));
  if(records.some((m,i)=>i>0&&m.thread_ts && String(m.thread_ts)!==identity.rootTs))
    fail('CROSS_THREAD_MESSAGE');
  const threadHash=await sourceThreadFingerprint(records);
  if(threadHash!==meeting.thread_hash)fail('ARCHIVED_THREAD_HASH_MISMATCH');
  const parent=records.find(m=>String(m.ts)===identity.rootTs);
  eligibleSource(meeting,parent);
  const expected=String(input?.expectedHash||'');
  if(expected && (!HASH.test(expected)||expected!==meeting.thread_hash))
    fail('SOURCE_CHANGED_SINCE_PREVIEW');
  return {meeting,input:{
    clientId:CLIENT,
    meeting:{id,title:meeting.title},
    source:{
      system:'circleback_slack_summary',
      workspaceId:meeting.workspace_id,
      channelId:meeting.channel_id,rootTs:meeting.root_ts,
      sourceHash:meeting.thread_hash,sourceVersion:meeting.source_version,
      fingerprintVersion:CB_FINGERPRINT_VERSION,units
    }
  }};
}
function assertOutput(doc,meeting){
  const validation=validateIntelligence(doc);
  if(!validation.ok)fail('EXTRACTOR_OUTPUT_INVALID');
  if(doc.scope.client_id!==CLIENT||doc.scope.visibility!=='client_private'||
    doc.source.system!=='circleback_slack_summary'||
    doc.source.record_id!==meeting.id||
    doc.source.source_hash!==meeting.thread_hash||
    doc.source.source_version!==meeting.source_version||
    doc.source.locator.root_ts!==meeting.root_ts||
    doc.processing.method!=='deterministic'||
    doc.processing.ruleset_version!==RULESET_VERSION)
    fail('EXTRACTOR_OUTPUT_MISMATCH');
  return doc;
}
function outputKeys(id,meeting){
  const prefix=CB_INTELLIGENCE_PREFIX+id+'/';
  return {prefix,latest:prefix+'intelligence.json',
    run:prefix+'runs/'+meeting.thread_hash+'-v'+meeting.source_version+'-rules-'+RULESET_VERSION+'.json'};
}
async function readExisting(b,key,meeting){
  const object=await b.get(key);
  if(!object)return null;
  let document;
  try{document=await object.json();}catch{fail('DERIVED_OBJECT_INVALID_JSON');}
  return assertOutput(document,meeting);
}
async function assertNotStale(db,meeting){
  const current=await queryCurrent(db,meeting.id);
  if(!current||current.thread_hash!==meeting.thread_hash||
    current.source_version!==meeting.source_version||
    current.completeness!=='complete'||current.client_id!==CLIENT)
    fail('SOURCE_CHANGED_DURING_PROCESSING');
}
function response(status,meeting,keys,document){
  return {ok:true,status,meetingId:meeting.id,clientId:CLIENT,
    sourceVersion:meeting.source_version,sourceHash:meeting.thread_hash,
    rulesetVersion:RULESET_VERSION,processedKey:keys.latest,
    runKey:keys.run,coverage:document.processing.coverage};
}
async function sendToEngine(env,input){
  // Must be a Cloudflare service binding, never a fallback to public fetch.
  const service=env?.CHUCK_CLIENT_INTELLIGENCE;
  if(!service?.fetch)fail('PRIVATE_ENGINE_BINDING_UNAVAILABLE');
  const result=await service.fetch(new Request('https://chuck-client-intelligence/internal/v1/intelligence/process',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({input})
  }));
  if(!result?.ok)fail('PRIVATE_ENGINE_HTTP_ERROR');
  let json;
  try{json=await result.json();}catch{fail('PRIVATE_ENGINE_INVALID_RESPONSE');}
  if(json?.ok!==true||!json.intelligence)fail('PRIVATE_ENGINE_REJECTED');
  return json.intelligence;
}
/** Explicit archived-thread request; auto processing is gated by Data Engine. */
export async function processArchivedBremerIntelligence(env,input){
  const {meeting,input:sourceInput}=await assembleArchivedBremerInput(env,input);
  const b=bucketFor(env),db=intelDb(env);
  const keys=outputKeys(meeting.id,meeting);
  // Trust neither an orphan run nor an unchecked pointer. Validate before reuse.
  const current=await readExisting(b,keys.latest,meeting).catch(error=>{
    // A stale, previously valid pointer is expected after source revisions.
    if(error?.message==='CB_INTELLIGENCE_EXTRACTOR_OUTPUT_MISMATCH')return null;
    throw error;
  });
  if(current){
    await assertNotStale(db,meeting);
    return response('unchanged',meeting,keys,current);
  }
  const cached=await readExisting(b,keys.run,meeting);
  const intelligence=cached||assertOutput(await sendToEngine(env,sourceInput),meeting);
  await assertNotStale(db,meeting);
  if(!cached)await b.put(keys.run,JSON.stringify(intelligence),{
    httpMetadata:{contentType:'application/json'}});
  // Recheck DB just before promoting; R2 latest is a convenience pointer.
  // All future readers must compare document.source_hash to current D1 hash.
  await assertNotStale(db,meeting);
  await b.put(keys.latest,JSON.stringify(intelligence),{
    httpMetadata:{contentType:'application/json'}});
  return response('processed',meeting,keys,intelligence);
}

/** Strict storage-key-free receipt for MI09 manual execution history. */
export function projectManualRefreshProcessorReceipt(value,expected){
  const validExpected=plainObject(expected)&&exactKeys(expected,['sourceId','sourceHash','sourceVersion'])&&
    /^cb_[a-f0-9]{40}$/.test(String(expected.sourceId||''))&&HASH.test(String(expected.sourceHash||''))&&
    Number.isSafeInteger(expected.sourceVersion)&&expected.sourceVersion>=1&&expected.sourceVersion<=1_000_000;
  if(!validExpected||!plainObject(value)||!exactKeys(value,PROCESSOR_RECEIPT_KEYS)||value.ok!==true||
    !['processed','unchanged'].includes(value.status)||value.clientId!==CLIENT||
    !/^cb_[a-f0-9]{40}$/.test(String(value.meetingId||''))||!HASH.test(String(value.sourceHash||''))||
    !Number.isSafeInteger(value.sourceVersion)||value.sourceVersion<1||value.sourceVersion>1_000_000||
    value.rulesetVersion!==RULESET_VERSION||typeof value.processedKey!=='string'||typeof value.runKey!=='string'||
    value.processedKey.length>512||value.runKey.length>512||
    !value.processedKey.startsWith(CB_INTELLIGENCE_PREFIX+value.meetingId+'/')||
    !value.runKey.startsWith(CB_INTELLIGENCE_PREFIX+value.meetingId+'/runs/')||
    !safeCoverage(value.coverage))failMi09('INVALID_MI09_PROCESSOR_RECEIPT');
  if(value.meetingId!==expected.sourceId||value.sourceHash!==expected.sourceHash||value.sourceVersion!==expected.sourceVersion)
    failMi09('MI09_PROCESSOR_SOURCE_MISMATCH');
  return {schema:'CHUCK_MI09_PROCESSOR_RECEIPT/v1',status:value.status,sourceId:value.meetingId,
    sourceHash:value.sourceHash,sourceVersion:value.sourceVersion,rulesetVersion:value.rulesetVersion,
    coverage:structuredClone(value.coverage)};
}

function safeCoverage(value){
  if(!plainObject(value)||!exactKeys(value,COVERAGE_KEYS)||
    COVERAGE_KEYS.some(key=>!Number.isSafeInteger(value[key])||value[key]<0||value[key]>2_000_000))return false;
  return value.accounted_line_count===value.source_line_count&&
    value.classified_line_count+value.unclassified_line_count+value.structural_line_count===value.source_line_count;
}
function plainObject(value){return Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;}
function exactKeys(value,keys){const actual=Object.keys(value).sort(),expected=[...keys].sort();return actual.length===expected.length&&actual.every((key,index)=>key===expected[index]);}
function failMi09(code){throw Error(code);}
export async function removeProcessedBremerIntelligence(env,meetingId){
  if(!/^cb_[a-f0-9]{40}$/.test(String(meetingId||'')))fail('INVALID_MEETING_ID');
  const b=bucketFor(env),prefix=CB_INTELLIGENCE_PREFIX+meetingId+'/';
  let total=0;
  for(let iteration=0;iteration<200;iteration++){
    const page=await b.list({prefix,limit:1000});
    const keys=(page.objects||[]).map(o=>o.key);
    if(!keys.length)return total;
    await b.delete(keys);total+=keys.length;
  }
  fail('DERIVED_PURGE_INCOMPLETE');
}
export function checkIntelligenceProcessor(env){
  return {ok:!!env?.CHUCK_CLIENT_INTELLIGENCE?.fetch&&!!env?.CHUCK_CB_ARCHIVE?.get&&
    !!env?.CHUCK_INTEL_DB,engineBound:!!env?.CHUCK_CLIENT_INTELLIGENCE?.fetch,
    archiveBound:!!env?.CHUCK_CB_ARCHIVE?.get,databaseBound:!!env?.CHUCK_INTEL_DB,
    autoProcessingEnabled:String(env?.CHUCK_INTEL_PROCESS_ENABLED||'').toLowerCase()==='true',
    globalCollectionEnabled:goodFlags(env),rulesetVersion:RULESET_VERSION};
}
