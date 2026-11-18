/** CHUCK Step 08 — private, server-authenticated, read-only Client 360 API. */
import {readClient360,CLIENT360_SCHEMA} from './client360Read.js';

const reply=(data,status=200)=>Response.json(data,{status,headers:{
 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
 'Referrer-Policy':'no-referrer','Vary':'Cookie'
}});
function tokenEqual(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||
    a.length>256||b.length>256)return false;
 let n=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++)
  n|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
 return n===0;
}
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
export async function serveClient360(request,env){
 if(env?.CHUCK_CHAMPIONSHIP_CLIENT360_ENABLED!=='true'||
    env?.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED!=='true'||
    !tokenEqual(request.headers.get('x-chuck-insights-token'),env?.CHUCK_QBO_INSIGHTS_TOKEN))
  return reply({ok:false,error:'Not found'},404);
 if(request.method!=='POST')return reply({ok:false,error:'Method not allowed'},405);
 let payload;
 try{
  const raw=await request.text();
  if(raw.length>460)throw Error('Payload too large');
  payload=JSON.parse(raw);
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('Invalid');
  const keys=Object.keys(payload);
  if(![3,4].includes(keys.length)||
     keys.some(x=>!['publicId','slackMemberId','month','account'].includes(x))||
     typeof payload.publicId!=='string'||
     !/^[A-Za-z0-9_-]{4,128}$/.test(payload.publicId)||
     !MEMBER.test(payload.slackMemberId)||
     typeof payload.month!=='string'||
     !/^\d{4}-(0[1-9]|1[0-2])$/.test(payload.month)||
     (keys.length===4&&(typeof payload.account!=='string'||
       payload.account.trim().length<2||payload.account.length>160)))
   throw Error('Invalid');
 }catch{return reply({ok:false,error:'Invalid request'},400)}
 const data=await readClient360(env,{
  publicId:payload.publicId,slackMemberId:payload.slackMemberId,
  seasonMonth:payload.month,account:payload.account??null
 });
 if(!data.ok){
  const status=data.status===400?400:data.status===403?403:503;
  return reply({ok:false,error:status===403?'Verified client scope required':
    status===400?'Invalid request':'Client 360 source unavailable'},status);
 }
 if(data.schema!==CLIENT360_SCHEMA||data.readOnly!==true)
  return reply({ok:false,error:'Client 360 source unavailable'},503);
 return reply(data);
}
