// Reads and receipts for meeting outcome reminders. No table of its own:
// - one receipt per meeting attempt in qbo_records.workflow_delivery_json, claimed by
//   compare-and-swap like the outcome notices;
// - one row per pre-EOD list in chuck_report_pilot_runs, unique by its primary key;
// - AM assignments stay in qbo_activity and pm_assignment_dm_outbox.
import {responseIdForStorage} from './integerRid.js';
import {listOrgPeople} from '../../data/db/organization/store.js';

const clean=v=>String(v??'').trim();
const parse=v=>{try{return JSON.parse(v||'null')}catch{return null}};
const changed=r=>Number(r?.meta?.changes??r?.changes??0)>0;
const db=env=>env.CHUCK_DATA_DB;
export const RECEIPT_PREFIX='OUTCOME_REMINDER_';
export const RUN_PREFIX='outcomes:pending:';

const FIELDS="q.id response_id,q.account,q.company_name,q.client_id,q.actual_date,q.meeting_time,q.time_zone,"+
  "q.meeting_datetime_ct,q.verdict,q.event,q.canonical_status,q.approved,q.is_approved,q.is_show,q.is_no_show,"+
  "q.is_cancelled,q.is_rescheduled,q.refresh_run_id,q.updated_at,q.workflow_source_channel_id,q.workflow_submission_id,"+
  "a.approval_status,a.version activity_version,a.assigned_pm_member_id,a.pm_prospect_showed,a.pm_client_showed,a.pm_attempt_key,"+
  "EXISTS(SELECT 1 FROM qbo_admin_archives ar WHERE ar.record_id=q.id AND ar.restored_at IS NULL) archived,"+
  "(SELECT json_object('id',json_extract(e.value,'$.data.event_id'),'date',json_extract(e.value,'$.data.new.date')) "+
    "FROM json_each(a.journey_events_json) e WHERE json_extract(e.value,'$.data.event_type')='RESCHEDULED' "+
    "ORDER BY json_extract(e.value,'$.data.happened_at_utc') DESC LIMIT 1) last_reschedule,"+
  "(SELECT json_group_object(d.key,json(d.value)) FROM json_each(coalesce(q.workflow_delivery_json,'{}')) d "+
    "WHERE d.key>='"+RECEIPT_PREFIX+"' AND d.key<'OUTCOME_REMINDER`') receipts";
const FROM=" FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id AND a.qbo_type='Meeting' "+
  "WHERE q.qbo='Meeting' AND q.record_type='Meeting' AND ";
const shape=r=>{
  const {last_reschedule,receipts,...row}=r,move=parse(last_reschedule);
  return {...row,response_id:String(r.response_id),last_reschedule_event_id:clean(move?.id),
    last_reschedule_new_date:clean(move?.date),receipts:parse(receipts)||{}};
};
/** Meetings scheduled in a short date range, by the existing (actual_date, status) index. */
export async function loadMeetingsBetween(env,from,to){
  const r=await db(env).prepare('SELECT '+FIELDS+FROM+'q.actual_date BETWEEN ? AND ? ORDER BY q.actual_date,q.id LIMIT 400').bind(from,to).all();
  return (r.results||[]).map(shape);
}
export async function loadMeeting(env,responseId){
  const id=responseIdForStorage(env,responseId);
  if(!id)return null;
  const r=await db(env).prepare('SELECT '+FIELDS+FROM+'q.id=? LIMIT 1').bind(id).first();
  return r?shape(r):null;
}
/** AM/PM directory plus current client-level PM allocations. */
export async function loadOwnership(env){
  const [team,clients]=await Promise.all([listOrgPeople(env,{team:'APM'}),
    db(env).prepare("SELECT t.client_id,u.slack_member_id member_id FROM client_team_assignments t "+
      "JOIN user_registry u ON u.user_id=t.pm_id WHERE t.pm_id IS NOT NULL "+
      "AND coalesce(json_extract(t.current_assignment,'$.PM.evidence_status'),'')<>'CONFLICT_REVIEW'").all()]);
  return {people:new Map(team.map(p=>[p.member_id,p])),
    clientPms:new Map((clients.results||[]).map(c=>[Number(c.client_id),clean(c.member_id)]))};
}

