/** Step10 private Race Control. No anonymous competitive or employee data. */
import {readChallengeControl,CHALLENGE_SCHEMA} from './challengeModel.js';
import {challengeCommand} from './challengeActions.js';
const reply=(v,status=200)=>Response.json(v,{status,headers:{
 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
 'Referrer-Policy':'no-referrer','Vary':'Cookie'
}});
function tokenMatch(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||
    a.length>256||b.length>256)return false;
 let delta=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++)
  delta|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
 return delta===0;
}
const member=/^[UW][A-Z0-9]{8,16}$/,publicId=/^[A-Za-z0-9_-]{4,128}$/;
const month=/^20\d{2}-(0[1-9]|1[0-2])$/;
const names=new Set(['publicId','slackMemberId','seasonMonth','requestId','action',
 'weekStart','challengeId','opponentId','capPoints','outcome','evidenceRef','reason']);
async function input(request,env,write){
 if(env?.CHUCK_CHAMPIONSHIP_CHALLENGES_ENABLED!=='true'||
    env?.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED!=='true'||
    (write&&env?.CHUCK_CHAMPIONSHIP_CHALLENGE_WRITES_ENABLED!=='true')||
    !tokenMatch(request.headers.get('x-chuck-insights-token'),
      env?.CHUCK_QBO_INSIGHTS_TOKEN))
  return {reply:reply({ok:false,error:'Not found'},404)};
 if(request.method!=='POST')return {reply:reply({ok:false,error:'Method not allowed'},405)};
 try{
  const raw=await request.text();
  if(raw.length>(write?2000:300))throw Error('Body too large');
  const body=JSON.parse(raw);
  if(!body||typeof body!=='object'||Array.isArray(body)||
      !publicId.test(body.publicId)||!member.test(body.slackMemberId)||
      !month.test(body.seasonMonth)||body.seasonMonth<'2026-11')throw Error('Identity/date');
  const keys=Object.keys(body);
  if(write){
   if(keys.length<7||keys.some(k=>!names.has(k))||
      typeof body.requestId!=='string'||typeof body.action!=='string'||
      typeof body.evidenceRef!=='string'||typeof body.reason!=='string')
    throw Error('Invalid action');
  }else if(keys.length!==3||keys.some(k=>!['publicId','slackMemberId','seasonMonth'].includes(k)))
   throw Error('Invalid read');
  return {body};
 }catch{return {reply:reply({ok:false,error:'Invalid request'},400)}}
}
function failure(x){
 const status=x.status===400?400:x.status===403?403:
  x.status===404?404:x.status===409?409:503;
 return reply({ok:false,error:status===403?'Verified Challenge scope required':
  status===404?'Not found':status===400?'Invalid request':
  status===409?'Challenge evidence or state needs review':
  'Race Control unavailable'},status);
}
export async function serveRaceControlRead(request,env){
 const g=await input(request,env,false);if(g.reply)return g.reply;
 const b=g.body;
 const x=await readChallengeControl(env,{publicId:b.publicId,
  slackMemberId:b.slackMemberId,seasonMonth:b.seasonMonth});
 if(!x.ok)return failure(x);
 if(x.schema!==CHALLENGE_SCHEMA||x.readOnly!==true)
  return reply({ok:false,error:'Race Control unavailable'},503);
 return reply(x);
}
export async function serveRaceControlAction(request,env){
 const g=await input(request,env,true);if(g.reply)return g.reply;
 const b=g.body;
 const x=await challengeCommand(env,{...b});
 if(!x.ok)return failure(x);
 const out={ok:true,status:x.status,applied:Boolean(x.applied),action:b.action};
 for(const field of ['challengeId','eventId','winnerId','constructorBonusPoints',
   'outcome','month','capPoints','snapshotSha256']){
  if(x[field]!==undefined)out[field]=x[field];
 }
 if(x.targetRef!==undefined)out.targetRef=x.targetRef;
 return reply(out);
}
