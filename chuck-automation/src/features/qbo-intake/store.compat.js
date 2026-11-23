// ARCHIVED LEGACY TEST SUPPORT ONLY: not reachable in canonical production build.
import { getMappingDb } from '../../data/db/organization/store.js';
import {QBO_RID_COUNTER_SQL,QBO_DATED_RID_SERIAL_LOCK_SQL,qboRidExpression,qboDatedRidExpression,isASeriesRid,isDatedMeetingRid,datedMeetingPrefix} from './rid.js';
import {calculateQboMeetingTime} from './meetingTime.js';
import {qboProductionUpsertStatement} from './qboProductionWriter.js';
import {savePendingQboTwoTables} from './twoTableIntakeStore.js';

const columns=[
  'submission_id','response_id','submission_key','slack_team_id','source_channel_id',
  'sdr_member_id','atl_member_id','tl_member_id','account','qbo_type',
  'company_name','prospect_name','prospect_email','job_title','phone_number',
  'booked_date','actual_date','meeting_time','time_zone','material','volume',
  'commodity_offered','specific_part','urgency','call_summary',
  'call_recording_file_id','sdr_rating','created_at','updated_at',
  // Added columns retain information from the original Microsoft Form.
  'source','os_update','call_recording_url'
];
export async function savePendingQboIntake(env, {userId,teamId,channelId,viewId,values,mapping}) {
  if((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()==='true')
    return savePendingQboTwoTables(env,{userId,teamId,channelId,viewId,values,mapping});
  const db=getMappingDb(env);
  if(typeof db.batch!=='function')throw new Error('QBO intake requires transactional D1 batch support.');
  if(!userId||!viewId||!mapping?.atl_member_id||!mapping?.tl_member_id)throw new Error('Invalid requester or reporting mapping.');
  const duplicate=await db.prepare('SELECT submission_id, response_id FROM qbo_intake_submissions WHERE submission_key = ? LIMIT 1')
    .bind(viewId).first();
  if(duplicate)return { ...duplicate,duplicate:true };
  const submissionId=crypto.randomUUID();
  // A IDs remain for NDA/RFQ; future Meetings get YYMMDD-n using booked_date.
  // Allocation runs under the SAME existing D1 sequence-row lock + transaction.
  const now=new Date().toISOString();
  const converted=values.qbo_type==='Meeting'
    ?calculateQboMeetingTime(values.actual_date,values.meeting_time,values.time_zone):null;
  const record={
    submission_id:submissionId,submission_key:viewId,
    slack_team_id:teamId||null,source_channel_id:channelId||null,
    sdr_member_id:userId,atl_member_id:mapping.atl_member_id,tl_member_id:mapping.tl_member_id,
    ...values,
    // Live intake still has NOT NULL on these legacy fields.
    // Blank optional answers are stored as empty text, never invented "NA".
    job_title:values.job_title||'',
    call_summary:values.call_summary||'',
    // OS status belongs to Vik's verified update feedback, not the SDR form.
    // NULL means not yet confirmed; no assumptions about whether OS was updated.
    os_update:null,
    created_at:now,updated_at:now
  };
  const meeting=values.qbo_type==='Meeting';
  const placeholders=columns.map(key=>key==='response_id'
    ?(meeting?qboDatedRidExpression(values.booked_date):qboRidExpression()):'?').join(',');
  const statements=[
    db.prepare(meeting?QBO_DATED_RID_SERIAL_LOCK_SQL:QBO_RID_COUNTER_SQL).bind(now),
    db.prepare('INSERT INTO qbo_intake_submissions ('+columns.join(',')+') VALUES ('+placeholders+')')
      .bind(...columns.filter(key=>key!=='response_id').map(key=>record[key]??null)),
    db.prepare('INSERT INTO qbo_intake_events (event_id,submission_id,event_type,actor_member_id,happened_at,details_json) VALUES (?,?,?,?,?,?)')
      .bind(crypto.randomUUID(),submissionId,'SUBMITTED',userId,now,JSON.stringify({version:2,identity:meeting?'YYMMDD_DAILY_MEETING':'A_SERIES',approval_status:'PENDING'}))
  ];
  // Test mirror trigger fires on INSERT. Fill existing CT/IST columns in
  // this same D1 transaction before seeding the official pending QBO row.
  if(converted)statements.push(
    db.prepare('UPDATE qbo_tracker_test SET meeting_datetime_ct=?,meeting_datetime_ist=?,slot_ct=? WHERE id=(SELECT response_id FROM qbo_intake_submissions WHERE submission_id=?)')
      .bind(converted.meeting_datetime_ct,converted.meeting_datetime_ist,converted.slot_ct,submissionId)
  );
  // The first official UPSERT captures PENDING Meetings and initial NDA/RFQ
  // immediately, before approval. Production channel/identity policy still gates it.
  // QBO activity is seeded via the additive qbo_records AFTER INSERT trigger.
  const initialOfficial=qboProductionUpsertStatement(env,db,submissionId);
  if(initialOfficial)statements.push(initialOfficial);
  // NDA and RFQ are valid without a human approval. Auto-accept atomically,
  // recording the distinction from TL-approved Meetings in the audit history.
  // The existing test mirror's status trigger handles the PENDING -> APPROVED change.
  const autoAccepted=values.qbo_type==='NDA'||values.qbo_type==='RFQ';
  if(autoAccepted){
    statements.push(
      db.prepare("UPDATE qbo_intake_submissions SET approval_status='APPROVED',updated_at=? WHERE submission_id=? AND approval_status='PENDING'")
        .bind(now,submissionId),
      db.prepare('INSERT INTO qbo_intake_events (event_id,submission_id,event_type,actor_member_id,happened_at,details_json) VALUES (?,?,?,?,?,?)')
        .bind(crypto.randomUUID(),submissionId,'AUTO_ACCEPTED','CHUCK_SYSTEM',now,
          JSON.stringify({approval_required:false,policy:'NDA_RFQ_NO_REVIEW',os_update_confirmed:false}))
    );
  }
  // Approved NDA/RFQ are mirrored into the official D1 table in the same
  // transaction. Pending Meetings never become QBO achievements here.
  if(autoAccepted){
    const official=qboProductionUpsertStatement(env,db,submissionId);
    if(official)statements.push(official);
  }
  try{
    await db.batch(statements);
  }catch(error){
    // Slack may retry a submission, so use unique view ID as the idempotency key.
    const existing=await db.prepare('SELECT submission_id, response_id FROM qbo_intake_submissions WHERE submission_key = ? LIMIT 1')
      .bind(viewId).first();
    if(existing)return {...existing,duplicate:true};
    throw error;
  }
  // D1 reads use the primary by default. This is a post-commit identity read;
  // a Slack retry is idempotent by submission_key if this read ever fails.
  const saved=await db.prepare(
    'SELECT response_id FROM qbo_intake_submissions WHERE submission_id=? LIMIT 1'
  ).bind(submissionId).first();
  if(meeting
      ?(!isDatedMeetingRid(saved?.response_id)||
        !String(saved.response_id).startsWith(datedMeetingPrefix(values.booked_date)+'-'))
      :!isASeriesRid(saved?.response_id))
    throw Error('QBO Response ID was not persisted in its required format');
  return {submission_id:submissionId,response_id:saved.response_id,duplicate:false,
    approval_status:autoAccepted?'APPROVED':'PENDING',approval_required:!autoAccepted};
}
