/**
 * CHUCK Championship Step 07 — authorized, evidence-only Performance & SAGI.
 * No public call logs, no automatic name matching, no call-to-QBO conversion.
 * D1 aggregates are filtered by verified identity and historical role BEFORE
 * grouping. Existing Step 02/03/04/05/06 readers remain authoritative.
 */
import {resolveChampionshipPrincipal,canAccessChampionship} from './identityAccess.js';
import {readChampionshipDashboard} from './dashboardRead.js';
import {championshipChicagoDate,championshipMonthBounds} from './raceBoard.js';
import {championshipMembershipAsOf,championshipWorkdayCalendarTip,
 championshipWorkdayExceptionTips} from './targetAllocations.js';
import {summarizeSagiBuckets} from './sagiDisposition.js';

export const PERFORMANCE_SCHEMA='CHUCK_CHAMPIONSHIP_PERFORMANCE/v1';
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const failure=(reason,status=503)=>({ok:false,status,reason});
const num=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
async function rows(db,sql,args=[]){
 if(!db?.prepare)throw Error('D1 unavailable');
 const q=await db.prepare(sql).bind(...args).all();
 if(q?.success===false)throw Error('D1 query unavailable');
 return q?.results||[];
}
const one=async(db,sql,args=[])=>(await rows(db,sql,args))[0]||null;
const addDays=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000)
 .toISOString().slice(0,10);
const dayRange=(start,end)=>{
 const out=[];for(let d=start;d<=end&&out.length<32;d=addDays(d,1))out.push(d);
 return out;
};
const clip=x=>String(x??'').trim().replace(/[\u0000-\u001f<>@]/g,'').slice(0,90);
function signed(n){
 const value=Number(n);
 if(!Number.isSafeInteger(value)||value%10!==0)throw Error('Invalid points');
 return value/10;
}
function scopedLedger(principal,extra=''){
 const id=principal.memberId,role=principal.role;
 if(['ADMIN','SUPER_ADMIN'].includes(principal.adminRole))
  return {sql:extra,params:[]};
 if(role==='SDR')return {sql:extra+' AND s.sdr_member_id=?',params:[id]};
 if(role==='ATL')return {sql:extra+' AND s.atl_member_id=?',params:[id]};
 if(role==='TL')return {sql:extra+' AND s.tl_member_id=?',params:[id]};
 return null;
}
/** Dated scope for a canonical source row without a signed Championship ID.
 * Unknown/ambiguous effective-dated membership is NEVER auto-scoped.
 */
