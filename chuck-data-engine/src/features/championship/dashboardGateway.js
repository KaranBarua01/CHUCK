/**
 * Private server-to-server Championship dashboard reader.
 * LYNX's OTP gateway validates session BEFORE passing trusted IDs; CHUCK
 * re-resolves the organization identity from D1 and enforces row scopes.
 * No public/anonymous reads and absolutely no mutation methods.
 */
import {readChampionshipDashboard,DASHBOARD_SCHEMA} from './dashboardRead.js';

const reply=(data,status=200)=>Response.json(data,{status,headers:{
 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
 'Referrer-Policy':'no-referrer','Vary':'Cookie'
}});
function equalToken(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||
    a.length>256||b.length>256)return false;
 let diff=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++)
  diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
 return diff===0;
}
export async function serveChampionshipDashboard(request,env){
 if(env?.CHUCK_CHAMPIONSHIP_DASHBOARD_ENABLED!=='true'||
    env?.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED!=='true'||
    !equalToken(request.headers.get('x-chuck-insights-token'),
      env?.CHUCK_QBO_INSIGHTS_TOKEN))
  return reply({ok:false,error:'Not found'},404);
 if(request.method!=='POST')
  return reply({ok:false,error:'Method not allowed'},405);
 let body;
 try{
  const raw=await request.text();
  if(raw.length>440)throw Error('Too large');
  body=JSON.parse(raw);
  if(!body||typeof body!=='object'||Array.isArray(body))
   throw Error('Object required');
  const keys=Object.keys(body);
  if(![3,5].includes(keys.length)||
     keys.some(k=>!['publicId','slackMemberId','month','targetKind','targetMemberId'].includes(k))||
     typeof body.publicId!=='string'||typeof body.slackMemberId!=='string'||
     typeof body.month!=='string'||
     !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.month)||
     (keys.length===5&&
      (!['SDR','ATL'].includes(body.targetKind)||
       typeof body.targetMemberId!=='string'))||
     (keys.length===3&&keys.some(k=>k.startsWith('target'))))
   throw Error('Invalid');
 }catch{return reply({ok:false,error:'Invalid request'},400)}
 const result=await readChampionshipDashboard(env,{
  publicId:body.publicId,slackMemberId:body.slackMemberId,
  seasonMonth:body.month,
  targetKind:body.targetKind??null,targetMemberId:body.targetMemberId??null
 });
 if(!result.ok){
  const status=result.status===400?400:result.status===403?403:503;
  return reply({ok:false,error:status===403?
   'Verified Championship access required':
   status===400?'Invalid request':'Championship dashboard unavailable'},status);
 }
 if(result.schema!==DASHBOARD_SCHEMA||result.readOnly!==true)
  return reply({ok:false,error:'Championship dashboard unavailable'},503);
 return reply(result);
}