const path=key=>'$."'+key+'"';
/** Replace one receipt only if it is still exactly what was read. With `guard`, the meeting
 * must also be unchanged since it was judged pending: this is the once-per-attempt claim. */
export async function swapReceipt(env,responseId,key,previous,next,guard=null){
  const w=await db(env).prepare("UPDATE qbo_records SET workflow_delivery_json=json_set(coalesce(workflow_delivery_json,'{}'),?,json(?)) "+
    "WHERE id=? AND qbo='Meeting' AND json_extract(workflow_delivery_json,?) IS ?"+
    (guard?" AND updated_at IS ? AND EXISTS(SELECT 1 FROM qbo_activity a WHERE a.response_id=qbo_records.id AND a.version=?)":''))
    .bind(path(key),JSON.stringify(next),String(responseId),path(key),previous?JSON.stringify(previous):null,
      ...(guard?[guard.updated_at,guard.activity_version]:[])).run();
  return changed(w);
}

export const runKey=(channel,date)=>RUN_PREFIX+channel+':'+date;
const NOTE='PENDING_REMINDER ';
const shapeRun=r=>r?{...r,channel:clean(r.report_key).split(':')[2]||'',
  note:clean(r.error_message).startsWith(NOTE)?parse(clean(r.error_message).slice(NOTE.length))||{}:{}}:null;
const RUN="SELECT report_key,business_date,status,created_at_utc,posted_at_utc,slack_ts,error_message FROM chuck_report_pilot_runs WHERE ";
export async function readRun(env,key){
  return shapeRun(await db(env).prepare(RUN+'report_key=?').bind(key).first());
}
/** Recent lists that still show pending meetings and therefore may need an edit. */
export async function openRuns(env,sinceDate){
  const r=await db(env).prepare(RUN+"business_date>=? AND report_type='outcomes' AND substr(report_key,1,"+RUN_PREFIX.length+")='"+RUN_PREFIX+"' "+
    "AND status='posted' AND slack_ts IS NOT NULL ORDER BY business_date DESC LIMIT 20").bind(sinceDate).all();
  return (r.results||[]).map(shapeRun).filter(x=>x.note.pending!==0&&!x.note.gone);
}
export async function claimRun(env,key,date,now){
  const at=new Date(now).toISOString();
  const fresh=await db(env).prepare("INSERT OR IGNORE INTO chuck_report_pilot_runs (report_key,report_type,business_date,status,created_at_utc) VALUES (?,'outcomes',?,'claim',?)")
    .bind(key,date,at).run();
  return changed(fresh);
}
/** Compare-and-swap on the run's status and stamp, so only one worker moves it forward. */
export async function swapRun(env,run,next){
  const w=await db(env).prepare("UPDATE chuck_report_pilot_runs SET status=?,created_at_utc=?,posted_at_utc=?,slack_ts=?,error_message=? "+
    "WHERE report_key=? AND status=? AND created_at_utc=? AND error_message IS ?")
    .bind(next.status??run.status,next.created_at_utc??run.created_at_utc,next.posted_at_utc??run.posted_at_utc??null,
      next.slack_ts??run.slack_ts??null,next.note?NOTE+JSON.stringify(next.note):next.message??run.error_message??null,
      run.report_key,run.status,run.created_at_utc,run.error_message??null).run();
  return changed(w);
}

/** Slack messages already sent for assignments made with Notify AM. */
export async function loadAssignmentDms(env,responseId){
  const r=await db(env).prepare("SELECT o.request_id,o.assigned_pm_member_id,o.slack_channel_id,o.slack_message_ts "+
    "FROM pm_assignment_dm_outbox o WHERE o.response_id=? AND o.status='SENT' AND o.slack_message_ts IS NOT NULL "+
    "AND EXISTS(SELECT 1 FROM qbo_activity a,json_each(a.journey_events_json) e WHERE a.response_id=o.response_id "+
    "AND json_extract(e.value,'$.data.event_id')='pm-assign:'||o.request_id AND json_extract(e.value,'$.data.source')='SLACK_NOTIFY_AM')")
    .bind(responseIdForStorage(env,responseId)).all();
  return r.results||[];
}