function datedSourceScope(principal,memberExpr,dayExpr){
 if(['ADMIN','SUPER_ADMIN'].includes(principal.adminRole))
  return {sql:'',params:[]};
 if(principal.role==='SDR')return {
  sql:' AND '+memberExpr+'=?',params:[principal.memberId]
 };
 if(!['ATL','TL'].includes(principal.role))return null;
 const field=principal.role==='ATL'?'atl_member_id':'tl_member_id';
 const base='championship_membership_events';
 const live=e=>'NOT EXISTS(SELECT 1 FROM '+base+' c WHERE c.supersedes_event_id='+e+'.event_id)';
 // Exactly one effective-dated latest, unsuperseded membership. An event
 // backdated/ambiguous on the day is treated as UNATTRIBUTED, not shared.
 const max='(SELECT MAX(m2.effective_on) FROM '+base+' m2 WHERE m2.sdr_member_id='+
  memberExpr+' AND m2.effective_on<='+dayExpr+' AND '+live('m2')+')';
 const count='(SELECT COUNT(*) FROM '+base+' m3 WHERE m3.sdr_member_id='+
  memberExpr+' AND m3.effective_on='+max+' AND '+live('m3')+')';
 return {sql:' AND EXISTS(SELECT 1 FROM '+base+' m WHERE m.sdr_member_id='+
  memberExpr+' AND m.action=\'ASSIGN\' AND m.effective_on='+max+
  ' AND '+live('m')+' AND '+count+'=1 AND m.'+field+'=?)',
  params:[principal.memberId]};
}
async function verifiedSelection(db,principal,subjectMemberId,now){
 const chosen=subjectMemberId|| (principal.role==='SDR'?principal.memberId:null);
 if(!chosen)return {ok:true,memberId:null,name:null};
 if(!MEMBER.test(chosen))return failure('INVALID_SUBJECT',400);
 const person=await one(db,
  "SELECT member_id,name FROM org_people WHERE member_id=? AND role='SDR' AND team='SDR' AND active=1 LIMIT 1",
  [chosen]);
 if(!person)return failure('SUBJECT_NOT_VERIFIED',403);
 if(!['ADMIN','SUPER_ADMIN'].includes(principal.adminRole)){
  if(principal.role==='SDR'&&chosen!==principal.memberId)return failure('FORBIDDEN',403);
  if(['ATL','TL'].includes(principal.role)){
   const roster=await championshipMembershipAsOf(db,chosen,championshipChicagoDate(now));
   if(!roster.ok)return failure('HISTORICAL_ROSTER_UNVERIFIED',403);
   if(!canAccessChampionship(principal,'championship.driver.read',{
    sdrMemberId:chosen,atlMemberId:roster.atlMemberId,
    tlMemberId:roster.tlMemberId}))return failure('FORBIDDEN',403);
  }
 }
 return {ok:true,memberId:chosen,name:clip(person.name)||'Verified SDR'};
}
async function verifiedDailyProduction(db,month,principal,selected){
 const scope=scopedLedger(principal);
 if(!scope)throw Error('Forbidden ledger scope');
 const list=await rows(db,
  'SELECT p.achievement_date AS day,s.sdr_member_id AS member_id,'+
  'SUM(p.points) AS points FROM championship_point_entries p '+
  'JOIN championship_scoring_events s ON s.event_id=p.scoring_event_id '+
  "WHERE p.season_month=? AND p.bucket='DRIVER_PRODUCTION'"+
  scope.sql+(selected?' AND s.sdr_member_id=?':'')+' GROUP BY p.achievement_date,s.sdr_member_id '+
  'ORDER BY p.achievement_date,s.sdr_member_id LIMIT 5001',
  [month,...scope.params,...(selected?[selected]:[])]);
 if(list.length>5000)throw Error('Too many production buckets');
 const byDay=new Map(),members=new Map();
 for(const row of list){
  const day=String(row.day),member=String(row.member_id);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!day.startsWith(month+'-')||
     !MEMBER.test(member))throw Error('Invalid production day');
  const qbos=signed(row.points);
  if(qbos<0)throw Error('Negative daily verified QBOs');
  byDay.set(day,(byDay.get(day)||0)+qbos);
  members.set(member,(members.get(member)||0)+qbos);
 }
 const bounds=championshipMonthBounds(month);
 const days=dayRange(bounds.start,bounds.end);
 let cumulative=0;
 return {days:days.map(day=>{
  const actual=byDay.get(day)||0;cumulative+=actual;
  return {day,verifiedQbos:actual,cumulativeVerifiedQbos:cumulative};
 }),members,productiveDays:days.filter(day=>(byDay.get(day)||0)>0).length,
 totalVerifiedQbos:cumulative};
}
async function verifiedProductionMix(db,month,principal,selected){
 const scope=scopedLedger(principal);
 if(!scope)throw Error('Forbidden production mix scope');
 const list=await rows(db,
  'SELECT s.qbo_kind AS kind,COUNT(*) n FROM championship_scoring_events s '+
  "WHERE s.action='AWARD' AND s.season_month=? AND NOT EXISTS("+
  "SELECT 1 FROM championship_scoring_events reversal WHERE reversal.action='REVERSE'"+
  ' AND reversal.reverses_event_id=s.event_id)'+scope.sql+
  (selected?' AND s.sdr_member_id=?':'')+' GROUP BY s.qbo_kind',
  [month,...scope.params,...(selected?[selected]:[])]);
 const mix={Meeting:0,NDA:0,RFQ:0};
 for(const r of list){
  if(!(r.kind in mix)||!num(Number(r.n)))throw Error('Invalid verified mix');
  mix[r.kind]+=Number(r.n);
 }
 return mix;
}
async function intakeDecisions(db,month,principal,selected){
 // Canonical intake outcomes must not depend on legacy QBO intake tables.
 // Scope by VERIFIED Slack identity and original booked date, not current team.
 // NDA/RFQ never have Meeting Journey rows: use master approval instead.
 const scope=datedSourceScope(principal,'i.workflow_sdr_member_id','i.booked_date');
 if(!scope)throw Error('Forbidden approval scope');
 const status="UPPER(TRIM(COALESCE(CASE WHEN i.qbo='Meeting' "+
   "THEN COALESCE(a.approval_status,'UNVERIFIED') "+
   "WHEN i.is_approved=1 AND i.approved='Yes' THEN 'APPROVED' "+
   "WHEN i.approved='No' THEN 'REJECTED' ELSE 'PENDING' END,'')))";
 const list=await rows(db,
  'SELECT '+status+' AS state,COUNT(*) n '+
  'FROM qbo_records i LEFT JOIN qbo_activity a ON a.response_id=i.id '+
  "WHERE i.refresh_run_id='CHUCK_SLACK' AND i.workflow_submission_id IS NOT NULL "+
  'AND i.booked_date>=? AND i.booked_date<? '+
  'AND i.workflow_sdr_member_id IS NOT NULL'+scope.sql+
  (selected?' AND i.workflow_sdr_member_id=?':'')+' GROUP BY state',
  [month+'-01',championshipMonthBounds(month).endExclusive,
   ...scope.params,...(selected?[selected]:[])]);
 const result={approved:0,rejected:0,pending:0,unknown:0,total:0};
 for(const r of list){
  const n=Number(r.n);if(!num(n))throw Error('Invalid intake count');
  const key=r.state==='APPROVED'?'approved':r.state==='REJECTED'?'rejected':
    r.state==='PENDING'?'pending':'unknown';
  result[key]+=n;result.total+=n;
 }
 const decided=result.approved+result.rejected;
 return {source:'CHUCK_MASTER_AND_JOURNEY',...result,approvalRatePercent:decided?
  Math.round(result.approved/decided*1000)/10:null,
  coverage:'PARTIAL_OF_ALL_QBO_SOURCES',
  note:'CHUCK canonical submission decisions only; QFR decisions are not inferred from emails.'};
}

