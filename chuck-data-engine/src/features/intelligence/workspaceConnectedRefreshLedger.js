/** MI09C-2 signed, immutable and actor-scoped connected-refresh ledger. */
import {sha256,canonicalJson} from './workspaceJobManifest.js';
import {requireGrant} from './workspaceSourceRights.js';

export const CONNECTED_SCOPE={visibility:'client_private',clientId:'bremer'};
const ROOT='workspace/v1/operations/connected-refresh/client_private/bremer/';
const COMMAND_LEASE_MS=120_000;
const REFRESH=/^refresh_[a-f0-9]{40}$/,BATCH=/^batch_[a-f0-9]{40}$/,SOURCE=/^cb_[a-f0-9]{40}$/,
 HASH=/^[a-f0-9]{64}$/,JOB=/^job_[a-f0-9]{40}$/,GRAPH_JOB=/^cg_[a-f0-9]{40}$/,
 CASE=/^case_[a-f0-9]{40}$/,ASSESSMENT=/^asm_[a-f0-9]{40}$/,
 KEY=/^[A-Za-z0-9][A-Za-z0-9_-]{4,119}$/,ACTOR=/^U_[a-f0-9]{32}$/;
const PHASES=['extraction_committed','graph_intent','graph_committed','invalidation_committed','case_batch_ready','case_batch_running','assessment_committed','publication_committed','completed'];
const REPEAT=new Set(['graph_intent','case_batch_running']);
const STATE_KEYS=['phase','graphJobId','graphCheckpoint','graphHash','affectedCases','selectedCases','caseCursor','assessmentJobs','publicationRefs','processingStatus','verificationStatus','reviewStatus'];
const META_KEYS=['scope','batch','sources','previousGraphHash','rulebook'];
const HEAD_KEYS=['schema','refreshId','actorId','meta','state','revision','revisionHash','createdAt','updatedAt','commits'];
const EVENT_KEYS=['schema','refreshId','actorId','meta','state','revision','previousHash','requestHash','recordedAt'];

export async function deriveConnectedRefreshId(actorId,idempotencyKey){
 if(!ACTOR.test(actorId)||!KEY.test(idempotencyKey))throw Error('INVALID_MI09C2_REFRESH_ID');
 return 'refresh_'+(await sha256('mi09c2:'+actorId+':'+idempotencyKey)).slice(0,40);
}

export async function createConnectedRefresh(env,actor,input={},options={}){
 if(!plain(input)||!exact(input,['meta','idempotencyKey'])||!KEY.test(input.idempotencyKey)||!validMeta(input.meta))throw Error('INVALID_MI09C2_REFRESH_CREATE');
 const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review'),refreshId=await deriveConnectedRefreshId(actorId,input.idempotencyKey),existing=await load(env,refreshId);
 if(existing){if(existing.head.actorId!==actorId)throw Error('MI09C2_REFRESH_ACTOR_MISMATCH');if(canonicalJson(existing.head.meta)!==canonicalJson(input.meta))throw Error('IDEMPOTENCY_CONFLICT');return project(existing.head);}
 const state={phase:'extraction_committed',graphJobId:null,graphCheckpoint:0,graphHash:null,affectedCases:[],selectedCases:[],caseCursor:0,assessmentJobs:[],publicationRefs:[],processingStatus:'review_required',verificationStatus:'unverified',reviewStatus:'pending'};
 return commit(env,{refreshId,actorId,meta:structuredClone(input.meta),state,previous:null,requestHash:await sha256({op:'create',actorId,meta:input.meta}),keyHash:await sha256(actorId+':'+input.idempotencyKey),now:options.now});
}

