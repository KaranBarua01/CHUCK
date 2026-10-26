/** Exact MI08 private service-binding routes. No source retrieval or mutation
 * is reachable until distinct read/write service capabilities are configured.
 */
import {assessmentFields,assessmentWrites,assessmentOperation,requireAssessmentGrant} from './assessmentWorkspace.js';
import {createRequestArchive} from './sharedGateway.js';
const BASE='/v1/lynx/assessment/';
const json=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
function match(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||a.length>256||b.length>256)return false;let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return d===0;}
async function body(request){if(Number(request.headers.get('content-length')??0)>131072)throw Error('INPUT_TOO_LARGE');const reader=request.body?.getReader();if(!reader)throw Error('INVALID_JSON');const chunks=[];let bytes=0;try{while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>131072){await reader.cancel();throw Error('INPUT_TOO_LARGE');}chunks.push(part.value);}}finally{reader.releaseLock();}const data=new Uint8Array(bytes);let offset=0;for(const part of chunks){data.set(part,offset);offset+=part.byteLength;}try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));}catch{throw Error('INVALID_JSON');}}
export async function serveAssessmentWorkspace(request,env){
 const path=new URL(request.url).pathname,name=path.slice(BASE.length);if(!path.startsWith(BASE)||!Object.hasOwn(assessmentFields,name))return json({ok:false,error:'Not found'},404);
 if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405);
 const write=Object.hasOwn(assessmentWrites,name);
 if(env.CHUCK_ASSESSMENT_ENABLED!=='true'||write&&env.CHUCK_ASSESSMENT_WRITE_ENABLED!=='true'||match(env.CHUCK_LYNX_READ_TOKEN,env.CHUCK_LYNX_WRITE_TOKEN)||!match(request.headers.get(write?'x-chuck-lynx-write-token':'x-chuck-lynx-read-token'),env[write?'CHUCK_LYNX_WRITE_TOKEN':'CHUCK_LYNX_READ_TOKEN']))return json({ok:false,error:'Not found'},404);
 if(request.headers.get('x-mi-policy-version')!=='mi-08/v1')return json({ok:false,error:'Access denied'},403);
 if((request.headers.get('content-type')??'').split(';')[0].trim().toLowerCase()!=='application/json')return json({ok:false,error:'JSON required'},415);
 try{
  const input=await body(request);let grants;try{const raw=request.headers.get('x-mi-assessment-grants');if(!raw||raw.length>4096)throw Error();grants=JSON.parse(raw);}catch{throw Error('INVALID_ACTOR');}
  const actor={userId:request.headers.get('x-mi-actor-subject'),assessmentGrants:grants,policyVersion:'mi-08/v1',roles:['reader'],grants:[]};requireAssessmentGrant(actor,input?.scope,assessmentWrites[name]??'read');
  const archive=createRequestArchive(env.CHUCK_CB_ARCHIVE),result=await assessmentOperation(name,{...env,CHUCK_CB_ARCHIVE:archive.archive},actor,input);
  if(new TextEncoder().encode(JSON.stringify(result)).byteLength>524288)return json({ok:false,status:'capped',error:'Response exceeds bounded work limit'},429);
  return json(result);
 }catch(error){const reason=String(error?.message??'');
  if(/DENIED|INVALID_ACTOR/.test(reason))return json({ok:false,error:'Access denied'},403);
  if(/TOO_LARGE/.test(reason))return json({ok:false,error:'Request too large'},413);
  if(/LIMIT_REACHED|REQUEST_WORK_LIMIT/.test(reason))return json({ok:false,status:'capped',error:'Bounded assessment capacity reached'},429);
  if(/STALE|CONFLICT|RACE|REVOKED|UNAPPROVED|APPROVAL_REQUIRED|INDEPENDENT|JOB_COMPLETE|REVOCATION_RESERVED/.test(reason))return json({ok:false,error:'Stale revision or review prerequisite'},409);
  if(/NOT_FOUND/.test(reason))return json({ok:false,error:'Record not found'},404);
  if(/INVALID_|CONTRACT_INVALID/.test(reason))return json({ok:false,error:'Invalid request'},400);
  return json({ok:false,error:'Assessment unavailable'},503);
 }
}
