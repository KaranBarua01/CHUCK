/** MI07 exact routes; service credentials carry only explicit server-verified grants. */
import {createWorkspaceCaseService} from './workspaceCases.js';
import {scopeKey,requireGrant} from './workspaceSourceRights.js';
import {submitExternalEvidence,reviewExternalEvidence,listExternalEvidence,readExternalEvidence,externalEvidenceHistory,resolveExternalDependency} from './externalEvidence.js';
const BASE='/v1/lynx/shared/';
const fields={sources:['scope','cursor','pageSize','reviewStatus'],source:['scope','sourceId'],'source-history':['scope','sourceId','cursor','pageSize'],
 'source-submit':['scope','idempotencyKey','consent','expectedRevision','sourceId','draft'],'source-review':['scope','sourceId','expectedRevision','idempotencyKey','decision','reason'],
 cases:['scope','cursor'],case:['scope','caseId'],'case-events':['scope','caseId','offset'],
 'case-create':['scope','question','hypothesis','market','application','idempotencyKey','sourceRefs','assessmentId','expectedReportHash'],
 'event-record':['scope','caseId','expectedRevision','category','code','reason','occurredAt','idempotencyKey'],
 'review-record':['scope','caseId','expectedRevision','status','reason','idempotencyKey'],'workspace-search':['scope']};
const writes={'source-submit':'source.submit','source-review':'source.review','case-create':'case.write','event-record':'case.write','review-record':'case.review'};
const sources={sources:listExternalEvidence,source:readExternalEvidence,'source-history':externalEvidenceHistory,'source-submit':submitExternalEvidence,'source-review':reviewExternalEvidence};
const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
// Request-local only. Mutable heads/receipts/capacity are ALWAYS fetched afresh.
// The ceiling bounds work; it does not guarantee an account-wide spending cap.
export function createRequestArchive(bucket,maxOperations=400){
 if(!bucket?.get||!bucket?.head||!bucket?.put||!bucket?.list)throw Error('SOURCE_BUCKET_UNAVAILABLE');
 if(!Number.isSafeInteger(maxOperations)||maxOperations<1||maxOperations>400)throw Error('INVALID_WORK_LIMIT');
 const stats={operations:0,cacheHits:0},cache=new Map();
 const charge=()=>{if(stats.operations>=maxOperations)throw Error('REQUEST_WORK_LIMIT');stats.operations++;};
 const archive={
  async get(key,options){
   const immutable=typeof key==='string'&&/\/(?:revisions|events)\//.test(key)&&/[a-f0-9]{64}\.json$/.test(key)&&options===undefined;
   if(immutable&&cache.has(key)){stats.cacheHits++;const item=cache.get(key);return {etag:item.etag,json:async()=>JSON.parse(item.text),text:async()=>item.text};}
   charge();const value=await bucket.get(key,options);
   if(!value||!immutable)return value;
   const item={etag:value.etag,text:await value.text()};cache.set(key,item);
   return {etag:item.etag,json:async()=>JSON.parse(item.text),text:async()=>item.text};
  },
  async head(...args){charge();return bucket.head(...args);},
  async put(...args){charge();return bucket.put(...args);},
  async list(...args){charge();return bucket.list(...args);},
 };
 return {archive,stats};
}
function match(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||a.length>256||b.length>256)return false;let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return d===0;}
async function bounded(request){
 if(Number(request.headers.get('content-length')||0)>65536)throw Error('INPUT_TOO_LARGE');
 const reader=request.body?.getReader();if(!reader)throw Error('INVALID_JSON');const parts=[];let size=0;
 try{while(true){const x=await reader.read();if(x.done)break;size+=x.value.byteLength;if(size>65536){await reader.cancel();throw Error('INPUT_TOO_LARGE');}parts.push(x.value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let i=0;for(const part of parts){bytes.set(part,i);i+=part.byteLength;}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw Error('INVALID_JSON');}
}
export async function serveSharedWorkspace(request,env){
 const path=new URL(request.url).pathname,name=path.slice(BASE.length);
 if(!path.startsWith(BASE)||!Object.hasOwn(fields,name))return json({ok:false,error:'Not found'},404);
 const write=Object.hasOwn(writes,name);
 if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405);
 if(match(env.CHUCK_LYNX_READ_TOKEN,env.CHUCK_LYNX_WRITE_TOKEN)||(write?
  env.CHUCK_SHARED_WRITE_ENABLED!=='true'||!match(request.headers.get('x-chuck-lynx-write-token'),env.CHUCK_LYNX_WRITE_TOKEN):
  env.CHUCK_SHARED_READ_ENABLED!=='true'||!match(request.headers.get('x-chuck-lynx-read-token'),env.CHUCK_LYNX_READ_TOKEN)))return json({ok:false,error:'Not found'},404);
 if(request.headers.get('x-mi-policy-version')!=='mi-07/v1')return json({ok:false,error:'Access denied'},403);
 if((request.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='application/json')return json({ok:false,error:'JSON required'},415);
 try{
  const input=await bounded(request);
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!fields[name].includes(k)))throw Error('INVALID_REQUEST');
  scopeKey(input.scope);
  let grants;try{const value=request.headers.get('x-mi-grants');if(!value||value.length>2048)throw Error();grants=JSON.parse(value);}catch{throw Error('INVALID_ACTOR');}
  const actor={userId:request.headers.get('x-mi-actor-subject'),grants,roles:[]};
  const operation=name==='source-review'&&['rights_revoked','removed'].includes(input.decision)?'source.revoke':writes[name]??'read';
  requireGrant(actor,input.scope,operation);
  env={...env,CHUCK_CB_ARCHIVE:createRequestArchive(env.CHUCK_CB_ARCHIVE).archive};
  const permissions=grants.find(g=>g.scopeKey===scopeKey(input.scope)).permissions;
  actor.roles=[...(permissions.includes('read')?['reader']:[]),...(permissions.includes('case.write')?['writer']:[]),...(permissions.includes('case.review')?['reviewer']:[])];
  if(name==='workspace-search')return json({ok:true,status:'INDEX_UNAVAILABLE',coverage:'bounded_r2'});
  if(Object.hasOwn(sources,name))return json(await sources[name](env,actor,input));
  const service=createWorkspaceCaseService({scope:input.scope,authorize:(a,p)=>requireGrant(a,input.scope,p),resolveSource:resolveExternalDependency});
  const methods={'case-create':'createCase',case:'readCase',cases:'listCases','case-events':'listCaseEvents','event-record':'appendCaseEvent','review-record':'recordCaseReview'};
  const {scope,...body}=input;
  return json(await service[methods[name]](env,actor,body));
 }catch(error){
  const message=String(error?.message||'');
  if(/REQUEST_WORK_LIMIT/.test(message))return json({ok:false,status:'capped',error:'Bounded work limit reached; request a smaller page'},429);
  if(/DENIED|INVALID_ACTOR/.test(message))return json({ok:false,error:'Access denied'},403);
  if(/TOO_LARGE/.test(message))return json({ok:false,error:'Request too large'},413);
  if(/STALE|CONFLICT|RACE|SOURCE_UNAPPROVED|SOURCE_UNAVAILABLE/.test(message))return json({ok:false,error:'Stale or conflicting revision'},409);
  if(/LIMIT_REACHED/.test(message))return json({ok:false,error:'Pilot capacity reached'},429);
  if(/NOT_FOUND/.test(message))return json({ok:false,error:'Record not found'},404);
  if(/INVALID_|CONTRACT_INVALID/.test(message))return json({ok:false,error:'Invalid request'},400);
  return json({ok:false,error:'Shared library unavailable'},503);
 }
}
