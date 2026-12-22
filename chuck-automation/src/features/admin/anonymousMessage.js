// /chuck-anonymous (Karan, 22 Dec 2026): a Super Admin sends a message that CHUCK posts as
// itself to one person's DM or one channel. Nothing posted to Slack names or hints at the
// sender. Every send is audited first in admin_event_log_v1 (append-only); the message text
// lives in context_json, which no LYNX or CHUCK screen reads. No audit record, no post.
import {isLynxSuperAdminIdentity} from '../../admin/permissions.js';
import {openSlackModal} from '../../integrations/slack/client.js';

export const ANON_COMMAND='/chuck-anonymous';
export const ANON_CALLBACK='chuck_anonymous_v1';
export const ANON_MAX_LENGTH=3000;
export const isAnonymousCommand=command=>String(command??'').trim().toLowerCase()===ANON_COMMAND;
export const canSendAnonymous=(env,userId)=>isLynxSuperAdminIdentity(env,userId);

const clean=v=>String(v??'').trim();
const pt=text=>({type:'plain_text',text,emoji:true});
const NOT_AVAILABLE='This command is not available.';

export function buildAnonymousModal(){
  return {type:'modal',callback_id:ANON_CALLBACK,title:pt('CHUCK anonymous'),submit:pt('Send as CHUCK'),close:pt('Cancel'),
    blocks:[
      {type:'section',text:{type:'mrkdwn',text:'CHUCK posts this message as itself. Your name is not shown. Choose *one* person *or* one channel.'}},
      {type:'input',block_id:'anon_user',optional:true,label:pt('Send to a person (DM)'),
        element:{type:'users_select',action_id:'anon_user',placeholder:pt('Choose a person')}},
      {type:'input',block_id:'anon_channel',optional:true,label:pt('Or send to a channel'),
        element:{type:'conversations_select',action_id:'anon_channel',placeholder:pt('Choose a channel'),
          filter:{include:['public','private'],exclude_bot_users:true}},
        hint:pt('Private channels work only if CHUCK is a member.')},
      {type:'input',block_id:'anon_message',label:pt('Message'),
        element:{type:'plain_text_input',action_id:'anon_message',multiline:true,max_length:ANON_MAX_LENGTH,
          placeholder:pt('Slack formatting works: *bold*, _italic_, <@U…> mentions, links')}}
    ]};
}
export function parseAnonymousSubmission(payload){
  const v=payload?.view?.state?.values||{};
  return {user:clean(v.anon_user?.anon_user?.selected_user),
    channel:clean(v.anon_channel?.anon_channel?.selected_conversation),
    text:String(v.anon_message?.anon_message?.value??'').trim()};
}
export function validateAnonymousSubmission(form){
  const errors={};
  if(form.user&&form.channel)errors.anon_channel='Choose either a person or a channel, not both.';
  else if(!form.user&&!form.channel)errors.anon_user='Choose a person or a channel.';
  if(form.user&&!/^[UW][A-Z0-9]{6,}$/.test(form.user))errors.anon_user='Choose a valid person.';
  if(form.channel&&!/^[CG][A-Z0-9]{6,}$/.test(form.channel))errors.anon_channel='Choose a valid channel.';
  if(!form.text)errors.anon_message='Write a message.';
  else if(form.text.length>ANON_MAX_LENGTH)errors.anon_message='Keep the message under '+ANON_MAX_LENGTH+' characters.';
  return errors;
}
const SLACK_ERRORS={
  not_in_channel:'CHUCK is not a member of that channel. Add CHUCK to the channel first. Nothing was sent.',
  channel_not_found:'CHUCK cannot see that channel. For a private channel, add CHUCK first. Nothing was sent.',
  is_archived:'That channel is archived. Nothing was sent.',
  user_disabled:'That person is deactivated. Nothing was sent.',
  account_inactive:'That person is deactivated. Nothing was sent.',
  user_not_found:'That person could not be found. Nothing was sent.',
  cannot_dm_bot:'Choose a person, not a bot. Nothing was sent.',
  restricted_action:'Posting in that channel is restricted for CHUCK. Nothing was sent.',
  msg_too_long:'The message is too long. Nothing was sent.'
};
export const anonymousErrorMessage=code=>SLACK_ERRORS[code]||'Slack refused the message ('+(clean(code)||'unknown error')+'). Nothing was sent.';

