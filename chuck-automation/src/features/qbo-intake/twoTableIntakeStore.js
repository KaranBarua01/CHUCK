// Direct Slack QBO submission writer: qbo_records owns Meeting/NDA/RFQ;
// qbo_activity owns only the Meeting Journey. No qbo_intake_submissions,
// qbo_tracker_test, qbo_intake_events or qbo_rid_sequence writes.
// This will replace the legacy handler only after acceptance tests pass.
import {getMappingDb} from '../../data/db/organization/store.js';
import {calculateQboMeetingTime} from './meetingTime.js';
import {datedMeetingPrefix,isDatedMeetingRid} from './rid.js';
import {integerDatedRidExpression,isIntegerDatedMeetingRid} from './integerRid.js';
import {qboIntakeOriginAllowed} from './commandAccess.js';
import {QBO_COLUMNS} from '../../data/qfr/sync/d1Sync.js';
import {intakeRecordingReferences} from './recordingReferences.js';

const clean=v=>String(v??'').trim();
const validDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(clean(v))&&
 !Number.isNaN(Date.parse(clean(v)+'T00:00:00Z'));
const stamp=()=>new Date().toISOString();
const getDb=env=>{
 const db=getMappingDb(env);
 if(!db?.batch||!db?.prepare)throw Error('Transactional CHUCK D1 required');
 return db;
};
// Archived IDs remain permanently reserved, including an archived high-water
// mark for a date with no surviving live bookings. No new counter/table.
// Both reads occur inside the serialized INSERT transaction.
const reservedRids="(SELECT id FROM qbo_records UNION ALL SELECT record_id AS id FROM qbo_admin_archives)";
const archivedSubmissionPredicate="restored_at IS NULL AND json_extract(snapshot_json,'$.workflow_submission_key')=?";
const newRidExpression=bookedDate=>{
 if(bookedDate){
  const prefix=datedMeetingPrefix(bookedDate);
  return "(SELECT '"+prefix+"-'||CAST(1+COALESCE(MAX(CAST(SUBSTR(id,8) AS INTEGER)),0) AS TEXT) "+
    "FROM "+reservedRids+" WHERE id GLOB '"+prefix+"-[1-9]*' "+
    "AND SUBSTR(id,8) NOT GLOB '*[^0-9]*' AND LENGTH(SUBSTR(id,8))<=15)";
 }
 return "(SELECT 'A'||CAST(1+COALESCE(MAX(CAST(SUBSTR(id,2) AS INTEGER)),0) AS TEXT) "+
  "FROM "+reservedRids+" WHERE id GLOB 'A[1-9]*' "+
  "AND SUBSTR(id,2) NOT GLOB '*[^0-9]*' AND LENGTH(SUBSTR(id,2))<=15)";
};
function sourceState(now,values,meta,meeting,converted) {
 const d=values.booked_date;
 if(!validDate(d))throw Error('Invalid booked date');
 const followupDate=values.actual_date||null;
 const leadDays=meeting&&followupDate?
   Math.round((Date.parse(followupDate+'T00:00:00Z')-Date.parse(d+'T00:00:00Z'))/86400000):null;
 const sunday=new Date(d+'T00:00:00Z');
 sunday.setUTCDate(sunday.getUTCDate()-sunday.getUTCDay());
 const auto=!meeting;
 const data={
   record_type:meeting?'Meeting':'NonMeeting', email:meta.sdr_email||null,
   booked_date:d,account:values.account||null,prospect_name:values.prospect_name||null,
   prospect_email:values.prospect_email||null,job_title:values.job_title||'',
   phone_number:values.phone_number||null,company_name:values.company_name||null,
   os_update:null,source:values.source||null,qbo:values.qbo_type,
   actual_date:meeting?values.actual_date:null,meeting_time:meeting?values.meeting_time:null,
   time_zone:meeting?values.time_zone:null,
   material:values.material||null,volume:values.volume||null,
   commodity_offered:values.commodity_offered||null,
   specific_part:values.specific_part||null,urgency:values.urgency||null,
   call_summary:values.call_summary||'',
   ...intakeRecordingReferences(values),
   sdr_rating:values.sdr_rating??null,
   atl:meta.atl_name||meta.atl_member_id||null,
   team_lead:meta.tl_name||meta.tl_member_id||null,
   tl_rating:null,approved:auto?'Yes':null,
   client_invited:null,invite_accepted:null,verdict:null,event:null,
   qt_msop:null,slack_update:null,
   meeting_datetime_ist:converted?.meeting_datetime_ist||null,
   meeting_datetime_ct:converted?.meeting_datetime_ct||null,
   canonical_status:auto?'Approved':'Pending',
   achievement_date:auto?d:null,
   month_key:d.slice(0,7),week_start:sunday.toISOString().slice(0,10),
   slot_ct:converted?.slot_ct||null,
   is_approved:auto?1:0,is_show:0,is_no_show:0,is_cancelled:0,
   is_rescheduled:0,is_confirmed:0,lead_days:leadDays,rating_gap:null,
   refresh_run_id:'CHUCK_SLACK',updated_at:now
 };
 const missing=QBO_COLUMNS.filter(c=>c!=='id'&&!Object.hasOwn(data,c));
 if(missing.length)throw Error('QBO master mapping incomplete: '+missing.join(','));
 return data;
}
export async function savePendingQboTwoTables(env,{userId,teamId,channelId,viewId,values,mapping}){
 const db=getDb(env);
 // Temporary cutover gate: enable ONLY after coordinated schema/runtime acceptance.
 const integerIds=String(env.CHUCK_INTEGER_RESPONSE_IDS_ENABLED||'').toLowerCase()==='true';
 if(integerIds){
  const readiness=await db.prepare("SELECT (SELECT COUNT(*) FROM qbo_records) AS mapped, (SELECT COUNT(*) FROM qbo_records WHERE typeof(id)<>'integer')+(SELECT COUNT(*) FROM qbo_activity WHERE typeof(response_id)<>'integer')+(SELECT COUNT(*) FROM qbo_admin_archives WHERE typeof(record_id)<>'integer') AS legacy").first();
  if(!Number(readiness?.mapped)||Number(readiness?.legacy)!==0)throw Error('Integer Response ID schema is not ready');
 }
 if(!clean(userId)||!clean(viewId)||!qboIntakeOriginAllowed(env,channelId)||
  !clean(mapping?.atl_member_id)||!clean(mapping?.tl_member_id))
  throw Error('Unauthorized QBO submission origin or missing reporting assignment');
 const duplicate=await db.prepare(
  'SELECT workflow_submission_id AS submission_id,id AS response_id '+
  'FROM qbo_records WHERE workflow_submission_key=? LIMIT 1'
 ).bind(viewId).first();
 if(duplicate)return {...duplicate,response_id:String(duplicate.response_id),duplicate:true};
 if(!['Meeting','NDA','RFQ'].includes(values?.qbo_type))throw Error('Invalid QBO type');
 const meeting=values.qbo_type==='Meeting',now=stamp();
 const converted=meeting?calculateQboMeetingTime(values.actual_date,values.meeting_time,values.time_zone):null;
 const submissionId=crypto.randomUUID();
 const meta={
  workflow_submission_id:submissionId,workflow_submission_key:viewId,
  workflow_source_channel_id:channelId,
  workflow_slack_team_id:teamId||null,
  workflow_sdr_member_id:userId,
  workflow_atl_member_id:mapping.atl_member_id,
  workflow_tl_member_id:mapping.tl_member_id
 };
 const data=sourceState(now,values,mapping,meeting,converted);
 // Do not alter the shared 51-column QFR write contract. This additional
 // source reference belongs only to direct CHUCK intake and survives URL sync.
 const allCols=[...QBO_COLUMNS,'call_recording_file_id',...Object.keys(meta),'workflow_nonmeeting_events_json'];
 const sourceEvent={origin:'CHUCK_RUNTIME',data:{
  event_id:'qbo-submitted:'+submissionId,
  event_type:'SUBMITTED',actor_member_id:userId,
  happened_at_utc:now,details_json:{
    source:'CHUCK_SLACK',approval_status:meeting?'PENDING':'APPROVED',
    approval_required:meeting
  }}};
 const autoEvent={origin:'CHUCK_RUNTIME',data:{
  event_id:'qbo-auto-accepted:'+submissionId,event_type:'AUTO_ACCEPTED',
  actor_member_id:'CHUCK_SYSTEM',happened_at_utc:now,
  details_json:{approval_required:false,policy:'NDA_RFQ_NO_REVIEW'}
 }};
 const nonmeetingEvents=meeting?[]:[sourceEvent,autoEvent];
 const placeholders=allCols.map(k=>k==='id'?(integerIds?integerDatedRidExpression(values.booked_date):newRidExpression(values.booked_date)):'?').join(',');
 const params=allCols.filter(k=>k!=='id').map(k=>Object.hasOwn(meta,k)?meta[k]:
  k==='workflow_nonmeeting_events_json'?JSON.stringify(nonmeetingEvents):data[k]??null);
 const statements=[
  db.prepare('INSERT INTO qbo_records ('+allCols.join(',')+') SELECT '+placeholders+
   ' WHERE NOT EXISTS (SELECT 1 FROM qbo_admin_archives WHERE '+archivedSubmissionPredicate+')')
    .bind(...params,viewId)
 ];
 if(meeting){
  const booking=JSON.stringify({date:now,outcome:'SUBMITTED',
    notes:clean(values.call_summary),actor_member_id:userId,booked_date:values.booked_date});
  const time=JSON.stringify({date:values.actual_date,time:values.meeting_time,
    timezone:values.time_zone,outcome:'INITIAL_SCHEDULE',
    meeting_datetime_ct:converted.meeting_datetime_ct,
    meeting_datetime_ist:converted.meeting_datetime_ist});
  statements.push(db.prepare(
   "UPDATE qbo_activity SET stage1_sdr_booking=?,"+
   "stage1_sdr_scheduling=?,stage1_reporting=?,"+
   "journey_events_json=json_insert(journey_events_json,'$[#]',json(?)),"+
   "updated_at_utc=?,version=version+1 "+
   "WHERE response_id=(SELECT id FROM qbo_records WHERE workflow_submission_key=?) "+
   "AND qbo_type='Meeting' AND approval_status='PENDING'"
  ).bind(booking,time,JSON.stringify({source:'CHUCK_SLACK',record_status:'Pending'}),
   JSON.stringify(sourceEvent),now,viewId));
 }
 try{await db.batch(statements);}
 catch(e){
  const prior=await db.prepare('SELECT workflow_submission_id AS submission_id,id AS response_id '+
   'FROM qbo_records WHERE workflow_submission_key=?').bind(viewId).first();
  if(prior)return {...prior,response_id:String(prior.response_id),duplicate:true};
  throw e;
 }
 const row=await db.prepare('SELECT workflow_submission_id AS submission_id,id AS response_id '+
  'FROM qbo_records WHERE workflow_submission_key=? LIMIT 1').bind(viewId).first();
 if(!row){
  const archived=await db.prepare('SELECT record_id FROM qbo_admin_archives WHERE '+archivedSubmissionPredicate+' LIMIT 1').bind(viewId).first();
  if(archived)throw Error('This QBO submission was archived; use a new form for a new QBO.');
 }
 if(!row || (integerIds
   ? typeof row.response_id!=='number'||!isIntegerDatedMeetingRid(row.response_id,values.booked_date)
   : !isDatedMeetingRid(row.response_id)||!String(row.response_id).startsWith(datedMeetingPrefix(values.booked_date)+'-')))
   throw Error('Direct QBO Response ID not persisted');
 return {...row,response_id:String(row.response_id),duplicate:false,approval_status:meeting?'PENDING':'APPROVED',
  approval_required:meeting};
}
