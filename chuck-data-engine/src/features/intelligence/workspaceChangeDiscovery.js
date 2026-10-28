/** Step 9C-1: source-only bounded discovery, no admission or processing side effects. */
import {canonicalJson,sha256} from './workspaceJobManifest.js';
import {requireGrant} from './workspaceSourceRights.js';
import {readWorkspaceQuotaPreview} from './workspaceCheckpoints.js';
import {previewWorkspaceManualRefresh} from './workspaceManualRefresh.js';
import {INTELLIGENCE_PROCESSOR_DESCRIPTOR} from './processedIntelligence.js';
import {intelDb} from './store.js';

export const SCOPE=Object.freeze({visibility:'client_private',clientId:'bremer'});
export const POLICY_REVISION='mi-03-v1';
const SOURCE=/^cb_[a-f0-9]{40}$/,HASH=/^[a-f0-9]{64}$/;
const PIN_KEYS=['sourceId','sourceHash','sourceVersion'];
const RECEIPT_KEYS=['schema','actorId','scopeKey','discoveryRevision','candidates','parserExtractorVersion','processorRulebookVersion','permissionPolicyRevision','quotaUtcDay','quotaRevision','quotaPolicyVersion','quotaRemaining','issuedAt','expiresAt','signature'];
const MAX_SCAN=12;

