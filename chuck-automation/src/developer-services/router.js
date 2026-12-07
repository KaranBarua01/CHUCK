import {respond,channelId,userId,timestamp,failure,own,prefix,allowedKeys,escapeSlack,readBody,parseCursor,assertQuery} from './http.js';
import {authorize} from './authentication.js';
import {slackCall,authorizeChannel} from './messaging/slack.js';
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
    if(sending){
      assertQuery(url,[]);
      const body=await readBody(request);
      if(!allowedKeys(body,['channel','recipient','text','thread_ts','mrkdwn'])||
        (own(body,'channel')===own(body,'recipient'))||
        typeof body.text!=='string'||!body.text.trim()||body.text.length>3000||
        (own(body,'thread_ts')&&(typeof body.thread_ts!=='string'||!timestamp.test(body.thread_ts)))||
        (own(body,'mrkdwn')&&typeof body.mrkdwn!=='boolean'))
        throw failure(400,'invalid_message');
      let target;
      if(own(body,'channel')){
        await authorizeChannel(call,body.channel,grant);
        target=body.channel;
      }else{
        // DMs are outbound only. Do not grant visibility into CHUCK's private DMs.
        if(typeof body.recipient!=='string'||!userId.test(body.recipient)||own(body,'thread_ts'))throw failure(400,'invalid_recipient');
        const {user:u}=await call('users.info',{user:body.recipient});
        if(!u||u.id!==body.recipient||u.deleted||u.is_bot||u.is_app_user||u.is_stranger||u.is_external)throw failure(403,'recipient_not_authorized');
        const opened=await call('conversations.open',{}, {users:body.recipient,return_im:false});
        if(!/^D[A-Z0-9]{8,20}$/.test(opened.channel?.id||''))throw failure(403,'recipient_not_authorized');
        target=opened.channel.id;
      }
      const payload={channel:target,text:prefix(grant.project)+escapeSlack(body.text.trim()),mrkdwn:body.mrkdwn===true,link_names:false,parse:'none',unfurl_links:false,unfurl_media:false};
      if(body.thread_ts)payload.thread_ts=body.thread_ts;
      const result=await call('chat.postMessage',{},payload);
      return respond(200,{ok:true,channel:target,ts:result.ts});
    }
    if(route==='channels'){
      assertQuery(url,['cursor']);
      const cursor=parseCursor(url.searchParams.get('cursor'));
      const data=await call('conversations.list',{types:'public_channel',exclude_archived:true,limit:100,...(cursor?{cursor}:{})});
      const channels=(Array.isArray(data.channels)?data.channels:[]).filter(c=>c.is_channel===true&&c.is_private===false&&!c.is_ext_shared&&!c.is_pending_ext_shared&&!c.is_archived&&channelId.test(c.id||'')).map(c=>({id:c.id,name:c.name,is_member:c.is_member===true}));
      return respond(200,{ok:true,channels,next_cursor:data.response_metadata?.next_cursor||''});
    }
    assertQuery(url,['channel','cursor']);
    const channel=url.searchParams.get('channel');
    const cursor=parseCursor(url.searchParams.get('cursor'));
    await authorizeChannel(call,channel,grant);
    const data=await call('conversations.history',{channel,limit:15,oldest:String(Math.floor(now()/1000)-7*86400),...(cursor?{cursor}:{})});
    const messages=(Array.isArray(data.messages)?data.messages:[]).filter(m=>typeof m?.text==='string'&&typeof m?.ts==='string'&&!m.text.startsWith(prefix(grant.project))).slice(0,15).map(m=>({ts:m.ts,text:m.text.slice(0,4000),...(typeof m.thread_ts==='string'?{thread_ts:m.thread_ts}:{}),...(userId.test(m.user||'')?{user:m.user}:{})}));
    return respond(200,{ok:true,messages,next_cursor:data.response_metadata?.next_cursor||''});
  }catch(e){
    const status=Number.isInteger(e?.status)&&[400,403,429,502].includes(e.status)?e.status:503;
    return respond(status,{ok:false,error:e?.safeError||'bridge_unavailable'},status===429?{'Retry-After':'60'}:{});
  }
}
