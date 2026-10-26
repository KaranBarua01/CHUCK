/** MI-07 manual evidence. No network fetcher or database/index writes.
 * Only a CAS head publishes immutable revisions. Signed commits authenticate
 * every historical envelope; preparations cannot appear in reads.
 */
import {validateExternalSource} from '../../../../shared/workspace-contract/v1/index.mjs';
import {scopeKey,requireGrant} from './workspaceSourceRights.js';

const HASH=/^[a-f0-9]{64}$/,ID=/^src_[a-f0-9]{40}$/,USER=/^U_[a-f0-9]{32}$/;
const MAX_SOURCES=50,MAX_REVISIONS=50,MAX_PREPARATIONS=5100;
const decisions=['approved','rejected','rights_revoked','temporarily_inaccessible','content_changed','removed'];
const terminal=s=>['rights_revoked','removed'].includes(s);
const json=x=>JSON.stringify(x),enc=new TextEncoder();
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k))&&keys.every(k=>Object.hasOwn(x,k));
const allowed=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
const sha=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const root=scope=>'workspace/mi07/'+scopeKey(scope).replace(':','/')+'/sources/';
const headKey=(scope,id)=>root(scope)+'heads/'+id+'.json';
const revisionKey=(scope,id,revision,hash)=>root(scope)+'revisions/'+id+'/'+String(revision).padStart(6,'0')+'-'+hash+'.json';
const receiptKey=(scope,actor,keyHash)=>root(scope)+'receipts/'+actor.userId+'/'+keyHash+'.json';
function bucket(env){const b=env?.CHUCK_CB_ARCHIVE;if(!b?.get||!b?.put||!b?.list)throw Error('SOURCE_BUCKET_UNAVAILABLE');return b;}
function text(v,max,min=0){if(typeof v!=='string'||v.length<min||v.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v))throw Error('INVALID_SOURCE_TEXT');return v;}
function key(v){if(typeof v!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{4,119}$/.test(v))throw Error('INVALID_IDEMPOTENCY_KEY');return v;}
function revision(v,min=1){if(!Number.isSafeInteger(v)||v<min||v>MAX_REVISIONS)throw Error('INVALID_REVISION');return v;}
function timestamp(v,nullable=false){if(nullable&&v===null)return v;if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)!==v.slice(0,10))throw Error('INVALID_SOURCE_TIMESTAMP');return v;}
function hosts(env){let value;try{value=JSON.parse(env?.MI_EXTERNAL_PUBLISHERS_JSON);}catch{throw Error('PUBLISHER_POLICY_UNAVAILABLE');}
 if(!Array.isArray(value)||!value.length||value.length>50||new Set(value).size!==value.length||value.some(h=>typeof h!=='string'||h.length>253||h!==h.toLowerCase()||!/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(h)||h.endsWith('.local')||h.endsWith('.internal')))throw Error('INVALID_PUBLISHER_POLICY');return value;
}
function safeUrl(v,allow){text(v,2048,12);let u;try{u=new URL(v);}catch{throw Error('INVALID_SOURCE_URL');}
 if(u.protocol!=='https:'||u.username||u.password||u.port||!allow.includes(u.hostname)||/[\s\\]/.test(v)||u.hash)throw Error('SOURCE_URL_DENIED');
 // Canonical origin lineage does not split on tracking parameters.
 for(const k of [...u.searchParams.keys()])if(/^utm_|^(?:fbclid|gclid)$/i.test(k))u.searchParams.delete(k);
 u.searchParams.sort();return u.href;
}
function draftInput(env,draft){
 if(!exact(draft,['url','publisher','publishedAt','collectedAt','eventAt','originUrl','syndicatedFrom','reuseStatus','rightsNote','retention','excerpt','observations']))throw Error('INVALID_SOURCE_DRAFT');
 const allow=hosts(env),url=safeUrl(draft.url,allow),originUrl=safeUrl(draft.originUrl,allow),syndicatedFrom=draft.syndicatedFrom===null?null:safeUrl(draft.syndicatedFrom,allow);
 text(draft.publisher,250,2);text(draft.rightsNote,1500);text(draft.excerpt,12000);
 timestamp(draft.publishedAt,true);timestamp(draft.collectedAt);timestamp(draft.eventAt,true);
 if(Date.parse(draft.collectedAt)>Date.now()+300000||(draft.publishedAt&&Date.parse(draft.publishedAt)>Date.parse(draft.collectedAt)))throw Error('INVALID_SOURCE_TIMESTAMP');
 if(!['permitted','unknown','restricted','prohibited'].includes(draft.reuseStatus)||!['excerpt','metadata_only'].includes(draft.retention)||!Array.isArray(draft.observations)||draft.observations.length>50)throw Error('INVALID_SOURCE_RIGHTS');
 if((draft.reuseStatus!=='permitted'||draft.retention==='metadata_only')&&(draft.retention!=='metadata_only'||draft.excerpt!==''||draft.observations.length))throw Error('SOURCE_RIGHTS_DENIED');
 if(draft.retention==='excerpt'&&!draft.excerpt.length)throw Error('INVALID_SOURCE_EXCERPT');
 for(const o of draft.observations){
  if(!exact(o,['observationId','claim','assertionKind','modality','polarity','startOffset','endOffset'])||typeof o.observationId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{2,154}$/.test(o.observationId)||!['reported','inferred','negated','hypothetical'].includes(o.assertionKind)||!['confirmed','proposed','conditional','unknown'].includes(o.modality)||!['positive','negative','neutral','unknown'].includes(o.polarity)||!Number.isSafeInteger(o.startOffset)||!Number.isSafeInteger(o.endOffset)||o.startOffset<0||o.endOffset<=o.startOffset||o.endOffset>draft.excerpt.length)throw Error('INVALID_EVIDENCE_SPAN');
  text(o.claim,2500,1);
 }
 if(new Set(draft.observations.map(o=>o.observationId)).size!==draft.observations.length||enc.encode(json(draft)).length>20000)throw Error('INVALID_SOURCE_DRAFT');
 return {url,publisher:draft.publisher,publishedAt:draft.publishedAt,collectedAt:draft.collectedAt,eventAt:draft.eventAt,originUrl,syndicatedFrom,reuseStatus:draft.reuseStatus,rightsNote:draft.rightsNote,retention:draft.retention,excerpt:draft.excerpt,observations:draft.observations.map(o=>({observationId:o.observationId,claim:o.claim,assertionKind:o.assertionKind,modality:o.modality,polarity:o.polarity,startOffset:o.startOffset,endOffset:o.endOffset}))};
}
async function signingKey(env){const secret=env?.CHUCK_LYNX_WRITE_TOKEN;if(typeof secret!=='string'||secret.length<32)throw Error('SOURCE_SIGNING_UNAVAILABLE');return crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);}
async function signature(env,value){return hex(await crypto.subtle.sign('HMAC',await signingKey(env),enc.encode(json(value))));}
async function validSignature(env,value,sig){if(!HASH.test(sig))return false;const bytes=new Uint8Array(sig.match(/../g).map(x=>parseInt(x,16)));return crypto.subtle.verify('HMAC',await signingKey(env),bytes,enc.encode(json(value)));}
async function obj(b,k){const saved=await b.get(k);if(!saved)return null;try{return {value:await saved.json(),etag:saved.etag};}catch{throw Error('SOURCE_INTEGRITY_FAILURE');}}
async function once(b,k,v){const result=await b.put(k,json(v),{onlyIf:{etagDoesNotMatch:'*'}});if(!result){const saved=await obj(b,k);if(json(saved?.value)!==json(v))throw Error('IMMUTABLE_SOURCE_CONFLICT');}}
function canRead(actor,scope,manifest,source){
 requireGrant(actor,scope,'read');
 if(source.reviewStatus==='approved')return true;
 return manifest.submitterId===actor.userId||actor.grants.some(g=>g.scopeKey===scopeKey(scope)&&g.permissions.includes('source.review'));
}
const noncurrent=(id,status)=>({ok:true,status,sourceId:id});
async function readHead(b,scope,id){
 const saved=await obj(b,headKey(scope,id));if(!saved)return null;
 const p=saved.value;
 if(!exact(p,['schema','scope','sourceId','revision','revisionHash','commits'])||p.schema!=='CHUCK_EXTERNAL_CURRENT/mi-07/v1'||scopeKey(p.scope)!==scopeKey(scope)||p.sourceId!==id||!ID.test(id)||!HASH.test(p.revisionHash)||!Array.isArray(p.commits)||p.commits.length!==revision(p.revision)||p.commits.some(c=>!exact(c,['keyHash','requestHash','receipt'])||!HASH.test(c.keyHash)||!HASH.test(c.requestHash))||new Set(p.commits.map(c=>c.keyHash)).size!==p.commits.length)throw Error('INVALID_SOURCE_HEAD');
 return saved;
}
function fromEnvelope(e){const s=e.source,m=e.manifest;return {url:s.url,publisher:s.publisher,publishedAt:s.publishedAt,collectedAt:s.collectedAt,eventAt:m.eventAt,originUrl:s.lineage.originUrl,syndicatedFrom:s.lineage.syndicatedFrom,reuseStatus:s.rights.reuseStatus,rightsNote:s.rights.note,retention:m.retention,excerpt:e.excerpt,observations:s.observations.map(o=>({observationId:o.observationId,claim:o.claim,assertionKind:o.assertionKind,modality:o.modality,polarity:o.polarity,startOffset:o.evidenceRefs[0].startOffset,endOffset:o.evidenceRefs[0].endOffset}))};}
async function load(env,b,scope,p){
 const envelopes=[];
 for(let i=0;i<p.revision;i++){
  const c=p.commits[i],r=c.receipt;
  if(!r||r.ok!==true||r.status!=='recorded'||r.sourceId!==p.sourceId||r.revision!==i+1||!HASH.test(r.revisionHash)||!HASH.test(r.sourceHash)||!HASH.test(r.signature))throw Error('SOURCE_RECEIPT_INTEGRITY_FAILURE');
  const {signature:sig,...payload}=r;
  if(!await validSignature(env,{...payload,keyHash:c.keyHash,requestHash:c.requestHash,scopeKey:scopeKey(scope)},sig))throw Error('SOURCE_RECEIPT_INTEGRITY_FAILURE');
  const saved=await obj(b,revisionKey(scope,p.sourceId,i+1,r.revisionHash)),e=saved?.value;
  if(!e||!exact(e,['source','manifest','excerpt'])||await sha(json(e))!==r.revisionHash)throw Error('SOURCE_INTEGRITY_FAILURE');
  const s=e.source,m=e.manifest;
  if(!validateExternalSource(s).ok||s.sourceId!==p.sourceId||s.revision!==i+1||s.sourceHash!==r.sourceHash||s.reviewStatus!==r.reviewStatus||scopeKey(s.scope)!==scopeKey(scope)||
   !exact(m,['schema','scope','sourceId','revision','submitterId','originGroupId','retention','availability','eventAt','review','history','recordedAt'])||m.schema!=='CHUCK_EXTERNAL_MANIFEST/mi-07/v1'||scopeKey(m.scope)!==scopeKey(scope)||m.sourceId!==s.sourceId||m.revision!==s.revision||!USER.test(m.submitterId)||!/^origin_[a-f0-9]{40}$/.test(m.originGroupId)||!['current',...decisions.filter(x=>!['approved','rejected'].includes(x))].includes(m.availability)||m.recordedAt!==r.recordedAt||!exact(m.review,['decision','actorId','reason','recordedAt'])||!['submitted',...decisions].includes(m.review.decision)||!USER.test(m.review.actorId)||m.review.recordedAt!==m.recordedAt||!Array.isArray(m.history)||json(m.history)!==json(p.commits.slice(0,i).map(x=>({revision:x.receipt.revision,revisionHash:x.receipt.revisionHash}))))throw Error('SOURCE_CONTRACT_INTEGRITY_FAILURE');
  timestamp(m.recordedAt);text(m.review.reason,1500);const draft=draftInput(env,fromEnvelope(e));
  if(await sha(json(draft))!==s.sourceHash||m.originGroupId!=='origin_'+(await sha(draft.syndicatedFrom??draft.originUrl)).slice(0,40)||s.lineage.retrievedVia!=='manual'||s.observations.some(o=>o.verificationStatus!=='unverified'||o.caseRefs.length||o.evidenceRefs.length!==1||o.evidenceRefs[0].unitId!=='excerpt'||o.evidenceRefs[0].unitVersion!==s.revision||o.evidenceRefs[0].evidenceId!=='span_'+o.observationId))throw Error('SOURCE_LINEAGE_INTEGRITY_FAILURE');
  if(m.review.decision==='submitted'?m.submitterId!==m.review.actorId:!i||m.submitterId!==envelopes[i-1].manifest.submitterId)throw Error('SOURCE_HISTORY_INTEGRITY_FAILURE');
  envelopes.push(e);
 }
 if(p.commits.at(-1).receipt.revisionHash!==p.revisionHash)throw Error('SOURCE_HEAD_INTEGRITY_FAILURE');
 return envelopes;
}
async function unchanged(b,scope,p){const latest=await readHead(b,scope,p.sourceId);if(latest?.value.revisionHash!==p.revisionHash)throw Error('STALE_REVISION');}
function validCapacity(v){
 if(!exact(v,['schema','sourceIds','preparations','terminalBySource'])||v.schema!=='CHUCK_EXTERNAL_CAPACITY/mi-07/v1'||!Array.isArray(v.sourceIds)||v.sourceIds.length>MAX_SOURCES||v.sourceIds.some(x=>!ID.test(x))||new Set(v.sourceIds).size!==v.sourceIds.length||!Array.isArray(v.preparations)||v.preparations.length>MAX_PREPARATIONS||v.preparations.some(x=>!HASH.test(x))||new Set(v.preparations).size!==v.preparations.length||!allowed(v.terminalBySource,v.sourceIds)||Object.keys(v.terminalBySource).length>MAX_SOURCES)return false;
 return Object.entries(v.terminalBySource).every(([id,keyHash])=>ID.test(id)&&v.sourceIds.includes(id)&&HASH.test(keyHash)&&v.preparations.includes(keyHash));
}
async function assertNoTerminalReservation(b,scope,id){
 const saved=await obj(b,root(scope)+'capacity.json');
 if(!saved||!validCapacity(saved.value))throw Error('INVALID_SOURCE_CAPACITY');
 if(saved.value.terminalBySource[id]!==undefined)throw Error('TERMINAL_RESERVATION_CONFLICT');
}
async function reserve(b,scope,id,keyHash,create,rightsCutoff=false){
 const capacityKey=root(scope)+'capacity.json';
 for(let n=0;n<8;n++){
  const old=await obj(b,capacityKey),v=old?.value??{schema:'CHUCK_EXTERNAL_CAPACITY/mi-07/v1',sourceIds:[],preparations:[],terminalBySource:{}};
  if(!validCapacity(v))throw Error('INVALID_SOURCE_CAPACITY');
  const terminalKey=v.terminalBySource[id];
  // One emergency preparation per source, not per arbitrary idempotency key.
  // A failed cutoff keeps its original key for safe exact retry/reconciliation.
  if(terminalKey!==undefined&&(!rightsCutoff||terminalKey!==keyHash))throw Error('TERMINAL_RESERVATION_CONFLICT');
  if(v.sourceIds.includes(id)&&v.preparations.includes(keyHash)&&(!rightsCutoff||terminalKey===keyHash))return;
  if(!v.sourceIds.includes(id)&&(!create||v.sourceIds.length>=MAX_SOURCES))throw Error('SOURCE_LIMIT_REACHED');
  // Contributors cannot consume the final 50 rights-revocation slots.
  if(!v.preparations.includes(keyHash)&&v.preparations.length>=(rightsCutoff?MAX_PREPARATIONS:MAX_PREPARATIONS-MAX_SOURCES))throw Error('SOURCE_COMMAND_LIMIT_REACHED');
  const next={...v,sourceIds:v.sourceIds.includes(id)?v.sourceIds:[...v.sourceIds,id],preparations:v.preparations.includes(keyHash)?v.preparations:[...v.preparations,keyHash],terminalBySource:rightsCutoff?{...v.terminalBySource,[id]:keyHash}:v.terminalBySource};
  if(await b.put(capacityKey,json(next),{onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'}}))return;
 }
 throw Error('SOURCE_CAPACITY_RACE');
}
async function reservation(b,path,requestHash){
 let old=await obj(b,path);
 if(!old){await b.put(path,json({schema:'CHUCK_EXTERNAL_RECEIPT/mi-07/v1',status:'pending',requestHash,recordedAt:new Date().toISOString()}),{onlyIf:{etagDoesNotMatch:'*'}});old=await obj(b,path);}
 if(!old||old.value.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');
 timestamp(old.value.recordedAt);return old;
}
async function finish(b,path,requestHash,receipt){
 const old=await obj(b,path);if(!old||old.value.requestHash!==requestHash)throw Error('SOURCE_RECEIPT_INTEGRITY_FAILURE');
 if(old.value.status==='completed'){if(json(old.value.receipt)!==json(receipt))throw Error('SOURCE_RECEIPT_INTEGRITY_FAILURE');return receipt;}
 const result=await b.put(path,json({...old.value,status:'completed',receipt}),{onlyIf:{etagMatches:old.etag}});
 if(!result){const next=await obj(b,path);if(next?.value.status!=='completed'||json(next.value.receipt)!==json(receipt))throw Error('SOURCE_RECEIPT_RACE');}
 return receipt;
}
async function mutate(env,actor,input,op){
 if(!allowed(input,op==='submit'?['scope','idempotencyKey','consent','expectedRevision','sourceId','draft']:['scope','sourceId','expectedRevision','idempotencyKey','decision','reason']))throw Error('INVALID_SOURCE_REQUEST');
 requireGrant(actor,input.scope,'read');requireGrant(actor,input.scope,op==='submit'?'source.submit':(['rights_revoked','removed'].includes(input.decision)?'source.revoke':'source.review'));
 key(input.idempotencyKey);revision(input.expectedRevision,op==='submit'?0:1);await signingKey(env);
 let draft=null;
 if(op==='submit'){if(input.consent!==true)throw Error('SOURCE_CONSENT_REQUIRED');draft=draftInput(env,input.draft);if((input.expectedRevision===0)!==(input.sourceId===undefined))throw Error('INVALID_SOURCE_REVISION');}
 else if(!decisions.includes(input.decision)||typeof input.reason!=='string'||!input.reason.trim())throw Error('INVALID_SOURCE_REVIEW');
 if(op==='review')text(input.reason,1500,3);
 const keyHash=await sha(actor.userId+':'+input.idempotencyKey),id=input.sourceId??'src_'+keyHash.slice(0,40);
 if(!ID.test(id))throw Error('INVALID_SOURCE_ID');
 const requestHash=await sha(json({op,actorId:actor.userId,scope:input.scope,sourceId:id,expectedRevision:input.expectedRevision,...(op==='submit'?{draft}:{decision:input.decision,reason:input.reason})}));
 const b=bucket(env),path=receiptKey(input.scope,actor,keyHash),oldReceipt=await obj(b,path);
 if(oldReceipt&&oldReceipt.value.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');
 const current=await readHead(b,input.scope,id),history=current?await load(env,b,input.scope,current.value):[],last=history.at(-1);
 // A separately granted revoker may publish a metadata-only terminal cutoff
 // even when pending source bodies are visible only to their submitter/reviewer.
 // This path still requires explicit read + source.revoke above, and returns
 // only a signed command receipt, never the internally validated source body.
 if(last&&!canRead(actor,input.scope,last.manifest,last.source)&&!(op==='review'&&terminal(input.decision)))throw Error('SOURCE_PERMISSION_DENIED');
 const prior=current?.value.commits.find(c=>c.keyHash===keyHash);
 if(prior){if(prior.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');if(terminal(last.manifest.availability)&&prior.receipt.revision!==current.value.revision)throw Error('SOURCE_UNAVAILABLE');await unchanged(b,input.scope,current.value);await reservation(b,path,requestHash);return finish(b,path,requestHash,prior.receipt);}
 if(current?.value.revision!==input.expectedRevision&&!(input.expectedRevision===0&&!current))throw Error(current?'STALE_REVISION':'SOURCE_NOT_FOUND');
 const rightsCutoff=op==='review'&&terminal(input.decision);
 // Revision 50 is reserved for an irreversible rights cutoff.
 if(current?.value.revision>=(rightsCutoff?MAX_REVISIONS:MAX_REVISIONS-1))throw Error('SOURCE_REVISION_LIMIT_REACHED');
 if(last&&terminal(last.manifest.availability))throw Error('SOURCE_UNAVAILABLE');
 if(op==='review'&&input.decision==='approved'){
  if(last.manifest.availability!=='current'||['restricted','prohibited'].includes(last.source.rights.reuseStatus))throw Error('SOURCE_UNAVAILABLE');
  if(last.manifest.submitterId===actor.userId)throw Error('INDEPENDENT_REVIEWER_REQUIRED');
 }
 await reserve(b,input.scope,id,keyHash,!current,rightsCutoff);const prepared=await reservation(b,path,requestHash),now=prepared.value.recordedAt,nextRevision=(current?.value.revision??0)+1;
 draft??=fromEnvelope(last);
 const sourceHash=await sha(json(draft)),contentRef={domain:'external',recordId:id,revision:nextRevision,contentHash:sourceHash};
 const reviewStatus=op==='submit'?'pending':(['approved','rejected'].includes(input.decision)?input.decision:'pending');
 const source={schema:'CHUCK_EXTERNAL_SOURCE/v1',sourceId:id,revision:nextRevision,sourceHash,scope:input.scope,url:draft.url,publisher:draft.publisher,publishedAt:draft.publishedAt,collectedAt:draft.collectedAt,lineage:{originUrl:draft.originUrl,retrievedVia:'manual',syndicatedFrom:draft.syndicatedFrom},contentRef,rights:{reuseStatus:draft.reuseStatus,note:draft.rightsNote},reviewStatus,observations:draft.observations.map(o=>({observationId:o.observationId,caseRefs:[],claim:o.claim,assertionKind:o.assertionKind,modality:o.modality,polarity:o.polarity,verificationStatus:'unverified',evidenceRefs:[{recordRef:contentRef,unitId:'excerpt',unitVersion:nextRevision,evidenceId:'span_'+o.observationId,startOffset:o.startOffset,endOffset:o.endOffset}]}))};
 if(!validateExternalSource(source).ok)throw Error('SOURCE_CONTRACT_INVALID');
 const manifest={schema:'CHUCK_EXTERNAL_MANIFEST/mi-07/v1',scope:input.scope,sourceId:id,revision:nextRevision,submitterId:op==='submit'?actor.userId:last.manifest.submitterId,originGroupId:'origin_'+(await sha(draft.syndicatedFrom??draft.originUrl)).slice(0,40),retention:draft.retention,availability:op==='submit'||['approved','rejected'].includes(input.decision)?'current':input.decision,eventAt:draft.eventAt,review:{decision:op==='submit'?'submitted':input.decision,actorId:actor.userId,reason:op==='submit'?'Explicit manual submission':input.reason,recordedAt:now},history:(current?.value.commits??[]).map(c=>({revision:c.receipt.revision,revisionHash:c.receipt.revisionHash})),recordedAt:now};
 const envelope={source,manifest,excerpt:draft.excerpt},revisionHash=await sha(json(envelope));
 const receipt={ok:true,status:'recorded',sourceId:id,revision:nextRevision,revisionHash,sourceHash,reviewStatus,recordedAt:now};
 receipt.signature=await signature(env,{...receipt,keyHash,requestHash,scopeKey:scopeKey(input.scope)});
 const next={schema:'CHUCK_EXTERNAL_CURRENT/mi-07/v1',scope:input.scope,sourceId:id,revision:nextRevision,revisionHash,commits:[...(current?.value.commits??[]),{keyHash,requestHash,receipt}]};
 await once(b,revisionKey(input.scope,id,nextRevision,revisionHash),envelope);
 if(!rightsCutoff)await assertNoTerminalReservation(b,input.scope,id);
 const published=await b.put(headKey(input.scope,id),json(next),{onlyIf:current?{etagMatches:current.etag}:{etagDoesNotMatch:'*'}});
 if(!published){const latest=await readHead(b,input.scope,id);if(latest)await load(env,b,input.scope,latest.value);const recovered=latest?.value.commits.find(c=>c.keyHash===keyHash&&c.requestHash===requestHash);if(!recovered)throw Error('STALE_REVISION');return finish(b,path,requestHash,recovered.receipt);}
 return finish(b,path,requestHash,receipt);
}
export const submitExternalEvidence=(env,actor,input={})=>mutate(env,actor,input,'submit');
export const reviewExternalEvidence=(env,actor,input={})=>mutate(env,actor,input,'review');
async function projection(env,actor,input){
 requireGrant(actor,input.scope,'read');if(!ID.test(input.sourceId))throw Error('INVALID_SOURCE_ID');
 const b=bucket(env),p=await readHead(b,input.scope,input.sourceId);if(!p)return {result:noncurrent(input.sourceId,'not_found')};
 const history=await load(env,b,input.scope,p.value),e=history.at(-1);
 if(!canRead(actor,input.scope,e.manifest,e.source))return {result:noncurrent(input.sourceId,'not_found')};
 await unchanged(b,input.scope,p.value);
 if(e.manifest.availability!=='current')return {result:noncurrent(input.sourceId,e.manifest.availability)};
 return {b,p,history,result:{ok:true,status:'current',sourceId:input.sourceId,revision:p.value.revision,revisionHash:p.value.revisionHash,...e}};
}
export async function readExternalEvidence(env,actor,input={}){
 if(!exact(input,['scope','sourceId']))throw Error('INVALID_SOURCE_READ');return (await projection(env,actor,input)).result;
}
async function policyHash(actor){return sha(json(actor.grants.map(g=>({scopeKey:g.scopeKey,permissions:[...g.permissions].sort()})).sort((a,b)=>a.scopeKey.localeCompare(b.scopeKey))));}
async function cursorContext(actor,scope,kind,filters,snapshotHash){return {kind,scopeKey:scopeKey(scope),actorId:actor.userId,policyHash:await policyHash(actor),filterHash:await sha(json(filters)),snapshotHash};}
async function cursorOffset(env,cursor,context){
 if(cursor===undefined)return 0;
 try{
  if(typeof cursor!=='string'||cursor.length>4096)throw Error();
  const c=JSON.parse(atob(cursor)),{signature:sig,...payload}=c;
  if(!exact(c,['kind','scopeKey','actorId','policyHash','filterHash','snapshotHash','offset','issuedAt','signature'])||!await validSignature(env,payload,sig)||!Number.isSafeInteger(c.offset)||c.offset<0||c.offset>MAX_SOURCES||!Number.isSafeInteger(c.issuedAt)||c.issuedAt>Date.now()+5000||Date.now()-c.issuedAt>900000)throw Error();
  for(const field of ['kind','scopeKey','actorId','policyHash','filterHash'])if(c[field]!==context[field])throw Error();
  if(c.snapshotHash!==context.snapshotHash)throw Error('STALE_SOURCE_CURSOR');
  return c.offset;
 }catch(e){if(e?.message==='STALE_SOURCE_CURSOR')throw e;throw Error('INVALID_SOURCE_CURSOR');}
}
async function nextCursor(env,context,offset){const payload={...context,offset,issuedAt:Date.now()};return btoa(json({...payload,signature:await signature(env,payload)}));}
async function sourceSnapshot(b,scope){
 const prefix=root(scope)+'heads/',page=await b.list({prefix,limit:MAX_SOURCES+1});if(page.truncated||page.objects.length>MAX_SOURCES)throw Error('SOURCE_LIMIT_REACHED');
 const heads=[];
 for(const entry of page.objects){const id=entry.key.slice(prefix.length,-5);if(!ID.test(id)||entry.key!==headKey(scope,id))throw Error('INVALID_SOURCE_HEAD');const p=await readHead(b,scope,id);if(!p)throw Error('STALE_REVISION');heads.push({sourceId:id,revisionHash:p.value.revisionHash});}
 return {heads,hash:await sha(json(heads))};
}
export async function externalEvidenceHistory(env,actor,input={}){
 if(!allowed(input,['scope','sourceId','cursor','pageSize']))throw Error('INVALID_SOURCE_HISTORY');
 const size=input.pageSize??5;if(!Number.isSafeInteger(size)||size<1||size>10)throw Error('INVALID_SOURCE_PAGE');
 const read=await projection(env,actor,{scope:input.scope,sourceId:input.sourceId});if(read.result.status!=='current')return read.result;
 const context=await cursorContext(actor,input.scope,'history',{sourceId:input.sourceId,pageSize:size},read.p.value.revisionHash),offset=await cursorOffset(env,input.cursor,context);
 const items=[];let position=offset,bytes=0;
 for(;position<read.history.length&&items.length<size;position++){
  const e=read.history[position];if(!canRead(actor,input.scope,e.manifest,e.source))continue;
  const item={revision:position+1,revisionHash:read.p.value.commits[position].receipt.revisionHash,...e},count=enc.encode(json(item)).length;
  if(bytes+count>180000&&items.length)break;
  items.push(item);bytes+=count;
 }
 await unchanged(read.b,input.scope,read.p.value);
 const cursor=position<read.history.length?await nextCursor(env,context,position):null;
 return {ok:true,status:'current',sourceId:input.sourceId,items,hasMore:cursor!==null,nextCursor:cursor,coverage:'bounded_r2',indexStatus:'INDEX_UNAVAILABLE'};
}
export async function listExternalEvidence(env,actor,input={}){
 if(!allowed(input,['scope','cursor','pageSize','reviewStatus']))throw Error('INVALID_SOURCE_LIST');requireGrant(actor,input.scope,'read');
 const size=input.pageSize??25;if(!Number.isSafeInteger(size)||size<1||size>25)throw Error('INVALID_SOURCE_PAGE');
 if(input.reviewStatus!==undefined){if(!['pending','approved','rejected'].includes(input.reviewStatus))throw Error('INVALID_SOURCE_FILTER');if(input.reviewStatus!=='approved')requireGrant(actor,input.scope,'source.review');}
 const b=bucket(env),snapshot=await sourceSnapshot(b,input.scope),context=await cursorContext(actor,input.scope,'list',{pageSize:size,reviewStatus:input.reviewStatus??null},snapshot.hash),offset=await cursorOffset(env,input.cursor,context);
 const items=[];let position=offset;
 for(;position<snapshot.heads.length&&items.length<size;position++){
  const id=snapshot.heads[position].sourceId;
  const r=(await projection(env,actor,{scope:input.scope,sourceId:id})).result;if(r.status==='not_found')continue;
  if(r.status!=='current'){if(input.reviewStatus===undefined)items.push(r);continue;}
  if(input.reviewStatus!==undefined&&r.source.reviewStatus!==input.reviewStatus)continue;
  const s=r.source,m=r.manifest;items.push({sourceId:id,revision:r.revision,revisionHash:r.revisionHash,publisher:s.publisher,url:s.url,reviewStatus:s.reviewStatus,availability:m.availability,originGroupId:m.originGroupId,collectedAt:s.collectedAt,publishedAt:s.publishedAt,retention:m.retention});
 }
 if((await sourceSnapshot(b,input.scope)).hash!==snapshot.hash)throw Error('STALE_REVISION');
 const cursor=position<snapshot.heads.length?await nextCursor(env,context,position):null;
 return {ok:true,status:'current',items,hasMore:cursor!==null,nextCursor:cursor,coverage:'bounded_r2',indexStatus:'INDEX_UNAVAILABLE'};
}
export async function resolveExternalDependency(env,actor,ref){
 if(!exact(ref,['scope','sourceId','revision','contentHash'])||!HASH.test(ref.contentHash))throw Error('INVALID_SOURCE_DEPENDENCY');
 const read=await readExternalEvidence(env,actor,{scope:ref.scope,sourceId:ref.sourceId});
 if(read.status!=='current'||read.source.reviewStatus!=='approved')throw Error('SOURCE_UNAPPROVED_OR_UNAVAILABLE');
 if(read.revision!==ref.revision||read.source.sourceHash!==ref.contentHash)throw Error('STALE_SOURCE_DEPENDENCY');
 // Internal consumers recheck this after resolving every dependency and just
 // before publishing a derived projection or CAS. Never serialize the closure.
 const scope={...ref.scope},sourceId=read.sourceId,pinnedRevision=read.revision,pinnedHash=read.revisionHash;
 const assertCurrent=async()=>{
  requireGrant(actor,scope,'read');
  const latest=await readHead(bucket(env),scope,sourceId);
  if(!latest||latest.value.revision!==pinnedRevision||latest.value.revisionHash!==pinnedHash)throw Error('STALE_SOURCE_DEPENDENCY');
 };
 return {...read,assertCurrent};
}