export function requireSelectiveGate(env){
 if(env?.MI09C_SELECTIVE_BATCH_ENABLED!=='true')throw Error('MI09C_BATCH_DISABLED');
 if(String(env?.CHUCK_INTEL_ENABLED??'').toLowerCase()==='true'||String(env?.CHUCK_CB_EVIDENCE_ENABLED??'').toLowerCase()==='true')throw Error('MI09C_COLLECTION_MUST_BE_DISABLED');
}
export async function discoverSelectiveSources(env,actor,input={},options={}){
 if(!plain(input)||!exact(input,['expectedDiscoveryRevision','limit','cursor'])||
   !(input.expectedDiscoveryRevision===null||HASH.test(input.expectedDiscoveryRevision))||
   !(input.cursor===null||typeof input.cursor==='string'&&/^[A-Za-z0-9_-]{40,4096}$/.test(input.cursor))||
   !integer(input.limit,1,5))throw Error('INVALID_MI09C_DISCOVERY');
 const actorId=requireGrant(actor,SCOPE,'source.review');requireSelectiveGate(env);
 const now=instant(options.now??new Date());
 const quota=await readWorkspaceQuotaPreview(env,actor,{scope:SCOPE,operation:'extract',permissionPolicyRevision:POLICY_REVISION},{now});
 const discoveryRevision=await sha256({schema:'CHUCK_MI09C_DISCOVERY_SNAPSHOT/v1',scopeKey:'client_private:bremer',utcDay:quota.utcDay,
  quotaRevision:quota.revision,policyVersion:quota.policyVersion,policyRevision:POLICY_REVISION,
  parserVersion:INTELLIGENCE_PROCESSOR_DESCRIPTOR.parserExtractorVersion,processorVersion:INTELLIGENCE_PROCESSOR_DESCRIPTOR.rulebookVersion});
 let after='';
 if(input.cursor!==null){
  const cursor=await decryptCursor(env,input.cursor);
  if(cursor.actorId!==actorId)throw Error('MI09C_CURSOR_ACTOR_MISMATCH');
  if(cursor.discoveryRevision!==discoveryRevision||input.expectedDiscoveryRevision!==discoveryRevision||cursor.limit!==input.limit)throw Error('STALE_REVISION');
  if(now.getTime()>Date.parse(cursor.expiresAt))throw Error('MI09C_CURSOR_EXPIRED');
  after=cursor.after;
 }else if(input.expectedDiscoveryRevision!==null&&input.expectedDiscoveryRevision!==discoveryRevision)throw Error('STALE_REVISION');
 const rows=options.listRows?await options.listRows(after,MAX_SCAN+1,env):await listRows(after,MAX_SCAN+1,env);
 if(!Array.isArray(rows)||rows.length>MAX_SCAN+1)throw Error('MI09C_DISCOVERY_INTEGRITY_FAILURE');
 const sorted=[...rows].sort((a,b)=>String(a?.id??'').localeCompare(String(b?.id??'')));
 let scanned=0,last=after;const seen=new Set(),candidates=[];
 for(const row of sorted.slice(0,MAX_SCAN)){
  if(!plain(row)||!SOURCE.test(String(row.id))||row.id<=last||seen.has(row.id))throw Error('MI09C_DISCOVERY_INTEGRITY_FAILURE');
  seen.add(row.id);scanned++;last=row.id;
  if(row.client_id!=='bremer'||row.completeness!=='complete'||row.channel_id!=='C0BMTE5G97D'||!HASH.test(row.thread_hash)||!integer(row.source_version,1,1_000_000))continue;
  const pin={meetingId:row.id,expectedSourceHash:row.thread_hash,sourceVersion:row.source_version};
  let preview;
  try{preview=await previewWorkspaceManualRefresh(env,actor,pin,options);}catch(error){
   if(/MI09B_SOURCE_NOT_CURRENT|CB_INTELLIGENCE_SOURCE_CHANGED_DURING_PROCESSING/.test(String(error?.message??'')))continue;
   throw error;
  }
  if(preview.source?.meetingId!==pin.meetingId||preview.source.sourceHash!==pin.expectedSourceHash||preview.source.sourceVersion!==pin.sourceVersion||typeof preview.wouldReuseOutput!=='boolean')throw Error('MI09C_DISCOVERY_INTEGRITY_FAILURE');
  if(!preview.wouldReuseOutput)candidates.push({sourceId:row.id,sourceHash:row.thread_hash,sourceVersion:row.source_version});
  if(candidates.length===input.limit)break;
 }
 const issuedAt=now.toISOString(),expiresAt=new Date(now.getTime()+600_000).toISOString();
 const body={schema:'CHUCK_MI09C_BATCH_PREVIEW_RECEIPT/v1',actorId,scopeKey:'client_private:bremer',discoveryRevision,candidates,
  parserExtractorVersion:INTELLIGENCE_PROCESSOR_DESCRIPTOR.parserExtractorVersion,
  processorRulebookVersion:INTELLIGENCE_PROCESSOR_DESCRIPTOR.rulebookVersion,permissionPolicyRevision:POLICY_REVISION,
  quotaUtcDay:quota.utcDay,quotaRevision:quota.revision,quotaPolicyVersion:quota.policyVersion,quotaRemaining:quota.remaining,issuedAt,expiresAt};
 const receipt={...body,signature:await sign(env,body)};
 const hasMore=(rows.length>scanned||scanned===MAX_SCAN&&rows.length>MAX_SCAN);
 const nextCursor=hasMore&&last!==after?await encryptCursor(env,{schema:'CHUCK_MI09C_CURSOR/v1',after:last,actorId,limit:input.limit,discoveryRevision,expiresAt}):null;
 return {ok:true,schema:'CHUCK_MI09C_DISCOVERY_PREVIEW/v1',status:'ready',candidates,candidateCount:candidates.length,scanned,
  discoveryRevision,nextCursor,quota:{utcDay:quota.utcDay,revision:quota.revision,policyVersion:quota.policyVersion,used:quota.used,limit:quota.limit,remaining:quota.remaining},receipt};
}
export async function verifyBatchPreview(env,actor,receipt,selected,{now=new Date()}={}){
 const actorId=requireGrant(actor,SCOPE,'source.review');requireSelectiveGate(env);
 if(!plain(receipt)||!exact(receipt,RECEIPT_KEYS))throw Error('INVALID_MI09C_PREVIEW');
 const {signature,...body}=receipt;
 if(body.schema!=='CHUCK_MI09C_BATCH_PREVIEW_RECEIPT/v1'||!/^U_[a-f0-9]{32}$/.test(String(body.actorId))||
   body.scopeKey!=='client_private:bremer'||!HASH.test(body.discoveryRevision)||!Array.isArray(body.candidates)||body.candidates.length>5||
   !body.candidates.every(validPin)||body.parserExtractorVersion!==INTELLIGENCE_PROCESSOR_DESCRIPTOR.parserExtractorVersion||
   body.processorRulebookVersion!==INTELLIGENCE_PROCESSOR_DESCRIPTOR.rulebookVersion||body.permissionPolicyRevision!==POLICY_REVISION||
   !/^\d{4}-\d{2}-\d{2}$/.test(String(body.quotaUtcDay))||!integer(body.quotaRevision,0,100_000)||
   !/^[a-z][a-z0-9._-]{2,63}$/.test(String(body.quotaPolicyVersion))||!integer(body.quotaRemaining,0,25)||
   !validIso(body.issuedAt)||!validIso(body.expiresAt)||Date.parse(body.expiresAt)-Date.parse(body.issuedAt)!==600_000||
   !HASH.test(signature)||!equal(signature,await sign(env,body)))throw Error('INVALID_MI09C_PREVIEW');
 if(body.actorId!==actorId)throw Error('MI09C_PREVIEW_ACTOR_MISMATCH');
 const check=instant(now);
 if(check.getTime()>Date.parse(body.expiresAt))throw Error('MI09C_PREVIEW_EXPIRED');
 if(check.toISOString().slice(0,10)!==body.quotaUtcDay)throw Error('MI09C_PREVIEW_UTC_DAY_STALE');
 if(!Array.isArray(selected)||selected.length<1||selected.length>5||selected.length>body.quotaRemaining||!selected.every(validPin))throw Error('INVALID_MI09C_SELECTION');
 let prior=-1;
 for(const pin of selected){
  const idx=body.candidates.findIndex(x=>canonicalJson(x)===canonicalJson(pin));
  if(idx<=prior)throw Error('INVALID_MI09C_SELECTION');prior=idx;
 }
 return structuredClone(body);
}
async function listRows(after,limit,env){
 const results=await intelDb(env).prepare("SELECT id,thread_hash,source_version,client_id,channel_id,completeness FROM intel_cb_meetings WHERE client_id='bremer' AND id>? ORDER BY id LIMIT ?").bind(after,limit).all();
 return results?.results??[];
}
function validPin(pin){return plain(pin)&&exact(pin,PIN_KEYS)&&SOURCE.test(pin.sourceId)&&HASH.test(pin.sourceHash)&&integer(pin.sourceVersion,1,1_000_000);}
async function key(env,purpose,algo){
 const secret=env?.CHUCK_LYNX_WRITE_TOKEN;if(typeof secret!=='string'||secret.length<32)throw Error('MI09_SIGNING_UNAVAILABLE');
 const data=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('CHUCK_MI09C1:'+purpose+'\n'+secret));
 return crypto.subtle.importKey('raw',data,algo==='AES-GCM'?{name:'AES-GCM'}:{name:'HMAC',hash:'SHA-256'},false,algo==='AES-GCM'?['encrypt','decrypt']:['sign']);
}
async function sign(env,body){
 const bytes=await crypto.subtle.sign('HMAC',await key(env,'preview','HMAC'),new TextEncoder().encode(canonicalJson(body)));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
function bytesToB64(bytes){let out='';for(const c of bytes)out+=String.fromCharCode(c);return btoa(out).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function b64ToBytes(s){if(!/^[A-Za-z0-9_-]{40,4096}$/.test(s))throw Error('INVALID_MI09C_CURSOR');const str=atob(s.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((s.length+3)%4));return Uint8Array.from(str,c=>c.charCodeAt(0));}
async function encryptCursor(env,body){const iv=crypto.getRandomValues(new Uint8Array(12)),cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await key(env,'cursor','AES-GCM'),new TextEncoder().encode(canonicalJson(body))));const full=new Uint8Array(iv.length+cipher.length);full.set(iv);full.set(cipher,iv.length);return bytesToB64(full);}
async function decryptCursor(env,token){try{
 const bytes=b64ToBytes(token);if(bytes.length<40||bytes.length>3200)throw Error('BAD');
 const plainBytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await key(env,'cursor','AES-GCM'),bytes.slice(12));
 const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plainBytes));
 if(!plain(value)||!exact(value,['schema','after','actorId','limit','discoveryRevision','expiresAt'])||
   value.schema!=='CHUCK_MI09C_CURSOR/v1'||!SOURCE.test(value.after)||!/^U_[a-f0-9]{32}$/.test(value.actorId)||
   !integer(value.limit,1,5)||!HASH.test(value.discoveryRevision)||!validIso(value.expiresAt))throw Error('BAD');
 return value;
 }catch{throw Error('INVALID_MI09C_CURSOR');}}
function equal(a,b){if(typeof a!=='string'||typeof b!=='string')return false;let diff=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
function instant(value){const t=value instanceof Date?new Date(value.getTime()):new Date(value);if(!Number.isFinite(t.getTime()))throw Error('INVALID_MI09_TIME');return t;}
function validIso(s){return typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;}
function plain(x){return x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;}
function exact(x,keys){const a=Object.keys(x).sort(),b=[...keys].sort();return a.length===b.length&&a.every((v,i)=>v===b[i]);}
function integer(v,min,max){return Number.isSafeInteger(v)&&v>=min&&v<=max;}
