/**
 * CHUCK developer messaging: project-scoped credentials, dynamic Slack destinations.
 * All upstream calls are fixed Slack methods. Never expose the bot token.
 * Separate send/read grants; private channels require the project owner's membership.
 * No Slack Connect, group-DM reads, admin methods, file downloads, or production D1.
 */
export const DEV_MESSAGING_PREFIX='/internal/developer-messaging/v1/';
const HEADERS={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const respond=(status,body,headers={})=>Response.json(body,{status,headers:{...HEADERS,...headers}});
const channelId=/^[CG][A-Z0-9]{8,20}$/;
const userId=/^[UW][A-Z0-9]{8,20}$/;
const timestamp=/^[0-9]{10,12}\.[0-9]{6}$/;
const projectName=/^[a-z0-9][a-z0-9-]{0,63}$/;
const hexHash=/^[a-f0-9]{64}$/;
const tokenPattern=/^[a-f0-9]{64}$/;
const cursorPattern=/^[A-Za-z0-9_+\-/=]{1,1024}$/;
const failure=(status,error)=>Object.assign(new Error(error),{status,safeError:error});
const own=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
const prefix=p=>'[CHUCK DEV: '+p+'] ';
const validObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const allowedKeys=(o,keys)=>validObject(o)&&Object.keys(o).every(k=>keys.includes(k));
const escapeSlack=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const safeEqual=(a,b)=>{let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return d===0;};
export async function tokenHash(token){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
}
async function authorize(request,env){
  const auth=request.headers.get('authorization')||'';
  if(!auth.startsWith('Bearer ')||!tokenPattern.test(auth.slice(7)))return null;
  let cfg;
  try{cfg=JSON.parse(env?.CHUCK_DEVELOPER_MESSAGING_GRANTS||'null');}catch{return null;}
  if(!validObject(cfg)||cfg.version!==1||!Array.isArray(cfg.grants)||cfg.grants.length>100)return null;
  const hash=await tokenHash(auth.slice(7));
  const matches=cfg.grants.filter(g=>validObject(g)&&typeof g.token_sha256==='string'&&hexHash.test(g.token_sha256)&&safeEqual(g.token_sha256,hash));
  if(matches.length!==1)return null;
  const g=matches[0];
  if(!projectName.test(g.project||'')||!userId.test(g.slack_member_id||'')||g.enabled!==true)return null;
  return g;
}
async function readBody(request){
  if(!(request.headers.get('content-type')||'').toLowerCase().startsWith('application/json')||!request.body)throw failure(400,'invalid_body');
  const reader=request.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,text='';
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>18000){await reader.cancel();throw failure(400,'body_too_large');}
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  }catch{throw failure(400,'invalid_body');}
  finally{reader.releaseLock();}
}
async function slackCall(fetcher,token,method,params={},body=null){
  const url=new URL('https://slack.com/api/'+method);
  for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
  const headers={Authorization:'Bearer '+token};
  const res=await fetcher(url.toString(),body===null?{headers}:{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(res.status===429)throw failure(429,'slack_rate_limited');
  if(!res.ok)throw failure(502,'slack_unavailable');
  const data=await res.json();
  if(!data?.ok){
    if(['channel_not_found','not_in_channel','is_archived','user_not_found','restricted_action','missing_scope','not_allowed_token_type','no_permission','not_authed'].includes(data?.error))
      throw failure(403,'slack_destination_unavailable');
    throw failure(502,'slack_unavailable');
  }
  return data;
}
async function hasMembership(call,channel,member){
  let cursor='';
  // Bounded fail-closed membership verification. Never trust caller-supplied membership.
  for(let i=0;i<8;i++){
    const p=await call('conversations.members',{channel,limit:200,...(cursor?{cursor}:{})});
    if(Array.isArray(p.members)&&p.members.includes(member))return true;
    cursor=p.response_metadata?.next_cursor||'';
    if(!cursor)return false;
  }
  return false;
}
async function authorizeChannel(call,channel,grant){
  if(typeof channel!=='string'||!channelId.test(channel))throw failure(400,'invalid_channel');
  const {channel:c}=await call('conversations.info',{channel});
  if(!c||c.id!==channel||c.is_archived||c.is_im||c.is_mpim||c.is_ext_shared||c.is_pending_ext_shared||(!c.is_channel&&!c.is_group))
    throw failure(403,'channel_not_authorized');
  // For private conversations, the named developer must already belong to the channel.
  if(c.is_private===true||c.is_group===true){
    if(!await hasMembership(call,channel,grant.slack_member_id))throw failure(403,'channel_not_authorized');
  }else if(c.is_private!==false||c.is_channel!==true){
    throw failure(403,'channel_not_authorized');
  }
  return c;
}
function parseCursor(value){
  if(value!==null&&value!==''&&!cursorPattern.test(value))throw failure(400,'invalid_cursor');
  return value||'';
}
function assertQuery(url,allowed){
  for(const k of url.searchParams.keys())if(!allowed.includes(k)||url.searchParams.getAll(k).length!==1)throw failure(400,'invalid_query');
}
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
