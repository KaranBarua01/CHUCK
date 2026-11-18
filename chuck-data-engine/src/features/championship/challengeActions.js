/**
 * CHUCK Step10 audited commands. Every mutation is explicit, role-scoped,
 * idempotent and immutable. A command never modifies source QBOs, employee
 * roles, existing production points or employee target progress.
 */
import {readChampionshipSeasonBoard} from './raceBoard.js';
import {openChampionshipSeason,finalizeChampionshipSeason,
 reopenChampionshipSeason} from './seasonLifecycle.js';
import {reconcileChampionshipLedger} from './scoringLedger.js';
import {CHALLENGE_RULES,OWNER,UUID,MEMBER,fail,validMonth,isOwner,isAdmin,
 validProof,validReason,day,q,one,hash,insert,verifiedPrincipal,roster,
 seasonState,editable,races,race,challenge,decision,settlement,dispute,lock,
 cap,visible,manager,bonuses,capUsed,qfrFresh,productionCertified,signedWeek,
 unresolvedSources,raceSummary,verifyStep10Finalization} from './challengeModel.js';

const ACTIONS=new Set(['CAP_APPROVE','INVITE','ACCEPT','DECLINE','CANCEL','SETTLE',
 'REVERSE','DISPUTE_OPEN','DISPUTE_RESOLVE','RACE_LOCK','RACE_UNLOCK',
 'SEASON_OPEN','SEASON_FINALIZE','SEASON_REOPEN','HALL_PUBLISH']);
