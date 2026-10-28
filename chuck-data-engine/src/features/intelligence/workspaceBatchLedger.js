/** Step 9C-1: immutable signed batch history and CAS head; wraps, never replaces, Step9A/9B ledgers. */
import {sha256,canonicalJson} from './workspaceJobManifest.js';
import {requireGrant} from './workspaceSourceRights.js';
import {SCOPE,requireSelectiveGate} from './workspaceChangeDiscovery.js';

const ROOT='workspace/v1/operations/batches/client_private/bremer/';
const BATCH=/^batch_[a-f0-9]{40}$/,
      HASH=/^[a-f0-9]{64}$/,
      JOB=/^job_[a-f0-9]{40}$/,
      KEY=/^[A-Za-z0-9][A-Za-z0-9_-]{4,119}$/,
      ACTOR=/^U_[a-f0-9]{32}$/,
      SOURCE=/^cb_[a-f0-9]{40}$/;
const PHASES=new Set(['ready','running','paused','blocked','completed']);
const ITEM_PHASES=new Set(['pending','intent','started','executing','paused','completed','stale','needs_operator','quarantined']);
const ITEM_KEYS=['sourceId','sourceHash','sourceVersion','phase','jobId','workId','jobRevision','executionRevision','sourcePreview','reasonCode','attemptKey','attemptFingerprint'];
const STATE_KEYS=['phase','cursor','items'];
const META_KEYS=['discoveryRevision','quotaUtcDay','quotaRevision','quotaPolicyVersion','quotaRemaining','selectedSources','requestFingerprint'];
const HEAD_KEYS=['schema','batchId','actorId','meta','state','revision','revisionHash','createdAt','updatedAt','commits'];
const EVENT_KEYS=['schema','batchId','actorId','meta','state','revision','previousHash','requestHash','recordedAt'];
const RECEIPT_KEYS=['revision','revisionHash','requestHash','keyHash','phase','cursor','recordedAt'];
const PHASE_ORDER={pending:0,intent:1,started:2,executing:3,paused:3,completed:4,stale:4,needs_operator:4,quarantined:4};