export async function transitionConnectedRefresh(env,actor,input={},options={}){
 if(!plain(input)||!exact(input,['refreshId','expectedRevision','idempotencyKey','state'])||!REFRESH.test(input.refreshId)||!integer(input.expectedRevision,1,40)||!KEY.test(input.idempotencyKey)||!validState(input.state))throw Error('INVALID_MI09C2_REFRESH_COMMAND');
 const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review'),saved=await load(env,input.refreshId);if(!saved)throw Error('MI09C2_REFRESH_NOT_FOUND');
 if(saved.head.actorId!==actorId)throw Error('MI09C2_REFRESH_ACTOR_MISMATCH');
 const state=structuredClone(input.state),keyHash=await sha256(actorId+':'+input.idempotencyKey),requestHash=await sha256({op:'transition',actorId,refreshId:input.refreshId,state});
 const prior=saved.head.commits.find(c=>c.keyHash===keyHash);if(prior){if(prior.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return projectRevision(saved.head,prior);}
 if(saved.head.revision!==input.expectedRevision)throw Error('STALE_REVISION');
 if(!validTransition(saved.head.state,state))throw Error('INVALID_MI09C2_REFRESH_STATE');
 await options.assertCurrent?.();
 return commit(env,{refreshId:input.refreshId,actorId,meta:saved.head.meta,state,previous:saved,requestHash,keyHash,now:options.now,assertCurrent:options.assertCurrent});
}

export async function readConnectedRefresh(env,actor,input={}){
 if(!plain(input)||!exact(input,['refreshId'])||!REFRESH.test(input.refreshId))throw Error('INVALID_MI09C2_REFRESH_READ');
 const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review'),saved=await load(env,input.refreshId);if(!saved)return {ok:true,schema:'CHUCK_MI09C2_REFRESH_STATUS/v1',status:'not_found'};
 if(saved.head.actorId!==actorId)throw Error('MI09C2_REFRESH_ACTOR_MISMATCH');return project(saved.head);
}

export async function readConnectedRefreshPrivate(env,actor,input={}){
 const view=await readConnectedRefresh(env,actor,input);if(view.status==='not_found')return null;return (await load(env,input.refreshId)).head;
}

export async function readConnectedRefreshCommand(env,actor,input={}){
 if(!plain(input)||!exact(input,['refreshId','idempotencyKey'])||!REFRESH.test(input.refreshId)||!KEY.test(input.idempotencyKey))throw Error('INVALID_MI09C2_COMMAND_READ');
 const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review'),saved=await load(env,input.refreshId);if(!saved)return null;
 if(saved.head.actorId!==actorId)throw Error('MI09C2_REFRESH_ACTOR_MISMATCH');const keyHash=await sha256(actorId+':'+input.idempotencyKey),entry=saved.head.commits.find(c=>c.keyHash===keyHash);if(!entry)return null;
 return {...projectRevision(saved.head,entry),status:'replayed'};
}

export async function acquireConnectedRefreshCommandLease(env,actor,input={},options={}){
 if(!plain(input)||!exact(input,['refreshId','expectedRevision','idempotencyKey'])||!REFRESH.test(input.refreshId)||!integer(input.expectedRevision,1,40)||!KEY.test(input.idempotencyKey))throw Error('INVALID_MI09C_COMMAND_LEASE');
 const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review'),keyHash=await sha256(actorId+':'+input.idempotencyKey),bucket=archive(env),path=commandLeasePath(input.refreshId),now=instant(options.now??new Date());
 for(let attempt=0;attempt<4;attempt++){
  const previous=await readObject(bucket,path);
  if(previous)await verifyCommandLease(env,previous.value,previous.value.refreshId);
  if(previous?.value.status==='held'){
   const error=Error('MI09C_ACTIVE_LEASE');error.retryAfterSeconds=Math.max(1,Math.ceil((Date.parse(previous.value.leaseUntil)-now.getTime())/1000));throw error;
  }
  const leaseId=crypto.randomUUID(),body={schema:'CHUCK_MI09C2_COMMAND_LEASE/v1',refreshId:input.refreshId,actorId,expectedRevision:input.expectedRevision,keyHash,leaseId,leaseUntil:new Date(now.getTime()+COMMAND_LEASE_MS).toISOString(),status:'held'};
  const saved=await bucket.put(path,canonicalJson({...body,signature:await sign(env,body)}),{onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
  if(saved)return {refreshId:input.refreshId,actorId,keyHash,leaseId};
 }
 const error=Error('MI09C_ACTIVE_LEASE');error.retryAfterSeconds=5;throw error;
}

export async function releaseConnectedRefreshCommandLease(env,actor,lease,options={}){
 if(!plain(lease)||!REFRESH.test(lease.refreshId)||!ACTOR.test(lease.actorId)||!HASH.test(lease.keyHash)||typeof lease.leaseId!=='string')throw Error('INVALID_MI09C_COMMAND_LEASE');
 const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review');if(actorId!==lease.actorId)throw Error('MI09C_REFRESH_ACTOR_MISMATCH');
 const bucket=archive(env),path=commandLeasePath(lease.refreshId),previous=await readObject(bucket,path);if(!previous)return false;
 await verifyCommandLease(env,previous.value,previous.value.refreshId);
 if(previous.value.refreshId!==lease.refreshId||previous.value.leaseId!==lease.leaseId||previous.value.keyHash!==lease.keyHash)return false;
 const {signature,...current}=previous.value,body={...current,leaseUntil:instant(options.now??new Date()).toISOString(),status:'released'};
 const saved=await bucket.put(path,canonicalJson({...body,signature:await sign(env,body)}),{onlyIf:{etagMatches:previous.etag},httpMetadata:{contentType:'application/json'}});
 if(saved)return true;
 const actual=await readObject(bucket,path);if(actual)await verifyCommandLease(env,actual.value,lease.refreshId);
 if(actual?.value.leaseId===lease.leaseId&&actual.value.status==='held')throw Error('MI09C_COMMAND_LEASE_RELEASE_CONFLICT');
 return false;
}

export async function releaseCommittedConnectedRefreshCommandLease(env,actor,input={}){
 if(!plain(input)||!exact(input,['refreshId','idempotencyKey'])||!REFRESH.test(input.refreshId)||!KEY.test(input.idempotencyKey))throw Error('INVALID_MI09C_COMMAND_LEASE');
 const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review'),saved=await load(env,input.refreshId);if(!saved)return false;
 const keyHash=await sha256(actorId+':'+input.idempotencyKey);if(!saved.head.commits.some(entry=>entry.keyHash===keyHash))return false;
 const bucket=archive(env),path=commandLeasePath(input.refreshId),previous=await readObject(bucket,path);if(!previous)return false;
 await verifyCommandLease(env,previous.value,previous.value.refreshId);
 if(previous.value.refreshId!==input.refreshId||previous.value.actorId!==actorId||previous.value.keyHash!==keyHash||previous.value.status!=='held')return false;
 const {signature,...current}=previous.value,body={...current,leaseUntil:instant(new Date()).toISOString(),status:'released'};
 const result=await bucket.put(path,canonicalJson({...body,signature:await sign(env,body)}),{onlyIf:{etagMatches:previous.etag},httpMetadata:{contentType:'application/json'}});
 if(result)return true;
 const actual=await readObject(bucket,path);if(actual)await verifyCommandLease(env,actual.value,input.refreshId);
 return actual?.value.keyHash===keyHash&&actual.value.status==='released';
}

export async function readPreparedConnectedRefreshCommand(env,actor,input){
 const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review'),keyHash=await sha256(actorId+':'+input.idempotencyKey),saved=await readObject(archive(env),commandPath(input.refreshId,actorId,keyHash)+'.prepared');
 if(!saved)return null;const {signature,...body}=saved.value;
 if(body.schema!=='CHUCK_MI09C2_PREPARED/v1'||body.refreshId!==input.refreshId||body.actorId!==actorId||body.expectedRevision!==input.expectedRevision||body.keyHash!==keyHash||!validState(body.state)||!validIso(body.recordedAt)||!constantEqual(signature,await sign(env,body)))integrity();
 return body;
}

export async function prepareConnectedRefreshCommand(env,actor,input,options={}){
 const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review'),keyHash=await sha256(actorId+':'+input.idempotencyKey),path=commandPath(input.refreshId,actorId,keyHash)+'.prepared';
 const existing=await readPreparedConnectedRefreshCommand(env,actor,input);if(existing){if(canonicalJson(existing.state)!==canonicalJson(input.state))throw Error('IDEMPOTENCY_CONFLICT');return existing;}
 const body={schema:'CHUCK_MI09C2_PREPARED/v1',refreshId:input.refreshId,actorId,expectedRevision:input.expectedRevision,keyHash,state:structuredClone(input.state),recordedAt:instant(options.now??new Date()).toISOString()};
 await storeOnce(archive(env),path,{...body,signature:await sign(env,body)},'IMMUTABLE_MI09C2_PREPARATION_CONFLICT');return body;
}

async function commit(env,{refreshId,actorId,meta,state,previous,requestHash,keyHash,now,assertCurrent=async()=>{}}){
 const revision=(previous?.head.revision??0)+1;if(revision>40||!validMeta(meta)||!validState(state)||!validTransition(previous?.head.state??null,state))throw Error('INVALID_MI09C2_REFRESH_STATE');
 const bucket=archive(env),recordedAt=await stableCommand(bucket,refreshId,actorId,keyHash,requestHash,now),event={schema:'CHUCK_MI09C2_REFRESH_EVENT/v1',refreshId,actorId,meta,state,revision,previousHash:previous?.head.revisionHash??null,requestHash,recordedAt},revisionHash=await sha256(event),entry={revision,revisionHash,requestHash,keyHash,phase:state.phase,recordedAt},head={schema:'CHUCK_MI09C2_REFRESH_HEAD/v1',refreshId,actorId,meta,state,revision,revisionHash,createdAt:previous?.head.createdAt??recordedAt,updatedAt:recordedAt,commits:[...(previous?.head.commits??[]),entry]};
 await storeOnce(bucket,historyPath(refreshId,revision,revisionHash),event,'IMMUTABLE_MI09C2_HISTORY_CONFLICT');await assertCurrent();
 const saved=await bucket.put(headPath(refreshId),canonicalJson({...head,signature:await sign(env,head)}),{onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
 if(saved)return project(head);const actual=await load(env,refreshId),prior=actual?.head.commits.find(c=>c.keyHash===keyHash);if(prior){if(prior.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return projectRevision(actual.head,prior);}throw Error('STALE_REVISION');
}

async function load(env,id){
 const obj=await readObject(archive(env),headPath(id));if(!obj)return null;const {signature,...head}=obj.value??{};
 if(!plain(head)||!exact(head,HEAD_KEYS)||head.schema!=='CHUCK_MI09C2_REFRESH_HEAD/v1'||head.refreshId!==id||!ACTOR.test(head.actorId)||!validMeta(head.meta)||!validState(head.state)||!integer(head.revision,1,40)||!HASH.test(head.revisionHash)||!validIso(head.createdAt)||!validIso(head.updatedAt)||!Array.isArray(head.commits)||head.commits.length!==head.revision||!HASH.test(signature)||!constantEqual(signature,await sign(env,head)))integrity();
 let previousHash=null,previousState=null;
 for(let index=0;index<head.commits.length;index++){
  const c=head.commits[index];if(!plain(c)||!exact(c,['revision','revisionHash','requestHash','keyHash','phase','recordedAt'])||c.revision!==index+1||!HASH.test(c.revisionHash)||!HASH.test(c.requestHash)||!HASH.test(c.keyHash)||!PHASES.includes(c.phase)||!validIso(c.recordedAt))integrity();
  const stored=await readObject(archive(env),historyPath(id,c.revision,c.revisionHash)),event=stored?.value;if(!plain(event)||!exact(event,EVENT_KEYS)||event.schema!=='CHUCK_MI09C2_REFRESH_EVENT/v1'||event.refreshId!==id||event.actorId!==head.actorId||event.revision!==c.revision||event.previousHash!==previousHash||event.requestHash!==c.requestHash||event.recordedAt!==c.recordedAt||canonicalJson(event.meta)!==canonicalJson(head.meta)||!validState(event.state)||!validTransition(previousState,event.state)||await sha256(event)!==c.revisionHash||event.state.phase!==c.phase)integrity();
  previousHash=c.revisionHash;previousState=event.state;
 }
 if(previousHash!==head.revisionHash||canonicalJson(previousState)!==canonicalJson(head.state)||new Set(head.commits.map(c=>c.keyHash)).size!==head.commits.length)integrity();return {head,etag:obj.etag};
}

function project(head){const s=head.state;return {ok:true,schema:'CHUCK_MI09C2_REFRESH_STATUS/v1',status:'current',refreshId:head.refreshId,revision:head.revision,revisionHash:head.revisionHash,phase:s.phase,batchId:head.meta.batch.batchId,batchRevision:head.meta.batch.revision,graphJobId:s.graphJobId,graphCheckpoint:s.graphCheckpoint,previousGraphHash:head.meta.previousGraphHash,graphHash:s.graphHash,affectedCases:structuredClone(s.affectedCases),selectedCases:structuredClone(s.selectedCases),caseCursor:s.caseCursor,assessmentJobs:structuredClone(s.assessmentJobs),publicationRefs:structuredClone(s.publicationRefs),processingStatus:s.processingStatus,verificationStatus:s.verificationStatus,reviewStatus:s.reviewStatus,createdAt:head.createdAt,updatedAt:head.updatedAt};}
function projectRevision(head,entry){if(entry.revision===head.revision)return project(head);return {ok:true,schema:'CHUCK_MI09C2_REFRESH_STATUS/v1',status:'replayed',refreshId:head.refreshId,revision:entry.revision,revisionHash:entry.revisionHash,phase:entry.phase,recordedAt:entry.recordedAt};}

function validMeta(m){return plain(m)&&exact(m,META_KEYS)&&canonicalJson(m.scope)===canonicalJson(CONNECTED_SCOPE)&&plain(m.batch)&&exact(m.batch,['batchId','revision','revisionHash'])&&BATCH.test(m.batch.batchId)&&integer(m.batch.revision,1,100)&&HASH.test(m.batch.revisionHash)&&Array.isArray(m.sources)&&m.sources.length>=1&&m.sources.length<=5&&new Set(m.sources.map(s=>s.sourceId)).size===m.sources.length&&m.sources.every(validSource)&&m.sources.every((s,i,a)=>!i||a[i-1].sourceId<s.sourceId)&& (m.previousGraphHash===null||HASH.test(m.previousGraphHash))&&plain(m.rulebook)&&exact(m.rulebook,['version','hash'])&&m.rulebook.version==='workspace-case-rules/v1'&&HASH.test(m.rulebook.hash);}
function validSource(s){return plain(s)&&exact(s,['sourceId','sourceHash','sourceVersion','jobId','workId','jobRevision','executionRevision'])&&SOURCE.test(s.sourceId)&&HASH.test(s.sourceHash)&&integer(s.sourceVersion,1,1_000_000)&&JOB.test(s.jobId)&&HASH.test(s.workId)&&integer(s.jobRevision,1,100)&&integer(s.executionRevision,1,100);}
function validCase(c){return plain(c)&&exact(c,['caseId','revision','revisionHash','profileId','previousAssessmentId','previousAssessmentHash','reasonCodes'])&&CASE.test(c.caseId)&&integer(c.revision,1,51)&&HASH.test(c.revisionHash)&&(c.profileId===null||/^cap_[a-f0-9]{40}$/.test(c.profileId))&&(c.previousAssessmentId===null||ASSESSMENT.test(c.previousAssessmentId))&&(c.previousAssessmentHash===null||HASH.test(c.previousAssessmentHash))&&Array.isArray(c.reasonCodes)&&c.reasonCodes.length>=1&&c.reasonCodes.length<=2&&c.reasonCodes.every(x=>['source_revision_changed','connected_graph_changed'].includes(x));}
function validAssessmentJob(j){return plain(j)&&exact(j,['caseId','jobId','jobRevision','assessmentId','status'])&&CASE.test(j.caseId)&&JOB.test(j.jobId)&&integer(j.jobRevision,1,7)&&ASSESSMENT.test(j.assessmentId)&&['running','published'].includes(j.status);}
function validPublication(p){return plain(p)&&exact(p,['caseId','assessmentId','assessmentHash','verificationStatus','reviewStatus'])&&CASE.test(p.caseId)&&ASSESSMENT.test(p.assessmentId)&&HASH.test(p.assessmentHash)&&p.verificationStatus==='unverified'&&p.reviewStatus==='pending';}
function validState(s){return plain(s)&&exact(s,STATE_KEYS)&&PHASES.includes(s.phase)&&(s.graphJobId===null||GRAPH_JOB.test(s.graphJobId))&&integer(s.graphCheckpoint,0,20)&&(s.graphHash===null||HASH.test(s.graphHash))&&Array.isArray(s.affectedCases)&&s.affectedCases.length<=50&&s.affectedCases.every(validCase)&&new Set(s.affectedCases.map(c=>c.caseId)).size===s.affectedCases.length&&Array.isArray(s.selectedCases)&&s.selectedCases.length<=2&&s.selectedCases.every(validCase)&&s.selectedCases.every(c=>s.affectedCases.some(a=>canonicalJson(a)===canonicalJson(c)))&&integer(s.caseCursor,0,s.selectedCases.length)&&Array.isArray(s.assessmentJobs)&&s.assessmentJobs.length<=s.selectedCases.length&&s.assessmentJobs.every(validAssessmentJob)&&new Set(s.assessmentJobs.map(j=>j.caseId)).size===s.assessmentJobs.length&&Array.isArray(s.publicationRefs)&&s.publicationRefs.length<=s.selectedCases.length&&s.publicationRefs.every(validPublication)&&['review_required','processed'].includes(s.processingStatus)&&s.verificationStatus==='unverified'&&s.reviewStatus==='pending'&&(s.phase==='completed'?s.processingStatus==='processed':s.processingStatus==='review_required');}
function validTransition(before,next){if(before===null)return next.phase==='extraction_committed';if(before.phase==='completed')return false;const a=PHASES.indexOf(before.phase),b=PHASES.indexOf(next.phase),zeroCaseCompletion=before.phase==='case_batch_ready'&&before.affectedCases.length===0&&next.phase==='assessment_committed';if(!(b===a+1||b===a&&REPEAT.has(next.phase)||zeroCaseCompletion))return false;if(next.graphCheckpoint<before.graphCheckpoint||next.caseCursor<before.caseCursor||next.affectedCases.length<before.affectedCases.length||next.selectedCases.length<before.selectedCases.length||next.assessmentJobs.length<before.assessmentJobs.length||next.publicationRefs.length<before.publicationRefs.length)return false;return true;}

async function stableCommand(bucket,id,actorId,keyHash,requestHash,now){const path=commandPath(id,actorId,keyHash),saved=await readObject(bucket,path);if(saved){if(saved.value.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return saved.value.recordedAt;}const recordedAt=instant(now??new Date()).toISOString();await storeOnce(bucket,path,{schema:'CHUCK_MI09C2_COMMAND/v1',requestHash,recordedAt},'IMMUTABLE_MI09C2_COMMAND_CONFLICT');return recordedAt;}
async function sign(env,body){const secret=env?.CHUCK_LYNX_WRITE_TOKEN;if(typeof secret!=='string'||secret.length<32)throw Error('MI09C2_SIGNING_UNAVAILABLE');const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(canonicalJson(body)))),x=>x.toString(16).padStart(2,'0')).join('');}
function constantEqual(a,b){if(typeof a!=='string'||typeof b!=='string')return false;let diff=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return diff===0;}
async function storeOnce(bucket,path,obj,error){const encoded=canonicalJson(obj),stored=await bucket.put(path,encoded,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});if(stored)return;const current=await readObject(bucket,path);if(!current||canonicalJson(current.value)!==encoded)throw Error(error);}
async function readObject(bucket,key){const value=await bucket.get(key);return value?{value:await value.json(),etag:value.etag}:null;}
async function verifyCommandLease(env,value,refreshId){
 const {signature,...body}=value??{};
 if(!plain(body)||!exact(body,['schema','refreshId','actorId','expectedRevision','keyHash','leaseId','leaseUntil','status'])||body.schema!=='CHUCK_MI09C2_COMMAND_LEASE/v1'||body.refreshId!==refreshId||!ACTOR.test(body.actorId)||!integer(body.expectedRevision,1,40)||!HASH.test(body.keyHash)||typeof body.leaseId!=='string'||body.leaseId.length<16||!validIso(body.leaseUntil)||!['held','released'].includes(body.status)||!HASH.test(signature)||!constantEqual(signature,await sign(env,body)))integrity();
}
function archive(env){if(!env?.CHUCK_CB_ARCHIVE?.get||!env?.CHUCK_CB_ARCHIVE?.put)throw Error('WORKSPACE_BUCKET_UNAVAILABLE');return env.CHUCK_CB_ARCHIVE;}
const headPath=id=>ROOT+id+'/head.json',historyPath=(id,n,h)=>ROOT+id+'/history/'+String(n).padStart(6,'0')+'-'+h+'.json',commandPath=(id,a,k)=>ROOT+id+'/commands/'+a+'/'+k+'.json';
const commandLeasePath=()=>ROOT+'scope-command-lease.json';
function integrity(){throw Error('MI09C2_REFRESH_INTEGRITY_FAILURE');}
function instant(x){const d=x instanceof Date?new Date(x.getTime()):new Date(x);if(!Number.isFinite(d.getTime()))throw Error('INVALID_MI09C2_TIME');return d;}
function validIso(x){return typeof x==='string'&&new Date(x).toISOString()===x;}
function plain(x){return x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;}
function exact(x,keys){const a=Object.keys(x).sort(),b=[...keys].sort();return a.length===b.length&&a.every((v,i)=>v===b[i]);}
function integer(v,min,max){return Number.isSafeInteger(v)&&v>=min&&v<=max;}
