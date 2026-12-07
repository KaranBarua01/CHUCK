import {failure,channelId} from '../http.js';
export async function slackCall(fetcher,token,method,params={},body=null){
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
