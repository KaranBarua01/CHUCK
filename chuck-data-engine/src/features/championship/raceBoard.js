/**
 * CHUCK Championship Step 04 — deterministic monthly/weekly race boards.
 * Internal-only member-ID output. The public/private HTTP gateway only
 * returns de-identified aggregate health, NEVER these per-person results.
 */
import {reconcileChampionshipLedger} from './scoringLedger.js';
import {canAccessChampionship} from './identityAccess.js';

export const SEASON_RULES_VERSION='CHAMPIONSHIP-SEASON-1.0';
const err=(reason)=>({ok:false,reason});
export function validChampionshipMonth(value){
 if(typeof value!=='string'||! /^\d{4}-(0[1-9]|1[0-2])$/.test(value))return false;
 const [y,m]=value.split('-').map(Number);
 return y>=2026&&y<=2100&&m>=1&&m<=12;
}
export function championshipMonthBounds(seasonMonth){
 if(!validChampionshipMonth(seasonMonth))return null;
 const [year,month]=seasonMonth.split('-').map(Number);
 const iso=d=>d.toISOString().slice(0,10);
 const start=new Date(Date.UTC(year,month-1,1));
 const last=new Date(Date.UTC(year,month,0));
 const next=new Date(Date.UTC(year,month,1));
 return {start:iso(start),end:iso(last),endExclusive:iso(next),days:last.getUTCDate()};
}
export function championshipChicagoDate(now=Date.now()){
 if(!Number.isFinite(now))return null;
 const pieces=new Intl.DateTimeFormat('en-US',{
  timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'
 }).formatToParts(new Date(now));
 const get=k=>pieces.find(part=>part.type===k)?.value;
 return [get('year'),get('month'),get('day')].join('-');
}
export function championshipWeeklyRaces(month){
 const bounds=championshipMonthBounds(month);
 if(!bounds)return [];
 const races=[];
 let current=Date.parse(bounds.start+'T00:00:00Z');
 const finish=Date.parse(bounds.end+'T00:00:00Z');
 let number=1;
 while(current<=finish){
  const date=new Date(current);
  const weekday=date.getUTCDay();
  const saturday=current+(6-weekday)*86400000;
  const last=Math.min(saturday,finish);
  const iso=x=>new Date(x).toISOString().slice(0,10);
  const sunday=current-weekday*86400000;
  races.push(Object.freeze({raceNumber:number++,weekStart:iso(sunday),
   from:iso(current),to:iso(last),isPartialWeek:
   current!==sunday||last!==saturday}));
  current=last+86400000;
 }
 return races;
}
async function rows(db,sql,args=[]){
 if(!db?.prepare)throw Error('D1 unavailable');
 const r=await db.prepare(sql).bind(...args).all();
 if(r?.success===false)throw Error('D1 unavailable');
 return r.results||[];
}
export async function championshipCurrentSeasonEvent(db,seasonMonth){
 if(!validChampionshipMonth(seasonMonth))return err('INVALID_SEASON');
 try{
  const list=await rows(db,
   'SELECT s.* FROM championship_season_events s '+
   'WHERE s.season_month=? AND NOT EXISTS('+
   'SELECT 1 FROM championship_season_events child WHERE child.previous_event_id=s.event_id) '+
   'LIMIT 2',[seasonMonth]);
  if(list.length>1)return err('AMBIGUOUS_SEASON_LIFECYCLE');
  if(!list.length)return {ok:true,state:'NOT_OPEN',event:null};
  return {ok:true,state:list[0].action==='FINALIZE'?'FINALIZED':
   list[0].action==='REOPEN'?'REOPENED':'OPEN',event:list[0]};
 }catch{return err('SEASON_SCHEMA_UNAVAILABLE')}
}
function ranked(rows){
 const valid=rows.filter(r=>Number(r.points)>0).map(r=>({
  memberId:String(r.memberId),points:Number(r.points)
 }));
 if(valid.some(x=>!Number.isSafeInteger(x.points)||x.points%10!==0))
  throw Error('Invalid production point aggregation');
 // Binary member-ID order is stable across ICU versions; it is never a
 // competitive tie-break. Equal points retain a shared competition rank.
 valid.sort((a,b)=>b.points-a.points||
  (a.memberId<b.memberId?-1:a.memberId>b.memberId?1:0));
 const groupSizes=new Map();
 for(const row of valid)groupSizes.set(row.points,(groupSizes.get(row.points)||0)+1);
 let rank=0,lastPoints=null;
 return valid.map((row,index)=>{
  if(row.points!==lastPoints){rank=index+1;lastPoints=row.points;}
  return Object.freeze({memberId:row.memberId,points:row.points,
   qboCount:row.points/10,rank,isJointRank:groupSizes.get(row.points)>1});
 });
}
function boardFromRows(rows,races){
 const monthly=new Map(),weekly=new Map();
 const key=(bucket,member)=>bucket+'|'+member;
 for(const r of rows){
  const points=Number(r.points);
  if(!['DRIVER_PRODUCTION','CONSTRUCTOR_PRODUCTION'].includes(r.bucket)||
      !Number.isSafeInteger(points)||points%10!==0)throw Error('Invalid point row');
  const memberId=String(r.member_id);
  const week=r.week_start;
  if(!races.some(x=>x.weekStart===week))throw Error('Points outside season weekly calendar');
  const mkey=key(r.bucket,memberId);
  monthly.set(mkey,(monthly.get(mkey)||0)+points);
  const wkey=week+'|'+mkey;
  weekly.set(wkey,(weekly.get(wkey)||0)+points);
 }
 const list=(bucket,aggregate,prefix='')=>ranked([...aggregate].filter(([k])=>
  k.startsWith(prefix+bucket+'|')).map(([k,points])=>({
    memberId:k.slice((prefix+bucket+'|').length),points
  })));
 const totalDrivers=list('DRIVER_PRODUCTION',monthly);
 const totalConstructors=list('CONSTRUCTOR_PRODUCTION',monthly);
 const fullRaces=races.map(r=>{
  const prefix=r.weekStart+'|';
  const drivers=list('DRIVER_PRODUCTION',weekly,prefix);
  const constructors=list('CONSTRUCTOR_PRODUCTION',weekly,prefix);
  return {...r,drivers,constructors,
   driverWinners:drivers.filter(x=>x.rank===1).length,
   constructorWinners:constructors.filter(x=>x.rank===1).length};
 });
 return {
  drivers:totalDrivers,constructors:totalConstructors,races:fullRaces,
  driverWinners:totalDrivers.filter(x=>x.rank===1).length,
  constructorWinners:totalConstructors.filter(x=>x.rank===1).length
 };
}
export async function championshipSnapshotHash(payload){
 const bytes=new TextEncoder().encode(JSON.stringify(payload));
 const hash=await crypto.subtle.digest('SHA-256',bytes);
 return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
function gatePrincipal(principal){
 if(!principal)return {sql:'',params:[],scope:'INTERNAL_GLOBAL'};
 const member=principal.memberId;
 if(typeof member!=='string'||!/^[UW][A-Z0-9]{8,16}$/.test(member)||
    !canAccessChampionship(principal,'championship.driver.read',{
     sdrMemberId:member,atlMemberId:member,tlMemberId:member
    }))return null;
 if(['ADMIN','SUPER_ADMIN'].includes(principal.adminRole))
  return {sql:'',params:[],scope:'AUTHORIZED_ADMIN_GLOBAL'};
 if(principal.role==='SDR')
  return {sql:' AND s.sdr_member_id=?',params:[member],scope:'SDR_SELF'};
 if(principal.role==='ATL')
  return {sql:' AND s.atl_member_id=?',params:[member],scope:'ATL_HISTORICAL_CLUSTER'};
 if(principal.role==='TL')
  return {sql:' AND s.tl_member_id=?',params:[member],scope:'TL_HISTORICAL_CLUSTER'};
 return null;
}
function raceDisplayState(r,today,finalized){
 return finalized?'FINAL':today<r.from?'UPCOMING':
  today>r.to?'COMPLETE_PROVISIONAL':'IN_PROGRESS_PROVISIONAL';
}
/**
 * Internal board. Without a principal this MUST NOT be called by a network
 * route: it contains member IDs. Pass verified Step 02 principal for a scoped
 * read; record-level SQL filters apply BEFORE aggregation (no cross-team leak).
 */
export async function readChampionshipSeasonBoard(env,{
 seasonMonth,principal=null,now=Date.now()
}={}){
 if(!validChampionshipMonth(seasonMonth)||seasonMonth<'2026-11'||!Number.isFinite(now))
  return err('INVALID_SEASON');
 const scope=gatePrincipal(principal);
 if(!scope)return err('FORBIDDEN');
 const db=env?.CHUCK_DATA_DB;
 const state=await championshipCurrentSeasonEvent(db,seasonMonth);
 if(!state.ok)return state;
 const reconciliation=await reconcileChampionshipLedger(env,{seasonMonth});
 if(!reconciliation.ok||!reconciliation.consistent)
  return err('LEDGER_RECONCILIATION_REQUIRED');
 const races=championshipWeeklyRaces(seasonMonth);
 const today=championshipChicagoDate(now);
 try{
  // Grouped at weekly granularity; positive/compensating entries are summed
  // before ranking. Result size is checked, never silently truncated.
  const grouped=await rows(db,
   'SELECT p.bucket,p.member_id,p.week_start,SUM(p.points) AS points '+
   'FROM championship_point_entries p '+
   'JOIN championship_scoring_events s ON s.event_id=p.scoring_event_id '+
   'WHERE p.season_month=?'+scope.sql+
   ' GROUP BY p.bucket,p.member_id,p.week_start '+
   'ORDER BY p.bucket,p.member_id,p.week_start LIMIT 10001',
   [seasonMonth,...scope.params]);
  if(grouped.length>10000)return err('BOARD_TOO_LARGE_FOR_SINGLE_PAGE');
  const payload={ruleVersion:SEASON_RULES_VERSION,seasonMonth,
   ...boardFromRows(grouped,races)};
  const digest=await championshipSnapshotHash(payload);
  if(state.state==='FINALIZED'&&scope.scope==='INTERNAL_GLOBAL'){
   // This compares the current immutable ledger to the certified snapshot.
   if(digest!==state.event.snapshot_sha256||
      JSON.stringify(payload)!==state.event.snapshot_json)
    return err('FINAL_SNAPSHOT_INTEGRITY_MISMATCH');
  }
  return {ok:true,seasonMonth,state:state.state,scope:scope.scope,
   provisional:state.state!=='FINALIZED',source:'IMMUTABLE_QBO_LEDGER',
   generatedAtUtc:new Date(now).toISOString(),todayChicago:today,
   ledger:reconciliation,hash:digest,
   ...payload,
   races:payload.races.map(x=>({...x,
    displayState:raceDisplayState(x,today,state.state==='FINALIZED')}))};
 }catch{return err('SEASON_BOARD_UNAVAILABLE')}
}
