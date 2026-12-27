// Canonical event -> standalone Ops notice. Receipts are delivery metadata in
// the existing qbo_records.workflow_delivery_json, never a second business record.
// A bounded five-minute recovery sweep discovers committed events even when the
// post-commit task never ran. Unknown Slack sends are verified, not blindly replayed.
import {postSlackMessage} from '../../integrations/slack/client.js';
import {qboNotificationTarget} from './notificationRouting.js';
import {qboIsTestOrigin} from './commandAccess.js';
import {escapeSlack} from './approvalViews.js';
import {meetingAttendanceLabel} from './meetingOutcomeRule.js';

const clean=v=>String(v??'').trim();
const iso=n=>new Date(n).toISOString();
const parse=v=>{try{return JSON.parse(v||'null')}catch{return null}};
const validChannel=v=>/^C[A-Z0-9]{8,}$/.test(clean(v));
const validTs=v=>/^\d{10,}\.\d{6}$/.test(clean(v));
const strict=env=>typeof CHUCK_QBO_CANONICAL_BUILD!=='undefined'||env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED==='true';
const kinds=new Set(['RESCHEDULED','OPS_MEETING_OUTCOME','OPS_QFR_OUTCOME','MEETING_CANCELLED','MEETING_DECLINED','RESCHEDULE_IDENTITY_APPROVED']);
const safeActor=v=>/^[UW][A-Z0-9]{8,}$/.test(clean(v))?'<@'+v+'>':'Recorded actor unavailable';
const affected=r=>Number(r?.meta?.changes??r?.changes??0);
/** Slack refused the call outright, so nothing was posted and a retry is safe. */
export const definite=e=>e?.status===429||['ratelimited','rate_limited','invalid_arguments','invalid_auth','missing_scope','not_in_channel','channel_not_found','is_archived','msg_too_long','no_text','restricted_action','account_inactive'].includes(e?.slackError);
const eventTime=e=>clean(e.recorded_at_utc||e.happened_at_utc);
const limitText=(v,n=250)=>escapeSlack(clean(v).slice(0,n)||'Not recorded');
const formatSlot=s=>[s?.date,s?.time,s?.timezone].map(clean).filter(Boolean).join(' ')||'Not recorded';
const db=env=>env.CHUCK_DATA_DB;
const validEvent=(r,e)=>!!e&&kinds.has(e.event_type)&&clean(e.event_id)&&
  (e.response_id==null||String(e.response_id)===String(r.response_id))&&Number.isFinite(Date.parse(eventTime(e)))&&
  (!['OPS_MEETING_OUTCOME','OPS_QFR_OUTCOME'].includes(e.event_type)||([0,1,true,false].includes(e.prospect_showed)&&[0,1,true,false].includes(e.client_showed)))&&
  (e.event_type!=='RESCHEDULED'||(clean(e.old?.date)&&clean(e.new?.date)&&clean(e.new?.time)));
