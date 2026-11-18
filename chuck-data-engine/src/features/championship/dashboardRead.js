/**
 * CHUCK Championship Step 06 — authenticated, scoped dashboard read model.
 * No writes; no client/prospect/call details; never derived from public QBO.
 * Identity must be re-resolved from CHUCK's authoritative D1 at every read.
 */
import {resolveChampionshipPrincipal} from './identityAccess.js';
import {readChampionshipSeasonBoard,validChampionshipMonth} from './raceBoard.js';
import {readChampionshipTargetProgress} from './targetProgress.js';
import {championshipSeasonSourceCoverage} from './seasonLifecycle.js';

export const DASHBOARD_SCHEMA='CHUCK_CHAMPIONSHIP_DASHBOARD/v1';
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const failure=(reason,status=503)=>({ok:false,status,reason});
const clean=s=>String(s??'').trim();
async function rows(db,sql,args=[]){
 if(!db?.prepare)throw Error('D1 unavailable');
 const q=await db.prepare(sql).bind(...args).all();
 if(q?.success===false)throw Error('D1 query failed');
 return q?.results||[];
}
function ranks(source,names){
 return source.map(r=>Object.freeze({
  memberId:r.memberId,
  name:names.get(r.memberId)||'Verified member',
  rank:r.rank,sharedRank:r.isJointRank,
  verifiedQbos:r.qboCount,productionPoints:r.points
 }));
}
function monthRace(r,names){
 return {raceNumber:r.raceNumber,weekStart:r.weekStart,
  from:r.from,to:r.to,isPartialWeek:r.isPartialWeek,
  displayState:r.displayState,
  drivers:ranks(r.drivers,names),constructors:ranks(r.constructors,names),
  jointFirstDrivers:r.driverWinners,
  jointFirstConstructors:r.constructorWinners};
}
async function displayNames(db,memberIds){
 if(memberIds.length>500)throw Error('Too many authorized members');
 if(!memberIds.length)return new Map();
 const query='SELECT member_id,name FROM org_people WHERE member_id IN ('+
  memberIds.map(()=>'?').join(',')+')';
 const found=await rows(db,query,memberIds);
 const values=new Map();
 for(const r of found){
  const value=clean(r.name).replace(/[\u0000-\u001f<>]/g,'').slice(0,90);
  if(value)values.set(r.member_id,value);
 }
 return values;
}
async function approvedMix(db,month,principal){
 const role=principal.role,admin=['ADMIN','SUPER_ADMIN'].includes(principal.adminRole);
 const scope=admin?'':role==='SDR'?' AND a.sdr_member_id=?':
  role==='ATL'?' AND a.atl_member_id=?':
  role==='TL'?' AND a.tl_member_id=?':null;
 if(scope===null)return null;
 const groups=await rows(db,
  'SELECT a.qbo_kind,COUNT(*) AS n FROM championship_scoring_events a '+
  "WHERE a.action='AWARD' AND a.season_month=? "+
  "AND NOT EXISTS(SELECT 1 FROM championship_scoring_events r "+
  "WHERE r.action='REVERSE' AND r.reverses_event_id=a.event_id)"+
  scope+' GROUP BY a.qbo_kind',
  admin?[month]:[month,principal.memberId]);
 const result={meetings:0,ndas:0,rfqs:0};
 for(const row of groups){
  if(row.qbo_kind==='Meeting')result.meetings=Number(row.n)||0;
  if(row.qbo_kind==='NDA')result.ndas=Number(row.n)||0;
  if(row.qbo_kind==='RFQ')result.rfqs=Number(row.n)||0;
 }
 return result;
}
/**
 * Privacy-safe global Driver position for the authenticated SDR only.
 * Competitor names, IDs, rows and clients are NEVER returned. The gap is
 * the additional verified production needed to TIE the next higher rank.
 */
