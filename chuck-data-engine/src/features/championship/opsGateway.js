/** Step 09 — private CHUCK Operations Control service, no anonymous routes. */
import {readOpsControl,applyOpsControlAction,OPS_CONTROL_SCHEMA} from './opsControl.js';
const headers={'Cache-Control':'private, no-store',
 'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Vary':'Cookie'};
const reply=(x,status=200)=>Response.json(x,{status,headers});
function equalToken(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||
    a.length>256||b.length>256)return false;
 let diff=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++)
  diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
 return diff===0;
}
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const MONTH=/^\d{4}-(0[1-9]|1[0-2])$/;
const ID=/^[A-Za-z0-9_-]{4,128}$/;
async function authorized(request,env,isWrite=false){
 if(env?.CHUCK_CHAMPIONSHIP_OPS_ENABLED!=='true'||
    env?.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED!=='true'||
    (isWrite&&env?.CHUCK_CHAMPIONSHIP_OPS_WRITES_ENABLED!=='true')||
    !equalToken(request.headers.get('x-chuck-insights-token'),
      env?.CHUCK_QBO_INSIGHTS_TOKEN))
  return {response:reply({ok:false,error:'Not found'},404)};
 if(request.method!=='POST')
  return {response:reply({ok:false,error:'Method not allowed'},405)};
 try{
  const raw=await request.text();
  if(raw.length>(isWrite?2800:350))throw Error('Invalid size');
  const data=JSON.parse(raw);
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid');
  if(!ID.test(data.publicId)||!MEMBER.test(data.slackMemberId))
   throw Error('Invalid identity');
  const keys=Object.keys(data);
  if(!isWrite){
   if(keys.length!==3||keys.some(x=>
     !['publicId','slackMemberId','month'].includes(x))||
     !MONTH.test(data.month))throw Error('Invalid month');
  }else{
   const valid=new Set(['publicId','slackMemberId','requestId','stage','caseId',
    'previousEventId','scopeKind','scopeRef','category','priority','observation',
    'evidenceRef','ownerMemberId','dueOn']);
   if(keys.some(x=>!valid.has(x))||keys.length<5||
      typeof data.stage!=='string'||typeof data.requestId!=='string'||
      typeof data.observation!=='string'||typeof data.evidenceRef!=='string')
    throw Error('Invalid action');
  }
  return {data};
 }catch{return {response:reply({ok:false,error:'Invalid request'},400)}}
}
function failure(out){
 const status=out.status===400?400:out.status===403?403:
  out.status===409?409:503;
 return reply({ok:false,error:status===403?'Verified operations scope required':
  status===409?'Action is stale or conflicts with reviewed state':
  status===400?'Invalid request':'Operations Control unavailable'},status);
}
export async function serveOpsControlRead(request,env){
 const gate=await authorized(request,env);
 if(gate.response)return gate.response;
 const x=gate.data;
 const result=await readOpsControl(env,{publicId:x.publicId,
  slackMemberId:x.slackMemberId,month:x.month});
 if(!result.ok)return failure(result);
 if(result.schema!==OPS_CONTROL_SCHEMA||result.readOnly!==true)
  return reply({ok:false,error:'Operations Control unavailable'},503);
 return reply(result);
}
export async function serveOpsControlWrite(request,env){
 const gate=await authorized(request,env,true);
 if(gate.response)return gate.response;
 const {publicId,slackMemberId,...rest}=gate.data;
 const result=await applyOpsControlAction(env,{publicId,slackMemberId,...rest});
 if(!result.ok)return failure(result);
 if(!['ALREADY_APPLIED','DETECTED','REVIEWED','ASSIGNED','ACTIONED','RESOLVED'].includes(result.status)||
    !result.caseId||!result.eventId)
  return reply({ok:false,error:'Action not verified'},503);
 return reply({ok:true,applied:result.applied,status:result.status,
  stage:result.stage,caseId:result.caseId,eventId:result.eventId});
}
