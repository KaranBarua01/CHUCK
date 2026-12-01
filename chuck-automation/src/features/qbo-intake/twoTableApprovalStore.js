// Direct master + Meeting Journey approval, rating and Slack delivery outbox.
// No qbo_intake_submissions, qbo_intake_events or task-queue table reads/writes.
// A qbo_records approval transition invokes trg_qbo_twotable_master_decision to
// update the corresponding qbo_activity journal and planned ATL task atomically.
import {getMappingDb} from '../../data/db/organization/store.js';
import {isChuckSuperAdmin,CHUCK_ADMIN_ROLE} from '../../admin/permissions.js';
import {isQboIntakeRid} from './rid.js';
import {integerResponseIdsEnabled,responseIdForStorage} from './integerRid.js';
import {readRecordingReferences} from './recordingReferences.js';
import {loadTwoTableJourney,mutateTwoTableJourney} from './twoTableJourneyStore.js';

const now=()=>new Date().toISOString();
const clean=x=>String(x??'').trim();
const affected=r=>Number(r?.meta?.changes??r?.changes??0);
const obj=x=>{try{return typeof x==='object'&&x!==null?x:JSON.parse(x||'{}')}catch{return{}}};
const db=env=>{
  const d=getMappingDb(env);
  if(!d?.prepare)throw Error('Transactional CHUCK D1 binding missing');
  return d;
};
export async function getQboIntake(env,responseId){
  responseId=responseIdForStorage(env,responseId);
  if(!responseId||(!integerResponseIdsEnabled(env)&&!isQboIntakeRid(responseId)))return null;
  const row=await db(env).prepare(
    "SELECT q.id AS response_id,q.workflow_submission_id AS submission_id,"+
    "q.workflow_submission_key AS submission_key,"+
    "q.workflow_slack_team_id AS slack_team_id,"+
    "q.workflow_source_channel_id AS source_channel_id,"+
    "q.workflow_sdr_member_id AS sdr_member_id,"+
    "q.workflow_atl_member_id AS atl_member_id,"+
    "q.workflow_tl_member_id AS tl_member_id,"+
    "q.account,q.qbo AS qbo_type,q.company_name,q.prospect_name,"+
    "q.prospect_email,q.job_title,q.phone_number,q.booked_date,"+
    "q.actual_date,q.meeting_time,q.time_zone,q.material,q.volume,"+
    "q.commodity_offered,q.specific_part,q.urgency,q.call_summary,"+
    "q.call_recording AS call_recording_url,q.call_recording_file_id,"+
    "q.sdr_rating,q.source,q.os_update,q.updated_at,"+
    "CASE WHEN q.approved='Yes' THEN 'APPROVED' "+
    "WHEN q.approved='No' THEN 'REJECTED' ELSE 'PENDING' END AS approval_status,"+
    "a.created_at_utc AS created_at "+
    "FROM qbo_records q LEFT JOIN qbo_activity a ON a.response_id=q.id "+
    "WHERE q.id=? AND q.refresh_run_id='CHUCK_SLACK' "+
    "AND q.workflow_submission_id IS NOT NULL LIMIT 1"
  ).bind(clean(responseId)).first();
  return row?readRecordingReferences({...row,response_id:String(row.response_id)}):null;
}
export async function getQboRating(env,submissionId){
  const row=await db(env).prepare(
    "SELECT a.journey_events_json FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id "+
    "WHERE q.workflow_submission_id=? AND q.qbo='Meeting' LIMIT 1"
  ).bind(clean(submissionId)).first();
  if(!row)return null;
  let list=[];
  try{list=JSON.parse(row.journey_events_json||'[]')}catch{return null}
  const entries=list.filter(x=>x?.data?.event_type==='RATED').map(x=>x.data)
    .sort((a,b)=>String(b.happened_at_utc).localeCompare(String(a.happened_at_utc)));
  const event=entries[0];
  if(!event)return null;
  const details=obj(event.details_json);
  const rating=Number(details.rating);
  return Number.isInteger(rating)&&rating>=1&&rating<=5
    ?{rating,actor_member_id:event.actor_member_id,
      actor_role:details.actor_role,at:event.happened_at_utc}:null;
}
export async function rateQboMeeting(env,{row,actorId,actorRole,rating,viewId}){
  if(row?.qbo_type!=='Meeting'||row.approval_status!=='PENDING')
    return {applied:false,reason:'already-decided'};
  if(!Number.isInteger(rating)||rating<1||rating>5)throw Error('TL rating must be between 1 and 5');
  const eventId='qbo-rate-v1:'+row.submission_id+':'+String(viewId||crypto.randomUUID());
  const result=await mutateTwoTableJourney(env,row.response_id,({row:journey,events})=>{
    if(journey.approval_status!=='PENDING')
      return {changed:false,reason:'already-decided'};
    if(events.some(x=>x?.data?.event_id===eventId))
      return {changed:false,reason:'duplicate'};
    events.push({origin:'CHUCK_RUNTIME',data:{
      event_id:eventId,event_type:'RATED',actor_member_id:actorId,
      happened_at_utc:now(),details_json:{rating,actor_role:actorRole}
    }});
    return {eventId};
  });
  return {applied:result.ok&&!result.already,event_id:eventId,
    ...(result.reason?{reason:result.reason}:{})};
}
export async function decideQboMeeting(env,{row,actorId,actorRole,rating,reason,
 decision,ratedBy,clientInvited,sdrFollowupDueAtUtc=null}){
  if(!['APPROVED','REJECTED'].includes(decision))throw Error('Invalid decision');
  const manager=['ATL','TL'].includes(actorRole);
  const admin=actorRole===CHUCK_ADMIN_ROLE&&isChuckSuperAdmin(env,actorId);
  if(!manager&&!admin)throw Error('Decision requires ATL/TL or authorized CHUCK Super Admin');
  if(admin&&clean(row?.sdr_member_id)===clean(actorId))
    throw Error('Administrator cannot decide their own QBO');
  if(row?.qbo_type!=='Meeting')return {applied:false,reason:'not-meeting'};
  if(row.approval_status!=='PENDING')return {applied:false,reason:'already-decided'};
  if(decision==='APPROVED'&&(!Number.isInteger(rating)||rating<1||rating>5))
    throw Error('Approval rating must be 1 to 5');
  if(decision==='APPROVED'&&!['YES','NO','PM_WILL_DECIDE'].includes(clientInvited))
    throw Error('Client Invited must be explicitly selected');
  if(decision==='REJECTED'&&!clean(reason))throw Error('Rejection reason required');
  const due=clean(sdrFollowupDueAtUtc);
  if(due&&(decision!=='APPROVED'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(due)||
    !Number.isFinite(Date.parse(due))||Date.parse(due)<=Date.now()))
    throw Error('Invalid ATL follow-up deadline');
  const eventId='qbo-decision-v1:'+row.submission_id, at=now();
  const audit={event_id:eventId,event_type:decision,actor_member_id:actorId,
    happened_at_utc:at,decision,reviewer_role:actorRole,
    rating:decision==='APPROVED'?rating:null,
    rated_by_member_id:decision==='APPROVED'?(ratedBy||actorId):null,
    reason:decision==='REJECTED'?clean(reason).slice(0,1000):null,
    client_invited:decision==='APPROVED'?clientInvited:null,
    ...(due?{sdr_followup_due_at_utc:due,sdr_followup_timezone:'Asia/Kolkata'}:{}),
    source:'CHUCK_SLACK'};
  const approved=decision==='APPROVED';
  const result=await db(env).prepare(
    "UPDATE qbo_records SET approved=?,is_approved=?,canonical_status=?,"+
    // Credit approved meetings to their original booked day, never the approval or meeting day.
    "achievement_date=CASE WHEN ?=1 THEN COALESCE(NULLIF(achievement_date,''),booked_date) ELSE achievement_date END,"+
    "tl_rating=?,client_invited=?,rating_gap=CASE WHEN sdr_rating IS NOT NULL AND ? IS NOT NULL "+
    "THEN ROUND(sdr_rating-?,6) ELSE NULL END,"+
    "workflow_last_decision_json=?,updated_at=? "+
    "WHERE id=? AND qbo='Meeting' AND refresh_run_id='CHUCK_SLACK' "+
    "AND workflow_submission_id=? AND approved IS NULL AND is_approved=0"
  ).bind(approved?'Yes':'No',approved?1:0,approved?'Approved':'Rejected',approved?1:0,
    approved?rating:null,approved?{YES:'Yes',NO:'No',PM_WILL_DECIDE:'PM Will Decide'}[clientInvited]:null,
    approved?rating:null,approved?rating:null,JSON.stringify(audit),at,
    row.response_id,row.submission_id).run();
  // D1 meta.changes can include the atomic Meeting Journey trigger update.
  // Zero means the conditional master transition did not apply.
  if(affected(result)<1){
    const latest=await getQboIntake(env,row.response_id);
    return {applied:false,reason:'already-decided',decision,
      actorId,existing:latest?.approval_status};
  }
  return {applied:true,decision,actorId,audit};
}
const deliveryId=(row,key)=>'qbo-delivery-v1:'+clean(row?.submission_id)+':'+clean(key);
const jsonPath=key=>'$."'+String(key).replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"';
async function readOutbox(env,submissionId){
  const row=await db(env).prepare(
    "SELECT id,workflow_delivery_json FROM qbo_records "+
    "WHERE workflow_submission_id=? AND refresh_run_id='CHUCK_SLACK' LIMIT 1"
  ).bind(clean(submissionId)).first();
  if(!row)return null;
  return {...row,deliveries:obj(row.workflow_delivery_json)};
}
export async function getDelivery(env,row,key){
  const id=deliveryId(row,key);
  const source=await readOutbox(env,row.submission_id);
  return {id,record:source?.deliveries?.[key]||null};
}
export async function claimDelivery(env,row,key){
  const id=deliveryId(row,key),path=jsonPath(key);
  for(let attempt=0;attempt<4;attempt++){
    const source=await readOutbox(env,row.submission_id);
    if(!source)return {id,claimed:false,done:false};
    const prior=source.deliveries[key];
    if(prior?.status==='SENT')return {id,claimed:false,done:true};
    if(prior?.status==='CLAIMED'&&Date.now()-Date.parse(prior.at||'')<5*60000)
      return {id,claimed:false,done:false};
    const next={status:'CLAIMED',at:now(),attempt:Number(prior?.attempt||0)+1};
    const saved=await db(env).prepare(
      "UPDATE qbo_records SET workflow_delivery_json=json_set(workflow_delivery_json,?,json(?)) "+
      "WHERE id=? AND workflow_submission_id=? AND workflow_delivery_json=?"
    ).bind(path,JSON.stringify(next),source.id,row.submission_id,
      JSON.stringify(source.deliveries)).run();
    if(affected(saved)===1)return {id,claimed:true,done:false};
  }
  return {id,claimed:false,done:false};
}
export async function completeDelivery(env,id,{ok,channelId='',ts='',error='',extra={}}){
  const prefix='qbo-delivery-v1:';
  if(!String(id).startsWith(prefix))throw Error('Invalid delivery ID');
  const tail=String(id).slice(prefix.length);
  const index=tail.indexOf(':');
  if(index<=0)throw Error('Malformed delivery ID');
  const submissionId=tail.slice(0,index),key=tail.slice(index+1);
  let claimed=null;
  for(let attempt=0;attempt<4;attempt++){
    const source=await readOutbox(env,submissionId);
    const old=source?.deliveries?.[key];
    if(!source||old?.status!=='CLAIMED')return {ok:false,reason:'not-claimed'};
    if(claimed&&(claimed.at!==old.at||claimed.attempt!==old.attempt))
      return {ok:false,reason:'claim-changed'};
    claimed=old;
    const value={...old,status:ok?'SENT':'FAILED',at:now(),
      ...(ok?{channel_id:channelId,ts,...extra}:{error:clean(error).slice(0,160)})};
    const saved=await db(env).prepare(
      "UPDATE qbo_records SET workflow_delivery_json=json_set(workflow_delivery_json,?,json(?)) "+
      "WHERE id=? AND workflow_delivery_json=?"
    ).bind(jsonPath(key),JSON.stringify(value),source.id,
      JSON.stringify(source.deliveries)).run();
    if(affected(saved)===1)return {ok:true};
    // Another delivery (Slack or R2) updated its own key; reload and
    // merge without losing that receipt or a newer claim for this key.
  }
  return {ok:false,reason:'concurrent-delivery-update'};
}
