// Meeting outcome reminders: the one eligibility, timing and responsibility rule set
// shared by the individual reminder, the pre-EOD list, the EOD summary and the buttons.
// Pure functions only; no Slack or D1 access.
import {calculateQboMeetingTime} from './meetingTime.js';
import {closedMeetingDisposition} from './meetingCancellation.js';
import {isAuthorizedOpsPerson} from './commandAccess.js';

const clean=v=>String(v??'').trim();
const norm=v=>clean(v).toLowerCase().replace(/[-_]+/g,' ').replace(/\s+/g,' ');
export const OUTCOME_GRACE_MS=30*60*1000;
export const SLACK_MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const COMPLETED=new Set(['show','no show','showed','no showed','attended','completed']);

/** Independent switches, in one setting because this Worker is close to Cloudflare's limit of
 * 128 text settings. Nothing is sent without valid JSON and a valid activation timestamp. */
export function outcomeReminderSettings(env){
  let set={};
  try{set=JSON.parse(clean(env?.CHUCK_OUTCOME_REMINDERS_JSON)||'{}')||{};}
  catch{console.error('CHUCK_OUTCOME_REMINDERS_JSON is not valid JSON; outcome reminders are off');}
  const activeFrom=Date.parse(clean(set.active_from_utc));
  const active=Number.isFinite(activeFrom);
  return {active,activeFrom:active?activeFrom:null,
    individual:active&&set.individual===true,
    consolidated:active&&set.daily_list===true,
    notifyAm:active&&set.notify_am===true,
    dryRun:set.dry_run===true,
    fallbackMemberId:clean(env?.CHUCK_OUTCOME_FALLBACK_MEMBER_ID)};
}

/** No source stores a meeting length today, so the system's standard slot length applies. */
export function meetingDurationMinutes(row,env){
  const recorded=Number(row?.duration_minutes),standard=Number(env?.QFR_SLOT_MINUTES);
  if(Number.isInteger(recorded)&&recorded>0&&recorded<=600)return recorded;
  return Number.isInteger(standard)&&standard>0&&standard<=600?standard:30;
}
function instant(date,time,zone){
  try{return calculateQboMeetingTime(date,time,zone).epoch_ms;}catch{return null;}
}
/** Scheduled window of the current attempt. The prospect-local schedule and the stored CT time
 * normally agree; when they do not, the later one is used so a reminder is never early. */
export function meetingWindow(row,env){
  const ct=/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(clean(row?.meeting_datetime_ct));
  const starts=[instant(row?.actual_date,row?.meeting_time,row?.time_zone),
    ct?instant(ct[1],ct[2],'America/Chicago'):null].filter(Number.isFinite);
  if(!starts.length)return null;
  const start=Math.max(...starts),end=start+meetingDurationMinutes(row,env)*60000;
  return {start,end,due:end+OUTCOME_GRACE_MS};
}

export const isNativeMeeting=row=>clean(row?.refresh_run_id)==='CHUCK_SLACK';
/** The outcome workflow's own attempt key (readTwoTableOpsOutcomeAttempt / legacyAttemptKey). */
export function outcomeAttemptKey(row){
  if(isNativeMeeting(row))return clean(row?.last_reschedule_event_id)||'original';
  return ['qfr',clean(row?.actual_date),clean(row?.meeting_time),clean(row?.time_zone)].join('|');
}
/** Reminder identity of an attempt: also separates a corrected or repeated slot. */
export function reminderAttemptIdentity(row,env){
  const w=meetingWindow(row,env);
  return w?[outcomeAttemptKey(row),clean(row?.last_reschedule_event_id)||'original',new Date(w.start).toISOString()].join('|'):null;
}
/** PENDING only when the current attempt can take, and still needs, an official outcome.
 * A missing outcome is never read as a No Show. */
export function outcomeState(row,env){
  if(!row||Number(row.archived)===1)return 'ARCHIVED';
  if(Number(row.is_approved)!==1||row.approval_status!=='APPROVED'||norm(row.approved)!=='yes')return 'NOT_APPROVED';
  if(norm(row.account)==='test manufacturing'||norm(row.company_name)==='test')return 'NOT_OPERATIONAL';
  if(isNativeMeeting(row)&&(!clean(row.workflow_source_channel_id)||!clean(row.workflow_submission_id)||
    clean(row.workflow_source_channel_id)===clean(env?.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID)))return 'NOT_OPERATIONAL';
  const closed=closedMeetingDisposition(row);
  if(closed)return closed.toUpperCase();
  const recorded=row.pm_prospect_showed!==null&&row.pm_prospect_showed!==undefined&&
    (isNativeMeeting(row)||clean(row.pm_attempt_key)===outcomeAttemptKey(row));
  if(recorded||Number(row.is_show)===1||Number(row.is_no_show)===1||
    COMPLETED.has(norm(row.verdict))||COMPLETED.has(norm(row.canonical_status)))return 'COMPLETED';
  return 'PENDING';
}
/** Marked Rescheduled, but no recorded reschedule set the date it now carries. Surfaced, never guessed. */
export function replacementDateMissing(row){
  const marked=[row?.verdict,row?.event,row?.canonical_status].some(v=>norm(v)==='rescheduled')||Number(row?.is_rescheduled)===1;
  return marked&&(!clean(row?.last_reschedule_event_id)||
    Boolean(clean(row?.last_reschedule_new_date))&&clean(row.last_reschedule_new_date)!==clean(row.actual_date));
}

/**
 * Who should record this meeting's outcome.
 * 1. The meeting's own assigned AM. 2. A client-level PM allocation (older APM allocations
 * do not count: Karan, 27 Dec 2026). 3. The fallback (Baruch), who can assign it.
 * `people` maps Slack member IDs to active directory records of the AM/PM team.
 */
export function resolveOutcomeOwner(row,{people,clientPms,fallbackMemberId}){
  const eligible=id=>SLACK_MEMBER.test(id)&&isAuthorizedOpsPerson(people.get(id));
  const own=clean(row?.assigned_pm_member_id);
  const account=own?'':clean(clientPms?.get(Number(row?.client_id)));
  const candidate=own||account;
  if(candidate&&eligible(candidate))
    return {memberId:candidate,name:clean(people.get(candidate).name),source:own?'MEETING':'CLIENT',assigned:true,reason:''};
  const reason=!candidate?'NO_AM_ASSIGNED':!SLACK_MEMBER.test(candidate)?'AM_SLACK_ID_INVALID':
    !people.has(candidate)?'AM_NOT_IN_DIRECTORY':Number(people.get(candidate).active)!==1?'AM_INACTIVE':'AM_NOT_ELIGIBLE';
  const fallback=eligible(fallbackMemberId)?fallbackMemberId:'';
  return {memberId:fallback,name:fallback?clean(people.get(fallback).name):'',source:'FALLBACK',assigned:false,
    reason:fallback?reason:reason+'+FALLBACK_UNAVAILABLE'};
}
