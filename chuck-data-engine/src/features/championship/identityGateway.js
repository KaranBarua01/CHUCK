/** Read-only CHUCK identity context for an authenticated LYNX OTP gateway.
 * This endpoint is DISABLED by default and accepts only a private service
 * token, never browser credentials/roles. The caller must have already
 * validated the live OTP cookie and must pass server-derived identities.
 */
import {resolveChampionshipPrincipal} from './identityAccess.js';

const response=(value,status=200)=>Response.json(value,{status,headers:{
  'Cache-Control':'private, no-store',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer'
}});
function constantToken(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||
    a.length>256||b.length>256)return false;
 let diff=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++)
  diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
 return diff===0;
}
export async function serveChampionshipIdentityContext(request,env){
 if(env?.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED!=='true'||
   !constantToken(request.headers.get('x-chuck-insights-token'),
     env?.CHUCK_QBO_INSIGHTS_TOKEN))
  return response({ok:false,error:'Not found'},404);
 if(request.method!=='POST')return response({ok:false,error:'Method not allowed'},405);
 let data;
 try{
  const raw=await request.text();
  if(raw.length>512)throw Error('Invalid size');
  data=JSON.parse(raw);
  if(!data||typeof data!=='object'||Array.isArray(data)||
     Object.keys(data).length!==2||
     !Object.hasOwn(data,'publicId')||!Object.hasOwn(data,'slackMemberId')||
     typeof data.publicId!=='string'||typeof data.slackMemberId!=='string')
   throw Error('Invalid identity');
 }catch{return response({ok:false,error:'Invalid request'},400);}
 const principal=await resolveChampionshipPrincipal(env?.CHUCK_DATA_DB,data);
 if(!principal.ok)return response({ok:false,error:'Identity unavailable'},403);
 // Only own identity metadata. No QBO, client, SAGI or other employee records.
 return response({ok:true,readOnly:true,
  memberId:principal.memberId,role:principal.role,
  team:principal.team,adminRole:principal.adminRole});
}
