/**
 * CHUCK Championship Step 03 — read-only deterministic source classifier.
 * No guesses: source ownership, approval, independent NDA/RFQ proof, exact
 * historical SDR attribution and reviewed cross-source equivalents.
 * NEVER accept client-submitted role, team, source ownership or score.
 */
import {resolveHistoricalChampionshipMembership} from './identityAccess.js';

export const CHAMPIONSHIP_RULES_VERSION='CHAMPIONSHIP-QBO-1.0';
export const POINTS_PER_QUALIFIED_QBO=10;
const SOURCE=new Set(['QFR','CHUCK_SLACK']);
const clean=x=>String(x??'').trim();
const fail=(status,reason)=>({ok:false,status,reason});
const validDate=x=>{
 if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;
 const date=new Date(x+'T00:00:00Z');
 return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===x;
};
export function sundayWeekStart(date){
 if(!validDate(date))return null;
 const ms=Date.parse(date+'T00:00:00Z');
 return new Date(ms-new Date(ms).getUTCDay()*86400000).toISOString().slice(0,10);
}
function ctToday(now){
 const parts=new Intl.DateTimeFormat('en-US',{
  timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'
 }).formatToParts(new Date(now));
 const part=name=>parts.find(x=>x.type===name)?.value;
 return part('year')+'-'+part('month')+'-'+part('day');
}
async function rows(db,sql,args=[]){
 if(!db?.prepare)throw Error('D1 unavailable');
 const q=await db.prepare(sql).bind(...args).all();
 if(q?.success===false)throw Error('D1 query failed');
 return q.results||[];
}
async function first(db,sql,args=[]){return (await rows(db,sql,args))[0]||null}
function recordType(r){
 return r.record_type==='Meeting'&&r.qbo==='Meeting'?'Meeting':
  r.record_type==='NonMeeting'&&['NDA','RFQ'].includes(r.qbo)?r.qbo:null;
}
function sourceOwner(r){
 const id=clean(r.id),run=clean(r.refresh_run_id);
 if(run==='HISTORICAL_TRACKER_BACKFILL_V1')return 'HISTORICAL';
 if(run==='CHUCK_SLACK')return /^A[1-9]\d*$/.test(id)?'CHUCK_SLACK':null;
 if(/^A[1-9]\d*$/.test(id))return null;
 if(run.startsWith('SCHEDULE_')||run.startsWith('QFR:'))return 'QFR';
 return null;
}
async function sha256(value){
 const bytes=new TextEncoder().encode(JSON.stringify(value));
 const hash=await crypto.subtle.digest('SHA-256',bytes);
 return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
async function latestTip(db,table,sourceColumn,idColumn,ns,id,kind){
 // Table and column names are fixed literals owned by this module, never input.
 const sql='SELECT e.* FROM '+table+' e WHERE e.'+sourceColumn+'=? AND e.'+idColumn+'=? AND e.qbo_kind=? '+
  'AND NOT EXISTS(SELECT 1 FROM '+table+' next WHERE next.supersedes_event_id=e.event_id) '+
  'ORDER BY e.recorded_at_utc DESC LIMIT 3';
 const tips=await rows(db,sql,[ns,id,kind]);
 return tips.length>1?{ambiguous:true}:tips[0]||null;
}
async function currentQfrReady(db,now){
 const latest=await first(db,
  'SELECT status,started_at,completed_at FROM qfr_refresh_runs ORDER BY started_at DESC LIMIT 1');
 if(!latest||clean(latest.status).toLowerCase()!=='success')
  return fail('PENDING_SOURCE','QFR_REFRESH_UNAVAILABLE');
 const completed=Date.parse(latest.completed_at||'');
 if(!Number.isFinite(completed)||completed>now+60000||now-completed>86400000)
  return fail('PENDING_SOURCE','QFR_REFRESH_STALE');
 return {ok:true};
}
async function sourceApproval(db,r,kind,owner,env){
 if(owner==='QFR'){
  if(kind==='Meeting'){
   const approved=clean(r.approved).toLowerCase();
   if(approved==='no')return fail('REJECTED','MEETING_REJECTED');
   if(approved!=='yes')return fail('PENDING_VERIFICATION','MEETING_APPROVAL_PENDING');
   if(Number(r.is_approved)!==1)
    return fail('PENDING_VERIFICATION','MEETING_APPROVAL_CONFLICT');
  }
  return {ok:true,approvalEvidenceRef:(kind==='Meeting'?'QFR-APPROVAL:':'QFR-SOURCE:')+r.id,
   sourceMemberId:null,stage:null};
 }
 if(env?.CHUCK_CHAMPIONSHIP_SLACK_RELEASE_ENABLED!=='true')
  return fail('PENDING_SOURCE','SLACK_CHAMPIONSHIP_ROLLOUT_DISABLED');
 const list=await rows(db,
  'SELECT submission_id,response_id,qbo_type,approval_status,source_channel_id,'+
  'sdr_member_id,atl_member_id,tl_member_id,external_qfr_rid '+
  'FROM qbo_intake_submissions WHERE response_id=? LIMIT 2',[r.id]);
 if(list.length!==1)return fail('PENDING_SOURCE','SLACK_SUBMISSION_UNRECONCILED');
 const stage=list[0];
 if(stage.qbo_type!==kind)return fail('PENDING_SOURCE','SOURCE_TYPE_CONFLICT');
 const channel=clean(stage.source_channel_id);
 const testChannel=clean(env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID);
 const pilotChannel=clean(env.CHUCK_QBO_PRODUCTION_PILOT_CHANNEL_ID);
 // Explicit allowlisting prevents any pilot or unknown channel being scored
 // if the Worker is enabled without all its safety bindings.
 const allowed=clean(env.CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS)
  .split(',').map(clean).filter(Boolean);
 if(!testChannel||!pilotChannel||!allowed.length)
  return fail('PENDING_SOURCE','SLACK_SOURCE_ALLOWLIST_UNCONFIGURED');
 if(!channel||channel===testChannel||channel===pilotChannel)
  return fail('PENDING_SOURCE','SLACK_PILOT_OR_UNKNOWN_CHANNEL');
 if(!allowed.includes(channel))
  return fail('PENDING_SOURCE','SLACK_CHANNEL_NOT_APPROVED_FOR_CHAMPIONSHIP');
 if(clean(stage.external_qfr_rid))
  return fail('PENDING_SOURCE','CROSS_SOURCE_REFERENCE_UNREVIEWED');
 if(stage.approval_status==='REJECTED')return fail('REJECTED','SLACK_REJECTED');
 if(stage.approval_status!=='APPROVED')
  return fail('PENDING_VERIFICATION','SLACK_APPROVAL_PENDING');
 const eventType=kind==='Meeting'?'APPROVED':'AUTO_ACCEPTED';
 const decisions=await rows(db,
  'SELECT event_id,actor_member_id FROM qbo_intake_events '+
  'WHERE submission_id=? AND event_type=? ORDER BY happened_at DESC LIMIT 2',
  [stage.submission_id,eventType]);
 if(decisions.length===0)return fail('PENDING_SOURCE','SIGNED_DECISION_MISSING');
 if(kind==='Meeting'){
  if(clean(r.approved).toLowerCase()!=='yes'||Number(r.is_approved)!==1)
   return fail('PENDING_VERIFICATION','MEETING_APPROVAL_CONFLICT');
  if(decisions.length!==1||decisions[0].actor_member_id!==stage.atl_member_id)
   return fail('PENDING_VERIFICATION','MEETING_REVIEWER_UNRECONCILED');
 }
 return {ok:true,approvalEvidenceRef:'CHUCK-DECISION:'+decisions[0].event_id,
  sourceMemberId:stage.sdr_member_id,stage};
}
async function sourceEquivalence(db,r,kind,owner){
 const tips=await rows(db,
  'SELECT e.qbo_kind,e.action,e.canonical_namespace,e.canonical_response_id '+
  'FROM championship_source_equivalence_events e '+
  'WHERE e.alias_namespace=? AND e.alias_response_id=? '+
  'AND NOT EXISTS(SELECT 1 FROM championship_source_equivalence_events next '+
  'WHERE next.supersedes_event_id=e.event_id) '+
  'ORDER BY e.recorded_at_utc DESC LIMIT 3',[owner,r.id]);
 if(tips.length>1)
  return fail('PENDING_SOURCE','AMBIGUOUS_CROSS_SOURCE_EQUIVALENCE');
 const eq=tips[0];
 if(eq&&eq.qbo_kind!==kind)
  return fail('PENDING_SOURCE','SOURCE_EQUIVALENCE_TYPE_CONFLICT');
 if(eq?.action==='LINK')return fail('DUPLICATE','REVIEWED_CROSS_SOURCE_ALIAS');
 if(owner==='QFR'){
  const linked=await rows(db,
   'SELECT response_id,qbo_type FROM qbo_intake_submissions '+
   'WHERE external_qfr_rid=? LIMIT 3',[r.id]);
  // If CHUCK already names this QFR Response ID, the source link must have
  // independent signed equivalence evidence before the primary can score.
  for(const item of linked){
   if(item.qbo_type!==kind)
    return fail('PENDING_SOURCE','CROSS_SOURCE_TYPE_CONFLICT');
   const review=await latestTip(db,'championship_source_equivalence_events',
    'alias_namespace','alias_response_id','CHUCK_SLACK',item.response_id,kind);
   if(!review||review.ambiguous||review.action!=='LINK'||
     review.canonical_namespace!=='QFR'||review.canonical_response_id!==r.id)
    return fail('PENDING_SOURCE','CROSS_SOURCE_REFERENCE_UNREVIEWED');
  }
  if(linked.length>=3)
   return fail('PENDING_SOURCE','CROSS_SOURCE_REFERENCE_LIMIT');
 }
 return {ok:true};
}
async function proof(db,r,kind,owner){
 if(kind==='Meeting')return {ok:true,verificationEventId:null,evidenceRef:null};
 const v=await latestTip(db,'championship_qbo_verification_events',
  'source_namespace','source_response_id',owner,r.id,kind);
 if(v?.ambiguous)return fail('PENDING_VERIFICATION','CONFLICTING_QBO_VERIFICATION');
 if(!v)return fail('PENDING_VERIFICATION','QBO_VERIFICATION_MISSING');
 if(v.action!=='VERIFY')return fail('PENDING_VERIFICATION','QBO_VERIFICATION_REVOKED');
 if(!clean(v.evidence_ref)||!clean(v.verified_by_member_id))
  return fail('PENDING_VERIFICATION','QBO_VERIFICATION_INCOMPLETE');
 return {ok:true,verificationEventId:v.event_id,evidenceRef:v.evidence_ref};
}
/** Fully deterministic and read-only eligibility preview. */
export async function classifyChampionshipQbo(env,responseId,{now=Date.now()}={}){
 const id=clean(responseId);
 if(!id||id.length>120||/[\u0000-\u001f<>]/.test(id)||!Number.isFinite(now))
  return fail('PENDING_SOURCE','INVALID_SOURCE_ID');
 const db=env?.CHUCK_DATA_DB;
 try{
  const candidates=await rows(db,
   'SELECT id,record_type,qbo,email,booked_date,achievement_date,month_key,'+
   'week_start,approved,is_approved,refresh_run_id FROM qbo_records WHERE id=? LIMIT 2',[id]);
  if(candidates.length!==1)return fail('PENDING_SOURCE','SOURCE_ROW_MISSING');
  const r=candidates[0],kind=recordType(r);
  if(!kind)return fail('INELIGIBLE','UNSUPPORTED_QBO_TYPE');
  const owner=sourceOwner(r);
  if(owner==='HISTORICAL')return fail('INELIGIBLE','HISTORICAL_BACKFILL_EXCLUDED');
  if(!SOURCE.has(owner))return fail('PENDING_SOURCE','UNKNOWN_SOURCE_OWNER');
  const date=r.achievement_date;
  if(!validDate(date))return fail('PENDING_SOURCE','INVALID_ACHIEVEMENT_DATE');
  if(date<'2026-11-01')return fail('INELIGIBLE','OUTSIDE_MVP_SEASON');
  if(date>ctToday(now))return fail('PENDING_SOURCE','FUTURE_ACHIEVEMENT_DATE');
  const week=sundayWeekStart(date);
  if(r.month_key!==date.slice(0,7)||r.week_start!==week)
   return fail('PENDING_SOURCE','SOURCE_PERIOD_MISMATCH');
  if(owner==='CHUCK_SLACK'&&r.booked_date!==date)
   return fail('PENDING_SOURCE','SLACK_ORIGINAL_BOOKED_DATE_MISMATCH');
  if(owner==='QFR'){
   const ready=await currentQfrReady(db,now);
   if(!ready.ok)return ready;
  }
  const equivalent=await sourceEquivalence(db,r,kind,owner);
  if(!equivalent.ok)return equivalent;
  const accepted=await sourceApproval(db,r,kind,owner,env);
  if(!accepted.ok)return accepted;
  const verified=await proof(db,r,kind,owner);
  if(!verified.ok)return verified;
  const historical=await resolveHistoricalChampionshipMembership(db,{
   email:r.email,achievementDate:date,sourceKind:owner,
   sourceMemberId:accepted.sourceMemberId
  });
  if(!historical.ok)return fail('PENDING_ATTRIBUTION',historical.reason);
  if(accepted.stage&&
    (accepted.stage.atl_member_id!==historical.atlMemberId||
     accepted.stage.tl_member_id!==historical.tlMemberId))
   return fail('PENDING_ATTRIBUTION','SIGNED_SOURCE_HISTORICAL_TEAM_CONFLICT');
  const fingerprint=await sha256([
   CHAMPIONSHIP_RULES_VERSION,owner,id,kind,date,
   clean(r.email).toLowerCase(),clean(r.approved).toLowerCase(),
   accepted.sourceMemberId||null,accepted.approvalEvidenceRef,
   verified.verificationEventId,historical.sdrMemberId,
   historical.atlMemberId,historical.tlMemberId,historical.membershipEventId
  ]);
  return Object.freeze({ok:true,status:'ELIGIBLE',sourceNamespace:owner,
   sourceResponseId:id,canonicalNamespace:owner,canonicalResponseId:id,
   qboKind:kind,achievementDate:date,seasonMonth:date.slice(0,7),
   weekStart:week,sdrMemberId:historical.sdrMemberId,
   atlMemberId:historical.atlMemberId,tlMemberId:historical.tlMemberId,
   membershipEventId:historical.membershipEventId,
   approvalEvidenceRef:accepted.approvalEvidenceRef,
   verificationEventId:verified.verificationEventId,
   evidenceRef:verified.evidenceRef||historical.evidenceRef,
   sourceFingerprint:fingerprint,rulesVersion:CHAMPIONSHIP_RULES_VERSION});
 }catch{
  return fail('PENDING_SOURCE','CHAMPIONSHIP_SOURCE_UNAVAILABLE');
 }
}
