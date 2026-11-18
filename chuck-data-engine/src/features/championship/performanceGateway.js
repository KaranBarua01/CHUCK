/**
 * Step 07 — private authenticated CHUCK performance endpoint. Read-only.
 * Caller must authenticate the live LYNX OTP cookie BEFORE sending the
 * session's verified identity. This gateway re-resolves it independently.
 */
import {readChampionshipPerformance,PERFORMANCE_SCHEMA} from './performanceRead.js';

const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
 'Referrer-Policy':'no-referrer','Vary':'Cookie'};
const reply=(data,status=200)=>Response.json(data,{status,headers});
function equalToken(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||
    a.length>256||b.length>256)return false;
 let diff=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++)
  diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
 return diff===0;
}
const member=/^[UW][A-Z0-9]{8,16}$/;
export async function serveChampionshipPerformance(request,env){
 if(env?.CHUCK_CHAMPIONSHIP_PERFORMANCE_ENABLED!=='true'||
    env?.CHUCK_CHAMPIONSHIP_DASHBOARD_ENABLED!=='true'||
    env?.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED!=='true'||
    !equalToken(request.headers.get('x-chuck-insights-token'),env?.CHUCK_QBO_INSIGHTS_TOKEN))
  return reply({ok:false,error:'Not found'},404);
 if(request.method!=='POST')return reply({ok:false,error:'Method not allowed'},405);
 let input;
 try{
  const raw=await request.text();
  if(raw.length>440)throw Error('Too large');
  input=JSON.parse(raw);
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid');
  const keys=Object.keys(input);
  if(![3,4].includes(keys.length)||
     keys.some(x=>!['publicId','slackMemberId','month','subjectMemberId'].includes(x))||
     typeof input.publicId!=='string'||
     typeof input.slackMemberId!=='string'||
     typeof input.month!=='string'||
     !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)||
     !/^[A-Za-z0-9_-]{4,128}$/.test(input.publicId)||
     !member.test(input.slackMemberId)||
     (keys.length===4&&!member.test(input.subjectMemberId)))
   throw Error('Invalid request');
 }catch{return reply({ok:false,error:'Invalid request'},400)}
 const data=await readChampionshipPerformance(env,{
  publicId:input.publicId,slackMemberId:input.slackMemberId,
  seasonMonth:input.month,subjectMemberId:input.subjectMemberId??null
 });
 if(!data.ok)return reply({
  ok:false,error:data.status===403?'Verified Performance scope required':
   data.status===400?'Invalid request':'Performance intelligence unavailable'
 },data.status===400?400:data.status===403?403:503);
 if(data.schema!==PERFORMANCE_SCHEMA||data.readOnly!==true)
  return reply({ok:false,error:'Performance intelligence unavailable'},503);
 return reply(data);
}
