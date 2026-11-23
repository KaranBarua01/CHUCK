// Historical non-strict test fixture; not reachable from canonical production Worker.
// One immutable D1 event per Ops outcome submission, plus a current status
// projection in qbo_tracker_test. No official qbo_records or QFR workbook writes.
// Prospect/client attendance and Ops rating (1-10) are distinct from TL rating.
import {isChuckMeetingRid} from './rid.js';
import {isLegacyQfrMeetingId,loadApprovedLegacyMeeting,listApprovedProductionMeetings} from './meetingCatalog.js';
import {qboIsTestOrigin} from './commandAccess.js';
import {validateOpsMeetingOutcome} from './opsMeetingUpdateViews.js';
import {qboProductionUpsertStatement} from './qboProductionWriter.js';
import {qboCompanyRolloutEnabled} from './commandAccess.js';
import {loadTwoTableOpsMeeting,listTwoTableOpsMeetingsByDate,readTwoTableOpsOutcomeAttempt,saveTwoTableOpsMeetingOutcome} from './twoTableChuckPmOutcome.js';
const strict=env=>String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()==='true';
import {canonicalMeetingEnabled,canonicalMeetingColumns,hydrateCanonicalMeeting,
  canonicalMeetingSourceId,CANONICAL_OWNERSHIP_SQL} from './canonicalMeeting.js';

const clean=v=>String(v??'').trim();
const parse=v=>{try{return JSON.parse(v||'{}')}catch{return{}}};
const changes=r=>Number(r?.meta?.changes??r?.changes??0);
// Show denotes a meeting that actually occurred, not just one attendee arriving.
// Retain the independent attendance booleans in the immutable event.
export const opsOutcomeVerdict=(prospectShowed,clientShowed)=>
  prospectShowed===true&&clientShowed===true?'Show':'No Show';

function db(env){
  if(!env?.CHUCK_DATA_DB?.prepare||!env?.CHUCK_DATA_DB?.batch)
    throw Error('CHUCK_DATA_DB is unavailable.');
  return env.CHUCK_DATA_DB;
}
const opsLiveRecordMode=(env,origin)=>canonicalMeetingEnabled(env,origin);
const legacyLiveMode=(env,origin)=>Boolean(qboCompanyRolloutEnabled(env)&&origin&&
  origin!==clean(env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID));
const recordJoin=(env,origin)=>legacyLiveMode(env,origin)
  ?" JOIN qbo_records q ON q.id=i.response_id AND q.refresh_run_id='CHUCK_SLACK' ":'';
const recordSourceFilter=(env,origin)=>legacyLiveMode(env,origin)?'i.source_channel_id<>?':'i.source_channel_id=?';
const recordSourceValue=(env,origin)=>clean(legacyLiveMode(env,origin)
  ?env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID
  :env.CHUCK_OPS_MEETING_UPDATE_PILOT_CHANNEL_ID);