async function slackCall(env,method,body,fetcher){
  const r=await fetcher('https://slack.com/api/'+method,{method:'POST',
    headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN,'Content-Type':'application/json; charset=utf-8'},body:JSON.stringify(body)});
  const data=await r.json().catch(()=>({ok:false,error:'invalid_response'}));
  return data&&typeof data==='object'?data:{ok:false,error:'invalid_response'};
}
// Best-effort checks before posting; a missing read scope never blocks, Slack still decides.
async function precheck(env,form,fetcher){
  if(form.user){
    const u=await slackCall(env,'users.info',{user:form.user},fetcher);
    if(u.ok&&u.user?.deleted)return 'user_disabled';
    if(u.ok&&u.user?.is_bot)return 'cannot_dm_bot';
    return null;
  }
  const c=await slackCall(env,'conversations.info',{channel:form.channel},fetcher);
  if(c.ok&&c.channel?.is_archived)return 'is_archived';
  if(c.ok&&c.channel?.is_private&&c.channel?.is_member===false)return 'not_in_channel';
  if(!c.ok&&['channel_not_found'].includes(c.error))return c.error;
  return null;
}
async function sha256(text){
  const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
const REASON='Super Admin anonymous CHUCK message via /chuck-anonymous';
function auditStatement(db,{requestId,sequence,userId,actor,destination,action,after,context,at}){
  return db.prepare("INSERT INTO admin_event_log_v1(event_id,request_id,event_sequence,actor_user_id,actor_member_id,entity_type,entity_key,action,source_system,before_json,after_json,context_json,reason,recorded_at_utc,schema_version,guard) "+
    "VALUES(?,?,?,?,?,'permission',?,?,'CHUCK_ANONYMOUS',NULL,?,?,?,?,1,1)")
    .bind(requestId+':'+sequence,requestId,sequence,userId,actor,'slack:'+destination,action,JSON.stringify(after),JSON.stringify(context),REASON,at);
}

/** Slash command: Super Admins get the modal; anyone else an ephemeral "not available". */
export async function openAnonymousCommand(params,env,{openModal=openSlackModal}={}){
  const actor=clean(params.get('user_id')),trigger=clean(params.get('trigger_id'));
  if(!actor||!trigger||!canSendAnonymous(env,actor))return {ok:false,error:NOT_AVAILABLE};
  const opened=await openModal(env.SLACK_BOT_TOKEN,trigger,buildAnonymousModal());
  return clean(opened?.view?.id)?{ok:true}:{ok:false,error:'Slack did not open the modal. Please retry.'};
}

/** Modal submission: re-check Super Admin, validate, audit, post as CHUCK, audit the outcome. */
export async function handleAnonymousInteraction(payload,env,{fetcher=fetch,now=()=>new Date(),uuid=()=>crypto.randomUUID()}={}){
  if(payload?.type!=='view_submission'||payload?.view?.callback_id!==ANON_CALLBACK)return {handled:false};
  const errors=e=>({handled:true,responseBody:{response_action:'errors',errors:e}});
  const actor=clean(payload?.user?.id);
  if(!canSendAnonymous(env,actor))return errors({anon_message:NOT_AVAILABLE});
  const form=parseAnonymousSubmission(payload),invalid=validateAnonymousSubmission(form);
  if(Object.keys(invalid).length)return errors(invalid);
  const field=form.user?'anon_user':'anon_channel',destination=form.user||form.channel;
  const db=env?.CHUCK_DATA_DB;
  if(!db?.prepare||!env?.SLACK_BOT_TOKEN)return errors({anon_message:'CHUCK messaging is unavailable. Nothing was sent.'});
  const blocked=await precheck(env,form,fetcher).catch(()=>null);
  if(blocked)return errors({[field]:anonymousErrorMessage(blocked)});
  const who=await db.prepare('SELECT user_id FROM user_registry WHERE slack_member_id=? LIMIT 1').bind(actor).first().catch(()=>null);
  if(!Number.isSafeInteger(Number(who?.user_id)))return errors({anon_message:'The audit record could not be written, so nothing was sent.'});
  const requestId='chuck-anon:'+uuid(),userId=Number(who.user_id),destinationType=form.user?'user':'channel';
  const base={destination_type:destinationType,destination_id:destination,length:form.text.length,sha256:await sha256(form.text)};
  try{
    await auditStatement(db,{requestId,sequence:0,userId,actor,destination,action:'chuck.anonymous_message.send',
      after:{...base,status:'ATTEMPT'},context:{message_text:form.text},at:now().toISOString()}).run();
  }catch{return errors({anon_message:'The audit record could not be written, so nothing was sent.'});}
  let channel=form.channel,posted=null,failure='';
  if(form.user){
    const im=await slackCall(env,'conversations.open',{users:form.user},fetcher).catch(()=>({ok:false,error:'network_error'}));
    if(im.ok&&clean(im.channel?.id))channel=clean(im.channel.id);else failure=clean(im.error)||'conversations_open_failed';
  }
  if(!failure){
    const r=await slackCall(env,'chat.postMessage',{channel,text:form.text},fetcher).catch(()=>({ok:false,error:'network_error'}));
    if(r.ok)posted={channel:clean(r.channel)||channel,ts:clean(r.ts)};else failure=clean(r.error)||'post_failed';
  }
  await auditStatement(db,{requestId,sequence:1,userId,actor,destination,
    action:posted?'chuck.anonymous_message.delivered':'chuck.anonymous_message.failed',
    after:{...base,status:posted?'DELIVERED':'FAILED',...(posted?{channel:posted.channel,ts:posted.ts}:{error:failure})},
    context:{},at:now().toISOString()}).run().catch(()=>console.warn('CHUCK anonymous outcome audit failed',requestId));
  if(!posted)return errors({[field]:anonymousErrorMessage(failure)});
  const where=form.user?'<@'+form.user+'>':'<#'+form.channel+'>';
  return {handled:true,responseBody:{response_action:'update',view:{type:'modal',callback_id:ANON_CALLBACK+'_done',title:pt('CHUCK anonymous'),close:pt('Done'),
    blocks:[{type:'section',text:{type:'mrkdwn',text:'Sent as CHUCK to '+where+'. Your name was not shown.'}}]}}};
}
