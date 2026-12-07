import {respond,channelId,userId,prefix,parseCursor,assertQuery} from '../http.js';
import {authorizeChannel} from './slack.js';
export async function readMessages(url,route,call,grant,now){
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
}