export async function loadOpsMeeting(env,responseId,originChannel=''){
  if(isLegacyQfrMeetingId(responseId)){
    if(!qboCompanyRolloutEnabled(env)||qboIsTestOrigin(env,originChannel))return null;
    return loadApprovedLegacyMeeting(env,responseId);
  }
  if(!isChuckMeetingRid(responseId))return null;
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || strict(env)))return loadTwoTableOpsMeeting(env,responseId,originChannel);
  if(opsLiveRecordMode(env,originChannel)){
    const result=await db(env).prepare(
      'SELECT i.*, '+canonicalMeetingColumns('q')+' '+
      'FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id ' +
      'JOIN qbo_intake_submissions i ON i.response_id=q.id '+
      "WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED' AND q.id=? AND "+CANONICAL_OWNERSHIP_SQL+
      " AND i.approval_status='APPROVED' AND i.qbo_type='Meeting' "+
      'AND i.source_channel_id<>? LIMIT 1'
    ).bind(responseId,canonicalMeetingSourceId(env)).first();
    return hydrateCanonicalMeeting(result);
  }
  return db(env).prepare(
    'SELECT i.*,t.updated_at AS tracker_updated_at,'+
    't.meeting_datetime_ct,t.meeting_datetime_ist,t.canonical_status,t.verdict,'+
    't.is_show,t.is_no_show,t.is_cancelled,t.is_rescheduled '+
    'FROM qbo_intake_submissions i JOIN qbo_tracker_test t ON t.id=i.response_id '+
    recordJoin(env,originChannel)+
    "WHERE i.response_id=? AND i.qbo_type='Meeting' AND i.approval_status='APPROVED' " +
    'AND '+recordSourceFilter(env,originChannel)+' LIMIT 1'
  ).bind(responseId,recordSourceValue(env,originChannel)).first();
}
export async function listOpsMeetingsByDate(env,date,originChannel=''){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Invalid CT meeting date');
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || strict(env)))return qboIsTestOrigin(env,originChannel)
    ?listTwoTableOpsMeetingsByDate(env,date,originChannel)
    :listApprovedProductionMeetings(env,date,{limit:96});
  if(opsLiveRecordMode(env,originChannel)){
    return listApprovedProductionMeetings(env,date,{limit:96});
  }
  const result=await db(env).prepare(
    'SELECT i.response_id,i.account,i.company_name,i.prospect_name,i.actual_date,'+
    't.meeting_datetime_ct,t.canonical_status '+
    'FROM qbo_intake_submissions i JOIN qbo_tracker_test t ON t.id=i.response_id '+
    recordJoin(env,originChannel)+
    "WHERE i.qbo_type='Meeting' AND i.approval_status='APPROVED' "+
    "AND (i.response_id LIKE 'A%' OR i.response_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]-*') AND "+recordSourceFilter(env,originChannel)+" "+
    "AND SUBSTR(COALESCE(NULLIF(t.meeting_datetime_ct,''),i.actual_date),1,10)=? "+
    'ORDER BY t.meeting_datetime_ct ASC,i.response_id ASC LIMIT 96'
  ).bind(recordSourceValue(env,originChannel),date).all();
  return (result?.results||[]).filter(row=>isChuckMeetingRid(row.response_id));
}
export function ctMeetingDate(row){
  return clean(row?.meeting_datetime_ct||row?.actual_date).slice(0,10);
}
export async function readOpsOutcomeAttempt(env,row){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || strict(env)))return readTwoTableOpsOutcomeAttempt(env,row);
  const database=db(env);
  const latestSchedule=await database.prepare(
    "SELECT event_id FROM qbo_intake_events WHERE submission_id=? "+
    "AND event_type='RESCHEDULED' ORDER BY happened_at DESC,event_id DESC LIMIT 1"
  ).bind(row.submission_id).first();
  const attemptKey=latestSchedule?.event_id||'original';
  const existing=await database.prepare(
    "SELECT event_id,actor_member_id,happened_at,details_json FROM qbo_intake_events "+
    "WHERE submission_id=? AND event_type='OPS_MEETING_OUTCOME' "+
    "AND json_extract(details_json,'$.attempt_key')=? "+
    "ORDER BY happened_at DESC,event_id DESC LIMIT 1"
  ).bind(row.submission_id,attemptKey).first();
  return {attemptKey,prior:existing?{...parse(existing.details_json),
    event_id:existing.event_id,updated_by:existing.actor_member_id,
    updated_at:existing.happened_at}:null};
}
export function opsOutcomeAudit(row,actor,value,attemptKey,prior=null){
  const rating=value.rating?Number(value.rating):null;
  return {
    source:'CHUCK_SLACK_OPS',response_id:row.response_id,
    attempt_key:attemptKey,
    meeting:{date:row.actual_date,time:row.meeting_time,timezone:row.time_zone,
      ct:row.meeting_datetime_ct||'',ist:row.meeting_datetime_ist||''},
    prospect_showed:value.prospectShowed==='YES',
    client_showed:value.clientShowed==='YES',
    rating,notes:clean(value.notes),
    previous:prior?{event_id:prior.event_id,prospect_showed:prior.prospect_showed,
      client_showed:prior.client_showed,rating:prior.rating,notes:prior.notes}:null,
    recorded_by:actor
  };
}
// The official UPDATE is followed by an audit insertion in a D1 atomic batch.
// If the UPDATE does not match the canonical row/version, the audit INSERT
// deliberately fails its NOT NULL submission_id constraint: the whole batch
// rolls back, rather than recording a phantom meeting outcome.
async function saveCanonicalOutcome(env,{database,row,actor,eventId,audit,verdict,attemptKey}){
  const now=new Date(Math.max(Date.now(),
    (Date.parse(row.canonical_updated_at)||0)+1,
    (Date.parse(row.updated_at)||0)+1)).toISOString();
  const testChannel=canonicalMeetingSourceId(env);
  const sourceGuard="i.submission_id=? AND i.response_id=q.id AND i.approval_status='APPROVED' "+
    "AND i.qbo_type='Meeting' AND i.source_channel_id<>? AND i.updated_at=? "+
    "AND COALESCE((SELECT e.event_id FROM qbo_intake_events e "+
      "WHERE e.submission_id=i.submission_id AND e.event_type='RESCHEDULED' "+
      "ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 1),'original')=?";
  const statements=[
    database.prepare(
      'UPDATE qbo_records AS q SET verdict=?,canonical_status=?,is_show=?,is_no_show=?,'+
      'is_cancelled=0,updated_at=? WHERE q.id=? AND '+CANONICAL_OWNERSHIP_SQL+
      ' AND updated_at=? AND actual_date=? AND meeting_time=? AND time_zone=? '+
      'AND EXISTS (SELECT 1 FROM qbo_intake_submissions i WHERE '+sourceGuard+')'
    ).bind(verdict,verdict,verdict==='Show'?1:0,verdict==='No Show'?1:0,
      now,row.response_id,row.canonical_updated_at,row.actual_date,row.meeting_time,
      row.time_zone,row.submission_id,testChannel,row.updated_at,attemptKey),
    database.prepare(
      'INSERT INTO qbo_intake_events '+
      '(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) '+
      "VALUES (?,CASE WHEN EXISTS (SELECT 1 FROM qbo_records q "+
      'JOIN qbo_intake_submissions i ON i.response_id=q.id '+
      'WHERE '+CANONICAL_OWNERSHIP_SQL+
      ' AND i.submission_id=? AND i.source_channel_id<>? AND i.updated_at=? '+
      'AND q.id=? AND q.updated_at=? AND q.verdict=? AND q.canonical_status=?) '+
      "THEN ? ELSE NULL END,'OPS_MEETING_OUTCOME',?,?,?)"
    ).bind(eventId,row.submission_id,testChannel,row.updated_at,
      row.response_id,now,verdict,verdict,row.submission_id,actor,now,
      JSON.stringify(audit))
  ];
  const result=await database.batch(statements);
  if(changes(result?.[0])!==1||changes(result?.[1])!==1)
    return {ok:false,reason:'stale-or-concurrent'};
  return {ok:true,already:false,eventId,audit,verdict};
}
export async function saveOpsMeetingOutcome(env,{row,actor,viewId,attemptKey,form,originChannel=''}){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || strict(env)))return saveTwoTableOpsMeetingOutcome(env,{row,actor,viewId,attemptKey,form,originChannel});
  const errors=validateOpsMeetingOutcome(form);
  if(Object.keys(errors).length)return {ok:false,reason:'validation',errors};
  if(!isChuckMeetingRid(row?.response_id)||!clean(actor)||!clean(viewId))
    return {ok:false,reason:'invalid-request'};
  const database=db(env),eventId='ops-outcome:v1:'+row.submission_id+':'+clean(viewId);
  const earlier=await database.prepare(
    "SELECT event_id FROM qbo_intake_events WHERE event_id=? AND event_type='OPS_MEETING_OUTCOME' LIMIT 1"
  ).bind(eventId).first();
  if(earlier)return {ok:true,already:true,eventId};
  const latest=await readOpsOutcomeAttempt(env,row);
  if(latest.attemptKey!==attemptKey)return {ok:false,reason:'rescheduled'};
  const audit=opsOutcomeAudit(row,actor,form,attemptKey,latest.prior);
  const verdict=opsOutcomeVerdict(audit.prospect_showed,audit.client_showed);
  if(opsLiveRecordMode(env,originChannel))
    return saveCanonicalOutcome(env,{database,row,actor,eventId,audit,verdict,attemptKey});
  const now=new Date(Math.max(Date.now(),(Date.parse(row.tracker_updated_at)||0)+1)).toISOString();
  // Batch is atomic. Event insertion is conditioned on both stored versions
  // and original meeting schedule, so a racing reschedule fails closed.
  const statements=[
    database.prepare(
      'INSERT OR IGNORE INTO qbo_intake_events '+
      '(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) '+
      "SELECT ?,i.submission_id,'OPS_MEETING_OUTCOME',?,?,? "+
      'FROM qbo_intake_submissions i JOIN qbo_tracker_test t ON t.id=i.response_id '+
      "WHERE i.submission_id=? AND i.response_id=? AND i.qbo_type='Meeting' "+
      "AND i.approval_status='APPROVED' AND "+recordSourceFilter(env,originChannel)+" " +
      (opsLiveRecordMode(env,originChannel)
        ?"AND EXISTS (SELECT 1 FROM qbo_records q WHERE q.id=i.response_id AND q.refresh_run_id='CHUCK_SLACK') "
        :'')+
      'AND i.updated_at=? AND t.updated_at=? '+
      'AND i.actual_date=? AND i.meeting_time=? AND i.time_zone=?'
    ).bind(eventId,actor,now,JSON.stringify(audit),row.submission_id,row.response_id,
      recordSourceValue(env,originChannel),row.updated_at,
      row.tracker_updated_at,row.actual_date,row.meeting_time,row.time_zone),
    database.prepare(
      'UPDATE qbo_tracker_test SET verdict=?,canonical_status=?,is_show=?,is_no_show=?,'+
      'is_cancelled=0,updated_at=? WHERE id=? AND updated_at=? '+
      "AND EXISTS (SELECT 1 FROM qbo_intake_events WHERE event_id=? AND event_type='OPS_MEETING_OUTCOME')"
    ).bind(verdict,verdict,verdict==='Show'?1:0,verdict==='No Show'?1:0,
      now,row.response_id,row.tracker_updated_at,eventId)
  ];
  const official=qboProductionUpsertStatement(env,database,row.submission_id);
  if(official)statements.push(official);
  const result=await database.batch(statements);
  if(changes(result?.[0])!==1||changes(result?.[1])!==1)
    return {ok:false,reason:'stale-or-concurrent'};
  return {ok:true,already:false,eventId,audit,verdict};
}
