import {respond,userId,timestamp,failure,own,prefix,allowedKeys,escapeSlack,readBody,assertQuery} from '../http.js';
import {authorizeChannel} from './slack.js';
import {normalizeBlocks} from './blocks.js';

export async function sendMessage(request,url,call,grant){
      assertQuery(url,[]);
      const body=await readBody(request);
      if(!allowedKeys(body,['channel','recipient','text','thread_ts','mrkdwn','blocks'])||
        (own(body,'channel')===own(body,'recipient'))||
        typeof body.text!=='string'||!body.text.trim()||body.text.length>3000||
        (own(body,'thread_ts')&&(typeof body.thread_ts!=='string'||!timestamp.test(body.thread_ts)))||
        (own(body,'mrkdwn')&&typeof body.mrkdwn!=='boolean'))
        throw failure(400,'invalid_message');
      const blocks=own(body,'blocks')?normalizeBlocks(body.blocks,grant.project):null;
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
      if(blocks)payload.blocks=blocks;
      const result=await call('chat.postMessage',{},payload);
      return respond(200,{ok:true,channel:target,ts:result.ts});
}