export async function deriveBatchId(actorId,idempotencyKey){
 if(!ACTOR.test(actorId)||!KEY.test(idempotencyKey))throw Error('INVALID_MI09C_BATCH_ID');
 return 'batch_'+(await sha256('mi09c1:'+actorId+':'+idempotencyKey)).slice(0,40);
}
export async function createBatch(env,actor,input={},options={}){
 if(!plain(input)||!exact(input,['preview','selectedSources','idempotencyKey','requestFingerprint'])||!KEY.test(input.idempotencyKey)||
    !plain(input.preview)||!Array.isArray(input.selectedSources)||!HASH.test(input.requestFingerprint))throw Error('INVALID_MI09C_BATCH_CREATE');
 const actorId=requireGrant(actor,SCOPE,'source.review');requireSelectiveGate(env);
 const meta={discoveryRevision:input.preview.discoveryRevision,quotaUtcDay:input.preview.quotaUtcDay,quotaRevision:input.preview.quotaRevision,
  quotaPolicyVersion:input.preview.quotaPolicyVersion,quotaRemaining:input.preview.quotaRemaining,
  selectedSources:structuredClone(input.selectedSources),requestFingerprint:input.requestFingerprint};
 if(!validMeta(meta))throw Error('INVALID_MI09C_BATCH_CREATE');
 const batchId=await deriveBatchId(actorId,input.idempotencyKey),existing=await load(env,batchId);
 if(existing){if(existing.head.actorId!==actorId)throw Error('MI09C_BATCH_ACTOR_MISMATCH');
   if(canonicalJson(existing.head.meta)!==canonicalJson(meta))throw Error('IDEMPOTENCY_CONFLICT');
   return project(existing.head);
 }
 const state={phase:'ready',cursor:0,items:meta.selectedSources.map(pin=>({...pin,phase:'pending',jobId:null,workId:null,jobRevision:null,executionRevision:null,sourcePreview:null,reasonCode:null,attemptKey:null,attemptFingerprint:null}))};
 return commit(env,{batchId,actorId,meta,state,previous:null,requestHash:await sha256({op:'create',actorId,meta}),
   keyHash:await sha256(actorId+':'+input.idempotencyKey),now:options.now});
}
export async function transitionBatch(env,actor,input={},options={}){
 if(!plain(input)||!exact(input,['batchId','expectedRevision','idempotencyKey',...STATE_KEYS])||
  !BATCH.test(input.batchId)||!integer(input.expectedRevision,1,100)||!KEY.test(input.idempotencyKey))throw Error('INVALID_MI09C_BATCH_COMMAND');
 const actorId=requireGrant(actor,SCOPE,'source.review');requireSelectiveGate(env);
 const found=await load(env,input.batchId);if(!found)throw Error('MI09C_BATCH_NOT_FOUND');
 if(found.head.actorId!==actorId)throw Error('MI09C_BATCH_ACTOR_MISMATCH');
 const state=structuredClone({phase:input.phase,cursor:input.cursor,items:input.items}),keyHash=await sha256(actorId+':'+input.idempotencyKey);
 const requestHash=await sha256({op:'transition',actorId,batchId:input.batchId,state});
 const existing=found.head.commits.find(c=>c.keyHash===keyHash);
 if(existing){if(existing.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');const answer=projectRevision(found.head,existing);return options.claim===true?{...answer,claimWon:false}:answer;}
 if(found.head.revision!==input.expectedRevision)throw Error('STALE_REVISION');
 if(!validState(state,found.head.meta,actorId)||!validTransition(found.head.state,state))throw Error('INVALID_MI09C_BATCH_STATE');
 return commit(env,{batchId:input.batchId,actorId,meta:found.head.meta,state,previous:found,
  requestHash,keyHash,now:options.now,claim:options.claim===true});
}
/** Read a verified historical receipt for an exact idempotent operation. */
export async function readBatchCommand(env,actor,input={}){
 if(!plain(input)||!exact(input,['batchId','idempotencyKey'])||!BATCH.test(input.batchId)||!KEY.test(input.idempotencyKey))throw Error('INVALID_MI09C_BATCH_COMMAND_READ');
 const actorId=requireGrant(actor,SCOPE,'source.review');requireSelectiveGate(env);
 const saved=await load(env,input.batchId);if(!saved)return null;
 if(saved.head.actorId!==actorId)throw Error('MI09C_BATCH_ACTOR_MISMATCH');
 const keyHash=await sha256(actorId+':'+input.idempotencyKey),commit=saved.head.commits.find(c=>c.keyHash===keyHash);
 if(!commit)return null;
 const history=await readObject(archive(env),historyPath(input.batchId,commit.revision,commit.revisionHash));
 if(!history)integrity();
 return {...project({...saved.head,state:history.value.state,revision:commit.revision,revisionHash:commit.revisionHash,updatedAt:commit.recordedAt}),status:'replayed'};
}
export async function readBatch(env,actor,input={}){
 const h=await readPrivateBatch(env,actor,input);return h?project(h):{ok:true,schema:'CHUCK_MI09C_BATCH_STATUS/v1',status:'not_found'};
}
/** Trusted internal state. Never expose this result directly through an HTTP route. */
export async function readPrivateBatch(env,actor,input={}){
 if(!plain(input)||!exact(input,['batchId'])||!BATCH.test(input.batchId))throw Error('INVALID_MI09C_BATCH_READ');
 const actorId=requireGrant(actor,SCOPE,'source.review');requireSelectiveGate(env);
 const result=await load(env,input.batchId);if(!result)return null;
 if(result.head.actorId!==actorId)throw Error('MI09C_BATCH_ACTOR_MISMATCH');
 return structuredClone(result.head);
}

async function commit(env,{batchId,actorId,meta,state,previous,requestHash,keyHash,now,claim=false}){
 const revision=(previous?.head.revision??0)+1;if(revision>100||!validState(state,meta,actorId)||
   !validTransition(previous?.head.state??null,state))throw Error('INVALID_MI09C_BATCH_STATE');
 const bucket=archive(env),timestamp=await stableCommand(env,bucket,batchId,actorId,keyHash,requestHash,now);
 const event={schema:'CHUCK_MI09C_BATCH_EVENT/v1',batchId,actorId,meta,state,revision,
  previousHash:previous?.head.revisionHash??null,requestHash,recordedAt:timestamp};
 const revisionHash=await sha256(event);
 const entry={revision,revisionHash,requestHash,keyHash,phase:state.phase,cursor:state.cursor,recordedAt:timestamp};
 const head={schema:'CHUCK_MI09C_BATCH_HEAD/v1',batchId,actorId,meta,state,revision,revisionHash,
  createdAt:previous?.head.createdAt??timestamp,updatedAt:timestamp,commits:[...(previous?.head.commits??[]),entry]};
 await storeOnce(bucket,historyPath(batchId,revision,revisionHash),event,'IMMUTABLE_MI09C_BATCH_HISTORY_CONFLICT');
 const saved=await bucket.put(headPath(batchId),canonicalJson({...head,signature:await sign(env,head,'head')}),{
  onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
 if(saved)return claim?{...project(head),claimWon:true}:project(head);
 const actual=await load(env,batchId),prior=actual?.head.commits.find(c=>c.keyHash===keyHash);
 if(prior){if(prior.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');const answer=projectRevision(actual.head,prior);return claim?{...answer,claimWon:false}:answer;}
 throw Error('STALE_REVISION');
}
function project(head){const {state,meta}=head,counts=Object.fromEntries([...ITEM_PHASES].map(p=>[p,0]));for(const item of state.items)counts[item.phase]++;
 return {ok:true,schema:'CHUCK_MI09C_BATCH_STATUS/v1',status:'current',batchId:head.batchId,revision:head.revision,revisionHash:head.revisionHash,
  phase:state.phase,cursor:state.cursor,total:state.items.length,discoveryRevision:meta.discoveryRevision,quotaUtcDay:meta.quotaUtcDay,
  counts,items:state.items.map(({sourceId,sourceHash,sourceVersion,phase,jobId,workId,jobRevision,executionRevision,reasonCode})=>
   ({sourceId,sourceHash,sourceVersion,phase,jobId,workId,jobRevision,executionRevision,reasonCode})),createdAt:head.createdAt,updatedAt:head.updatedAt};}
function projectRevision(head,entry){if(entry.revision===head.revision)return project(head);
 // A historical replay must not pretend to be the current state.
 return {ok:true,schema:'CHUCK_MI09C_BATCH_STATUS/v1',status:'replayed',batchId:head.batchId,revision:entry.revision,revisionHash:entry.revisionHash,
  phase:entry.phase,cursor:entry.cursor,total:head.meta.selectedSources.length,recordedAt:entry.recordedAt};}
async function load(env,id){const bucket=archive(env),obj=await readObject(bucket,headPath(id));if(!obj)return null;
 const {signature,...head}=obj.value??{};
 if(!plain(head)||!exact(head,HEAD_KEYS)||head.schema!=='CHUCK_MI09C_BATCH_HEAD/v1'||head.batchId!==id||
  !ACTOR.test(head.actorId)||!validMeta(head.meta)||!validState(head.state,head.meta,head.actorId)||
  !integer(head.revision,1,100)||!HASH.test(head.revisionHash)||!validIso(head.createdAt)||!validIso(head.updatedAt)||
  !Array.isArray(head.commits)||head.commits.length!==head.revision||!HASH.test(signature)||!constantEqual(signature,await sign(env,head,'head')))integrity();
 let prior=null,priorState=null,firstAt=null,lastAt=null;
 for(let index=0;index<head.commits.length;index++){
  const receipt=head.commits[index];if(!plain(receipt)||!exact(receipt,RECEIPT_KEYS)||receipt.revision!==index+1||
    !HASH.test(receipt.revisionHash)||!HASH.test(receipt.keyHash)||!HASH.test(receipt.requestHash)||!PHASES.has(receipt.phase)||
    !integer(receipt.cursor,0,5)||!validIso(receipt.recordedAt))integrity();
  const stored=await readObject(bucket,historyPath(id,index+1,receipt.revisionHash)),event=stored?.value;
  if(!plain(event)||!exact(event,EVENT_KEYS)||event.schema!=='CHUCK_MI09C_BATCH_EVENT/v1'||event.batchId!==id||
    event.actorId!==head.actorId||event.revision!==index+1||event.previousHash!==prior||event.requestHash!==receipt.requestHash||
    event.recordedAt!==receipt.recordedAt||canonicalJson(event.meta)!==canonicalJson(head.meta)||
    !validState(event.state,head.meta,head.actorId)||!validTransition(priorState,event.state)||
    event.state.phase!==receipt.phase||event.state.cursor!==receipt.cursor||await sha256(event)!==receipt.revisionHash)integrity();
  prior=receipt.revisionHash;priorState=event.state;if(index===0)firstAt=receipt.recordedAt;lastAt=receipt.recordedAt;
 }
 if(prior!==head.revisionHash||canonicalJson(priorState)!==canonicalJson(head.state)||head.createdAt!==firstAt||head.updatedAt!==lastAt)integrity();
 return {head,etag:obj.etag};
}
function validMeta(m){return plain(m)&&exact(m,META_KEYS)&&HASH.test(m.discoveryRevision)&&/^\d{4}-\d{2}-\d{2}$/.test(m.quotaUtcDay)&&
 integer(m.quotaRevision,0,100_000)&&/^[a-z][a-z0-9._-]{2,63}$/.test(m.quotaPolicyVersion)&&integer(m.quotaRemaining,0,25)&&
 HASH.test(m.requestFingerprint)&&Array.isArray(m.selectedSources)&&m.selectedSources.length>=1&&m.selectedSources.length<=5&&
 m.selectedSources.every(validPin)&&new Set(m.selectedSources.map(x=>x.sourceId)).size===m.selectedSources.length;}
function validPin(s){return plain(s)&&exact(s,['sourceId','sourceHash','sourceVersion'])&&SOURCE.test(s.sourceId)&&HASH.test(s.sourceHash)&&integer(s.sourceVersion,1,1_000_000);}
function validItem(x,pin,actorId){
 if(!plain(x)||!exact(x,ITEM_KEYS)||x.sourceId!==pin.sourceId||x.sourceHash!==pin.sourceHash||x.sourceVersion!==pin.sourceVersion||!ITEM_PHASES.has(x.phase)||
  !(x.jobId===null||JOB.test(x.jobId))||!(x.workId===null||HASH.test(x.workId))||
  !(x.jobRevision===null||integer(x.jobRevision,1,100))||!(x.executionRevision===null||integer(x.executionRevision,1,100))||
  !(x.attemptKey===null||KEY.test(x.attemptKey))||!(x.attemptFingerprint===null||HASH.test(x.attemptFingerprint))||!(x.reasonCode===null||['source_stale','quota_stale','transient_failure','permanent_failure','retry_exhausted','operator_review'].includes(x.reasonCode)))return false;
 if(x.phase==='pending')return x.jobId===null&&x.workId===null&&x.jobRevision===null&&x.executionRevision===null&&x.sourcePreview===null&&x.attemptKey===null&&x.attemptFingerprint===null;
 if(x.phase==='intent')return x.jobId===null&&x.workId===null&&x.jobRevision===null&&x.executionRevision===null&&x.attemptKey!==null&&x.attemptFingerprint!==null&&validSourceReceipt(x.sourcePreview,pin,actorId);
 if(x.phase==='started'||x.phase==='executing'||x.phase==='completed'||x.phase==='paused')return x.jobId!==null&&x.workId!==null&&x.jobRevision!==null&&x.executionRevision!==null&&
  ((x.attemptKey===null&&x.attemptFingerprint===null&&x.phase==='started')||(x.attemptKey!==null&&x.attemptFingerprint!==null))&&validSourceReceipt(x.sourcePreview,pin,actorId);
 // Failed before an admission may have no job, but still has the pinned intent.
 return x.attemptKey!==null&&x.attemptFingerprint!==null&&validSourceReceipt(x.sourcePreview,pin,actorId);
}
function validSourceReceipt(x,pin,actor){return plain(x)&&x.schema==='CHUCK_MI09B_PREVIEW_RECEIPT/v1'&&x.actorId===actor&&
 x.sourceId===pin.sourceId&&x.expectedSourceHash===pin.sourceHash&&x.sourceVersion===pin.sourceVersion&&HASH.test(String(x.signature));}
function validState(s,meta,actorId){return plain(s)&&exact(s,STATE_KEYS)&&PHASES.has(s.phase)&&integer(s.cursor,0,meta.selectedSources.length)&&
 Array.isArray(s.items)&&s.items.length===meta.selectedSources.length&&s.items.every((item,i)=>validItem(item,meta.selectedSources[i],actorId))&&
 s.items.slice(0,s.cursor).every(x=>x.phase==='completed')&&s.items.slice(s.cursor+1).every(x=>x.phase==='pending')&&
 (s.phase!=='completed'||s.cursor===s.items.length&&s.items.every(x=>x.phase==='completed'))&&
 (s.phase!=='ready'||s.cursor===s.items.length||s.items[s.cursor].phase==='pending'||
  (s.items[s.cursor].phase==='started'&&s.items[s.cursor].attemptKey===null&&s.items[s.cursor].attemptFingerprint===null))&&
 (s.phase!=='running'||s.items[s.cursor]?.phase==='intent'||['started','executing'].includes(s.items[s.cursor]?.phase)&&s.items[s.cursor]?.attemptKey!==null)&&
 (s.phase!=='paused'||s.cursor===s.items.length||['pending','paused'].includes(s.items[s.cursor].phase))&&
 (s.phase!=='blocked'||['stale','needs_operator','quarantined'].includes(s.items[s.cursor]?.phase));}
function validTransition(before,next){
 if(!before)return next.phase==='ready'&&next.cursor===0&&next.items.every(x=>x.phase==='pending');
 if(before.phase==='completed')return false;
 if(next.cursor<before.cursor||next.cursor>before.cursor+1)return false;
 for(let i=0;i<before.items.length;i++){
  const a=before.items[i],b=next.items[i];
  if(PHASE_ORDER[b.phase]<PHASE_ORDER[a.phase]&&!(a.phase==='paused'&&b.phase==='started'))return false;
  for(const field of ['jobId','workId','sourcePreview','attemptKey','attemptFingerprint']){
   const resumed=before.phase==='paused'&&next.phase==='ready'&&i===before.cursor&&a.phase==='paused'&&b.phase==='started'&&
    ['attemptKey','attemptFingerprint'].includes(field)&&b[field]===null;
   if(!resumed&&a[field]!==null&&canonicalJson(a[field])!==canonicalJson(b[field]))return false;
  }
  if(a.phase==='completed'&&b.phase!=='completed')return false;
 }
 if(next.cursor===before.cursor+1&&!['completed'].includes(next.items[before.cursor].phase))return false;
 if(before.phase==='ready')return (next.phase==='paused'&&next.cursor===before.cursor)||(next.phase==='running'&&['intent','started','executing'].includes(next.items[before.cursor]?.phase));
 if(before.phase==='running')return (next.phase==='running'&&next.cursor===before.cursor)||
  (next.phase==='ready'&&next.cursor===before.cursor+1)||
  (next.phase==='completed'&&next.cursor===before.cursor+1)||
  ((next.phase==='paused'||next.phase==='blocked')&&next.cursor===before.cursor);
 if(before.phase==='blocked')return (next.phase==='blocked'&&next.cursor===before.cursor&&
   before.items[before.cursor]?.phase==='needs_operator'&&next.items[next.cursor]?.phase==='needs_operator')||
   (next.cursor===before.cursor+1&&next.items[before.cursor]?.phase==='completed'&&['ready','completed'].includes(next.phase));
 if(before.phase==='paused')return next.phase==='ready'&&next.cursor===before.cursor;
 return false;
}
async function stableCommand(env,bucket,id,actorId,keyHash,requestHash,now){
 const key=commandPath(id,actorId,keyHash),existing=await readObject(bucket,key);
 if(existing){const {signature,...body}=existing.value??{};
  if(body.schema!=='CHUCK_MI09C_COMMAND/v1'||body.requestHash!==requestHash||!validIso(body.recordedAt)||
   !HASH.test(signature)||!constantEqual(signature,await sign(env,body,'command')))throw Error('IDEMPOTENCY_CONFLICT');return body.recordedAt;}
 const body={schema:'CHUCK_MI09C_COMMAND/v1',requestHash,recordedAt:instant(now??new Date()).toISOString()};
 const record={...body,signature:await sign(env,body,'command')};
 if(await bucket.put(key,canonicalJson(record),{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}}))return body.recordedAt;
 const saved=await readObject(bucket,key);if(!saved)throw Error('IDEMPOTENCY_CONFLICT');
 const {signature,...existingBody}=saved.value??{};
 if(existingBody.schema!=='CHUCK_MI09C_COMMAND/v1'||existingBody.requestHash!==requestHash||!validIso(existingBody.recordedAt)||
  !HASH.test(String(signature))||!constantEqual(signature,await sign(env,existingBody,'command')))throw Error('IDEMPOTENCY_CONFLICT');
 return existingBody.recordedAt;
}
async function sign(env,body,purpose){const secret=env?.CHUCK_LYNX_WRITE_TOKEN;if(typeof secret!=='string'||secret.length<32)throw Error('MI09_SIGNING_UNAVAILABLE');
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const bytes=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('CHUCK_MI09C1:'+purpose+'\n'+canonicalJson(body)));
 return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');}
function constantEqual(a,b){if(typeof a!=='string'||typeof b!=='string')return false;let diff=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
async function storeOnce(bucket,path,obj,error){const body=canonicalJson(obj);if(await bucket.put(path,body,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}}))return;
 const existing=await readObject(bucket,path);if(!existing||canonicalJson(existing.value)!==body)throw Error(error);}
async function readObject(bucket,key){const value=await bucket.get(key);return value?{value:await value.json(),etag:value.etag}:null;}
function archive(env){if(!env?.CHUCK_CB_ARCHIVE?.get||!env?.CHUCK_CB_ARCHIVE?.put)throw Error('WORKSPACE_BUCKET_UNAVAILABLE');return env.CHUCK_CB_ARCHIVE;}
function headPath(id){return ROOT+id+'/head.json';}function historyPath(id,n,hash){return ROOT+id+'/history/'+String(n).padStart(6,'0')+'-'+hash+'.json';}
function commandPath(id,actor,key){return ROOT+id+'/commands/'+actor+'/'+key+'.json';}
function integrity(){throw Error('MI09C_BATCH_INTEGRITY_FAILURE');}
function instant(x){const d=x instanceof Date?new Date(x.getTime()):new Date(x);if(!Number.isFinite(d.getTime()))throw Error('INVALID_MI09_TIME');return d;}
function validIso(s){return typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;}
function plain(x){return x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;}
function exact(x,keys){const a=Object.keys(x).sort(),b=[...keys].sort();return a.length===b.length&&a.every((x,i)=>x===b[i]);}
function integer(v,min,max){return Number.isSafeInteger(v)&&v>=min&&v<=max;}
