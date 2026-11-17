/**
 * CHUCK Championship Step 05 — verified target and calendar event writes.
 * Internal-only. Caller MUST supply a Step 02 server-verified principal.
 * No HTTP write route; no scoring/role/client mutations are made here.
 */
import {canAccessChampionship} from './identityAccess.js';
import {
 championshipCurrentSeasonEvent,championshipMonthBounds,
 championshipChicagoDate,validChampionshipMonth
} from './raceBoard.js';

export const TARGET_RULES_VERSION='CHAMPIONSHIP-TARGET-1.0';
export const DEFAULT_SDR_MONTHLY_QBOS=8;
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const failed=(reason,status='BLOCKED')=>({ok:false,status,reason});
const validMonth=x=>validChampionshipMonth(x)&&x>='2026-11';
const isDay=x=>{
 if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;
 const d=new Date(x+'T00:00:00Z');
 return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===x;
};
const evidenceOK=(reason,evidenceRef)=>
 typeof reason==='string'&&reason.trim()===reason&&reason.length>=12&&reason.length<=500&&
 typeof evidenceRef==='string'&&evidenceRef.trim()===evidenceRef&&
 evidenceRef.length>=8&&evidenceRef.length<=256&&
 !/[\u0000-\u001f<>]/.test(reason+evidenceRef);
async function rows(db,sql,args=[]){
 if(!db?.prepare)throw Error('D1 unavailable');
 const out=await db.prepare(sql).bind(...args).all();
 if(out?.success===false)throw Error('D1 query failed');
 return out?.results||[];
}
const one=async(db,sql,args=[])=>(await rows(db,sql,args))[0]||null;
const validNow=x=>Number.isFinite(x)&&x>0;
export function targetManagementDate(month,now=Date.now()){
 const bounds=championshipMonthBounds(month),today=championshipChicagoDate(now);
 return bounds&&today?today<bounds.start?bounds.start:
  today>bounds.end?bounds.end:today:null;
}
/** The newest source-backed historical team relation; never current mapping. */
export async function championshipMembershipAsOf(db,sdrMemberId,onDate){
 if(!MEMBER.test(sdrMemberId)||!isDay(onDate))return failed('INVALID_MEMBER_OR_DATE');
 try{
  const list=await rows(db,
   'SELECT e.event_id,e.action,e.atl_member_id,e.tl_member_id,e.effective_on '+
   'FROM championship_membership_events e '+
   'WHERE e.sdr_member_id=? AND e.effective_on<=? '+
   'AND NOT EXISTS(SELECT 1 FROM championship_membership_events child '+
   'WHERE child.supersedes_event_id=e.event_id) '+
   'ORDER BY e.effective_on DESC LIMIT 3',[sdrMemberId,onDate]);
  if(!list.length)return failed('HISTORICAL_MEMBERSHIP_UNVERIFIED');
  if(list.filter(x=>x.effective_on===list[0].effective_on).length!==1)
   return failed('HISTORICAL_MEMBERSHIP_CONFLICT');
  const r=list[0];
  if(r.action!=='ASSIGN'||!MEMBER.test(r.atl_member_id||'')||
     !MEMBER.test(r.tl_member_id||''))
   return failed('HISTORICAL_MEMBERSHIP_UNASSIGNED');
  return {ok:true,eventId:r.event_id,sdrMemberId,
   atlMemberId:r.atl_member_id,tlMemberId:r.tl_member_id};
 }catch{return failed('HISTORICAL_MEMBERSHIP_UNAVAILABLE')}
}
/** TL/ATL authority derives only from the latest dated SDR rosters.
 * Returns absent/conflicting rather than fabricating a TL for an empty team.
 */