export async function meetingNoticeIdentity(responseId,eventId){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('meeting-notice:v1:'+responseId+':'+eventId)));
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  const u=hex.slice(0,32).split('');u[12]='4';u[16]=((parseInt(u[16],16)&3)|8).toString(16);
  const h=u.join(''),uuid=h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
  return {key:'OPS_NOTICE_'+hex,reference:hex.slice(0,24),clientMsgId:uuid};
}
export function formatMeetingNotice(row,event,reference,{isTest=false,recovered=false}={}){
  const type=event.event_type,move=type==='RESCHEDULED',identity=type==='RESCHEDULE_IDENTITY_APPROVED';
  const cancelled=type==='MEETING_CANCELLED',declined=type==='MEETING_DECLINED';
  const outcome=cancelled?'Cancelled':declined?'Declined':meetingAttendanceLabel(Number(event.prospect_showed),Number(event.client_showed));
  const title=move?'Meeting Rescheduled':identity?'Prospect Identity Updated':cancelled||declined?'Meeting '+outcome:'Meeting Outcome — '+outcome;
  const lines=['*'+(isTest?'TEST — ':'')+title+'*','*Response ID:* '+limitText(row.response_id,24),
    '*Client:* '+limitText(row.account),'*Company:* '+limitText(row.company_name),
    '*Recorded by:* '+safeActor(event.actor_member_id||event.recorded_by_member_id)];
  if(move){
    lines.push('*Previous meeting:* '+limitText(formatSlot(event.old)),'*New meeting:* '+limitText(formatSlot(event.new)));
    if(event.new?.ct)lines.push('*New PM time (CT):* '+limitText(event.new.ct.replace('T',' ')));
    if(event.new?.ist)lines.push('*New India time (IST):* '+limitText(event.new.ist.replace('T',' ')));
    if(event.old?.verdict||event.old?.status)lines.push('*Prior attempt:* '+limitText(event.old.verdict||event.old.status)+' (preserved)');
    if(event.source!=='VIKTOR_CALENDAR')lines.push('_Review existing calendar invitations; CHUCK has not edited the calendar event._');
  }else if(identity){
    lines.push('*Name:* '+limitText(event.old_name)+' → '+limitText(event.new_name),
      '*Email:* '+limitText(event.old_email)+' → '+limitText(event.new_email));
  }else{
    const slot=event.meeting||{date:event.meeting_date_snapshot,time:event.meeting_time_snapshot,timezone:event.time_zone_snapshot};
    lines.push('*Meeting:* '+limitText(formatSlot(slot)));
    if(!cancelled&&!declined){
      lines.push('*Prospect showed:* '+(Number(event.prospect_showed)===1?'Yes':'No'),
        '*Client showed:* '+(Number(event.client_showed)===1?'Yes':'No'),
        '*Rating:* '+(event.rating??event.ops_rating??'Not provided'));
      if(event.previous||event.previous_event_id)lines.push('_Audited correction to an earlier outcome._');
      if(clean(event.notes))lines.push('*Notes:* '+limitText(event.notes,1500));
    }
  }
  lines.push('*Original QBO achievement:* Unchanged','*Recorded event (UTC):* '+limitText(eventTime(event),40));
  if(recovered)lines.push('_Recovered notification for an already-saved update._');
  lines.push('*Update reference:* '+reference);
  return lines.join('\n');
}
async function load(env,id,eventId,key){
  const row=await db(env).prepare(
    "SELECT q.id response_id,q.account,q.company_name,q.refresh_run_id,q.workflow_source_channel_id,"+
    "json_extract(q.workflow_delivery_json,?) receipt,j.value event_json "+
    "FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id JOIN json_each(a.journey_events_json) j "+
    "WHERE q.id=? AND q.qbo='Meeting' AND q.is_approved=1 AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' "+
    "AND json_extract(j.value,'$.origin')='CHUCK_RUNTIME' AND json_extract(j.value,'$.data.event_id')=? LIMIT 1"
  ).bind('$."'+key+'"',String(id),eventId).first();
  if(!row)return null;
  const e=parse(row.event_json)?.data;
  if(!validEvent(row,e))return null;
  return {row,event:e,prior:parse(row.receipt),raw:row.receipt??null};
}
async function cas(env,id,key,source,next){
  const p='$."'+key+'"';
  const w=await db(env).prepare(
    "UPDATE qbo_records SET workflow_delivery_json=json_set(coalesce(workflow_delivery_json,'{}'),?,json(?)) "+
    "WHERE id=? AND qbo='Meeting' AND is_approved=1 AND json_extract(workflow_delivery_json,?) IS ? "+
    "AND EXISTS(SELECT 1 FROM qbo_activity a JOIN json_each(a.journey_events_json) j WHERE a.response_id=qbo_records.id "+
    "AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' AND json_extract(j.value,'$.origin')='CHUCK_RUNTIME' "+
    "AND json_extract(j.value,'$.data.event_id')=?)"
  ).bind(p,JSON.stringify(next),String(id),p,source.raw,next.event_id).run();
  return affected(w)===1;
}
const sourceWith=(s,p)=>({...s,prior:p,raw:JSON.stringify(p)});
async function slackRead(env,method,query={}){
  const r=await fetch('https://slack.com/api/'+method+'?'+new URLSearchParams(query),{
    headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN},signal:AbortSignal.timeout(10000)});
  const j=await r.json();
  if(!r.ok||!j.ok)throw Error('Slack verification unavailable');
  return j;
}
async function findReceipt(env,prior,reference){
  if(!validChannel(prior.destination))return null;
  const found=await findOwnSlackMessages(env,prior,m=>
    clean(m.text).split('\n').includes('*Update reference:* '+reference));
  return found?.length===1?found[0]:null;
}
/** Own messages matching `match` around a claimed send. Null means the history could not be
 * read completely, so absence is unproven; [] proves the message was not posted. */
