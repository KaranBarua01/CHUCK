// ARCHIVED LEGACY TEST SUPPORT ONLY: not reachable in canonical production build.
// CHUCK QBO decisions. Current status is in qbo_intake_submissions;
// immutable decision/rating/delivery audit events live in qbo_intake_events.
// The existing guarded CHUCK-owned qbo_records projection reflects every decision;
// external OS/QFR workbook rows remain protected.
import {getMappingDb} from '../../data/db/organization/store.js';
import {isChuckSuperAdmin,CHUCK_ADMIN_ROLE} from '../../admin/permissions.js';
import {isQboIntakeRid} from './rid.js';
import {qboProductionUpsertStatement} from './qboProductionWriter.js';
import * as direct from './twoTableApprovalStore.js';
const useTwoTables=env=>String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()==='true';

const now=()=>new Date().toISOString();
const details=value=>{try{return JSON.parse(value||'{}')}catch{return{}}};
// D1 meta.changes includes AFTER-trigger writes (e.g. event -> Journey shadow).
// INSERT OR IGNORE returning zero still means no claim; a successful insert
// can report 2+ changes and must not be misclassified as unclaimed.
const affected=result=>Number(result?.meta?.changes??result?.changes??0);
async function legacyGetQboIntake(env,responseId){
  if(!isQboIntakeRid(responseId))return null;
  return getMappingDb(env).prepare('SELECT * FROM qbo_intake_submissions WHERE response_id=? LIMIT 1')
    .bind(responseId).first();
}
async function legacyGetQboRating(env,submissionId){
  const event=await getMappingDb(env).prepare(
    "SELECT actor_member_id,details_json,happened_at FROM qbo_intake_events "+
    "WHERE submission_id=? AND event_type='RATED' ORDER BY happened_at DESC,event_id DESC LIMIT 1"
  ).bind(submissionId).first();
  if(!event)return null;
  const data=details(event.details_json);
  return Number.isInteger(data.rating)&&data.rating>=1&&data.rating<=5
    ?{rating:data.rating,actor_member_id:event.actor_member_id,actor_role:data.actor_role,at:event.happened_at}
    :null;
}
async function legacyRateQboMeeting(env,{row,actorId,actorRole,rating,viewId}){
  if(row?.qbo_type!=='Meeting'||row.approval_status!=='PENDING')
    return {applied:false,reason:'already-decided'};
  if(!Number.isInteger(rating)||rating<1||rating>5)throw Error('Invalid TL rating');
  const db=getMappingDb(env),eventId='qbo-rate-v1:'+row.submission_id+':'+String(viewId||crypto.randomUUID());
  const changed=await db.prepare(
    "INSERT OR IGNORE INTO qbo_intake_events "+
    "(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) "+
    "SELECT ?,submission_id,'RATED',?,?,? FROM qbo_intake_submissions "+
    "WHERE submission_id=? AND qbo_type='Meeting' AND approval_status='PENDING'"
  ).bind(eventId,actorId,now(),JSON.stringify({rating,actor_role:actorRole}),row.submission_id).run();
  return {applied:affected(changed)>0,event_id:eventId};
}
async function legacyDecideQboMeeting(env,{row,actorId,actorRole,rating,reason,decision,ratedBy,clientInvited,sdrFollowupDueAtUtc=null}){
  if(!['APPROVED','REJECTED'].includes(decision))throw Error('Invalid decision');
  const allowedManager=['ATL','TL'].includes(actorRole);
  const allowedAdmin=actorRole===CHUCK_ADMIN_ROLE&&isChuckSuperAdmin(env,actorId);
  if(!allowedManager&&!allowedAdmin)
    throw Error('Decision requires an authorized ATL/TL or CHUCK administrator role');
  if(allowedAdmin&&String(row?.sdr_member_id||'').trim()===String(actorId||'').trim())
    throw Error('A CHUCK administrator cannot decide their own QBO');
  if(row?.qbo_type!=='Meeting')return {applied:false,reason:'not-meeting'};
  if(row.approval_status!=='PENDING')return {applied:false,reason:'already-decided'};
  if(decision==='APPROVED'&&(!Number.isInteger(rating)||rating<1||rating>5))
    throw Error('A rating of 1–5 is required');
  if(decision==='REJECTED'&&!String(reason||'').trim())
    throw Error('A rejection reason is required');
  if(decision==='APPROVED'&&!['YES','NO','PM_WILL_DECIDE'].includes(clientInvited))
    throw Error('Client Invited must be Yes, No, or PM Will Decide');
  const due=sdrFollowupDueAtUtc?String(sdrFollowupDueAtUtc).trim():'';
  if(due&&(decision!=='APPROVED'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(due)||
      !Number.isFinite(Date.parse(due))||Date.parse(due)<=Date.now()))
    throw Error('A proposed SDR follow-up must have a valid future UTC deadline on an approved Meeting.');
  const db=getMappingDb(env),time=now();
  const eventId='qbo-decision-v1:'+row.submission_id;
  const audit={decision,reviewer_role:actorRole,rating:decision==='APPROVED'?rating:null,
    rated_by_member_id:decision==='APPROVED'?(ratedBy||actorId):null,
    reason:decision==='REJECTED'?String(reason).trim().slice(0,1000):null,
    // Durable invitation state is linked to this QBO by submission_id and
    // its authoritative Response ID in qbo_intake_submissions.
    client_invited:decision==='APPROVED'?clientInvited:null,
    ...(due?{sdr_followup_due_at_utc:due,sdr_followup_timezone:'Asia/Kolkata'}:{}),
    source:'CHUCK_SLACK'};
  const statements=[
    // D1 batch is atomic. Insert a SINGLE decision event only while Pending;
    // another concurrent TL cannot introduce a second result.
    db.prepare(
      "INSERT OR IGNORE INTO qbo_intake_events "+
      "(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) "+
      "SELECT ?,submission_id,?,?,?,? FROM qbo_intake_submissions "+
      "WHERE submission_id=? AND qbo_type='Meeting' AND approval_status='PENDING'"
    ).bind(eventId,decision,actorId,time,JSON.stringify(audit),row.submission_id),
    db.prepare(
      "UPDATE qbo_intake_submissions SET approval_status=?,updated_at=? "+
      "WHERE submission_id=? AND qbo_type='Meeting' AND approval_status='PENDING'"
    ).bind(decision,time,row.submission_id)
  ];
  // The approval-status trigger updates qbo_tracker_test first. The official
  // projection then reads that same committed decision within this D1 batch.
  // A rejection is a durable QBO outcome, not grounds to discard the record.
  // Both APPROVED and REJECTED are retained; is_approved stays 0 for rejected.
  const official=qboProductionUpsertStatement(env,db,row.submission_id);
  if(official)statements.push(official);
  if(due){
    // One idempotent PLANNED task, assigned to the verified submitting SDR.
    // OTHER method does not assume CALL for email-only accounts. This does NOT
    // consume a completed follow-up slot before a real contact is recorded.
    const taskId='qbo-atl-followup-v1:'+row.submission_id;
    statements.push(db.prepare(
      'INSERT OR IGNORE INTO chuck_meeting_ops_followups '+
      '(task_id,meeting_id,contact_target,contact_method,assigned_member_id,'+
      'due_at_utc,task_status,notes,created_at_utc,updated_at_utc,followup_stage,schedule_key) '+
      "SELECT ?,i.response_id,'PROSPECT','OTHER',i.sdr_member_id,?,"+
      "'PLANNED','Assigned during Meeting approval',?,?, 'ATL_APPROVAL',? "+
      "FROM qbo_intake_submissions i WHERE i.submission_id=? "+
      "AND i.qbo_type='Meeting' AND i.approval_status='APPROVED'"
    ).bind(taskId,due,time,time,taskId,row.submission_id));
  }
  await db.batch(statements);
  const [event,updated]=await Promise.all([
    db.prepare("SELECT actor_member_id,event_type,details_json FROM qbo_intake_events WHERE event_id=? LIMIT 1")
      .bind(eventId).first(),
    db.prepare("SELECT approval_status FROM qbo_intake_submissions WHERE submission_id=? LIMIT 1")
      .bind(row.submission_id).first()
  ]);
  return {applied:updated?.approval_status===decision&&event?.actor_member_id===actorId&&
      event?.event_type===decision,decision,actorId,
    audit:event?details(event.details_json):null};
}
async function legacyGetDelivery(env,row,key){
  const id='qbo-delivery-v1:'+row.submission_id+':'+key;
  const event=await getMappingDb(env).prepare(
    'SELECT event_id,details_json FROM qbo_intake_events WHERE event_id=? LIMIT 1'
  ).bind(id).first();
  return {id,record:event?details(event.details_json):null};
}
// An atomic outbox claim in the existing event table: no D1 schema changes.
async function legacyClaimDelivery(env,row,key){
  const db=getMappingDb(env),current=await getDelivery(env,row,key);
  if(current.record?.status==='SENT')return {...current,claimed:false,done:true};
  const time=now();
  const started=JSON.stringify({status:'CLAIMED',at:time,attempt:1});
  let result;
  if(!current.record){
    result=await db.prepare(
      "INSERT OR IGNORE INTO qbo_intake_events "+
      "(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) "+
      "VALUES (?,?,?,'CHUCK_SYSTEM',?,?)"
    ).bind(current.id,row.submission_id,'DELIVERY_'+key,time,started).run();
  }else if(current.record.status==='FAILED'){
    const previous=JSON.stringify(current.record);
    result=await db.prepare(
      "UPDATE qbo_intake_events SET details_json=?,happened_at=? "+
      "WHERE event_id=? AND details_json=?"
    ).bind(JSON.stringify({status:'CLAIMED',at:time,
      attempt:Number(current.record.attempt||0)+1}),time,current.id,previous).run();
  }else{
    return {...current,claimed:false,done:false};
  }
  return {...current,claimed:affected(result)>0,done:false};
}
async function legacyCompleteDelivery(env,id,{ok,channelId='',ts='',error='',extra={}}){
  const value={status:ok?'SENT':'FAILED',at:now(),
    ...(ok?{channel_id:channelId,ts,...extra}:{error:String(error).slice(0,160)})};
  await getMappingDb(env).prepare(
    "UPDATE qbo_intake_events SET details_json=?,happened_at=? "+
    "WHERE event_id=?"
  ).bind(JSON.stringify(value),value.at,id).run();
}

// Compatibility router for the cutover flag. The new path uses exclusively
// qbo_records and qbo_activity; legacy path remains unmodified until proven.
export const getQboIntake=(env,...rest)=>((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useTwoTables(env))?direct.getQboIntake(env,...rest):legacyGetQboIntake(env,...rest);
export const getQboRating=(env,...rest)=>((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useTwoTables(env))?direct.getQboRating(env,...rest):legacyGetQboRating(env,...rest);
export const rateQboMeeting=(env,...rest)=>((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useTwoTables(env))?direct.rateQboMeeting(env,...rest):legacyRateQboMeeting(env,...rest);
export const decideQboMeeting=(env,...rest)=>((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useTwoTables(env))?direct.decideQboMeeting(env,...rest):legacyDecideQboMeeting(env,...rest);
export const getDelivery=(env,...rest)=>((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useTwoTables(env))?direct.getDelivery(env,...rest):legacyGetDelivery(env,...rest);
export const claimDelivery=(env,...rest)=>((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useTwoTables(env))?direct.claimDelivery(env,...rest):legacyClaimDelivery(env,...rest);
export const completeDelivery=(env,...rest)=>((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useTwoTables(env))?direct.completeDelivery(env,...rest):legacyCompleteDelivery(env,...rest);