const before=(c,t)=>day(t)<c.race_from;
const after=(c,t)=>day(t)>c.race_to;
async function commit(db,request,table,record,additional=[]){
 if(!db?.batch)throw Error('D1 transactional batch required');
 await db.batch([insert(db,'championship_challenge_requests',request),
  insert(db,table,record),...additional]);
}
function requestDigest(x){
 const keys=Object.keys(x).sort();
 return Object.fromEntries(keys.map(k=>[k,x[k]]));
}
async function checkRaceSource(env,month,from,to,now){
 const db=env.CHUCK_DATA_DB;
 if(!await qfrFresh(db,now)||!await productionCertified(env,month))
  return fail('FRESH_SOURCE_AND_SIGNED_LEDGER_REQUIRED');
 const coverage=await unresolvedSources(db,from,to);
 if(coverage.pending)return fail('UNREVIEWED_RACE_SOURCE_RECORDS');
 return {ok:true,coverage};
}
async function recordHall(env,month,p,audit,evidence,now){
 const db=env.CHUCK_DATA_DB;
 const final=await seasonState(db,month);
 if(final.state!=='FINALIZED')return fail('SEASON_MUST_BE_FINALIZED');
 const exists=await one(db,'SELECT event_id FROM championship_hall_of_fame '+
  'WHERE finalization_event_id=? LIMIT 1',[final.event.event_id]);
 if(exists)return {ok:true,applied:false,status:'ALREADY_PUBLISHED',eventId:exists.event_id};
 const ready=await verifyStep10Finalization(env,{seasonMonth:month});
 if(!ready.ok||!ready.ready)return fail('RACE_LOCKS_OR_SETTLEMENT_UNRECONCILED');
 const board=await readChampionshipSeasonBoard(env,{seasonMonth:month,now});
 if(!board.ok||board.state!=='FINALIZED'||!board.ledger.consistent)
  return fail('FINAL_CHAMPIONSHIP_PRODUCTION_SNAPSHOT_UNAVAILABLE');
 const extra=new Map(ready.bonuses.map(x=>[x.memberId,x.bonusPoints]));
 const constructors=board.constructors.map(x=>({
  memberId:x.memberId,productionPoints:x.points,
  bonusPoints:extra.get(x.memberId)||0,
  totalPoints:x.points+(extra.get(x.memberId)||0)}));
 for(const [memberId,points] of extra)if(!constructors.some(x=>x.memberId===memberId))
  constructors.push({memberId,productionPoints:0,bonusPoints:points,totalPoints:points});
 constructors.sort((a,b)=>b.totalPoints-a.totalPoints||
  (a.memberId<b.memberId?-1:a.memberId>b.memberId?1:0));
 const top=constructors[0]?.totalPoints||0;
 const driverTop=board.drivers[0]?.points||0;
 const capPolicy=await cap(db,month);
 const snapshot={
  seasonMonth:month,ruleVersion:CHALLENGE_RULES,
  finalizationEventId:final.event.event_id,signedProductionSha256:board.hash,
  driverWinners:board.drivers.filter(x=>driverTop>0&&x.points===driverTop)
   .map(x=>({memberId:x.memberId,productionPoints:x.points})),
  constructorWinners:constructors.filter(x=>top>0&&x.totalPoints===top),
  constructorStandings:constructors,monthlyCapPoints:capPolicy?.cap_points_per_atl??null,
  constructorBonusOnly:true,productionQboCountsUnchanged:true,sharedRanksPreserved:true
 };
 const digest=await hash(snapshot);
 const eventId='hall-'+audit.request_id;
 await commit(db,audit,'championship_hall_of_fame',{
  event_id:eventId,season_month:month,finalization_event_id:final.event.event_id,
  snapshot_json:JSON.stringify(snapshot),snapshot_sha256:digest,
  actor_member_id:p.memberId,evidence_ref:evidence,
  recorded_at_utc:new Date(now).toISOString()});
 return {ok:true,status:'HALL_PUBLISHED',applied:true,eventId,snapshotSha256:digest};
}
export async function challengeCommand(env,{
 publicId,slackMemberId,seasonMonth,requestId,action,
 weekStart=null,challengeId=null,opponentId=null,capPoints=null,
 outcome=null,evidenceRef,reason,now=Date.now()
}={}){
 if(env?.CHUCK_CHAMPIONSHIP_CHALLENGES_ENABLED!=='true'||
    env?.CHUCK_CHAMPIONSHIP_CHALLENGE_WRITES_ENABLED!=='true'||
    env?.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED!=='true')
  return fail('CHALLENGE_RELEASE_DISABLED',404);
 if(!validMonth(seasonMonth)||!UUID.test(String(requestId||''))||
    !ACTIONS.has(action)||!validProof(evidenceRef)||
    !validReason(reason)||!Number.isFinite(now))
  return fail('INVALID_ACTION_REQUEST',400);
 const db=env?.CHUCK_DATA_DB;
 const p=await verifiedPrincipal(db,{publicId,slackMemberId});
 if(!p.ok)return p;
 const powerful=new Set(['CAP_APPROVE','RACE_LOCK','RACE_UNLOCK','REVERSE',
  'SEASON_OPEN','SEASON_FINALIZE','SEASON_REOPEN','HALL_PUBLISH']);
 if(powerful.has(action)&&!isOwner(p))return fail('SINGLE_OWNER_CONTROL_REQUIRED',403);
 if(!powerful.has(action)&&!['INVITE','ACCEPT','DECLINE','CANCEL','DISPUTE_OPEN'].includes(action)&&
    p.role!=='TL'&&!isOwner(p))return fail('VERIFIED_MANAGER_REQUIRED',403);
 const nowUtc=new Date(now).toISOString(),month=seasonMonth;
 const hashInput=requestDigest({month,requestId,action,weekStart,challengeId,
  opponentId,capPoints,outcome,evidenceRef,reason});
 const reqHash=await hash(hashInput);
 let previous;
 try{previous=await one(db,'SELECT * FROM championship_challenge_requests '+
  'WHERE request_id=? LIMIT 1',[requestId]);}
 catch{return fail('AUDIT_LEDGER_UNAVAILABLE',503)}
 if(previous)return previous.request_hash===reqHash&&
  previous.actor_member_id===p.memberId&&previous.action===action?
  {ok:true,applied:false,status:'ALREADY_APPLIED',
   action,targetRef:previous.target_ref}:
  fail('REQUEST_ID_REUSED_WITH_DIFFERENT_ACTION');
 const audit=ref=>({request_id:requestId,request_hash:reqHash,
  action,target_ref:ref,actor_member_id:p.memberId,recorded_at_utc:nowUtc});
 const id='c10-'+requestId;
 try{
  const season=await seasonState(db,month);
  if(['SEASON_OPEN','SEASON_FINALIZE','SEASON_REOPEN'].includes(action)){
   if(env?.CHUCK_CHAMPIONSHIP_RACE_CONTROL_WRITES_ENABLED!=='true'||
      env?.CHUCK_CHAMPIONSHIP_SEASON_WRITES_ENABLED!=='true')
    return fail('SEASON_WRITE_RELEASE_DISABLED',404);
   if(action==='SEASON_FINALIZE'){
    const pre=await verifyStep10Finalization(env,{seasonMonth:month});
    if(!pre.ok||!pre.ready)return fail('WEEKLY_LOCKS_OR_SIGNED_SOURCE_GAPS');
   }
   const input={seasonMonth:month,principal:p,reason,evidenceRef,now};
   const change=action==='SEASON_OPEN'?await openChampionshipSeason(env,input):
    action==='SEASON_FINALIZE'?await finalizeChampionshipSeason(env,input):
    await reopenChampionshipSeason(env,input);
   return change.ok?{...change,action,applied:true}:
    fail(change.reason||'SEASON_CONTROL_REJECTED');
  }
  if(action==='CAP_APPROVE'){
   if(!Number.isSafeInteger(capPoints)||capPoints<2||capPoints>100||capPoints%2)
    return fail('CAP_MUST_BE_EXPLICIT_APPROVED_EVEN_POINTS',400);
   if(season.state==='FINALIZED')return fail('FINALIZED_SEASON_CAP_FROZEN');
   if(await cap(db,month)||await one(db,
     'SELECT 1 n FROM championship_challenges WHERE season_month=? LIMIT 1',[month]))
    return fail('CAP_IMMUTABLE_AFTER_APPROVAL_OR_FIRST_INVITATION');
   await commit(db,audit(month),'championship_challenge_caps',{
    season_month:month,cap_points_per_atl:capPoints,
    approved_by_member_id:p.memberId,approved_at_utc:nowUtc,
    evidence_ref:evidenceRef,rules_version:CHALLENGE_RULES});
   return {ok:true,applied:true,status:'CAP_APPROVED',month,capPoints};
  }
  if(action==='HALL_PUBLISH'){
   if(env?.CHUCK_CHAMPIONSHIP_RACE_CONTROL_WRITES_ENABLED!=='true')
    return fail('RACE_CONTROL_RELEASE_DISABLED',404);
   return recordHall(env,month,p,audit(month),evidenceRef,now);
  }
  if(!editable(season.state))return fail('SEASON_NOT_OPEN');
  if(['INVITE','RACE_LOCK','RACE_UNLOCK'].includes(action)){
   const r=race(month,weekStart);
   if(!r)return fail('NONCANONICAL_RACE_WINDOW',400);
   const l=await lock(db,month,r.weekStart);
   if(action==='INVITE'){
    if(p.role!=='SDR'||isAdmin(p))return fail('SDR_OPT_IN_REQUIRED',403);
    if(day(now)>=r.from||l?.action==='LOCK')
     return fail('INVITATION_NOT_BEFORE_RACE_WINDOW');
    if(!await cap(db,month))return fail('REVIEWED_MONTHLY_CAP_REQUIRED');
    if(!MEMBER.test(String(opponentId||''))||opponentId===p.memberId)
     return fail('INVALID_OPPONENT',400);
    const [a,b]=await Promise.all([
     roster(db,p.memberId,r.from),roster(db,opponentId,r.from)]);
    if(!a.ok||!b.ok)return fail('BOTH_HISTORICAL_ROSTERS_REQUIRED');
    if(a.atlMemberId===b.atlMemberId||a.tlMemberId!==b.tlMemberId)
     return fail('DIFFERENT_ATL_SAME_TL_REQUIRED');
    const challengeId='challenge-'+requestId;
    const join=(position,member)=>insert(db,'championship_challenge_participants',{
     challenge_id:challengeId,season_month:month,week_start:r.weekStart,
     sdr_member_id:member,position});
    await commit(db,audit(challengeId),'championship_challenges',{
     challenge_id:challengeId,season_month:month,week_start:r.weekStart,
     race_from:r.from,race_to:r.to,challenger_sdr_id:p.memberId,
     opponent_sdr_id:opponentId,challenger_atl_id:a.atlMemberId,
     opponent_atl_id:b.atlMemberId,tl_member_id:a.tlMemberId,
     challenger_membership_event:a.eventId,opponent_membership_event:b.eventId,
     invited_at_utc:nowUtc,evidence_ref:evidenceRef},[
     join('CHALLENGER',p.memberId),join('OPPONENT',opponentId)]);
    return {ok:true,status:'INVITED',applied:true,challengeId};
   }
   if(env?.CHUCK_CHAMPIONSHIP_RACE_CONTROL_WRITES_ENABLED!=='true')
    return fail('RACE_LOCK_CONTROL_DISABLED',404);
   if(day(now)<=r.to)return fail('RACE_STILL_ACTIVE');
   if(action==='RACE_LOCK'){
    if(l?.action==='LOCK')return fail('RACE_ALREADY_LOCKED');
    const certified=await checkRaceSource(env,month,r.from,r.to,now);
    if(!certified.ok)return certified;
    for(const earlier of races(month).filter(x=>x.from<r.from)){
     if((await lock(db,month,earlier.weekStart))?.action!=='LOCK')
      return fail('EARLIER_RACES_MUST_LOCK_FIRST');
    }
    const summary=await raceSummary(db,month,r);
    if(summary.results.some(x=>x.accepted&&!x.settlement||x.openDispute||x.drifted))
     return fail('UNSETTLED_CHALLENGE_OR_OPEN_DISPUTE');
    const digest=await hash({rules:CHALLENGE_RULES,
     month,weekStart:r.weekStart,source:summary});
    await commit(db,audit(r.weekStart),'championship_race_locks',{
     event_id:id,season_month:month,week_start:r.weekStart,race_to:r.to,
     action:'LOCK',previous_event_id:l?.event_id||null,
     snapshot_sha256:digest,actor_member_id:p.memberId,
     evidence_ref:evidenceRef,reason,recorded_at_utc:nowUtc});
    return {ok:true,status:'RACE_LOCKED',applied:true,eventId:id};
   }
   if(l?.action!=='LOCK')return fail('RACE_NOT_LOCKED');
   for(const later of races(month).filter(x=>x.from>r.from)){
    const laterLock=await lock(db,month,later.weekStart);
    const laterChallenges=await q(db,'SELECT c.challenge_id FROM championship_challenges c '+
     'WHERE c.season_month=? AND c.week_start=? LIMIT 1001',[month,later.weekStart]);
    if(laterLock?.action==='LOCK'||laterChallenges.length)
     return fail('LATER_RACE_ACTIVITY_MUST_BE_RESOLVED_SEPARATELY');
   }
   await commit(db,audit(r.weekStart),'championship_race_locks',{
    event_id:id,season_month:month,week_start:r.weekStart,race_to:r.to,
    action:'UNLOCK',previous_event_id:l.event_id,
    snapshot_sha256:l.snapshot_sha256,actor_member_id:p.memberId,
    evidence_ref:evidenceRef,reason,recorded_at_utc:nowUtc});
   return {ok:true,status:'RACE_UNLOCKED',applied:true,eventId:id};
  }
  if(typeof challengeId!=='string'||!/^challenge-[0-9a-f-]{36}$/i.test(challengeId))
   return fail('INVALID_CHALLENGE_ID',400);
  const c=await challenge(db,challengeId);
  if(!c||c.season_month!==month)return fail('CHALLENGE_NOT_FOUND',404);
  if(!visible(p,c))return fail('CHALLENGE_SCOPE_DENIED',403);
  if((await lock(db,month,c.week_start))?.action==='LOCK')
   return fail('RACE_LOCKED');
  const [d,s,dis]=await Promise.all([
   decision(db,challengeId),settlement(db,challengeId),dispute(db,challengeId)]);
  if(['ACCEPT','DECLINE','CANCEL'].includes(action)){
   if(d)return fail('CHALLENGE_ALREADY_DECIDED');
   if(!before(c,now))return fail('RETROACTIVE_ACCEPTANCE_FORBIDDEN');
   if(action==='CANCEL'?p.memberId!==c.challenger_sdr_id:
      p.memberId!==c.opponent_sdr_id)return fail('WRONG_DECISION_PARTY',403);
   if(action==='ACCEPT'){
    const [a,b]=await Promise.all([
     roster(db,c.challenger_sdr_id,c.race_from),
     roster(db,c.opponent_sdr_id,c.race_from)]);
    if(!a.ok||!b.ok||a.atlMemberId!==c.challenger_atl_id||
       b.atlMemberId!==c.opponent_atl_id||a.tlMemberId!==c.tl_member_id||
       b.tlMemberId!==c.tl_member_id)
     return fail('ROSTER_CHANGED_BEFORE_ACCEPTANCE');
   }
   await commit(db,audit(challengeId),'championship_challenge_decisions',{
    event_id:id,challenge_id:challengeId,action,actor_member_id:p.memberId,
    evidence_ref:evidenceRef,recorded_at_utc:nowUtc});
   return {ok:true,status:action,applied:true,eventId:id};
  }
  if(action==='DISPUTE_OPEN'){
   if(d?.action!=='ACCEPT'||s?.action!=='SETTLE'||dis)
    return fail('SETTLED_RESULT_REQUIRED_AND_NO_PRIOR_DISPUTE');
   await commit(db,audit(challengeId),'championship_challenge_disputes',{
    event_id:id,challenge_id:challengeId,action:'OPEN',
    previous_event_id:null,outcome:null,actor_member_id:p.memberId,
    reason,evidence_ref:evidenceRef,recorded_at_utc:nowUtc});
   return {ok:true,status:'DISPUTE_OPEN',applied:true,eventId:id};
  }
  if(action==='DISPUTE_RESOLVE'){
   if(!manager(p,c)||dis?.action!=='OPEN'||
      !['CONFIRMED','CORRECTED'].includes(outcome))
    return fail('MANAGER_MUST_REVIEW_OPEN_DISPUTE',403);
   if(outcome==='CORRECTED'&&!(s?.action==='SETTLE'&&s.previous_event_id))
    return fail('SIGNED_CORRECTED_RESULT_REQUIRED');
   await commit(db,audit(challengeId),'championship_challenge_disputes',{
    event_id:id,challenge_id:challengeId,action:'RESOLVE',
    previous_event_id:dis.event_id,outcome,actor_member_id:p.memberId,
    reason,evidence_ref:evidenceRef,recorded_at_utc:nowUtc});
   return {ok:true,status:'DISPUTE_RESOLVED',applied:true,eventId:id};
  }
  if(action==='REVERSE'){
   if(env?.CHUCK_CHAMPIONSHIP_RACE_CONTROL_WRITES_ENABLED!=='true'||
      s?.action!=='SETTLE'||dis?.action!=='OPEN')
    return fail('APPROVED_DISPUTED_RESULT_REVERSAL_REQUIRED');
   await commit(db,audit(challengeId),'championship_challenge_results',{
    event_id:id,challenge_id:challengeId,action:'REVERSE',
    previous_event_id:s.event_id,winner_sdr_id:s.winner_sdr_id,
    beneficiary_atl_id:s.beneficiary_atl_id,
    constructor_bonus_points:-Number(s.constructor_bonus_points),
    challenger_verified_qbos:s.challenger_verified_qbos,
    opponent_verified_qbos:s.opponent_verified_qbos,
    production_snapshot_sha256:s.production_snapshot_sha256,
    actor_member_id:p.memberId,evidence_ref:evidenceRef,reason,
    recorded_at_utc:nowUtc});
   return {ok:true,status:'RESULT_REVERSED',applied:true,eventId:id};
  }
  if(action==='SETTLE'){
   if(!manager(p,c)||env?.CHUCK_CHAMPIONSHIP_RACE_CONTROL_WRITES_ENABLED!=='true')
    return fail('TL_OR_OWNER_SETTLEMENT_CONTROL_REQUIRED',403);
   if(d?.action!=='ACCEPT'||!after(c,now))
    return fail('ACCEPTED_RACE_MUST_END_FIRST');
   if(s&&s.action!=='REVERSE')return fail('DUPLICATE_SETTLEMENT_PROHIBITED');
   if(s?.action==='REVERSE'&&dis?.action!=='OPEN')
    return fail('CORRECTION_REQUIRES_OPEN_DISPUTE');
   for(const earlier of races(month).filter(x=>x.from<c.race_from)){
    if((await lock(db,month,earlier.weekStart))?.action!=='LOCK')
     return fail('SETTLE_EARLIER_WEEKS_FIRST');
   }
   const [a,b]=await Promise.all([
    roster(db,c.challenger_sdr_id,c.race_to),
    roster(db,c.opponent_sdr_id,c.race_to)]);
   if(!a.ok||!b.ok||a.atlMemberId!==c.challenger_atl_id||
      b.atlMemberId!==c.opponent_atl_id||a.tlMemberId!==c.tl_member_id||
      b.tlMemberId!==c.tl_member_id)
    return fail('IN_RACE_TEAM_TRANSFER_NEEDS_REVIEW');
   const source=await checkRaceSource(env,month,c.race_from,c.race_to,now);
   if(!source.ok)return source;
   const signed=await signedWeek(db,month,c.race_from,c.race_to,
    [c.challenger_sdr_id,c.opponent_sdr_id]);
   const ca=signed.filter(x=>x.sdr_member_id===c.challenger_sdr_id).length;
   const cb=signed.filter(x=>x.sdr_member_id===c.opponent_sdr_id).length;
   const winner=ca===cb?null:ca>cb?c.challenger_sdr_id:c.opponent_sdr_id;
   const atl=winner===c.challenger_sdr_id?c.challenger_atl_id:
    winner===c.opponent_sdr_id?c.opponent_atl_id:null;
   const policy=await cap(db,month);
   if(!policy)return fail('NO_REVIEWED_CONSTRUCTOR_BONUS_CAP');
   const used=atl?await capUsed(db,month,atl):0;
   const bonus=atl&&used+2<=Number(policy.cap_points_per_atl)?2:0;
   const digest=await hash({rules:CHALLENGE_RULES,month,
    weekStart:c.week_start,signed,ca,cb});
   await commit(db,audit(challengeId),'championship_challenge_results',{
    event_id:id,challenge_id:challengeId,action:'SETTLE',
    previous_event_id:s?.event_id||null,
    winner_sdr_id:winner,beneficiary_atl_id:atl,
    constructor_bonus_points:bonus,
    challenger_verified_qbos:ca,opponent_verified_qbos:cb,
    production_snapshot_sha256:digest,actor_member_id:p.memberId,
    evidence_ref:evidenceRef,reason,recorded_at_utc:nowUtc});
   return {ok:true,status:'SETTLED',applied:true,eventId:id,
    winnerId:winner,constructorBonusPoints:bonus,
    outcome:ca===cb?'TIE':bonus===2?'WIN_BONUS_2':'WIN_CAP_REACHED',
    driverProductionPointsAdded:0};
  }
  return fail('UNSUPPORTED_ACTION',400);
 }catch{return fail('SIGNED_CHALLENGE_TRANSACTION_OR_RECONCILIATION_FAILED',409)}
}