async function verifiedSagi(db,month,principal,selected){
 if(!canAccessChampionship(principal,'championship.sagi.calls.read',{
  atlMemberId:principal.memberId,tlMemberId:principal.memberId}))
  return {status:'RESTRICTED_TO_VERIFIED_MANAGERS',individualLogsExposed:false,
   verifiedCallToQboLinkage:false,conversionRate:null};
 const scope=datedSourceScope(principal,'e.sdr_member_id','l.call_date_local');
 if(!scope)throw Error('Forbidden SAGI scope');
 const bounds=championshipMonthBounds(month);
 // Unique effective date prevents conflicting sources. A LINK applies to
 // its own workspace+exact source label as-of the original SAGI LOCAL day.
 const verifiedLink=
  ' JOIN championship_sagi_identity_events e ON '+
  'e.workspace_label=l.workspace_label AND e.source_sdr_name=l.sdr_name '+
  "AND e.action='LINK' AND e.effective_on<=l.call_date_local "+
  "JOIN org_people verified_sdr ON verified_sdr.member_id=e.sdr_member_id AND verified_sdr.team='SDR' AND verified_sdr.role='SDR' "+
  'AND NOT EXISTS(SELECT 1 FROM championship_sagi_identity_events newer '+
  'WHERE newer.workspace_label=e.workspace_label AND newer.source_sdr_name=e.source_sdr_name '+
  'AND newer.effective_on<=l.call_date_local AND newer.effective_on>e.effective_on)';
 const queryWhere=" WHERE l.direction='outbound' AND l.call_date_local>=? "+
  'AND l.call_date_local<?'+scope.sql+
  (selected?' AND e.sdr_member_id=?':'');
 const params=[bounds.start,bounds.endExclusive,...scope.params,...(selected?[selected]:[])];
 const dailyGroups=await rows(db,
  'SELECT e.sdr_member_id AS member_id,l.call_date_local AS day, '+
  'l.disposition AS disposition,COUNT(*) AS n FROM sagi_call_logs l'+verifiedLink+
  queryWhere+' GROUP BY e.sdr_member_id,l.call_date_local,l.disposition '+
  'ORDER BY l.call_date_local,e.sdr_member_id LIMIT 10001',params);
 if(dailyGroups.length>10000)throw Error('SAGI_VERIFIED_GROUPS_LIMIT');
 const hourlyGroups=await rows(db,
  'SELECT l.call_hour_local AS hour,COUNT(*) AS n FROM sagi_call_logs l'+verifiedLink+
  queryWhere+' GROUP BY l.call_hour_local ORDER BY l.call_hour_local LIMIT 25',params);
 if(hourlyGroups.length>24)throw Error('SAGI_INVALID_HOURLY_GROUP');
 const days=new Map(),byMember=new Map();
 let groups=[];
 for(const row of dailyGroups){
  const n=Number(row.n);
  if(!num(n)||!MEMBER.test(String(row.member_id))||
     typeof row.day!=='string'||!row.day.startsWith(month+'-'))
   throw Error('SAGI_INVALID_VERIFIED_GROUP');
  groups.push({disposition:row.disposition,n});
  days.set(row.day,(days.get(row.day)||0)+n);
  byMember.set(row.member_id,(byMember.get(row.member_id)||0)+n);
 }
 const quality=summarizeSagiBuckets(groups);
 const hours=Array.from({length:24},(_,h)=>({hour:h,outboundCalls:0}));
 for(const h of hourlyGroups){
  const hour=Number(h.hour),n=Number(h.n);
  if(!Number.isSafeInteger(hour)||hour<0||hour>23||!num(n))
   throw Error('SAGI_INVALID_HOURLY_BUCKET');
  hours[hour].outboundCalls=n;
 }
 if(hours.reduce((n,r)=>n+r.outboundCalls,0)!==quality.outboundCalls)
  throw Error('SAGI_DAILY_HOURLY_MISMATCH');
 const sourceDays=dayRange(bounds.start,bounds.end).map(day=>({
  day,outboundCalls:days.get(day)||0
 }));
 const subjectCalls=[...byMember].map(([memberId,outboundCalls])=>({
  memberId,outboundCalls
 }));
 if(subjectCalls.reduce((n,r)=>n+r.outboundCalls,0)!==quality.outboundCalls)
  throw Error('SAGI_MEMBER_TOTAL_MISMATCH');
 return {
  status:quality.outboundCalls?'VERIFIED_MAPPED_CALLS':'NO_VERIFIED_MAPPED_CALLS',
  source:'SAGI_CALL_LOGS_EXACT_EVIDENCE_MAPPINGS',
  timeZone:'SAGI_SOURCE_REPORTED_LOCAL',identityCoverage:'PARTIAL_OR_UNVERIFIED',
  // No unlinked source names or calls are enumerable in ATL/TL scope.
  globalUnknownIdentityCalls:null,individualLogsExposed:false,
  verifiedCallToQboLinkage:false,conversionRate:null,
  ...quality,sourceDays,hourlyPattern:hours,memberCallCounts:subjectCalls
 };
}
/**
 * Personal SDRs may inspect an ANONYMOUS aggregate of the currently verified
 * ATL Constructor, never another SDR's call/QBO rows. It is historical month
 * Constructor production, not a certified current roster utilization rate.
 */
