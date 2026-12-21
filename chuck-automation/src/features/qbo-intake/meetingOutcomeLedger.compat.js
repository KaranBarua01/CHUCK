// Historical non-strict test fixture; not reachable from canonical production Worker.
// Canonical PM outcome history for numeric QFR meetings. Never writes workbook-owned qbo_records.
// The existing A-series OPS_MEETING_OUTCOME log remains authoritative until its migration.
import {isLegacyQfrMeetingId} from './meetingCatalog.js';
import {validateOpsMeetingOutcome} from './opsMeetingUpdateViews.js';
import {readTwoTableQfrOutcomeHistory,readTwoTableQfrOutcomeAttempt,saveTwoTableQfrMeetingOutcome} from './twoTableQfrOutcome.js';
import {meetingAttendanceVerdict} from './meetingOutcomeRule.js';
const twoTables=env=>String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()==='true';

const clean=value=>String(value??'').trim();
const isEnabled=env=>String(env?.CHUCK_QFR_MEETING_OUTCOME_LEDGER_ENABLED||'').toLowerCase()==='true';
export const legacyOutcomeLedgerEnabled=isEnabled;
export const legacyAttemptKey=row=>{
  const key=['qfr',clean(row?.actual_date),clean(row?.meeting_time),clean(row?.time_zone)].join('|');
  if(key.length>180||key.length<12)throw Error('Invalid QFR meeting attempt identity');
  return key;
};
const getDb=env=>{
  const db=env?.CHUCK_DATA_DB;
  if(!db?.prepare)throw Error('Missing meeting-outcome D1 binding');
  return db;
};
export async function readLegacyOutcomeHistory(env,row,{limit=20}={}){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || twoTables(env)))return readTwoTableQfrOutcomeHistory(env,row,{limit});
  if(!isLegacyQfrMeetingId(row?.response_id)||!isEnabled(env))return [];
  const attempt=legacyAttemptKey(row);
  const n=Math.max(1,Math.min(50,Number(limit)||20));
  const result=await getDb(env).prepare(
    "SELECT event_id,response_id,source_system,attempt_key,source_event_id,event_kind,"+
    "prospect_showed,client_showed,verdict,ops_rating,notes,recorded_by_member_id,"+
    "recorded_at_utc,previous_event_id,meeting_date_snapshot,meeting_time_snapshot,time_zone_snapshot "+
    "FROM meeting_outcome_ledger WHERE response_id=? AND source_system='QFR' AND attempt_key=? "+
    "ORDER BY recorded_at_utc DESC,event_id DESC LIMIT ?"
  ).bind(row.response_id,attempt,n).all();
  return result?.results||[];
}
export async function readLegacyOutcomeAttempt(env,row){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || twoTables(env)))return readTwoTableQfrOutcomeAttempt(env,row);
  const history=await readLegacyOutcomeHistory(env,row,{limit:20});
  const db=getDb(env);
  const latest=await db.prepare(
    "SELECT e.* FROM meeting_outcome_current e "+
    "WHERE e.response_id=? AND e.source_system='QFR' AND e.attempt_key=? LIMIT 1"
  ).bind(row.response_id,legacyAttemptKey(row)).first();
  return {attemptKey:legacyAttemptKey(row),history,
    prior:latest?{
      event_id:latest.event_id,
      prospect_showed:Boolean(latest.prospect_showed),
      client_showed:Boolean(latest.client_showed),
      rating:latest.ops_rating,
      notes:latest.notes,
      updated_by:latest.recorded_by_member_id,
      updated_at:latest.recorded_at_utc
    }:null};
}
export async function saveLegacyMeetingOutcome(env,{row,actor,viewId,attemptKey,form}){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || twoTables(env)))return saveTwoTableQfrMeetingOutcome(env,{row,actor,viewId,attemptKey,form});
  if(!isEnabled(env))return {ok:false,reason:'feature-disabled'};
  if(!isLegacyQfrMeetingId(row?.response_id)||!clean(actor)||!clean(viewId))
    return {ok:false,reason:'invalid-request'};
  if(Object.keys(validateOpsMeetingOutcome(form)).length)
    return {ok:false,reason:'validation'};
  if(attemptKey!==legacyAttemptKey(row))return {ok:false,reason:'rescheduled'};
  const db=getDb(env);
  const eventId='ops-qfr-outcome:v1:'+clean(row.response_id)+':'+clean(viewId);
  const original=await db.prepare("SELECT event_id FROM meeting_outcome_ledger WHERE event_id=? LIMIT 1")
    .bind(eventId).first();
  if(original)return {ok:true,already:true,eventId};
  const history=await readLegacyOutcomeHistory(env,row,{limit:1});
  const prior=history[0]||null;
  const ps=form.prospectShowed==='YES'?1:0;
  const cs=form.clientShowed==='YES'?1:0;
  const verdict=meetingAttendanceVerdict(ps,cs);
  const rating=clean(form.rating)?Number(form.rating):null;
  const notes=clean(form.notes);
  const now=new Date().toISOString();
  // One conditional INSERT, idempotent by Slack view ID. Refuse stale QFR refreshes,
  // changed meeting schedules or a previously corrected latest event.
  const sql="INSERT INTO meeting_outcome_ledger "+
    "(event_id,response_id,source_system,attempt_key,source_event_id,event_kind,"+
    "prospect_showed,client_showed,verdict,ops_rating,notes,recorded_by_member_id,"+
    "recorded_at_utc,previous_event_id,meeting_date_snapshot,meeting_time_snapshot,time_zone_snapshot) "+
    "SELECT ?,q.id,'QFR',?,?,?,?,?,?,?,?,?,?,?,?,?,? "+
    "FROM qbo_records q WHERE q.id=? AND q.id NOT GLOB '*[^0-9]*' "+
    "AND q.record_type='Meeting' AND q.qbo='Meeting' AND q.is_approved=1 "+
    "AND COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK' "+
    "AND q.updated_at=? AND COALESCE(q.actual_date,'')=? "+
    "AND COALESCE(q.meeting_time,'')=? AND COALESCE(q.time_zone,'')=? ";
  const args=[eventId,attemptKey,eventId,prior?'CORRECTION':'RECORD',
    ps,cs,verdict,rating,notes,actor,now,prior?.event_id||null,
    row.actual_date||null,row.meeting_time||null,row.time_zone||null,
    row.response_id,row.updated_at,clean(row.actual_date),clean(row.meeting_time),clean(row.time_zone)];
  try{
    const saved=await db.prepare(sql).bind(...args).run();
    // D1 meta.changes includes AFTER-trigger writes into qbo_activity.
    // A successful ledger INSERT can count 2+ changes. Zero means the
    // conditional source guard rejected it; keep that rejection intact.
    if(Number(saved?.meta?.changes??saved?.changes??0)<1)
      return {ok:false,reason:'stale-or-not-authorized'};
    return {ok:true,already:false,eventId,verdict,
      audit:{prospect_showed:Boolean(ps),client_showed:Boolean(cs),rating,notes,
        recorded_by:actor,previous:prior?{event_id:prior.event_id}:null}};
  }catch(error){
    const duplicate=await db.prepare("SELECT event_id FROM meeting_outcome_ledger WHERE event_id=? LIMIT 1")
      .bind(eventId).first().catch(()=>null);
    if(duplicate)return {ok:true,already:true,eventId};
    // A separate modal already corrected the same attempt; no destructive overwrite.
    return {ok:false,reason:'conflict-or-database-failure'};
  }
}
