/**
 * Private LYNX OTP delivery via CHUCK's EXISTING Slack bot.
 *
 * This endpoint authenticates the calling LYNX Worker with a separate
 * 256-bit shared secret. It cannot create a LYNX login/session; only LYNX
 * can issue and verify its own D1-backed one-time challenges.
 * No OTP or Slack response body is ever written to application logs.
 */
import {openSlackDM,postSlackMessage} from '../integrations/slack/client.js';

const HEADERS={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const reply=(status,ok)=>Response.json({ok}, {status,headers:HEADERS});
const equal=(a,b)=>{
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||a.length>512||b.length>512)return false;
 let diff=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++)
  diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
 return diff===0;
};
export async function handleLynxOtpDispatch(request,env,{
 send=async (token,memberId,code)=>{
  const dm=await openSlackDM(token,memberId);
  await postSlackMessage(token,dm,
   '*LYNX sign-in code:* '+code+'\nThis code expires in 5 minutes. Do not share it. If you did not request this code, ignore the message.');
 }
}={}){
 if(request.method!=='POST'||new URL(request.url).pathname!=='/internal/lynx-otp/deliver')
  return reply(404,false);
 if(String(env?.LYNX_OTP_DISPATCH_ENABLED||'')!=='true')
  return reply(404,false);
 if(!equal(request.headers.get('x-lynx-otp-dispatch'),env?.LYNX_OTP_DISPATCH_TOKEN))
  return reply(404,false);
 if(typeof env?.SLACK_BOT_TOKEN!=='string'||env.SLACK_BOT_TOKEN.length<15)
  return reply(503,false);
 let body;
 try{
  if(!(request.headers.get('Content-Type')||'').toLowerCase().startsWith('application/json'))
   return reply(400,false);
  const raw=await request.text();
  if(raw.length>200)return reply(400,false);
  body=JSON.parse(raw);
  if(!body||typeof body!=='object'||Array.isArray(body)||
     Object.keys(body).length!==2||
     !/^[UW][A-Z0-9]{8,16}$/.test(body.slackMemberId||'')||
     !/^[0-9]{8}$/.test(body.otp||''))return reply(400,false);
 }catch{return reply(400,false)}
 try{
  await send(env.SLACK_BOT_TOKEN,body.slackMemberId,body.otp);
  return reply(200,true);
 }catch{
  // No upstream Slack error details or OTPs in HTTP responses/logs.
  return reply(503,false);
 }
}