async function ownVerifiedDriverPosition(db,month,principal){
 if(principal.role!=='SDR')return null;
 const all=await rows(db,
  'SELECT member_id,SUM(points) AS points FROM championship_point_entries '+
  "WHERE season_month=? AND bucket='DRIVER_PRODUCTION' "+
  'GROUP BY member_id HAVING SUM(points)>0 ORDER BY points DESC,member_id LIMIT 10001',
  [month]);
 if(all.length>10000)throw Error('Rank population exceeds safe page size');
 const self=all.find(x=>x.member_id===principal.memberId);
 if(!self)return {rank:null,sharedRank:false,gapToTieNextRankPoints:null,
  gapToTieNextRankQbos:null,status:'UNRANKED'};
 const score=Number(self.points);
 if(!Number.isSafeInteger(score)||score<0||score%10!==0)
  throw Error('Invalid verified driver points');
 const higher=all.map(x=>Number(x.points)).filter(x=>x>score);
 const gap=higher.length?Math.min(...higher)-score:null;
 return {rank:higher.length+1,sharedRank:all.filter(x=>Number(x.points)===score).length>1,
  gapToTieNextRankPoints:gap,gapToTieNextRankQbos:gap===null?null:gap/10,
  status:higher.length?'TRAILING':all.some(x=>x.member_id!==principal.memberId&&
    Number(x.points)===score)?'JOINT_LEAD':'SOLE_LEAD'};
}
function targetView(r,names){
 return {
  targetKind:r.targetKind,memberId:r.targetMemberId,
  memberName:names.get(r.targetMemberId)||'Verified member',
  targetQbos:r.targetQbos,targetSource:r.targetSource,
  targetVersionId:r.targetVersionId,
  effectiveTargetStatus:r.effectiveTargetStatus,
  verifiedQbos:r.actualVerifiedQbos,productionPoints:r.actualProductionPoints,
  attainmentPercent:r.attainmentPercent,remainingQbos:r.remainingQbos,
  forecastStatus:r.forecastStatus,calendarStatus:r.calendarStatus,
  sourceFreshnessStatus:r.sourceFreshnessStatus,
  forecast:r.forecast
 };
}
/** Only a verified CHUCK principal can read even an empty scoreboard. */
export async function readChampionshipDashboard(env,{
 publicId,slackMemberId,seasonMonth,targetKind=null,targetMemberId=null,now=Date.now()
}={}){
 if(!validChampionshipMonth(seasonMonth)||seasonMonth<'2026-11'||
    !MEMBER.test(clean(slackMemberId))||typeof publicId!=='string'||
    !/^[A-Za-z0-9_-]{4,128}$/.test(publicId)||!Number.isFinite(now))
  return failure('INVALID_REQUEST',400);
 if((targetKind===null)!==(targetMemberId===null)||
    (targetKind!==null&&(!['SDR','ATL'].includes(targetKind)||
     !MEMBER.test(clean(targetMemberId)))))
  return failure('INVALID_TARGET_SELECTION',400);
 const db=env?.CHUCK_DATA_DB;
 const principal=await resolveChampionshipPrincipal(db,{publicId,slackMemberId});
 if(!principal.ok)return failure('VERIFIED_ORGANIZATION_IDENTITY_REQUIRED',403);
 const role=principal.role;
 if(!['SDR','ATL','TL'].includes(role)&&
    !['ADMIN','SUPER_ADMIN'].includes(principal.adminRole))
  return failure('CHAMPIONSHIP_ROLE_NOT_AUTHORIZED',403);
 const board=await readChampionshipSeasonBoard(env,{seasonMonth,principal,now});
 if(!board.ok)return failure(board.reason==='FORBIDDEN'?
  'CHAMPIONSHIP_SCOPE_FORBIDDEN':'CHAMPIONSHIP_LEDGER_UNAVAILABLE',
  board.reason==='FORBIDDEN'?403:503);
 // A scoped read must not present a season as OFFICIAL if the global
 // certified snapshot has drifted. Only verified CHUCK server code calls
 // this internal unscoped integrity check; its data is never returned.
 if(board.state==='FINALIZED'){
  const certification=await readChampionshipSeasonBoard(env,{seasonMonth,now});
  if(!certification.ok||certification.state!=='FINALIZED'||
     certification.ledger?.consistent!==true)
   return failure('CERTIFIED_SEASON_INTEGRITY_UNAVAILABLE',503);
 }
 const ownKind=role==='SDR'?'SDR':role==='ATL'?'ATL':null;
 const kind=targetKind||ownKind;
 const member=targetMemberId||((kind&&ownKind===kind)?principal.memberId:null);
 let progress=null,progressReason=null;
 if(kind&&member){
  const selected=await readChampionshipTargetProgress(env,{
   seasonMonth,targetKind:kind,targetMemberId:member,principal,now
  });
  if(!selected.ok){
   if(selected.reason==='FORBIDDEN')return failure('TARGET_SCOPE_FORBIDDEN',403);
   progressReason=selected.reason==='HISTORICAL_ROSTER_UNVERIFIED'?
    'HISTORICAL_ROSTER_UNVERIFIED':'TARGET_NOT_VERIFIABLE';
  }else progress=selected;
 }
 try{
  const ids=new Set([principal.memberId]);
  for(const row of [...board.drivers,...board.constructors]){
   ids.add(row.memberId);
  }
  for(const race of board.races)
   for(const row of [...race.drivers,...race.constructors])ids.add(row.memberId);
  if(progress)ids.add(progress.targetMemberId);
  const names=await displayNames(db,[...ids]);
  const productionMix=await approvedMix(db,seasonMonth,principal);
  const ownDriverPosition=await ownVerifiedDriverPosition(db,seasonMonth,principal);
  if(!productionMix)return failure('CHAMPIONSHIP_ROLE_NOT_AUTHORIZED',403);
  const isAdmin=['ADMIN','SUPER_ADMIN'].includes(principal.adminRole);
  const coverage=isAdmin?
   await championshipSeasonSourceCoverage(env,{seasonMonth}):null;
  const scopedDrivers=ranks(board.drivers,names);
  const scopedConstructors=ranks(board.constructors,names);
  const races=board.races.map(r=>monthRace(r,names));
  const official=board.state==='FINALIZED'&&board.ledger.consistent;
  return {
   ok:true,schema:DASHBOARD_SCHEMA,readOnly:true,month:seasonMonth,
   generatedAtUtc:board.generatedAtUtc,timeZone:'America/Chicago',
   subject:{memberId:principal.memberId,name:names.get(principal.memberId)||'Verified member',
    role:principal.role,administrativeRole:principal.adminRole},
   visibility:board.scope,season:{
    status:board.state,official,provisional:!official,
    source:'IMMUTABLE_VERIFIED_QBO_LEDGER',pointsPerQbo:10
   },
   overview:{
    verifiedDrivers:scopedDrivers.length,
    verifiedConstructors:scopedConstructors.length,
    driverProductionPoints:scopedDrivers.reduce((x,r)=>x+r.productionPoints,0),
    constructorProductionPoints:scopedConstructors.reduce((x,r)=>x+r.productionPoints,0),
    sourceMix:productionMix,
    // Never conflate unverified attendance with a valid denominator.
    attendance:{showRate:null,status:'OUTCOME_RECONCILIATION_PENDING'}
   },
   ownDriverPosition,
   standings:{drivers:scopedDrivers,constructors:scopedConstructors},
   races,
   selectedTarget:progress?targetView(progress,names):null,
   targetUnavailableReason:progressReason,
   reconciliation:{
    ledgerConsistent:board.ledger.consistent,
    pendingSourceCount:coverage?.ok?coverage.pending:null,
    candidateSourceCount:coverage?.ok?coverage.total:null,
    reviewedExclusions:coverage?.ok?coverage.reviewedExclusions:null,
    approvedStageOnlyCount:coverage?.ok?coverage.approvedStageOnly:null,
    sourceCoverageStatus:!isAdmin?'RESTRICTED':
     coverage?.ok?'AVAILABLE':'SOURCE_COVERAGE_UNAVAILABLE',
    scoringRowsVerified:board.ledger.scoringEvents===0?'NO_SCORED_EVENTS':'HAS_VERIFIED_EVENTS'
   },
   policy:{
    targetEditsAffectProduction:false,
    challengeBonusesExcluded:true,
    noShowDoesNotReversePoints:true,
    clientDetailsExcluded:true
   }
  };
 }catch{
  return failure('CHAMPIONSHIP_DASHBOARD_UNAVAILABLE');
 }
}