async function personalVerifiedTeamSummary(db,month,principal,now){
 if(principal.role!=='SDR')return null;
 if(!canAccessChampionship(principal,'championship.team.summary.read',{
  aggregateOnly:true,containsClientOrPersonDetails:false,
  sdrMemberId:principal.memberId
 }))return {status:'TEAM_SUMMARY_RESTRICTED',verifiedTeamQbos:null,
  productionPoints:null,rosterSize:null};
 const effective=await championshipMembershipAsOf(
  db,principal.memberId,
  championshipChicagoDate(now)<championshipMonthBounds(month).end?
   championshipChicagoDate(now):championshipMonthBounds(month).end);
 if(!effective.ok)return {status:'HISTORICAL_TEAM_MEMBERSHIP_UNVERIFIED',
  verifiedTeamQbos:null,productionPoints:null,rosterSize:null};
 const n=await one(db,
  'SELECT COALESCE(SUM(points),0) AS production_points '+
  'FROM championship_point_entries WHERE season_month=? '+
  "AND bucket='CONSTRUCTOR_PRODUCTION' AND member_id=?",
  [month,effective.atlMemberId]);
 const points=Number(n?.production_points||0);
 if(!Number.isSafeInteger(points)||points<0||points%10!==0)
  throw Error('Invalid team production');
 return {status:'VERIFIED_HISTORICAL_CONSTRUCTOR_PRODUCTION_ONLY',
  verifiedTeamQbos:points/10,productionPoints:points,rosterSize:null};
}
async function expectedTargetLine(db,month,subject,target){
 if(!subject||!target||target.targetQbos===null||
    target.effectiveTargetStatus!=='VERIFIED')
  return {status:'VERIFIED_TARGET_OR_ROSTER_MISSING',byDay:null};
 const c=await championshipWorkdayCalendarTip(db,month);
 if(!c.ok||c.event?.action!=='APPROVE')
  return {status:'APPROVED_WORKDAY_CALENDAR_MISSING',byDay:null};
 try{
  const effective=JSON.parse(c.event.workdays_json);
  if(!Array.isArray(effective)||!effective.length||effective.length>31||
     new Set(effective).size!==effective.length||
     effective.some(x=>typeof x!=='string'||!x.startsWith(month+'-')))
   throw Error('Invalid workdays');
  const exceptions=await championshipWorkdayExceptionTips(db,month,subject);
  if(!exceptions.ok)return {status:'WORKDAY_EXCEPTIONS_UNAVAILABLE',byDay:null};
  const removed=new Set(exceptions.events.filter(x=>x.action==='NON_WORKING').map(x=>x.work_date));
  const good=effective.filter(x=>!removed.has(x));
  if(!good.length)return {status:'NO_APPROVED_EFFECTIVE_WORKDAYS',byDay:null};
  const byDay=dayRange(month+'-01',championshipMonthBounds(month).end);
  const expected=byDay.map(day=>({day,expectedCumulativeQbos:
   Math.round(10*target.targetQbos*good.filter(x=>x<=day).length/good.length)/10}));
  return {status:'APPROVED_TARGET_AND_CALENDAR',byDay:expected,
   method:'TARGET_TIMES_APPROVED_EFFECTIVE_WORKDAYS_FRACTION',
   targetVersionId:target.targetVersionId,calendarEventId:c.event.event_id};
 }catch{return {status:'CALENDAR_VALIDATION_FAILED',byDay:null}}
}
function observedMomentum(days,today,month){
 if(today<month+'-01')return {status:'FUTURE_MONTH_NOT_STARTED',
  last7Qbos:null,previous7Qbos:null,changeQbos:null};
 const end=today.startsWith(month+'-')?today:championshipMonthBounds(month).end;
 const start=addDays(end,-13);
 if(start<month+'-01')return {status:'INSUFFICIENT_14_CALENDAR_DAYS',
  last7Qbos:null,previous7Qbos:null,changeQbos:null};
 let recent=0,older=0;
 for(const x of days){
  if(x.day>end||x.day<start)continue;
  if(x.day>=addDays(end,-6))recent+=x.verifiedQbos;
  else older+=x.verifiedQbos;
 }
 return {status:'OBSERVED_7_DAY_WINDOWS_NOT_WORKDAY_FORECAST',
  last7Qbos:recent,previous7Qbos:older,changeQbos:recent-older};
}
/** Main authoritative private read. No D1 insert/update or hidden fallbacks. */
export async function readChampionshipPerformance(env,{
 publicId,slackMemberId,seasonMonth,subjectMemberId=null,now=Date.now()
}={}){
 if(!Number.isFinite(now)||!MEMBER.test(String(slackMemberId||''))||
    typeof publicId!=='string'||!/^[A-Za-z0-9_-]{4,128}$/.test(publicId)||
    typeof seasonMonth!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(seasonMonth)||
    seasonMonth<'2026-11'||seasonMonth>'2100-12'||
    (subjectMemberId!==null&&!MEMBER.test(subjectMemberId)))
  return failure('INVALID_REQUEST',400);
 const db=env?.CHUCK_DATA_DB;
 const principal=await resolveChampionshipPrincipal(db,{publicId,slackMemberId});
 if(!principal.ok)return failure('VERIFIED_ORGANIZATION_IDENTITY_REQUIRED',403);
 if(!['SDR','ATL','TL'].includes(principal.role)&&
    !['ADMIN','SUPER_ADMIN'].includes(principal.adminRole))
  return failure('PERFORMANCE_ROLE_NOT_AUTHORIZED',403);
 try{
  const selection=await verifiedSelection(db,principal,subjectMemberId,now);
  if(!selection.ok)return selection;
  const dashboard=await readChampionshipDashboard(env,{
   publicId,slackMemberId,seasonMonth,now,
   ...(selection.memberId?{targetKind:'SDR',targetMemberId:selection.memberId}:{})
  });
  if(!dashboard.ok)return failure(dashboard.status===403?'FORBIDDEN':
   'CHAMPIONSHIP_LEDGER_UNAVAILABLE',dashboard.status===403?403:503);
  const ledgerDaily=await verifiedDailyProduction(db,seasonMonth,principal,selection.memberId);
  const mix=await verifiedProductionMix(db,seasonMonth,principal,selection.memberId);
  if(Object.values(mix).reduce((n,x)=>n+x,0)!==ledgerDaily.totalVerifiedQbos)
   throw Error('CANONICAL_SOURCE_MIX_MISMATCH');
  const approvals=await intakeDecisions(db,seasonMonth,principal,selection.memberId);
  const sagi=await verifiedSagi(db,seasonMonth,principal,selection.memberId);
  const {memberCallCounts:verifiedMemberCallCounts,...safeSagi}=sagi;
  const target=dashboard.selectedTarget?.targetKind==='SDR'&&
    dashboard.selectedTarget.memberId===selection.memberId?
    dashboard.selectedTarget:null;
  const expected=await expectedTargetLine(db,seasonMonth,selection.memberId,target);
  const personalTeamSummary=await personalVerifiedTeamSummary(db,seasonMonth,principal,now);
  const today=championshipChicagoDate(now);
  const paceAcceleration=observedMomentum(ledgerDaily.days,today,seasonMonth);
  const scores=dashboard.standings;
  // Manager comparisons are ALWAYS from scope-filtered immutable production;
  // no prediction of employee skill, behaviour or individual judgement.
  const teamMembers=scores.drivers.map(x=>({
   memberId:x.memberId,name:x.name,verifiedQbos:x.verifiedQbos,
   productionPoints:x.productionPoints,
   linkedSagiOutboundCalls:verifiedMemberCallCounts?.find(m=>m.memberId===x.memberId)?.outboundCalls??null
  }));
  const diagnostics=[];
  if(sagi.unknownDispositionCalls>0)
   diagnostics.push({code:'REVIEW_SAGI_OUTCOME_COVERAGE',severity:'DATA_QUALITY',
    evidence:{unknownDispositionCalls:sagi.unknownDispositionCalls,
     observedMappedCalls:sagi.outboundCalls},
    interpretation:'Source outcome recording requires review, not an employee quality judgement.'});
  if(sagi.status==='NO_VERIFIED_MAPPED_CALLS')
   diagnostics.push({code:'VERIFY_SAGI_IDENTITY_LINKS',severity:'DATA_QUALITY',
    evidence:{verifiedLinkedCalls:0},
    interpretation:'No evidenced SAGI-to-person links for this scope; low activity cannot be inferred.'});
  if(target?.forecast&&target.targetQbos!==null&&
     target.forecast.projectedEndMonthQbos!==null&&
     target.forecast.projectedEndMonthQbos<target.targetQbos)
   diagnostics.push({code:'REVIEW_VERIFIED_TARGET_PACE',severity:'INVESTIGATE',
    evidence:{targetQbos:target.targetQbos,
     projectedQbos:target.forecast.projectedEndMonthQbos},
    interpretation:'Discuss capacity or obstacles; this is not an employee performance verdict.'});
  return {
   ok:true,schema:PERFORMANCE_SCHEMA,readOnly:true,month:seasonMonth,
   generatedAtUtc:new Date(now).toISOString(),
   subject:{memberId:principal.memberId,role:principal.role,
    administrativeRole:principal.adminRole},
   visibility:dashboard.visibility,
   selectedMemberId:selection.memberId,
   selectedMemberName:selection.name,
   sourceIntegrity:{ledgerConsistent:dashboard.reconciliation.ledgerConsistent,
    official:dashboard.season.official,
    seasonState:dashboard.season.status,
    clientRecordsExcluded:true,individualSagiLogsExcluded:true},
   production:{
    source:'SIGNED_CHAMPIONSHIP_DRIVER_LEDGER',
    verifiedQbos:ledgerDaily.totalVerifiedQbos,
    productionPoints:ledgerDaily.totalVerifiedQbos*10,
    productiveDays:ledgerDaily.productiveDays,
    mix,days:ledgerDaily.days,
    target:target?{verifiedQbos:target.verifiedQbos,targetQbos:target.targetQbos,
     remainingQbos:target.remainingQbos,
     attainmentPercent:target.attainmentPercent,
     forecastStatus:target.forecastStatus}:null,
    expected,paceAcceleration
   },
   team:{personalSummary:personalTeamSummary,members:teamMembers,constructors:scores.constructors.map(r=>({
    memberId:r.memberId,name:r.name,rank:r.rank,
    verifiedQbos:r.verifiedQbos,productionPoints:r.productionPoints
   })),coverageStatus:'VERIFIED_LEDGER_PRODUCERS_ONLY_ZERO_EVENT_ROSTER_NOT_CERTIFIED',
    efficiency:{status:'COMPLETE_ROSTER_AND_APPROVED_WORKDAY_DENOMINATOR_MISSING',
     callsPerWorkday:null,verifiedQbosPerWorkday:null,workloadImbalance:null,
     productionRisk:null,personnelDecisionsSupported:false}},
   intake:approvals,
   sagi:safeSagi,
   // Parallel observation of separate source clocks; NOT a conversion metric.
   activityVsQbo:{
    method:'INDEPENDENT_PARALLEL_SERIES',conversionRate:null,
    canInferConversion:false,
    qboDateBasis:'CHICAGO_QBO_ACHIEVEMENT_DATE',
    callDateBasis:'SAGI_SOURCE_REPORTED_LOCAL_DATE',
    qboDays:ledgerDaily.days.map(x=>({day:x.day,n:x.verifiedQbos})),
    callDays:sagi.sourceDays||null
   },
   diagnostics,
   policy:{individualCallLogsForSdr:false,clientNamesExcluded:true,
    noUnverifiedCallToQboConversion:true,unmappedCallIdentityNotGuessed:true,
    noShowDoesNotReverseQbo:true}
  };
 }catch{return failure('PERFORMANCE_SOURCE_UNAVAILABLE',503)}
}
