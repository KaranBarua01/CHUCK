/**
 * CHUCK Step 05 — private, aggregate-only target release health.
 * No target editing, individual target reads, identity IDs, client or QBO data.
 */
import {championshipTargetHealth} from './targetProgress.js';

const reply=(body,status=200)=>Response.json(body,{status,headers:{
 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
 'Referrer-Policy':'no-referrer'
}});
function same(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||
    a.length>256||b.length>256)return false;
 let diff=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++)
  diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
 return diff===0;
}
export async function serveChampionshipTargetHealth(request,env){
 if(env?.CHUCK_CHAMPIONSHIP_TARGET_HEALTH_ENABLED!=='true'||
    !same(request.headers.get('x-chuck-insights-token'),env?.CHUCK_QBO_INSIGHTS_TOKEN))
  return reply({ok:false,error:'Not found'},404);
 if(request.method!=='POST')return reply({ok:false,error:'Method not allowed'},405);
 let body;
 try{
  const raw=await request.text();
  if(raw.length>96)throw Error('Body too long');
  body=JSON.parse(raw);
  if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).length!==1||typeof body.seasonMonth!=='string'||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.seasonMonth))
   throw Error('Invalid input');
 }catch{return reply({ok:false,error:'Invalid request'},400)}
 const result=await championshipTargetHealth(env,{seasonMonth:body.seasonMonth});
 return result.ok?reply(result):reply({ok:false,error:'Target health unavailable'},503);
}
