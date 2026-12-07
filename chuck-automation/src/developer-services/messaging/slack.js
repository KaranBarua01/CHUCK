import {failure,channelId} from '../http.js';
// Log only allowlisted Slack API diagnostics; never log credentials, response bodies, channel IDs or message content.
const slackErrors=new Set(['channel_not_found','not_in_channel','is_archived','user_not_found','restricted_action','missing_scope','not_allowed_token_type','no_permission','not_authed','invalid_auth','token_revoked','account_inactive','team_access_not_granted','access_denied','ratelimited','org_login_required','ekm_access_denied','invalid_arguments','invalid_arg_name','invalid_blocks','msg_too_long','posting_to_general_channel_denied']);
const slackMethods=new Set(['conversations.info','conversations.members','conversations.list','conversations.history','users.info','conversations.open','chat.postMessage']);
const diagnosticScopes=new Set(['channels:read','groups:read','channels:history','groups:history','chat:write','chat:write.public','im:write','im:read','users:read','mpim:read','mpim:write']);
function logSlackFailure(method,reason,needed){
  const error=slackErrors.has(reason)?reason:'other_error';
  const scope=typeof needed==='string'?needed.split(',').map(s=>s.trim()).filter(s=>diagnosticScopes.has(s)).join(','):'';
  console.warn('[CHUCK developer messaging] Slack API rejected request',{method:slackMethods.has(method)?method:'other_method',error,...(scope?{needed:scope}:{})});
}
export async function slackCall(fetcher,token,method,params={},body=null){
  const url=new URL('https://slack.com/api/'+method);
  for(const [k,v] of Object.entries(params))url.searchParams.set(k,String(v));
  const headers={Authorization:'Bearer '+token};
  const res=await fetcher(url.toString(),body===null?{headers}:{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(res.status===429)throw failure(429,'slack_rate_limited');
  if(!res.ok)throw failure(502,'slack_unavailable');
  const data=await res.json();
  if(!data?.ok){
    logSlackFailure(method,data?.error,data?.needed);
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
export async function authorizeChannel(call,channel,grant){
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
