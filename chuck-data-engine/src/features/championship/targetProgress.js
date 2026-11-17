/**
 * CHUCK Championship Step 05 — read-only target attainment and pace.
 * No target or exception alters the immutable production points ledger.
 * Every member-scoped response requires a Step 02 verified principal.
 */
import {canAccessChampionship} from './identityAccess.js';
import {reconcileChampionshipLedger} from './scoringLedger.js';
import {
 championshipCurrentSeasonEvent,championshipChicagoDate,championshipMonthBounds
} from './raceBoard.js';
import {
 TARGET_RULES_VERSION,DEFAULT_SDR_MONTHLY_QBOS,
 championshipMembershipAsOf,championshipAtlHierarchyAsOf,
 championshipTargetTip,championshipWorkdayCalendarTip,
 championshipWorkdayExceptionTips,targetManagementDate
} from './targetAllocations.js';

const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const failed=(reason)=>({ok:false,reason});
const validMonth=x=>typeof x==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(x)&&
 x>='2026-11'&&x<='2100-12';
async function rows(db,sql,args=[]){
 if(!db?.prepare)throw Error('D1 unavailable');
 const out=await db.prepare(sql).bind(...args).all();
 if(out?.success===false)throw Error('D1 query failed');
 return out?.results||[];
}
const one=async(db,sql,args=[])=>(await rows(db,sql,args))[0]||null;
async function qfrFresh(db,now){
 try{
  const last=await one(db,
   'SELECT status,started_at,completed_at FROM qfr_refresh_runs ORDER BY started_at DESC LIMIT 1');
  if(!last||String(last.status).toLowerCase()!=='success')
   return {ok:false,reason:'QFR_REFRESH_FAILED_OR_MISSING'};
  const completed=Date.parse(last.completed_at||'');
  if(!Number.isFinite(completed)||completed>now+60000||now-completed>86400000)
   return {ok:false,reason:'QFR_REFRESH_STALE'};
  return {ok:true,completedAtUtc:new Date(completed).toISOString()};
 }catch{return {ok:false,reason:'QFR_REFRESH_UNAVAILABLE'}}
}
function workdayTotals(workdays,exceptions,today){
 const removed=new Set(exceptions.filter(x=>x.action==='NON_WORKING').map(x=>x.work_date));
 const eligible=workdays.filter(day=>!removed.has(day));
 const elapsed=eligible.filter(day=>day<=today).length;
 return {approvedWorkdays:workdays.length,nonworkingExceptions:removed.size,
  effectiveWorkdays:eligible.length,elapsedWorkdays:elapsed,
  remainingWorkdays:eligible.length-elapsed};
}
async function effectiveWorkdays(db,month,memberId,today){
 const c=await championshipWorkdayCalendarTip(db,month);
 if(!c.ok)return {ok:false,reason:c.reason};
 if(c.event?.action!=='APPROVE')
  return {ok:false,reason:'APPROVED_WORKDAY_CALENDAR_MISSING'};
 try{
  const dates=JSON.parse(c.event.workdays_json);
  const bounds=championshipMonthBounds(month);
  if(!Array.isArray(dates)||dates.length<1||dates.length>31||
     new Set(dates).size!==dates.length||
     dates.some(x=>typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x)||
      x<bounds.start||x>bounds.end))
   return {ok:false,reason:'APPROVED_WORKDAY_CALENDAR_CORRUPT'};
  const x=await championshipWorkdayExceptionTips(db,month,memberId);
  if(!x.ok)return {ok:false,reason:x.reason};
  const days=workdayTotals(dates,x.events,today);
  if(days.effectiveWorkdays<1)return {ok:false,reason:'NO_EFFECTIVE_WORKDAYS'};
  return {ok:true,calendarVersionId:c.event.event_id,...days};
 }catch{return {ok:false,reason:'APPROVED_WORKDAY_CALENDAR_UNAVAILABLE'}}
}
function pace(actual,target,dayCounts,source,month,today){
 if(!target||!dayCounts.ok||!source.ok)
  return null;
 const remaining=Math.max(0,target-actual),elapsed=dayCounts.elapsedWorkdays,
  future=dayCounts.remainingWorkdays;
 const currentRate=elapsed>0?actual/elapsed:null;
 const projected=currentRate===null?null:
  Math.round((actual+currentRate*future)*100)/100;
 return {
  asOfChicagoDate:today,elapsedEffectiveWorkdays:elapsed,
  remainingEffectiveWorkdays:future,
  currentQbosPerWorkday:currentRate===null?null:Math.round(currentRate*100)/100,
  requiredQbosPerRemainingWorkday:future>0?
   Math.round(remaining/future*100)/100:null,
  projectedEndMonthQbos:projected,
  projectedShortfallQbos:projected===null?null:Math.max(0,Math.round((target-projected)*100)/100),
  projectionMethod:'SIMPLE_LINEAR_VERIFIED_QBOS_PER_ELAPSED_WORKDAY',
  forecastReady:true,sourceRefreshCompletedAtUtc:source.completedAtUtc,
  approvedWorkdayCalendarVersion:dayCounts.calendarVersionId
 };
}
function readScope(record,principal){
 return canAccessChampionship(principal,'championship.target.read',record);
}
async function currentRole(db,targetMemberId,targetKind){
 const list=await rows(db,
  'SELECT member_id,role,team,active FROM org_people WHERE member_id=? LIMIT 2',
  [targetMemberId]);
 if(list.length!==1||list[0].role!==targetKind||list[0].team!=='SDR')
  return failed('TARGET_SUBJECT_OR_ROLE_UNVERIFIED');
 return {ok:true,active:Number(list[0].active)===1};
}
/**
 * Returns a strictly scoped target and verified production QBO attainment.
 * Admin-wide reads are allowed; ordinary Admin cannot WRITE targets.
 *
 * SDR: default eight unless a reviewed SET overrides it. CLEAR restores 8.
 * ATL: target absent until TL-reviewed SET; never derive it by summing SDRs.
 * Forecast always NULL if workdays not approved / QFR stale / month ended.
 */
