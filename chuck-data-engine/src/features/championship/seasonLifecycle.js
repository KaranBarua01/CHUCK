/**
 * CHUCK Championship Step 04 — internal season governance.
 * All mutations require Step 02 server-verified Super Admin; NO HTTP writes.
 * No employee/ATL attribution is inferred, and no season auto-finalizes.
 */
import {canAccessChampionship} from './identityAccess.js';
import {verifyStep10Finalization} from './challengeModel.js';
import {
 championshipCurrentSeasonEvent,championshipMonthBounds,
 championshipChicagoDate,readChampionshipSeasonBoard,championshipSnapshotHash,
 SEASON_RULES_VERSION,validChampionshipMonth
} from './raceBoard.js';
import {
 reconcileChampionshipLedger,auditChampionshipSourceAlignment
} from './scoringLedger.js';

const denied=(reason,status='BLOCKED')=>({ok:false,status,reason});
const namespace=x=>x==='QFR'||x==='CHUCK_SLACK';
const ID=/^[UW][A-Z0-9]{8,16}$/;
const clean=x=>String(x??'').trim();
const strictTwoTables=env=>env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED==='true';
async function rows(db,sql,args=[]){
 if(!db?.prepare)throw Error('D1 binding unavailable');
 const result=await db.prepare(sql).bind(...args).all();
 if(result?.success===false)throw Error('D1 query failed');
 return result.results||[];
}
const one=async(db,sql,args=[])=>(await rows(db,sql,args))[0]||null;
const allowed=(env,principal,action)=>
 env?.CHUCK_CHAMPIONSHIP_SEASON_WRITES_ENABLED==='true'&&
 canAccessChampionship(principal,action)&&ID.test(clean(principal?.memberId));
function validEvidence(evidenceRef,reason){
 return typeof evidenceRef==='string'&&evidenceRef===evidenceRef.trim()&&
  evidenceRef.length>=8&&evidenceRef.length<=256&&
  typeof reason==='string'&&reason===reason.trim()&&
  reason.length>=12&&reason.length<=500&&
  !/[\u0000-\u001f<>]/.test(evidenceRef+reason);
}
function validSeason(month){return validChampionshipMonth(month)&&month>='2026-11'}
function timestamp(now){return Number.isFinite(now)&&now>0?new Date(now).toISOString():null}
const SEASON_COLUMNS=[
 'event_id','season_month','action','previous_event_id','rule_version',
 'ledger_event_count','point_entry_count','signed_points_total',
 'source_candidate_count','source_exclusion_count',
 'snapshot_json','snapshot_sha256','evidence_ref','actor_member_id','reason','created_at_utc'
];
function seasonInsert(db,fields){
 return db.prepare('INSERT INTO championship_season_events ('+SEASON_COLUMNS.join(',')+') VALUES ('+
  SEASON_COLUMNS.map(()=>'?').join(',')+')').bind(...SEASON_COLUMNS.map(k=>fields[k]??null));
}
function commonFields(action,seasonMonth,principal,evidenceRef,reason,now){
 return {event_id:'season-'+crypto.randomUUID(),season_month:seasonMonth,action,
  rule_version:SEASON_RULES_VERSION,actor_member_id:principal.memberId,
  evidence_ref:evidenceRef,reason,created_at_utc:timestamp(now)};
}
function lifecycleInputs(env,principal,month,reason,evidenceRef,now){
 if(!allowed(env,principal,'championship.season.manage'))
  return denied('VERIFIED_SUPER_ADMIN_AND_RELEASE_FLAG_REQUIRED','FORBIDDEN');
 if(!validSeason(month)||!timestamp(now))
  return denied('INVALID_SEASON_OR_TIME','INVALID');
 if(!validEvidence(evidenceRef,reason))
  return denied('INVALID_AUDIT_EVIDENCE','INVALID');
 return null;
}
export async function openChampionshipSeason(env,{
 seasonMonth,principal,evidenceRef,reason,now=Date.now()
}={}){
 const invalid=lifecycleInputs(env,principal,seasonMonth,reason,evidenceRef,now);
 if(invalid)return invalid;
 const db=env.CHUCK_DATA_DB;
 const state=await championshipCurrentSeasonEvent(db,seasonMonth);
 if(!state.ok)return denied(state.reason);
 if(state.state!=='NOT_OPEN')return denied('SEASON_ALREADY_INITIALIZED');
 try{
  const event=commonFields('OPEN',seasonMonth,principal,evidenceRef,reason,now);
  await seasonInsert(db,event).run();
  return {ok:true,status:'OPEN',seasonMonth,eventId:event.event_id};
 }catch{return denied('SEASON_OPEN_TRANSACTION_FAILED')}
}
export async function reopenChampionshipSeason(env,{
 seasonMonth,principal,evidenceRef,reason,now=Date.now()
}={}){
 const invalid=lifecycleInputs(env,principal,seasonMonth,reason,evidenceRef,now);
 if(invalid)return invalid;
 const db=env.CHUCK_DATA_DB;
 const state=await championshipCurrentSeasonEvent(db,seasonMonth);
 if(!state.ok)return denied(state.reason);
 if(state.state!=='FINALIZED')return denied('ONLY_FINALIZED_SEASONS_CAN_BE_REOPENED');
 try{
  const event={...commonFields('REOPEN',seasonMonth,principal,evidenceRef,reason,now),
   previous_event_id:state.event.event_id};
  await seasonInsert(db,event).run();
  return {ok:true,status:'REOPENED',seasonMonth,eventId:event.event_id,
   priorFinalizationId:state.event.event_id};
 }catch{return denied('SEASON_REOPEN_TRANSACTION_FAILED')}
}
/**
 * Read-only source inventory. A QBO row not backed by a live award, reviewed
 * exclusion or documented alias to an actively scored canonical source is
 * unaccounted for and BLOCKS season finalization.
 * For inventory ONLY, fallback to booked_date finds legacy source rows lacking
 * achievement_date. It never makes them eligible for scoring.
 */
