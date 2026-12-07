import {respond} from './http.js';
import {authorize} from './authentication.js';
import {slackCall} from './messaging/slack.js';
import {sendMessage} from './messaging/send.js';
import {readMessages} from './messaging/receive.js';
export {tokenHash} from './authentication.js';
export const DEV_MESSAGING_PREFIX='/internal/developer-messaging/v1/';
export async function handleDeveloperMessaging(request,env,{fetcher=fetch,now=Date.now}={}){
  const url=new URL(request.url);
  if(!url.pathname.startsWith(DEV_MESSAGING_PREFIX))return respond(404,{ok:false});
  const route=url.pathname.slice(DEV_MESSAGING_PREFIX.length);
  if(!['messages','channels'].includes(route))return respond(404,{ok:false});
  const grant=await authorize(request,env);
  if(!grant)return respond(404,{ok:false});
  const sending=route==='messages'&&request.method==='POST';
  const reading=request.method==='GET';
  if(!sending&&!reading)return respond(405,{ok:false},{Allow:route==='channels'?'GET':'GET, POST'});
  if((sending&&grant.send!==true)||(reading&&grant.read!==true))return respond(403,{ok:false,error:'grant_denied'});
  if(!env?.CHUCK_DEVELOPER_MSG_RATE_LIMIT||typeof env?.SLACK_BOT_TOKEN!=='string'||env.SLACK_BOT_TOKEN.length<15)
    return respond(503,{ok:false,error:'bridge_unavailable'});
  const call=(method,params,body)=>slackCall(fetcher,env.SLACK_BOT_TOKEN,method,params,body);
  try{
    const rate=await env.CHUCK_DEVELOPER_MSG_RATE_LIMIT.limit({key:grant.project+':'+(sending?'send':'read')});
    if(!rate.success)return respond(429,{ok:false,error:'rate_limited'},{'Retry-After':'60'});
    return await (sending?sendMessage(request,url,call,grant):readMessages(url,route,call,grant,now));
  }catch(e){
    const status=Number.isInteger(e?.status)&&[400,403,429,502].includes(e.status)?e.status:503;
    return respond(status,{ok:false,error:e?.safeError||'bridge_unavailable'},status===429?{'Retry-After':'60'}:{});
  }
}
