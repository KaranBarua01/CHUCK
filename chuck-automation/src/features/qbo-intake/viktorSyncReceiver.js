import {calculateQboMeetingTime} from './meetingTime.js';
import {handleViktorDailyRsvp} from './viktorDailyRsvp.js';
import {compareSdrViktor,isViktorSyncEvent,readSyncEnvelope,syncMode,validateSyncRecord,hasCompactSyncMarker,hasUnquotedCompactSyncMarker,readCompactSync,slackMessageUtc} from './viktorSyncContract.js';
import {postSlackMessage} from '../../integrations/slack/client.js';
import {mergeDiscrepancy,pmFinished} from './viktorDiscrepancyState.js';
import {deliverMisDiscrepancy} from './viktorDiscrepancy.js';
import {applyVerifiedViktorCanonical,applyVerifiedViktorDecline} from './viktorCanonical.js';
import {checkViktorIdentity,claimViktorInbox,finishViktorInbox} from './viktorSyncIdentity.js';
const columns={INVITATION:'invitation_state_json',MEETING:'calendar_state_json',COMMUNICATION:'communication_state_json',VERIFICATION:'calendar_state_json'};
const parse=(v,expectedArray=false)=>{const x=v==null?(expectedArray?[]:{}):JSON.parse(v);if(expectedArray?!Array.isArray(x):!x||Array.isArray(x)||typeof x!=='object')throw Error('Malformed MIS storage');return x};
const terminal=pmFinished;
function slot(r){try{return calculateQboMeetingTime(r.actual_date,r.meeting_time,r.time_zone).utc_iso}catch{return null}}
// The existing reschedule journal is authoritative for previous attempts.
const scheduleOf=s=>{try{return calculateQboMeetingTime(s.date,s.time,s.timezone).utc_iso}catch{return null}};
const rescheduleEvents=events=>events.map(x=>x?.data).filter(e=>e?.event_type==='RESCHEDULED');
export function recordedMove(events,event){return rescheduleEvents(events).some(e=>e.old_meeting_utc===event.meeting_at_utc&&scheduleOf(e.new)===event.new_meeting_at_utc)}
function sameEvidence(a,b){
 if(!a||!b)return false;
 const normal=x=>Object.fromEntries(Object.entries(x).filter(([key])=>!(key==='observed_at_utc'&&x.observation_basis==='SLACK_REPORTED')).sort(([a],[b])=>a.localeCompare(b)));
 return JSON.stringify(normal(a))===JSON.stringify(normal(b));
}
export function reduceViktorEvidence(row,event,{compact=false,identity=null}={}){
 const events=parse(row.journey_events_json,true);
 const existing=events.find(x=>x?.data?.event_type==='VIKTOR_MEETING_UPDATE'&&x.data.external_event_id===event.event_id);
 if(existing){
  const prior=existing.data;
  // Stable id may be retried; a reused id with changed evidence is rejected.
  const same=sameEvidence(prior.evidence,event);
  return {ok:same,reason:same?'duplicate':'event-id-conflict',changed:false,...(identity?{historyOnly:prior.history_only===true||prior.schedule_key!==slot(row)}:{})};
 }
 const current=slot(row);
 const isMove=event.category==='MEETING'&&event.status==='RESCHEDULED';
 const historical=compact&&current!==event.meeting_at_utc&&!!current&&(
  isMove?recordedMove(events,event):rescheduleEvents(events).some(e=>e.old_meeting_utc===event.meeting_at_utc));
 // A verified RSVP for a different invite is evidence, never authority to
 // change the current slot. Preserve it for a subsequent manual reschedule.
 const deferredAcceptance=compact&&!!current&&current!==event.meeting_at_utc&&event.category==='INVITATION'&&event.status==='ACCEPTED'&&!historical;
 // Verified QBO identity does not verify the meeting attempt. Preserve an
 // unmatched slot in the journey only, without promoting it to current state.
 const deferredOtherSlot=Boolean(identity)&&current!==event.meeting_at_utc&&!historical&&!deferredAcceptance;
 if(current!==event.meeting_at_utc&&!historical&&!deferredAcceptance&&!deferredOtherSlot)return {ok:false,reason:'attempt-mismatch',changed:false};
 if(event.correction_event_id&&!events.some(x=>x?.data?.event_type==='VIKTOR_MEETING_UPDATE'&&x.data.external_event_id===event.correction_event_id&&x.data.schedule_key===event.meeting_at_utc))
  return {ok:false,reason:'correction-target-not-found',changed:false};
 const {event_id,...details}=event;
 const historyOnly=historical||deferredAcceptance||deferredOtherSlot;
 events.push({origin:'CHUCK_RUNTIME',data:{...details,event_id:'viktor:'+event_id,event_type:'VIKTOR_MEETING_UPDATE',external_event_id:event_id,source_system:'VIKTOR',actor_member_id:'U0C0FJBDRGC',happened_at_utc:event.observed_at_utc,schedule_key:event.meeting_at_utc,evidence:event,...(identity?{viktor_identity:identity,history_only:historyOnly}:{})}});
 if(historyOnly)return {ok:true,changed:true,events,historyOnly:true,reason:deferredOtherSlot?'verified-identity-other-slot':historical&&isMove?'already-rescheduled':deferredAcceptance?'accepted-other-slot':'historical-evidence'};
 const column=columns[event.category];
 const state=parse(row[column]);
 if(state.schedule_key!==event.meeting_at_utc){for(const k of Object.keys(state))delete state[k];state.schedule_key=event.meeting_at_utc}
 const key=event.category.toLowerCase()+':'+(event.attendee||event.party||'MEETING')+':'+(event.category==='COMMUNICATION'?event.status:'latest');
 const prior=state[key];
 if(!prior||prior.observed_at_utc<=event.observed_at_utc)state[key]=event;
 const previousDiscrepancy=parse(row.calendar_state_json).sdr_discrepancy||null;
 const calendar=column==='calendar_state_json'?state:parse(row.calendar_state_json);
 if(calendar.schedule_key!==event.meeting_at_utc){for(const k of Object.keys(calendar))delete calendar[k];calendar.schedule_key=event.meeting_at_utc}
 const discrepancy=terminal(row)?null:compareSdrViktor(events,event.meeting_at_utc);
 calendar.sdr_discrepancy=mergeDiscrepancy(previousDiscrepancy,discrepancy);
 return {ok:true,changed:true,events,column,state,calendar,discrepancy};
}
export async function saveViktorEvidence(env,input,{dryRun=false,compact=false,identity=null}={}){
 const event=validateSyncRecord(input);
 if(!event)return {ok:false,reason:'invalid-contract'};
 const db=env?.CHUCK_DATA_DB;
 if(!db?.prepare)throw Error('CHUCK D1 unavailable');
 for(let attempt=0;attempt<5;attempt++){
  const checked=identity?await checkViktorIdentity(db,event,identity):null;
  if(checked&&!checked.ok)return checked;
  const row=await db.prepare("SELECT q.id,q.actual_date,q.meeting_time,q.time_zone,q.updated_at,q.verdict,q.is_show,q.is_no_show,a.version,a.pm_update_date_utc,a.journey_events_json,a.invitation_state_json,a.calendar_state_json,a.communication_state_json,a.external_sync_at_utc FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id WHERE q.id=? AND q.qbo='Meeting' AND q.is_approved=1 AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' LIMIT 1").bind(event.response_id).first();
  if(!row)return {ok:false,reason:'meeting-not-found-or-not-approved'};
  if(checked&&(row.updated_at!==checked.masterUpdatedAt||row.version!==checked.activityVersion))continue;
  const r=reduceViktorEvidence(row,event,{compact,identity});
  if(!r.changed||dryRun)return {ok:r.ok,reason:r.reason||'validated',dryRun,historyOnly:Boolean(r.historyOnly),discrepancy:r.discrepancy||null,...(identity?{masterUpdatedAt:row.updated_at}:{})};
  const at=new Date().toISOString(),sets=['journey_events_json=?','external_sync_at_utc=?','updated_at_utc=?','version=version+1'];
  const values=[JSON.stringify(r.events),at,at];
  if(!r.historyOnly){sets.push('calendar_state_json=?');values.push(JSON.stringify(r.calendar));
   if(r.column!=='calendar_state_json'){sets.push(r.column+'=?');values.push(JSON.stringify(r.state))}}

  // CAS against both the activity version and the actual master schedule.
  const changed=await db.prepare("UPDATE qbo_activity SET "+sets.join(',')+" WHERE response_id=? AND version=? AND qbo_type='Meeting' AND approval_status='APPROVED' AND EXISTS(SELECT 1 FROM qbo_records q WHERE q.id=qbo_activity.response_id AND q.qbo='Meeting' AND q.is_approved=1 AND q.actual_date=? AND q.meeting_time=? AND q.time_zone=? AND q.updated_at IS ?)").bind(...values,event.response_id,row.version,row.actual_date,row.meeting_time,row.time_zone,row.updated_at).run();
  if(Number(changed?.meta?.changes??changed?.changes??0)===1)return {ok:true,reason:r.reason||'stored',historyOnly:Boolean(r.historyOnly),discrepancy:r.discrepancy,...(identity?{masterUpdatedAt:row.updated_at}:{})};
 }
 throw Error('Concurrent Viktor evidence update; retry delivery');
}
// Reply once per compact delivery, in the original thread. Do not mention
// Viktor (or Chuck), repeat private evidence, or invite conversational AI.
async function compactReceipt(event,env,record,result,dryRun){
 if(!env?.SLACK_BOT_TOKEN||!slackMessageUtc(event.ts))return;
 const threadTs=slackMessageUtc(event.thread_ts)?event.thread_ts:event.ts;
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('mis-receipt:'+event.channel+':'+event.ts)));
 digest[6]=(digest[6]&15)|64;digest[8]=(digest[8]&63)|128;
 const h=Array.from(digest.slice(0,16),x=>x.toString(16).padStart(2,'0')).join('');
 const clientMsgId=h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
 const heading=dryRun?'Viktor TEST': 'Viktor SYNC';
 const rid=Number.isSafeInteger(record?.response_id)?' | #'+record.response_id:'';
 const verdict=result.ok?'PASS':result.retained?'UNRESOLVED':'REJECTED';
 const text='*'+heading+' '+verdict+rid+'* — '+result.reason+(dryRun?'. No meeting records changed.':result.applied?(record?.status==='CANCELLED'?'. Meeting cancelled.':record?.status==='DECLINED'?'. Meeting declined.':'. Schedule synchronized.'):result.ok?'. Evidence retained; canonical schedule/outcome unchanged.':result.retained?'. Retained for review; no QBO modified.':'. No evidence saved.');
 try{await postSlackMessage(env.SLACK_BOT_TOKEN,event.channel,text,{threadTs,clientMsgId})}catch{console.warn('Viktor MIS receipt delivery failed')}
}
export async function handleViktorSyncEvent(event,env){
 if(await handleViktorDailyRsvp(event,env))return true;
 if(!isViktorSyncEvent(event,env))return false;
 const mode=syncMode(env);
 // Consume explicitly marked messages even while disabled; never invoke AI.
 if(mode==='off')return true;
 if(hasCompactSyncMarker(event)){
  // Never treat quoted examples as actual records or fall back to JSON/AI
  // if a compact footer is malformed or conflicts with another envelope.
  if(!hasUnquotedCompactSyncMarker(event))return true;
  const compact=readCompactSync(event);
  if(!compact){
   console.warn('Viktor MIS: invalid compact footer');
   await compactReceipt(event,env,null,{ok:false,reason:'invalid-compact-footer'},true);
   return true;
  }
  const dryRun=mode!=='live'||compact.mode!=='live';
  const input=compact.record,identity=compact.identity||null;
  const db=env.CHUCK_DATA_DB;
  if(identity){
   const claim=await claimViktorInbox(db,event,input,identity,{dryRun});
   if(!claim.ok||claim.status!=='pending'){
    const receipt={ok:claim.ok&&claim.status==='stored',retained:claim.ok,reason:claim.reason,applied:claim.applied};
    await compactReceipt(event,env,input,receipt,dryRun);
    return true;
   }
  }
  const result=identity&&(identity.legacy||input.response_id===null)
   ?await checkViktorIdentity(db,input,identity)
   :await saveViktorEvidence(env,input,{dryRun,compact:true,identity});
  let move=null;
  if(!dryRun&&result.ok){
   if(input.status==='RESCHEDULED'&&!result.historyOnly)
    move=await applyVerifiedViktorCanonical(env,input,{sameEventMove:true,...(identity?{expectedMasterUpdatedAt:result.masterUpdatedAt}:{})});
   if(input.status==='DECLINED'&&identity&&!identity.legacy&&!result.historyOnly)
    move=await applyVerifiedViktorDecline(env,input,identity,result.masterUpdatedAt);
   if(input.status==='CANCELLED'&&identity&&!identity.legacy&&!result.historyOnly)
    move=await applyVerifiedViktorCanonical(env,input,{verifiedCancellation:true,expectedMasterUpdatedAt:result.masterUpdatedAt});
   if(!result.historyOnly)await deliverMisDiscrepancy(env,input.response_id).catch(()=>{});
  }
  let receipt=move?{...result,applied:move.applied,reason:move.applied?(input.status==='CANCELLED'?'cancelled':input.status==='DECLINED'?'declined':'rescheduled'):move.reason}:result;
  if(identity&&!dryRun)receipt=await finishViktorInbox(db,input,receipt);
  console.info('Viktor MIS receipt',JSON.stringify({response_id:input.response_id,ok:receipt.ok,reason:receipt.reason,mode:dryRun?'dry-run':'live',format:'compact',applied:receipt.applied??false}));
  // v2 has an explicit durable receipt. Preserve legacy silent success.
  if(identity||dryRun||!result.ok||(move&&!move.applied&&move.reason!=='already-rescheduled'))await compactReceipt(event,env,input,receipt,dryRun);
  return true;
 }
 const records=readSyncEnvelope(event);
 if(!records){console.warn('Viktor MIS: invalid envelope');return true}
 for(const input of records){
  const result=await saveViktorEvidence(env,input,{dryRun:mode==='dry-run'});
  if(mode==='live'&&result.ok){
   const validated=validateSyncRecord(input);
   if(validated)await applyVerifiedViktorCanonical(env,validated);
   await deliverMisDiscrepancy(env,input.response_id).catch(()=>{});
  }
  console.info('Viktor MIS receipt',JSON.stringify({response_id:Number.isSafeInteger(input?.response_id)?input.response_id:null,ok:result.ok,reason:result.reason,mode}));
 }
 return true;
}