export async function championshipSeasonSourceCoverage(env,{seasonMonth}={}){
 if(!validSeason(seasonMonth))return denied('INVALID_SEASON','INVALID');
 const db=env?.CHUCK_DATA_DB,period=championshipMonthBounds(seasonMonth);
 try{
  const coverage=await one(db,
   `WITH candidates AS (
     SELECT r.id,
       CASE WHEN r.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK_SLACK'
            ELSE 'QFR' END AS ns
     FROM qbo_records r
     WHERE COALESCE(NULLIF(r.achievement_date,''),NULLIF(r.booked_date,''))>=?
       AND COALESCE(NULLIF(r.achievement_date,''),NULLIF(r.booked_date,''))<?
   ), marked AS (
     SELECT c.id,c.ns,
      EXISTS(SELECT 1 FROM championship_scoring_events a
       WHERE a.action='AWARD' AND a.season_month=?
         AND a.canonical_namespace=c.ns AND a.canonical_response_id=c.id
         AND NOT EXISTS(SELECT 1 FROM championship_scoring_events rev
           WHERE rev.action='REVERSE' AND rev.reverses_event_id=a.event_id)) AS awarded,
      EXISTS(SELECT 1 FROM championship_season_exclusion_events ex
       WHERE ex.season_month=? AND ex.source_namespace=c.ns
         AND ex.source_response_id=c.id AND ex.action='EXCLUDE'
         AND NOT EXISTS(SELECT 1 FROM championship_season_exclusion_events next
           WHERE next.previous_event_id=ex.event_id)) AS excluded,
      EXISTS(SELECT 1 FROM championship_source_equivalence_events eq
       JOIN championship_scoring_events a
         ON a.canonical_namespace=eq.canonical_namespace
         AND a.canonical_response_id=eq.canonical_response_id
       WHERE eq.alias_namespace=c.ns AND eq.alias_response_id=c.id
         AND eq.action='LINK' AND a.action='AWARD'
         AND a.season_month=?
         AND NOT EXISTS(SELECT 1 FROM championship_source_equivalence_events next
           WHERE next.supersedes_event_id=eq.event_id)
         AND NOT EXISTS(SELECT 1 FROM championship_scoring_events rev
           WHERE rev.action='REVERSE' AND rev.reverses_event_id=a.event_id)) AS linked
     FROM candidates c
   )
   SELECT COUNT(*) AS total,
    COALESCE(SUM(awarded),0) AS awarded,
    COALESCE(SUM(excluded),0) AS excluded,
    COALESCE(SUM(linked),0) AS linked,
    COALESCE(SUM(CASE WHEN awarded OR excluded OR linked THEN 1 ELSE 0 END),0) AS covered,
    COALESCE(SUM(CASE WHEN NOT(awarded OR excluded OR linked) THEN 1 ELSE 0 END),0) AS pending
   FROM marked`,
   [period.start,period.endExclusive,seasonMonth,seasonMonth,seasonMonth]);
  const channels=clean(env?.CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS)
   .split(',').map(clean).filter(Boolean).slice(0,25);
  let stageOnly=0;
  if(channels.length && typeof CHUCK_QBO_CANONICAL_BUILD==='undefined' && !strictTwoTables(env)){
   // Only the old intake writer can create approved stage-only records.
   // Strict mode does not create these rows; historical pilot exceptions
   // remain outside official QBO source inventory by explicit policy.
   const found=await one(db,
    'SELECT COUNT(*) AS total FROM qbo_intake_submissions s '+
    'WHERE s.booked_date>=? AND s.booked_date<? AND s.approval_status=\'APPROVED\' '+
    'AND s.source_channel_id IN ('+channels.map(()=>'?').join(',')+') '+
    'AND NOT EXISTS(SELECT 1 FROM qbo_records r WHERE r.id=s.response_id)',
    [period.start,period.endExclusive,...channels]);
   stageOnly=Number(found?.total||0);
  }
  const total=Number(coverage?.total||0);
  const covered=Number(coverage?.covered||0);
  const pending=Number(coverage?.pending||0);
  if(total<0||covered>total||pending!==total-covered)
   return denied('SOURCE_INVENTORY_INCONSISTENT');
  return {ok:true,seasonMonth,total,covered,pending,
   liveAwardedSources:Number(coverage?.awarded||0),
   reviewedExclusions:Number(coverage?.excluded||0),
   reviewedLinkedAliases:Number(coverage?.linked||0),
   approvedStageOnly:stageOnly,
   allAccountedFor:pending===0&&stageOnly===0,
   note:'Candidate coverage is not the same as proof of scored eligibility'};
 }catch{return denied('SOURCE_INVENTORY_UNAVAILABLE')}
}
/** Reviewed manual source exclusions, never guessed from name similarity. */
export async function reviewChampionshipSourceExclusion(env,{
 seasonMonth,sourceNamespace,sourceResponseId,action='EXCLUDE',
 principal,evidenceRef,reason,now=Date.now()
}={}){
 if(!allowed(env,principal,'championship.season.exclusion.write'))
  return denied('VERIFIED_SUPER_ADMIN_AND_RELEASE_FLAG_REQUIRED','FORBIDDEN');
 if(!validSeason(seasonMonth)||!namespace(sourceNamespace)||
    typeof sourceResponseId!=='string'||sourceResponseId!==sourceResponseId.trim()||
    sourceResponseId.length<1||sourceResponseId.length>120||
    !['EXCLUDE','REINSTATE'].includes(action)||
    !validEvidence(evidenceRef,reason)||!timestamp(now))
  return denied('INVALID_SOURCE_EXCLUSION','INVALID');
 const db=env.CHUCK_DATA_DB;
 const state=await championshipCurrentSeasonEvent(db,seasonMonth);
 if(!state.ok)return denied(state.reason);
 if(!['OPEN','REOPENED'].includes(state.state))return denied('SEASON_NOT_OPEN');
 try{
  const raw=await one(db,
   'SELECT id,refresh_run_id,achievement_date,booked_date '+
   'FROM qbo_records WHERE id=? LIMIT 1',[sourceResponseId]);
  const stage=raw||typeof CHUCK_QBO_CANONICAL_BUILD!=='undefined'||strictTwoTables(env)||sourceNamespace!=='CHUCK_SLACK'?null:await one(db,
   'SELECT response_id,booked_date FROM qbo_intake_submissions WHERE response_id=? LIMIT 1',
   [sourceResponseId]);
  if(!raw&&!stage)return denied('SOURCE_EVIDENCE_NOT_FOUND');
  const date=raw?(raw.achievement_date||raw.booked_date):stage.booked_date;
  const actualNamespace=raw?.refresh_run_id==='CHUCK_SLACK'?'CHUCK_SLACK':
   raw?'QFR':'CHUCK_SLACK';
  if(typeof date!=='string'||!date.startsWith(seasonMonth+'-')||
     actualNamespace!==sourceNamespace)
   return denied('SOURCE_DATE_OR_NAMESPACE_MISMATCH');
  const existing=await rows(db,
   'SELECT e.* FROM championship_season_exclusion_events e '+
   'WHERE e.season_month=? AND e.source_namespace=? AND e.source_response_id=? '+
   'AND NOT EXISTS(SELECT 1 FROM championship_season_exclusion_events next '+
   'WHERE next.previous_event_id=e.event_id) LIMIT 2',
   [seasonMonth,sourceNamespace,sourceResponseId]);
  if(existing.length>1)return denied('AMBIGUOUS_EXCLUSION_CHAIN');
  const prior=existing[0]||null;
  if(!prior&&action==='REINSTATE')return denied('NO_REVIEWED_EXCLUSION_TO_REINSTATE');
  if(prior?.action===action)return {ok:true,status:action==='EXCLUDE'?
   'ALREADY_EXCLUDED':'ALREADY_REINSTATED',applied:false};
  const event={event_id:'exclude-'+crypto.randomUUID(),season_month:seasonMonth,
   source_namespace:sourceNamespace,source_response_id:sourceResponseId,action,
   previous_event_id:prior?.event_id||null,evidence_ref:evidenceRef,
   actor_member_id:principal.memberId,reason,created_at_utc:timestamp(now)};
  await db.prepare('INSERT INTO championship_season_exclusion_events '+
   '(event_id,season_month,source_namespace,source_response_id,action,'+
   'previous_event_id,evidence_ref,actor_member_id,reason,created_at_utc) '+
   'VALUES(?,?,?,?,?,?,?,?,?,?)').bind(
    event.event_id,event.season_month,event.source_namespace,
    event.source_response_id,event.action,event.previous_event_id,event.evidence_ref,
    event.actor_member_id,event.reason,event.created_at_utc).run();
  return {ok:true,status:action,applied:true,eventId:event.event_id};
 }catch{return denied('EXCLUSION_TRANSACTION_FAILED')}
}
async function freshQfrSource(db,now){
 const x=await one(db,
  'SELECT status,completed_at FROM qfr_refresh_runs ORDER BY started_at DESC LIMIT 1');
 if(x?.status!=='Success')return false;
 const age=now-Date.parse(x.completed_at||'');
 return Number.isFinite(age)&&age>=-60000&&age<=86400000;
}
async function scanLiveScoringSource(env,month,now){
 let cursor='',pages=0,scanned=0;
 while(pages++<30){
  const r=await auditChampionshipSourceAlignment(env,{
   seasonMonth:month,afterEventId:cursor,limit:100,now
  });
  if(!r.ok)return denied('SOURCE_ALIGNMENT_AUDIT_UNAVAILABLE');
  scanned+=r.inspected;
  if(r.needsReview||r.sourceChanged||r.cannotRevalidate)
   return denied('SCORING_SOURCE_DRIFT_OR_UNVERIFIABLE');
  if(r.fullyScanned)return {ok:true,scanned};
  if(!r.nextCursor||r.nextCursor===cursor)
   return denied('SOURCE_AUDIT_CURSOR_INVALID');
  cursor=r.nextCursor;
 }
 return denied('SOURCE_AUDIT_PAGE_LIMIT');
}
function canonicalPayload(board){
 return {ruleVersion:board.ruleVersion,seasonMonth:board.seasonMonth,
  drivers:board.drivers,constructors:board.constructors,
  races:board.races.map(({displayState,...race})=>race),
  driverWinners:board.driverWinners,
  constructorWinners:board.constructorWinners};
}
/** Finalization is never automatic; explicit reviewed Super Admin only. */
export async function finalizeChampionshipSeason(env,{
 seasonMonth,principal,evidenceRef,reason,now=Date.now()
}={}){
 const invalid=lifecycleInputs(env,principal,seasonMonth,reason,evidenceRef,now);
 if(invalid)return invalid;
 const db=env.CHUCK_DATA_DB,period=championshipMonthBounds(seasonMonth);
 const state=await championshipCurrentSeasonEvent(db,seasonMonth);
 if(!state.ok)return denied(state.reason);
 if(!['OPEN','REOPENED'].includes(state.state))
  return denied('SEASON_NOT_OPEN');
 if(championshipChicagoDate(now)<=period.end)
  return denied('SEASON_HAS_NOT_ENDED');
 // Step10 production migration activates the mandatory Race Control gate.
 // Legacy isolated Step04 tests without that schema continue validating Step04,
 // while no live season may bypass weekly locks once Step10 is installed.
 try{
  const installed=await one(db,"SELECT COUNT(*) n FROM sqlite_master WHERE name='championship_race_locks'");
  if(Number(installed?.n||0)===1){
   const certified=await verifyStep10Finalization(env,{seasonMonth,now});
   if(!certified.ok||!certified.ready)
    return denied('STEP10_WEEKLY_RACES_AND_BONUS_RECONCILIATION_REQUIRED');
  }else if(env?.CHUCK_CHAMPIONSHIP_CHALLENGES_ENABLED==='true')
   return denied('STEP10_SCHEMA_MISSING_FOR_FINALIZATION');
 }catch{return denied('STEP10_RACE_CONTROL_GATE_UNAVAILABLE')}
 try{
  if(!await freshQfrSource(db,now))
   return denied('QFR_REFRESH_STALE_OR_FAILED');
  const tally=await reconcileChampionshipLedger(env,{seasonMonth});
  if(!tally.ok||!tally.consistent)
   return denied('SCORING_LEDGER_NOT_RECONCILED');
  const coverage=await championshipSeasonSourceCoverage(env,{seasonMonth});
  if(!coverage.ok||!coverage.allAccountedFor)
   return denied('UNRESOLVED_CHAMPIONSHIP_CANDIDATES');
  const alignment=await scanLiveScoringSource(env,seasonMonth,now);
  if(!alignment.ok)return alignment;
  const board=await readChampionshipSeasonBoard(env,{seasonMonth,now});
  if(!board.ok)return denied('CERTIFIED_BOARD_NOT_AVAILABLE');
  const snapshot=canonicalPayload(board);
  const snapshotJson=JSON.stringify(snapshot);
  const digest=await championshipSnapshotHash(snapshot);
  if(board.hash!==digest)return denied('BOARD_SNAPSHOT_HASH_CONFLICT');
  const event={...commonFields('FINALIZE',seasonMonth,principal,evidenceRef,reason,now),
   previous_event_id:state.event.event_id,
   ledger_event_count:tally.scoringEvents,
   point_entry_count:tally.driver.entries+tally.constructor.entries,
   signed_points_total:tally.driver.points+tally.constructor.points,
   source_candidate_count:coverage.total,
   source_exclusion_count:coverage.reviewedExclusions,
   snapshot_json:snapshotJson,snapshot_sha256:digest};
  // One atomic SQLite statement: triggers independently verify ledger counts,
  // source candidate inventory, valid prior state and the season lock.
  await seasonInsert(db,event).run();
  return {ok:true,status:'FINALIZED',seasonMonth,eventId:event.event_id,
   snapshotSha256:digest,candidates:coverage.total,
   verifiedAwards:tally.activeAwards,reviewedExclusions:coverage.reviewedExclusions,
   raceCount:board.races.length,
   sharedDriverChampions:board.driverWinners,
   sharedConstructorChampions:board.constructorWinners};
 }catch{return denied('FINALIZATION_RECONCILIATION_OR_TRANSACTION_FAILED')}
}