export async function readChampionshipTargetProgress(env,{
 seasonMonth,targetKind,targetMemberId,principal,now=Date.now()
}={}){
 if(!validMonth(seasonMonth)||!['SDR','ATL'].includes(targetKind)||
    !MEMBER.test(targetMemberId||'')||!Number.isFinite(now))
  return failed('INVALID_TARGET_PROGRESS_INPUT');
 const db=env?.CHUCK_DATA_DB;
 try{
  const role=await currentRole(db,targetMemberId,targetKind);
  if(!role.ok)return role;
  const today=championshipChicagoDate(now);
  const date=targetManagementDate(seasonMonth,now);
  const hierarchy=targetKind==='SDR'?
   await championshipMembershipAsOf(db,targetMemberId,date):
   await championshipAtlHierarchyAsOf(db,targetMemberId,date);
  const record={subjectKind:targetKind,
   sdrMemberId:targetKind==='SDR'?targetMemberId:null,
   atlMemberId:targetKind==='ATL'?targetMemberId:
    hierarchy.ok?hierarchy.atlMemberId:null,
   tlMemberId:hierarchy.ok?hierarchy.tlMemberId:null};
  if(!readScope(record,principal))return failed('FORBIDDEN');
  const version=await championshipTargetTip(db,seasonMonth,targetKind,targetMemberId);
  if(!version.ok)return version;
  const state=await championshipCurrentSeasonEvent(db,seasonMonth);
  if(!state.ok)return state;
  const ledger=await reconcileChampionshipLedger(env,{seasonMonth});
  if(!ledger.ok||!ledger.consistent)return failed('LEDGER_RECONCILIATION_REQUIRED');
  const source=version.event?.action==='SET'?'APPROVED_OVERRIDE':
   targetKind==='SDR'?'STANDARD_8_RULE':'UNALLOCATED';
  const target=source==='APPROVED_OVERRIDE'?Number(version.event.target_qbos):
   source==='STANDARD_8_RULE'?DEFAULT_SDR_MONTHLY_QBOS:null;
  const bucket=targetKind==='SDR'?'DRIVER_PRODUCTION':'CONSTRUCTOR_PRODUCTION';
  const result=await one(db,
   'SELECT COALESCE(SUM(points),0) AS production_points '+
   'FROM championship_point_entries WHERE season_month=? AND bucket=? AND member_id=?',
   [seasonMonth,bucket,targetMemberId]);
  const productionPoints=Number(result?.production_points||0);
  if(!Number.isSafeInteger(productionPoints)||productionPoints<0||productionPoints%10)
   return failed('INVALID_VERIFIED_PRODUCTION_TOTAL');
  const actual=productionPoints/10;
  // No ownership inference: without a verified roster, even the default
  // target cannot be certified as an official personal attainment percentage.
  const rosterOk=hierarchy.ok;
  const attainment=target!==null&&rosterOk?
   Math.round(actual/target*1000)/10:null;
  const calendar=await effectiveWorkdays(db,seasonMonth,targetMemberId,today);
  const freshness=await qfrFresh(db,now);
  const period=championshipMonthBounds(seasonMonth);
  const forecastingStatus=!rosterOk?'HISTORICAL_ROSTER_UNVERIFIED':
   target===null?'CONSTRUCTOR_TARGET_UNALLOCATED':
   state.state==='NOT_OPEN'?'SEASON_NOT_OPEN':
   state.state==='FINALIZED'?'FINALIZED_NO_FORECAST':
   today>period.end?'SEASON_COMPLETE':
   !calendar.ok?calendar.reason:
   !freshness.ok?freshness.reason:'READY';
  const forecast=forecastingStatus==='READY'?
   pace(actual,target,calendar,freshness,seasonMonth,today):null;
  return {ok:true,seasonMonth,targetKind,targetMemberId,
   scope:principal.adminRole==='ADMIN'||principal.adminRole==='SUPER_ADMIN'?'ADMIN':
    principal.memberId===targetMemberId?'SELF':'VERIFIED_MANAGER',
   targetQbos:target,targetSource:source,
   targetVersionId:version.event?.event_id||TARGET_RULES_VERSION,
   effectiveTargetStatus:rosterOk?'VERIFIED':'PENDING_HISTORICAL_ROSTER',
   targetRulesVersion:TARGET_RULES_VERSION,
   actualVerifiedQbos:actual,actualProductionPoints:productionPoints,
   attainmentPercent:attainment,
   remainingQbos:target===null||!rosterOk?null:Math.max(0,target-actual),
   seasonState:state.state,forecastStatus:forecastingStatus,
   calendarStatus:calendar.ok?'APPROVED':calendar.reason,
   sourceFreshnessStatus:freshness.ok?'FRESH':freshness.reason,
   forecast,clientTargetsExcluded:true,challengeBonusesExcluded:true};
 }catch{return failed('TARGET_PROGRESS_UNAVAILABLE')}
}
/** Aggregate private health only. NEVER includes employee/member/source IDs. */
export async function championshipTargetHealth(env,{seasonMonth,now=Date.now()}={}){
 if(!validMonth(seasonMonth)||!Number.isFinite(now))
  return failed('INVALID_TARGET_HEALTH_INPUT');
 const db=env?.CHUCK_DATA_DB;
 try{
  const latest=await rows(db,
   'SELECT e.target_kind,e.action FROM championship_target_events e '+
   'WHERE e.season_month=? AND NOT EXISTS('+
   'SELECT 1 FROM championship_target_events next '+
   'WHERE next.previous_event_id=e.event_id) LIMIT 10001',[seasonMonth]);
  if(latest.length>10000)return failed('TARGET_HEALTH_TOO_LARGE');
  const calendar=await championshipWorkdayCalendarTip(db,seasonMonth);
  if(!calendar.ok)return calendar;
  const source=await qfrFresh(db,now);
  const state=await championshipCurrentSeasonEvent(db,seasonMonth);
  if(!state.ok)return state;
  return {ok:true,readOnly:true,seasonMonth,
   standardSdrMonthlyQbos:DEFAULT_SDR_MONTHLY_QBOS,
   approvedSdrOverrides:latest.filter(x=>x.target_kind==='SDR'&&x.action==='SET').length,
   approvedConstructorAllocations:latest.filter(x=>x.target_kind==='ATL'&&x.action==='SET').length,
   clearedOrUnallocatedOverrides:latest.filter(x=>x.action==='CLEAR').length,
   workdayCalendarApproved:calendar.event?.action==='APPROVE',
   approvedMonthWorkdays:calendar.event?.action==='APPROVE'?
    JSON.parse(calendar.event.workdays_json).length:null,
   qfrFreshForForecast:source.ok,sourceFreshnessReason:source.ok?null:source.reason,
   seasonState:state.state,targetsAffectPoints:false};
 }catch{return failed('TARGET_HEALTH_UNAVAILABLE')}
}