export async function championshipAtlHierarchyAsOf(db,atlMemberId,onDate){
 if(!MEMBER.test(atlMemberId)||!isDay(onDate))return failed('INVALID_MEMBER_OR_DATE');
 try{
  const list=await rows(db,
   'SELECT e.event_id,e.tl_member_id FROM championship_membership_events e '+
   'WHERE e.atl_member_id=? AND e.action=\'ASSIGN\' AND e.effective_on<=? '+
   'AND NOT EXISTS(SELECT 1 FROM championship_membership_events child '+
   'WHERE child.supersedes_event_id=e.event_id) '+
   'AND NOT EXISTS(SELECT 1 FROM championship_membership_events newer '+
   'WHERE newer.sdr_member_id=e.sdr_member_id AND newer.effective_on>e.effective_on '+
   'AND newer.effective_on<=? AND NOT EXISTS('+
   'SELECT 1 FROM championship_membership_events corr '+
   'WHERE corr.supersedes_event_id=newer.event_id)) LIMIT 501',
   [atlMemberId,onDate,onDate]);
  if(!list.length)return failed('ATL_TL_HIERARCHY_UNVERIFIED');
  if(list.length>500)return failed('ATL_TL_HIERARCHY_TOO_LARGE');
  const all=[...new Set(list.map(x=>x.tl_member_id))];
  if(all.length!==1||!MEMBER.test(all[0]||''))
   return failed('CONFLICTING_TL_HIERARCHY');
  return {ok:true,atlMemberId,tlMemberId:all[0],
   membershipEventId:list[0].event_id};
 }catch{return failed('ATL_TL_HIERARCHY_UNAVAILABLE')}
}
export async function championshipTargetTip(db,seasonMonth,kind,memberId){
 if(!validMonth(seasonMonth)||!['SDR','ATL'].includes(kind)||!MEMBER.test(memberId))
  return failed('INVALID_TARGET_LOOKUP');
 try{
  const tips=await rows(db,
   'SELECT e.* FROM championship_target_events e '+
   'WHERE e.season_month=? AND e.target_kind=? AND e.target_member_id=? '+
   'AND NOT EXISTS(SELECT 1 FROM championship_target_events next '+
   'WHERE next.previous_event_id=e.event_id) LIMIT 2',[seasonMonth,kind,memberId]);
  if(tips.length>1)return failed('TARGET_VERSION_CONFLICT');
  return {ok:true,event:tips[0]||null};
 }catch{return failed('TARGET_SCHEMA_UNAVAILABLE')}
}
export async function championshipWorkdayCalendarTip(db,seasonMonth){
 if(!validMonth(seasonMonth))return failed('INVALID_CALENDAR_MONTH');
 try{
  const tips=await rows(db,
   'SELECT c.* FROM championship_workday_calendar_events c '+
   'WHERE c.season_month=? AND NOT EXISTS('+
   'SELECT 1 FROM championship_workday_calendar_events next '+
   'WHERE next.previous_event_id=c.event_id) LIMIT 2',[seasonMonth]);
  if(tips.length>1)return failed('CALENDAR_VERSION_CONFLICT');
  return {ok:true,event:tips[0]||null};
 }catch{return failed('CALENDAR_SCHEMA_UNAVAILABLE')}
}
export async function championshipWorkdayExceptionTips(db,seasonMonth,memberId){
 if(!validMonth(seasonMonth)||!MEMBER.test(memberId))return failed('INVALID_EXCEPTION_LOOKUP');
 try{
  const r=await rows(db,
   'SELECT ex.* FROM championship_workday_exception_events ex '+
   'WHERE ex.season_month=? AND ex.subject_member_id=? '+
   'AND NOT EXISTS(SELECT 1 FROM championship_workday_exception_events newer '+
   'WHERE newer.previous_event_id=ex.event_id) LIMIT 100',
   [seasonMonth,memberId]);
  if(r.length>31)return failed('EXCEPTION_COUNT_EXCEEDED');
  if(new Set(r.map(x=>x.work_date)).size!==r.length)
   return failed('EXCEPTION_VERSION_CONFLICT');
  return {ok:true,events:r};
 }catch{return failed('EXCEPTION_SCHEMA_UNAVAILABLE')}
}
async function roleOf(db,id,kind){
 const list=await rows(db,'SELECT member_id,role,team,active FROM org_people '+
  'WHERE member_id=? LIMIT 2',[id]);
 if(list.length!==1||list[0].role!==kind||list[0].team!=='SDR'||
    Number(list[0].active)!==1)return failed('SUBJECT_ROLE_NOT_VERIFIED');
 return {ok:true,role:kind};
}
async function writePreflight(env,month,principal,flag,now){
 if(env?.[flag]!=='true'||!MEMBER.test(principal?.memberId||''))
  return failed('TARGET_RELEASE_FLAG_OR_IDENTITY_MISSING','FORBIDDEN');
 if(!validMonth(month)||!validNow(now))
  return failed('INVALID_SEASON_OR_CLOCK','INVALID');
 const state=await championshipCurrentSeasonEvent(env.CHUCK_DATA_DB,month);
 if(!state.ok)return failed(state.reason);
 if(state.state==='FINALIZED')return failed('FINALIZED_SEASON_LOCKED');
 return {ok:true,state:state.state};
}
function insertEvent(db,table,data){
 const keys=Object.keys(data);
 return db.prepare('INSERT INTO '+table+' ('+keys.join(',')+') VALUES ('+
  keys.map(()=>'?').join(',')+')').bind(...keys.map(k=>data[k]));
}
export async function setChampionshipTarget(env,{
 seasonMonth,targetKind,targetMemberId,action='SET',targetQbos=null,
 principal,evidenceRef,reason,now=Date.now()
}={}){
 const pre=await writePreflight(env,seasonMonth,principal,
  'CHUCK_CHAMPIONSHIP_TARGET_WRITES_ENABLED',now);
 if(!pre.ok)return pre;
 if(!['SDR','ATL'].includes(targetKind)||!MEMBER.test(targetMemberId||'')||
    !['SET','CLEAR'].includes(action)||
    (action==='SET'&&(!Number.isInteger(targetQbos)||targetQbos<1||targetQbos>500))||
    (action==='CLEAR'&&targetQbos!==null)||
    !evidenceOK(reason,evidenceRef))
  return failed('INVALID_TARGET_REQUEST','INVALID');
 const db=env.CHUCK_DATA_DB;
 try{
  const role=await roleOf(db,targetMemberId,targetKind);
  if(!role.ok)return role;
  const onDate=targetManagementDate(seasonMonth,now);
  const old=await championshipTargetTip(db,seasonMonth,targetKind,targetMemberId);
  if(!old.ok)return old;
  let hierarchy,permission,record;
  if(targetKind==='SDR'){
   hierarchy=await championshipMembershipAsOf(db,targetMemberId,onDate);
   record={sdrMemberId:targetMemberId,
    atlMemberId:hierarchy.ok?hierarchy.atlMemberId:null,
    tlMemberId:hierarchy.ok?hierarchy.tlMemberId:null};
   permission='championship.target.sdr.write';
  }else{
   hierarchy=await championshipAtlHierarchyAsOf(db,targetMemberId,onDate);
   record={atlMemberId:targetMemberId,
    tlMemberId:hierarchy.ok?hierarchy.tlMemberId:null};
   permission='championship.target.atl.write';
  }
  if(!canAccessChampionship(principal,permission,record))
   return failed('AUTHORIZED_MANAGER_NOT_VERIFIED','FORBIDDEN');
  if(!hierarchy.ok&&principal.adminRole!=='SUPER_ADMIN')return hierarchy;
  const end=championshipMonthBounds(seasonMonth).end;
  if(championshipChicagoDate(now)>end&&principal.adminRole!=='SUPER_ADMIN')
   return failed('PAST_SEASON_CORRECTION_REQUIRES_SUPER_ADMIN','FORBIDDEN');
  if(old.event?.action===action&&old.event?.target_qbos===targetQbos)
   return {ok:true,status:'ALREADY_CURRENT',applied:false,
    versionId:old.event.event_id};
  const data={event_id:'target-'+crypto.randomUUID(),season_month:seasonMonth,
   target_kind:targetKind,target_member_id:targetMemberId,action,
   target_qbos:action==='SET'?targetQbos:null,
   previous_event_id:old.event?.event_id||null,
   authority_membership_event_id:hierarchy.ok?
    (hierarchy.eventId||hierarchy.membershipEventId):null,
   rules_version:TARGET_RULES_VERSION,evidence_ref:evidenceRef,
   actor_member_id:principal.memberId,reason,
   created_at_utc:new Date(now).toISOString()};
  await insertEvent(db,'championship_target_events',data).run();
  return {ok:true,status:action==='SET'?'TARGET_SET':'TARGET_CLEARED',
   applied:true,versionId:data.event_id,seasonMonth,targetKind};
 }catch{return failed('TARGET_WRITE_FAILED')}
}
export async function approveChampionshipWorkdays(env,{
 seasonMonth,action='APPROVE',workdays=null,
 principal,evidenceRef,reason,now=Date.now()
}={}){
 const pre=await writePreflight(env,seasonMonth,principal,
  'CHUCK_CHAMPIONSHIP_WORKDAY_WRITES_ENABLED',now);
 if(!pre.ok)return pre;
 if(!canAccessChampionship(principal,'championship.target.workdays.write'))
  return failed('SUPER_ADMIN_CALENDAR_APPROVAL_REQUIRED','FORBIDDEN');
 if(!['APPROVE','WITHDRAW'].includes(action)||!evidenceOK(reason,evidenceRef))
  return failed('INVALID_CALENDAR_EVIDENCE','INVALID');
 const dates=action==='APPROVE'?workdays:null;
 if(action==='APPROVE'&&(!Array.isArray(dates)||dates.length<1||dates.length>31||
    dates.some(x=>!isDay(x)||!x.startsWith(seasonMonth+'-'))||
    new Set(dates).size!==dates.length))
  return failed('INVALID_APPROVED_WORKDAYS','INVALID');
 if(action==='WITHDRAW'&&workdays!==null)
  return failed('WITHDRAW_MUST_NOT_PROVIDE_DAYS','INVALID');
 const db=env.CHUCK_DATA_DB;
 const tip=await championshipWorkdayCalendarTip(db,seasonMonth);
 if(!tip.ok)return tip;
 const ordered=dates?[...dates].sort():null;
 if(tip.event?.action===action&&
  tip.event?.workdays_json===(ordered?JSON.stringify(ordered):null))
  return {ok:true,status:'ALREADY_CURRENT',applied:false,versionId:tip.event.event_id};
 if(!tip.event&&action==='WITHDRAW')
  return failed('NO_APPROVED_CALENDAR_TO_WITHDRAW');
 try{
  const data={event_id:'workdays-'+crypto.randomUUID(),season_month:seasonMonth,
   action,workdays_json:ordered?JSON.stringify(ordered):null,
   previous_event_id:tip.event?.event_id||null,
   rules_version:TARGET_RULES_VERSION,evidence_ref:evidenceRef,
   actor_member_id:principal.memberId,reason,created_at_utc:new Date(now).toISOString()};
  await insertEvent(db,'championship_workday_calendar_events',data).run();
  return {ok:true,status:action==='APPROVE'?'WORKDAYS_APPROVED':'WORKDAYS_WITHDRAWN',
   applied:true,versionId:data.event_id,dayCount:ordered?.length||0};
 }catch{return failed('CALENDAR_WRITE_FAILED')}
}
export async function reviewChampionshipWorkdayException(env,{
 seasonMonth,subjectKind,subjectMemberId,workDate,
 action='NON_WORKING',principal,evidenceRef,reason,now=Date.now()
}={}){
 const pre=await writePreflight(env,seasonMonth,principal,
  'CHUCK_CHAMPIONSHIP_WORKDAY_WRITES_ENABLED',now);
 if(!pre.ok)return pre;
 if(!['SDR','ATL'].includes(subjectKind)||!MEMBER.test(subjectMemberId||'')||
    !isDay(workDate)||!workDate.startsWith(seasonMonth+'-')||
    !['NON_WORKING','RESTORE'].includes(action)||!evidenceOK(reason,evidenceRef))
  return failed('INVALID_WORKDAY_EXCEPTION','INVALID');
 const db=env.CHUCK_DATA_DB;
 try{
  const role=await roleOf(db,subjectMemberId,subjectKind);
  if(!role.ok)return role;
  const hierarchy=subjectKind==='SDR'?
   await championshipMembershipAsOf(db,subjectMemberId,workDate):
   await championshipAtlHierarchyAsOf(db,subjectMemberId,workDate);
  const record={subjectKind,
   sdrMemberId:subjectKind==='SDR'?subjectMemberId:null,
   atlMemberId:subjectKind==='ATL'?subjectMemberId:
    hierarchy.ok?hierarchy.atlMemberId:null,
   tlMemberId:hierarchy.ok?hierarchy.tlMemberId:null};
  if(!canAccessChampionship(principal,'championship.target.exception.write',record))
   return failed('EXCEPTION_REVIEWER_OUTSIDE_HIERARCHY','FORBIDDEN');
  if(!hierarchy.ok&&principal.adminRole!=='SUPER_ADMIN')return hierarchy;
  const calendar=await championshipWorkdayCalendarTip(db,seasonMonth);
  if(!calendar.ok)return calendar;
  if(calendar.event?.action!=='APPROVE')return failed('APPROVED_CALENDAR_REQUIRED');
  if(!JSON.parse(calendar.event.workdays_json).includes(workDate))
   return failed('DAY_NOT_IN_APPROVED_WORKDAY_CALENDAR');
  const current=await championshipWorkdayExceptionTips(db,seasonMonth,subjectMemberId);
  if(!current.ok)return current;
  const tip=current.events.find(e=>e.work_date===workDate);
  if(tip?.action===action)
   return {ok:true,status:'ALREADY_CURRENT',applied:false,versionId:tip.event_id};
  if(!tip&&action==='RESTORE')return failed('NO_PRIOR_NONWORKING_EXCEPTION');
  const data={event_id:'exception-'+crypto.randomUUID(),season_month:seasonMonth,
   subject_member_id:subjectMemberId,work_date:workDate,action,
   previous_event_id:tip?.event_id||null,evidence_ref:evidenceRef,
   actor_member_id:principal.memberId,reason,created_at_utc:new Date(now).toISOString()};
  await insertEvent(db,'championship_workday_exception_events',data).run();
  return {ok:true,status:action,applied:true,versionId:data.event_id};
 }catch{return failed('EXCEPTION_WRITE_FAILED')}
}
