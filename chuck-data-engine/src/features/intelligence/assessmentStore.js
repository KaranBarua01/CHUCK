/** MI08 bounded immutable R2 revisions. Only a signed conditional head commits.
 * Reservations survive interrupted writes; exact retries recover their timestamp.
 * A profile has a reserved final revocation command and revision.
 */
import {scopeKey} from './workspaceSourceRights.js';
export const encode=JSON.stringify;
export const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(typeof value==='string'?value:encode(value)))),x=>x.toString(16).padStart(2,'0')).join('');
const HASH=/^[a-f0-9]{64}$/;
export const prefix=(scope,type)=>'workspace/mi08/'+scopeKey(scope).replace(':','/')+'/'+type+'/';
export async function object(bucket,key){const o=await bucket.get(key);if(!o)return null;return {value:await o.json(),etag:o.etag};}
async function key(env){const secret=env.CHUCK_LYNX_WRITE_TOKEN;if(typeof secret!=='string'||secret.length<32)throw Error('ASSESSMENT_SIGNING_UNAVAILABLE');return crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);}
async function sign(env,value){return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',await key(env),new TextEncoder().encode(encode(value)))),x=>x.toString(16).padStart(2,'0')).join('');}
export async function once(bucket,path,value){const stored=await bucket.put(path,encode(value),{onlyIf:{etagDoesNotMatch:'*'}});if(!stored&&encode((await object(bucket,path))?.value)!==encode(value))throw Error('IMMUTABLE_ASSESSMENT_CONFLICT');}
function validId(id){return /^(?:case|cap|job|asm|review)_[a-f0-9]{40}$/.test(id);}
export async function loadRecord(env,scope,type,id){
 if(!validId(id))throw Error('INVALID_RECORD_ID');
 const root=prefix(scope,type),saved=await object(env.CHUCK_CB_ARCHIVE,root+'heads/'+id+'.json');if(!saved)return null;
 const {signature,...head}=saved.value;
 if(head.schema!=='CHUCK_MI08_CURRENT/v1'||head.id!==id||head.type!==type||head.scopeKey!==scopeKey(scope)||!Number.isSafeInteger(head.revision)||head.revision<1||head.revision>41||!HASH.test(head.revisionHash)||!Array.isArray(head.commits)||head.commits.length!==head.revision||new Set(head.commits.map(c=>c.keyHash)).size!==head.commits.length||!HASH.test(signature)||await sign(env,head)!==signature)throw Error('ASSESSMENT_INTEGRITY_FAILURE');
 const c=head.commits.at(-1);if(c.receipt.revisionHash!==head.revisionHash||c.receipt.revision!==head.revision||!HASH.test(c.keyHash)||!HASH.test(c.requestHash))throw Error('ASSESSMENT_INTEGRITY_FAILURE');
 const path=root+'revisions/'+id+'/'+String(head.revision).padStart(6,'0')+'-'+head.revisionHash+'.json',envelope=await object(env.CHUCK_CB_ARCHIVE,path);
 if(!envelope||await hash(envelope.value)!==head.revisionHash||envelope.value.id!==id||envelope.value.revision!==head.revision||envelope.value.type!==type||scopeKey(envelope.value.scope)!==scopeKey(scope))throw Error('ASSESSMENT_INTEGRITY_FAILURE');
 return {head,signature,etag:saved.etag,envelope:envelope.value};
}
export async function unchanged(env,scope,type,saved){const current=await loadRecord(env,scope,type,saved.head.id);if(current?.head.revisionHash!==saved.head.revisionHash)throw Error('STALE_REVISION');}
async function reserve(env,scope,type,id,keyHash,terminal){
 const b=env.CHUCK_CB_ARCHIVE,path=prefix(scope,type)+'capacity.json';
 for(let attempt=0;attempt<8;attempt++){
  const old=await object(b,path),v=old?.value??{schema:'CHUCK_MI08_CAPACITY/v1',ids:[],commands:[],terminalByRecord:{}};
  if(v.schema!=='CHUCK_MI08_CAPACITY/v1'||!Array.isArray(v.ids)||v.ids.length>50||!v.ids.every(validId)||new Set(v.ids).size!==v.ids.length||!Array.isArray(v.commands)||v.commands.length>4050||!v.commands.every(x=>HASH.test(x))||new Set(v.commands).size!==v.commands.length||!v.terminalByRecord||Object.keys(v.terminalByRecord).some(k=>!v.ids.includes(k)||!HASH.test(v.terminalByRecord[k])||!v.commands.includes(v.terminalByRecord[k])))throw Error('INVALID_ASSESSMENT_CAPACITY');
  const cutoff=v.terminalByRecord[id];if(cutoff&&(!terminal||cutoff!==keyHash))throw Error('REVOCATION_RESERVED');
  if(v.ids.includes(id)&&v.commands.includes(keyHash)&&(!terminal||cutoff===keyHash))return;
  if(!v.ids.includes(id)&&v.ids.length>=50||!v.commands.includes(keyHash)&&v.commands.length>=(terminal?4050:4000))throw Error('ASSESSMENT_LIMIT_REACHED');
  const next={...v,ids:v.ids.includes(id)?v.ids:[...v.ids,id],commands:v.commands.includes(keyHash)?v.commands:[...v.commands,keyHash],terminalByRecord:terminal?{...v.terminalByRecord,[id]:keyHash}:v.terminalByRecord};
  if(await b.put(path,encode(next),{onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'}}))return;
 }
 throw Error('ASSESSMENT_CAPACITY_RACE');
}
export async function mutateRecord(env,actor,{scope,type,id,expectedRevision,idempotencyKey,request,terminal=false,prepare,assertCurrent=async()=>{},receiptFields={}}){
 if(typeof idempotencyKey!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{4,119}$/.test(idempotencyKey)||!validId(id)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||expectedRevision>41)throw Error('INVALID_ASSESSMENT_COMMAND');
 const b=env.CHUCK_CB_ARCHIVE,keyHash=await hash(actor.userId+':'+idempotencyKey),requestHash=await hash({actorId:actor.userId,type,id,expectedRevision,request}),path=prefix(scope,type)+'commands/'+actor.userId+'/'+keyHash+'.json';
 const command=await object(b,path);if(command&&command.value.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');
 const old=await loadRecord(env,scope,type,id),prior=old?.head.commits.find(x=>x.keyHash===keyHash);
 if(prior){if(prior.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');await assertCurrent();await unchanged(env,scope,type,old);return prior.receipt;}
 if((old?.head.revision??0)!==expectedRevision)throw Error('STALE_REVISION');
 if(old?.envelope.reviewStatus==='revoked')throw Error('CAPABILITY_REVOKED');
 if(expectedRevision>=(terminal?41:40))throw Error('ASSESSMENT_REVISION_LIMIT_REACHED');
 await reserve(env,scope,type,id,keyHash,terminal);
 if(!command)await once(b,path,{schema:'CHUCK_MI08_COMMAND/v1',requestHash,recordedAt:new Date().toISOString()});
 const prepared=await object(b,path);if(prepared?.value.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');
 const revision=expectedRevision+1,now=prepared.value.recordedAt,body=await prepare(old?.envelope??null,now,revision),envelope={...body,schema:'CHUCK_MI08_REVISION/v1',id,type,scope,revision,recordedAt:now},revisionHash=await hash(envelope);
 const receipt={ok:true,status:'recorded',id,revision,revisionHash,...receiptFields,...(body.phase?{phase:body.phase}:{}),...(body.caseId?{caseId:body.caseId}:{})};
 const head={schema:'CHUCK_MI08_CURRENT/v1',id,type,scopeKey:scopeKey(scope),revision,revisionHash,commits:[...(old?.head.commits??[]),{keyHash,requestHash,receipt}]};
 await once(b,prefix(scope,type)+'revisions/'+id+'/'+String(revision).padStart(6,'0')+'-'+revisionHash+'.json',envelope);
 await assertCurrent();
 if(!terminal){const capacity=await object(b,prefix(scope,type)+'capacity.json');if(capacity.value.terminalByRecord[id])throw Error('REVOCATION_RESERVED');}
 const signed={...head,signature:await sign(env,head)};
 const result=await b.put(prefix(scope,type)+'heads/'+id+'.json',encode(signed),{onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'}});
 if(!result){const actual=await loadRecord(env,scope,type,id),recovered=actual?.head.commits.find(c=>c.keyHash===keyHash&&c.requestHash===requestHash);if(recovered)return recovered.receipt;throw Error('STALE_REVISION');}
 return receipt;
}
export async function listRecords(env,scope,type){const root=prefix(scope,type)+'heads/',page=await env.CHUCK_CB_ARCHIVE.list({prefix:root,limit:51});if(page.truncated||page.objects.length>50)throw Error('ASSESSMENT_LIMIT_REACHED');const records=[];for(const entry of page.objects){if(!entry.key.endsWith('.json'))throw Error('INVALID_ASSESSMENT_HEAD');const id=entry.key.slice(root.length,-5);const saved=await loadRecord(env,scope,type,id);if(saved)records.push(saved);}return records;}
