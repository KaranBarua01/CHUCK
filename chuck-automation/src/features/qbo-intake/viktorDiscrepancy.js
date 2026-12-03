import {calculateQboMeetingTime} from './meetingTime.js';
import {syncMode} from './viktorSyncContract.js';
import {mergeDiscrepancy,pmFinished} from './viktorDiscrepancyState.js';
import {assignPmMeeting} from './pmMeetingAssignment.js';
import {postSlackMessage,updateSlackMessage,postSlackEphemeral} from '../../integrations/slack/client.js';
const managers=new Set(['U0BFWF3T0H5','U0B07Q1JREX']);
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const clean=v=>String(v??'').trim();
const safe=(v,n=170)=>clean(v).replace(/\s+/g,' ').slice(0,n).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const enabled=env=>syncMode(env)==='live';
const now=()=>new Date().toISOString();
const db=env=>env.CHUCK_DATA_DB;
const parse=v=>{try{const x=JSON.parse(v||'{}');return x&&typeof x==='object'&&!Array.isArray(x)?x:null}catch{return null}};
const validId=v=>/^[1-9][0-9]{0,15}$/.test(clean(v))&&Number.isSafeInteger(Number(v));
const channel=env=>env.CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID;
async function uuid(s){
 const b=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
 b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const h=Array.from(b.slice(0,16),x=>x.toString(16).padStart(2,'0')).join('');
 return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20,32);
}
const SELECT="SELECT q.id,q.account,q.company_name,q.actual_date,q.meeting_time,q.time_zone,q.updated_at,q.verdict,q.is_show,q.is_no_show,q.is_cancelled,a.version,a.pm_update_date_utc,a.assigned_pm_member_id,a.calendar_state_json,a.journey_events_json FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id WHERE q.qbo='Meeting' AND q.is_approved=1 AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' ";
async function read(env,id){return db(env).prepare(SELECT+"AND q.id=? LIMIT 1").bind(Number(id)).first()}
function schedule(r){try{return calculateQboMeetingTime(r.actual_date,r.meeting_time,r.time_zone).utc_iso}catch{return null}}
function current(r){const c=parse(r?.calendar_state_json);return c?.sdr_discrepancy?{calendar:c,d:c.sdr_discrepancy}:null}
async function cas(env,r,calendar,events){
 const fields=["calendar_state_json=?","updated_at_utc=?","version=version+1"],values=[JSON.stringify(calendar),now()];
 if(events){fields.push("journey_events_json=?");values.push(JSON.stringify(events))}
 const result=await db(env).prepare("UPDATE qbo_activity SET "+fields.join(',')+" WHERE response_id=? AND version=? AND qbo_type='Meeting' AND approval_status='APPROVED' AND EXISTS(SELECT 1 FROM qbo_records q WHERE q.id=qbo_activity.response_id AND q.is_approved=1 AND q.actual_date=? AND q.meeting_time=? AND q.time_zone=? AND q.updated_at IS ?)").bind(...values,r.id,r.version,r.actual_date,r.meeting_time,r.time_zone,r.updated_at).run();
 return Number(result?.meta?.changes??result?.changes??0)===1;
}
const pt=text=>({type:'plain_text',text});
const section=text=>({type:'section',text:{type:'mrkdwn',text}});
export function formatDiscrepancyCard(row,d,token,people=[]){
 const pm=MEMBER.test(clean(row.assigned_pm_member_id))?row.assigned_pm_member_id:'';
 const open=d.status==='OPEN';
 const tags=open?(pm?'<@'+pm+'>':[...managers].map(x=>'<@'+x+'>').join(' ')):'';
 const text=['*'+(open?'Meeting update discrepancy':'Meeting update discrepancy — resolved')+' | #'+safe(row.id,24)+'*',
  safe(row.account)+' × '+safe(row.company_name)+' · '+safe(row.actual_date+' '+row.meeting_time+' '+row.time_zone),
  '*Viktor:* '+safe(d.viktor_status)+' | *SDR:* '+safe(d.sdr_status),
  open?(pm?tags+' — Please verify the meeting status.':tags+' — Assign a PM to verify this meeting.'):'*Resolution:* '+safe(d.resolution||'Resolved')].join('\n');
 const blocks=[section(text)];
 if(open){
  const block_id='mis:'+row.id+':'+token;
  if(!pm&&people.length){
   const options=people.filter(p=>MEMBER.test(clean(p.member_id))).slice(0,100).map(p=>({text:pt(clean(p.name||'PM').slice(0,75)),value:p.member_id}));
   if(options.length)blocks.push({type:'actions',block_id:block_id+':assign',elements:[{type:'static_select',action_id:'mis_assign_pm',placeholder:pt('Select PM'),options}]});
  }
  if(pm)blocks.push({type:'actions',block_id:block_id+':resolve',elements:[
   {type:'button',action_id:'mis_meeting_on',text:pt('Meeting is on'),value:'ON',style:'primary'},
   {type:'button',action_id:'mis_cancelled',text:pt('Cancellation verified'),value:'CANCELLED',style:'danger',confirm:{title:pt('Verify cancellation?'),text:pt('Record that the meeting was cancelled. This does not record a No Show.'),confirm:pt('Verify'),deny:pt('Back')}},
   {type:'button',action_id:'mis_rebook',text:pt('Reschedule required'),value:'RESCHEDULE_REQUESTED'}
  ]});
 }
 return {text,blocks};
}
export async function deliverMisDiscrepancy(env,id){
 if(!enabled(env)||!channel(env)||!validId(id))return false;
 let row=await read(env,id),state=current(row);
 if(!state)return false;
 let {calendar,d}=state;
 if(d.status==='OPEN'&&(pmFinished(row)||schedule(row)!==d.schedule_key)){
  calendar.sdr_discrepancy=mergeDiscrepancy(d,null);
  if(!await cas(env,row,calendar))return false;
  row=await read(env,id);state=current(row);if(!state)return false;({calendar,d}=state);
 }
 if(d.status!=='OPEN'&&!d.slack_ts)return false;
 if(d.delivery_status==='SENT'&&clean(d.delivery_pm)===clean(row.assigned_pm_member_id))return false;
 if(d.delivery_status==='CLAIMED'&&Date.now()-Date.parse(d.delivery_claimed_at||'')<120000)return false;
 if(Number(d.delivery_attempts||0)>=5)return false;
 const claim={...d,delivery_status:'CLAIMED',delivery_attempts:Number(d.delivery_attempts||0)+1,delivery_claimed_at:now()};
 calendar.sdr_discrepancy=claim;
 if(!await cas(env,row,calendar))return false;
 const token=await uuid('mis:'+row.id+':'+d.key);
 let slackTs=d.slack_ts||null;
 try{
  const people=!row.assigned_pm_member_id&&d.status==='OPEN'?(await db(env).prepare("SELECT member_id,name FROM org_people WHERE active=1 AND team='APM' AND role='PM' ORDER BY name LIMIT 100").all()).results||[]:[];
  const card=formatDiscrepancyCard(row,d,token,people);
  if(slackTs)await updateSlackMessage(env.SLACK_BOT_TOKEN,channel(env),slackTs,card.text,{blocks:card.blocks});
  else {
   const sent=await postSlackMessage(env.SLACK_BOT_TOKEN,channel(env),card.text,{blocks:card.blocks,clientMsgId:await uuid('mis-card:'+row.id+':'+d.key)});
   slackTs=clean(sent.ts);if(!slackTs)throw Error('Slack returned no message timestamp');
  }
  const fresh=await read(env,id),s=current(fresh);
  if(s?.d.key!==d.key||s.d.delivery_claimed_at!==claim.delivery_claimed_at)return false;
  const unchanged=s.d.status===d.status&&clean(fresh.assigned_pm_member_id)===clean(row.assigned_pm_member_id);
  s.calendar.sdr_discrepancy={...s.d,slack_ts:slackTs,delivery_status:unchanged?'SENT':'PENDING',delivery_pm:row.assigned_pm_member_id||null,delivery_attempts:unchanged?0:s.d.delivery_attempts};
  return await cas(env,fresh,s.calendar);
 }catch{
  const fresh=await read(env,id),s=current(fresh);
  if(s?.d.key===d.key&&s.d.delivery_claimed_at===claim.delivery_claimed_at){
   s.calendar.sdr_discrepancy={...s.d,slack_ts:slackTs,delivery_status:'FAILED'};
   await cas(env,fresh,s.calendar);
  }
  return false;
 }
}
export async function recoverMisDiscrepancies(env){
 if(!enabled(env))return {checked:0};
 const r=await db(env).prepare("SELECT response_id FROM qbo_activity WHERE calendar_state_json IS NOT NULL AND json_extract(calendar_state_json,'$.sdr_discrepancy.key') IS NOT NULL AND (json_extract(calendar_state_json,'$.sdr_discrepancy.status')='OPEN' OR (json_extract(calendar_state_json,'$.sdr_discrepancy.slack_ts') IS NOT NULL AND COALESCE(json_extract(calendar_state_json,'$.sdr_discrepancy.delivery_status'),'')<>'SENT')) ORDER BY updated_at_utc DESC LIMIT 40").all();
 for(const x of r.results||[])await deliverMisDiscrepancy(env,x.response_id);
 return {checked:(r.results||[]).length};
}
const actions=new Set(['mis_assign_pm','mis_meeting_on','mis_cancelled','mis_rebook']);
export async function handleMisInteraction(payload,env,ctx){
 const a=payload?.actions?.[0];
 if(!actions.has(a?.action_id))return false;
 if(!enabled(env)||payload?.type!=='block_actions'||payload?.channel?.id!==channel(env))return true;
 const job=async()=>{
  const actor=clean(payload.user?.id),match=/^mis:([1-9]\d{0,15}):([0-9a-f-]{36}):(assign|resolve)$/.exec(clean(a.block_id));
  const tell=text=>postSlackEphemeral(env.SLACK_BOT_TOKEN,channel(env),actor,text);
  if(!MEMBER.test(actor)||!match||!validId(match[1]))return;
  const row=await read(env,match[1]),s=current(row);
  if(!s||s.d.status!=='OPEN'||s.d.slack_ts!==clean(payload.container?.message_ts||payload.message?.ts)||
    match[2]!==await uuid('mis:'+row.id+':'+s.d.key)||schedule(row)!==s.d.schedule_key||pmFinished(row)){
   await tell('This discrepancy changed. Refresh the current message.');return;
  }
  const person=await db(env).prepare("SELECT member_id FROM org_people WHERE member_id=? AND active=1 AND role='PM' AND team='APM' LIMIT 1").bind(actor).first();
  if(!person){await tell('Only verified active PMs can resolve this discrepancy.');return}
  if(a.action_id==='mis_assign_pm'){
   if(match[3]!=='assign'||!managers.has(actor)||row.assigned_pm_member_id){await tell('Only Baruch or Pedro can assign this unassigned meeting from this message.');return}
   const assignee=clean(a.selected_option?.value);
   if(!MEMBER.test(assignee)){await tell('Choose an active PM.');return}
   const result=await assignPmMeeting(env,{id:String(row.id),actor,requestId:await uuid('mis-assign:'+row.id+':'+s.d.key+':'+actor+':'+assignee),expectedVersion:Number(row.version),expectedUpdatedAt:row.updated_at,assignedPmMemberId:assignee});
   if(!result.body?.ok){await tell(result.body?.error||'Assignment not saved. Refresh and retry.');return}
   await deliverMisDiscrepancy(env,row.id);return;
  }
  if(match[3]!=='resolve'||row.assigned_pm_member_id!==actor){await tell('The assigned PM must resolve this discrepancy.');return}
  const resolution={mis_meeting_on:'MEETING_ON',mis_cancelled:'CANCELLATION_VERIFIED',mis_rebook:'RESCHEDULE_REQUESTED'}[a.action_id];
  // These are human verification decisions, not fabricated attendance or
  // booking changes. The canonical workflow remains the authority.
  const at=now(),events=JSON.parse(row.journey_events_json||'[]');
  s.calendar.sdr_discrepancy={...s.d,status:'RESOLVED',resolution,resolved_by:actor,resolved_at_utc:at,delivery_status:'PENDING',delivery_attempts:0};
  events.push({origin:'CHUCK_RUNTIME',data:{event_id:'mis-resolution:'+match[2],event_type:'VIKTOR_SDR_DISCREPANCY_RESOLVED',source_system:'CHUCK',actor_member_id:actor,happened_at_utc:at,schedule_key:s.d.schedule_key,resolution,conflict_key:s.d.key}});
  if(!await cas(env,row,s.calendar,events)){await tell('Meeting changed. Refresh and retry.');return}
  await deliverMisDiscrepancy(env,row.id);
  if(resolution!=='MEETING_ON')await tell('Verification saved. Use the existing authorized LYNX meeting workflow for the canonical cancellation or replacement schedule; no attendance outcome was changed.');
 };
 ctx.waitUntil(job().catch(error=>console.warn('MIS interaction failed',String(error?.message||error).slice(0,100))));
 return true;
}