export async function findOwnSlackMessages(env,prior,match){
  const at=Date.parse(prior.first_attempt_at||prior.at),end=Date.parse(prior.at);
  if(!Number.isFinite(at)||!Number.isFinite(end)||end-at>86400000)return null;
  const auth=await slackRead(env,'auth.test');
  if(!auth.user_id&&!auth.bot_id)return null;
  const query={channel:prior.destination,oldest:String(Math.max(0,at/1000-60)),
    latest:String(Math.min(Date.now()/1000,end/1000+600)),inclusive:'true',limit:'100'};
  const found=new Map();let cursor='';
  for(let page=0;page<3;page++){
    const j=await slackRead(env,'conversations.history',{...query,...(cursor?{cursor}:{})});
    if(!Array.isArray(j.messages))return null;
    for(const m of j.messages){
      if(validTs(m.ts)&&(!m.thread_ts||m.thread_ts===m.ts)&&
        ((auth.user_id&&m.user===auth.user_id)||(auth.bot_id&&m.bot_id===auth.bot_id))&&match(m))found.set(m.ts,m);
    }
    cursor=clean(j.response_metadata?.next_cursor);
    if(!cursor&&!j.has_more)return [...found.values()];
    if(!cursor)return null;
  }
  return null;
}
export async function deliverMeetingUpdate(env,id,eventId,options={}){
  try{return await deliverNotice(env,id,eventId,options);}
  finally{
    // Reminders about this meeting follow the committed change, whatever the notice did.
    await import('./outcomeReminders.js').then(m=>m.requestOutcomeReminderRefresh(env,id))
      .catch(error=>console.warn('Outcome reminder refresh not queued',String(id),clean(error?.message).slice(0,100)));
  }
}
async function deliverNotice(env,id,eventId,{now=Date.now(),recovered=false}={}){
  if(!strict(env)||!clean(id)||!clean(eventId))return {status:'disabled'};
  const identity=await meetingNoticeIdentity(id,eventId);
  const {key,reference,clientMsgId}=identity;
  const s=await load(env,id,eventId,key);
  if(!s)return {status:'not-eligible'};
  const {row,event,prior}=s;
  if(prior?.event_id&&prior.event_id!==eventId)throw Error('Meeting notice identity conflict');
  if(['SENT','NEEDS_REVIEW'].includes(prior?.status))return {status:prior.status};
  if(prior?.next_attempt_at&&Date.parse(prior.next_attempt_at)>now)return {status:'not-due'};
  if(prior?.status==='CLAIMED'&&now-Date.parse(prior.at)<300000)return {status:'claimed'};
  // Pilot records remain isolated; a missing native source must not leak a test record.
  if(row.refresh_run_id==='CHUCK_SLACK'&&!clean(row.workflow_source_channel_id))return {status:'not-eligible'};
  const isTest=qboIsTestOrigin(env,row.workflow_source_channel_id);
  const dest=isTest?clean(env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID):qboNotificationTarget(env,'ops');
  if(!validChannel(dest))throw Error('Ops notice destination is not configured');
  if(prior?.destination&&prior.destination!==dest)return {status:'destination-changed'};
  // An uncertain network result or expired claim cannot be assumed unsent.
  if(prior&&['CLAIMED','RECONCILE'].includes(prior.status)){
    if(prior.destination!==dest)return {status:'destination-changed'};
    let found=null;
    try{found=await findReceipt(env,prior,reference)}catch{}
    const tries=Number(prior.verify_attempts||0)+1;
    const next={...prior,status:found?'SENT':tries>=4?'NEEDS_REVIEW':'RECONCILE',
      verify_attempts:tries,reconciled_at:iso(now),
      ...(found?{channel_id:dest,ts:found.ts,next_attempt_at:null}:{next_attempt_at:iso(now+Math.min(3600000,300000*2**tries))})};
    if(!(await cas(env,id,key,s,next)))return {status:'concurrent'};
    if(next.status==='NEEDS_REVIEW')console.error('Meeting notice requires review',String(id),reference,'ambiguous-slack-send');
    return {status:next.status};
  }
  const attempt=Number(prior?.attempt||0)+1;
  const claim={kind:'MEETING_UPDATE_NOTICE',event_id:eventId,reference,client_msg_id:clientMsgId,
    destination:dest,status:'CLAIMED',lease_id:crypto.randomUUID(),attempt,at:iso(now),
    first_attempt_at:prior?.first_attempt_at||iso(now),next_attempt_at:iso(now+300000)};
  if(!(await cas(env,id,key,s,claim)))return {status:'concurrent'};
  let response;
  try{
    response=await postSlackMessage(env.SLACK_BOT_TOKEN,dest,formatMeetingNotice(row,event,reference,{isTest,recovered}),
      {clientMsgId});
    if(!validTs(response?.ts))throw Error('Slack delivery receipt missing');
  }catch(error){
    const retry=definite(error),exhausted=retry&&attempt>=6;
    const next={...claim,status:exhausted?'NEEDS_REVIEW':retry?'RETRY_PENDING':'RECONCILE',
      error:clean(error?.slackError||error?.message).slice(0,120),next_attempt_at:iso(now+Math.max(300000,Math.min(3600000,300000*2**(attempt-1)),Math.min(86400000,(Number(error?.retryAfter)||0)*1000)))};
    await cas(env,id,key,sourceWith(s,claim),next);
    console.warn('Meeting notice delivery incomplete',String(id),reference,next.status);
    return {status:next.status};
  }
  const sent={...claim,status:'SENT',channel_id:dest,ts:response.ts,sent_at:iso(Date.now()),next_attempt_at:null};
  // Preserve the claim if the receipt CAS is lost; the next sweep reconciles it.
  return {status:await cas(env,id,key,sourceWith(s,claim),sent)?'SENT':'receipt-unconfirmed'};
}
// Existing native outcome/reschedule keys necessarily failed the old validator
// on Dec 8 (colon or hyphen). Restrict historical replay to those exact shapes;
// do not replay old QFR, Viktor or cancellation notices without verification.
// New events from the reliability rollout are recoverable for seven days.
export const RECOVERY_START='2026-12-08T17:43:00.000Z';
export const NATIVE_REPAIR_START='2026-12-08T00:00:00.000Z';
export async function recoverMeetingUpdateNotices(env,{now=Date.now(),limit=12}={}){
  if(!strict(env))return {checked:0,sent:0};
  const floor=iso(Math.max(Date.parse(NATIVE_REPAIR_START),now-7*86400000));
  const at="coalesce(json_extract(j.value,'$.data.recorded_at_utc'),json_extract(j.value,'$.data.happened_at_utc'))";
  const kind="json_extract(j.value,'$.data.event_type')",eid="json_extract(j.value,'$.data.event_id')";
  const candidates=await db(env).prepare(
    "SELECT q.id response_id,"+eid+" event_id FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id "+
    "JOIN json_each(a.journey_events_json) j WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED' "+
    "AND a.updated_at_utc>=? AND q.qbo='Meeting' AND q.is_approved=1 "+
    "AND json_extract(j.value,'$.origin')='CHUCK_RUNTIME' AND "+at+">=? "+
    "AND "+kind+" IN ('RESCHEDULED','OPS_MEETING_OUTCOME','OPS_QFR_OUTCOME','MEETING_CANCELLED','MEETING_DECLINED','RESCHEDULE_IDENTITY_APPROVED') "+
    "AND ("+at+">=? OR (q.refresh_run_id='CHUCK_SLACK' AND (("+kind+"='RESCHEDULED' AND "+eid+" LIKE 'rs-schedule:%-%') OR ("+kind+"='OPS_MEETING_OUTCOME' AND "+eid+" LIKE 'ops-outcome:v1:%')))) "+
    "AND NOT EXISTS(SELECT 1 FROM json_each(coalesce(q.workflow_delivery_json,'{}')) d WHERE "+
    "(json_extract(d.value,'$.event_id')="+eid+" AND json_extract(d.value,'$.kind')='MEETING_UPDATE_NOTICE' "+
    "AND (json_extract(d.value,'$.status') IN ('SENT','NEEDS_REVIEW') OR json_extract(d.value,'$.next_attempt_at')>?)) "+
    "OR (d.key='OPS_OUTCOME_'||"+eid+" AND json_extract(d.value,'$.status')='SENT') "+
    "OR (d.key='RS_OPS_schedule_'||json_extract(j.value,'$.data.request_id') AND json_extract(d.value,'$.status')='SENT')) "+
    "ORDER BY "+at+" LIMIT ?"
  ).bind(floor,floor,RECOVERY_START,iso(now),Math.max(1,Math.min(20,Math.trunc(limit)||12))).all();
  let sent=0,checked=0;
  for(const r of candidates.results||[]){
    checked++;
    try{const out=await deliverMeetingUpdate(env,r.response_id,r.event_id,{now,recovered:true});if(out.status==='SENT')sent++;}
    catch(e){console.warn('Meeting notice recovery failed',String(r.response_id),clean(e?.message).slice(0,100));}
  }
  return {checked,sent};
}
