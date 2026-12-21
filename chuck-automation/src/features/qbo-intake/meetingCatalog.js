// Unified, read-only selector for approved QBO Meetings in qbo_activity.
// qbo_records remains the authoritative meeting details/ownership source.
// A-series and YYMMDD-n records are CHUCK-owned; plain numeric IDs are QFR-owned.
// DO NOT write to workbook-owned qbo_records here: the scheduled QFR refresh
// overwrites those rows. Operational edits need a source-aware writeback path.
import {isASeriesRid,isDatedMeetingRid,isChuckMeetingRid} from './rid.js';
import {integerResponseIdsEnabled,responseIdForStorage} from './integerRid.js';
export const isLegacyQfrMeetingId=value=>/^[1-9][0-9]{0,14}$/.test(String(value??'').trim());
export const isASeriesMeetingId=isASeriesRid;
export const isDatedMeetingId=isDatedMeetingRid;
export const isAnyMeetingId=value=>isLegacyQfrMeetingId(value)||isChuckMeetingRid(value);
const value=x=>String(x??'').trim();
// Source ownership must come from a loaded, authorized record, not its ID.
export const isLegacyMeetingRow=(env,row)=>integerResponseIdsEnabled(env)
 ? row?.origin==='QFR'||row?.legacy===true : isLegacyQfrMeetingId(row?.response_id);
const approved="q.record_type='Meeting' AND q.qbo='Meeting' AND q.is_approved=1";
function database(env){
  const d=env?.CHUCK_DATA_DB;
  if(!d?.prepare)throw Error('CHUCK_DATA_DB unavailable for meeting catalog');
  return d;
}
const results=out=>Array.isArray(out?.results)?out.results:[];
const origin=env=>{
  const id=value(env?.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID);
  if(!id)throw Error('QBO test-channel origin is required for source isolation');
  return id;
};
/**
 * For PM/APM meetings, all approved production rows are listed. For SDRs,
 * a CHUCK row must be theirs; a legacy row must match their active org email.
 * ATL/TL managers follow the established manager-visible policy.
 */
export async function listApprovedProductionMeetings(env,date,{
  limit=96,reschedulable=false,manager=true,actorId='',client=''
}={}){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value(date)))
    throw Error('Invalid Central Time date');
  const cap=Math.min(96,Math.max(1,Math.trunc(Number(limit)||96)));
  if(!manager&&!value(actorId))throw Error('Actor required for personal meeting selection');
  const personSource=env.CHUCK_CANONICAL_OPS_READS_ENABLED==='true'
    ?'v_canonical_org_people_current':'org_people';
  const ownership=manager?'':" AND ((q.refresh_run_id='CHUCK_SLACK' AND "+'q.workflow_sdr_member_id'+"=?) "+
    "OR (COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK' AND EXISTS ("
    +"SELECT 1 FROM "+personSource+" me WHERE me.member_id=? AND me.active=1 "
    +"AND me.team='SDR' AND me.role='SDR' "
    +"AND LOWER(TRIM(me.email))=LOWER(TRIM(q.email)) AND TRIM(COALESCE(q.email,''))<>'')))";
  const clientFilter=value(client);
  const noShow=reschedulable?" AND ((COALESCE(q.is_show,0)=0 "+
    "AND LOWER(TRIM(COALESCE(q.verdict,''))) NOT IN ('show','showed','attended','completed')) "+
    "OR (a.pm_prospect_showed=1 AND a.pm_client_showed=0)) ":'';
  const strictSource=integerResponseIdsEnabled(env)?
   "((q.refresh_run_id=\'CHUCK_SLACK\' AND q.workflow_submission_id IS NOT NULL AND q.workflow_source_channel_id IS NOT NULL AND q.workflow_source_channel_id<>?) OR (COALESCE(q.refresh_run_id,\'\')<>\'CHUCK_SLACK\'))":
   "((q.refresh_run_id='CHUCK_SLACK' AND (q.id GLOB 'A[1-9]*' "+
   "OR (q.id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]-[1-9]*' "+
   "AND SUBSTR(q.id,8) NOT GLOB '*[^0-9]*' AND LENGTH(q.id)<=22)) "+
   "AND q.workflow_submission_id IS NOT NULL AND q.workflow_source_channel_id IS NOT NULL "+
   "AND q.workflow_source_channel_id<>?) OR "+
   "(COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK' AND q.id GLOB '[1-9]*' "+
   "AND q.id NOT GLOB '*[^0-9]*'))";
  const sql="SELECT q.id AS response_id,q.account,q.company_name,q.prospect_name,"
    +"q.prospect_email,q.actual_date,q.meeting_datetime_ct,q.time_zone,q.verdict,q.canonical_status,q.is_cancelled,"
    +"CASE WHEN q.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK' ELSE 'QFR' END AS origin "
    +"FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id " +
     "AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' " +
     ""
    +"WHERE "+approved+" AND "+strictSource+" "
    +"AND SUBSTR(COALESCE(NULLIF(q.meeting_datetime_ct,''),q.actual_date),1,10)=? "
    +noShow+ownership+(clientFilter?" AND LOWER(TRIM(q.account))=LOWER(TRIM(?)) ":"")+
    " ORDER BY q.meeting_datetime_ct ASC,q.id ASC LIMIT ?";
  const args=[origin(env),date,...(manager?[]:[actorId,actorId]),
    ...(clientFilter?[clientFilter]:[]),cap];
  const found=results(await database(env).prepare(sql).bind(...args).all());
  if(integerResponseIdsEnabled(env))return found.map(x=>({...x,response_id:String(x.response_id)}));
  // The exact ID parser protects against SQLite GLOB prefix matches.
  return found.filter(x=>isAnyMeetingId(x.response_id)&&
    (x.origin==='QFR'?isLegacyQfrMeetingId(x.response_id):isChuckMeetingRid(x.response_id)));
}
/** Numeric/QFR records can be inspected, but are NOT safe to mutate through
 * CHUCK's A-series audit writer (which requires a CHUCK intake submission). */
export async function loadApprovedLegacyMeeting(env,id){
  id=responseIdForStorage(env,id);
  if(!isLegacyQfrMeetingId(id))return null;
  const sql="SELECT q.id AS response_id,q.account,q.company_name,q.prospect_name,"
    +"q.prospect_email,q.email AS sdr_email,q.actual_date,q.meeting_time,"
    +"q.time_zone,q.meeting_datetime_ct,q.meeting_datetime_ist,"
    +"q.canonical_status,q.verdict,q.is_show,q.is_no_show,q.is_cancelled,"
    +"q.is_rescheduled,q.updated_at,q.achievement_date,q.booked_date,"
    +"q.refresh_run_id FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id " +
     "WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED' AND q.id=? AND "+approved
    +" AND COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK' LIMIT 1";
  const row=await database(env).prepare(sql).bind(value(id)).first();
  return row?{...row,response_id:String(row.response_id),origin:'QFR',legacy:true}:null;
}
