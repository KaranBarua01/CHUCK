/** CHUCK Step10: only signed QBOs can resolve opt-in weekly SDR races. */
import {resolveChampionshipPrincipal} from './identityAccess.js';
import {championshipMembershipAsOf} from './targetAllocations.js';
import {championshipWeeklyRaces,championshipCurrentSeasonEvent,
 championshipChicagoDate,validChampionshipMonth} from './raceBoard.js';
import {reconcileChampionshipLedger} from './scoringLedger.js';

export const CHALLENGE_SCHEMA='CHUCK_CHALLENGES_RACE_CONTROL/v1';
export const CHALLENGE_RULES='CHAMPIONSHIP-CHALLENGE-1.0';
export const OWNER='U0AVDCE4CNB';
export const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const fail=(reason,status=409)=>({ok:false,status,reason});
export const validMonth=x=>validChampionshipMonth(x)&&x>='2026-11'&&x<='2100-12';
export const isOwner=p=>p?.adminRole==='SUPER_ADMIN'&&p.memberId===OWNER;
export const isAdmin=p=>p?.adminRole==='ADMIN'||p?.adminRole==='SUPER_ADMIN';
export const clean=x=>String(x??'').trim();
export const validProof=x=>typeof x==='string'&&x===x.trim()&&x.length>=12&&
 x.length<=250&&!/[\u0000-\u001f<>]/.test(x);
export const validReason=x=>typeof x==='string'&&x===x.trim()&&x.length>=16&&
 x.length<=500&&!/[\u0000-\u001f<>]/.test(x);
export const day=now=>championshipChicagoDate(now);
export async function q(db,sql,args=[]){
 if(!db?.prepare)throw Error('D1 unavailable');
 const r=await db.prepare(sql).bind(...args).all();
 if(r?.success===false)throw Error('D1 rejected');
 return r?.results||[];
}
export const one=async(db,sql,args=[])=>(await q(db,sql,args))[0]||null;
export async function hash(value){
 const bits=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
 return [...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export function insert(db,table,record){
 const keys=Object.keys(record);
 return db.prepare('INSERT INTO '+table+' ('+keys.join(',')+') VALUES ('+
  keys.map(()=>'?').join(',')+')').bind(...keys.map(k=>record[k]));
}
export async function verifiedPrincipal(db,{publicId,slackMemberId}={}){
 if(typeof publicId!=='string'||!/^[A-Za-z0-9_-]{4,128}$/.test(publicId)||
    !MEMBER.test(clean(slackMemberId)))return fail('INVALID_SESSION',400);
 const p=await resolveChampionshipPrincipal(db,{publicId,slackMemberId});
 if(!p.ok)return fail('VERIFIED_IDENTITY_REQUIRED',403);
 if(!['SDR','ATL','TL'].includes(p.role)&&!isAdmin(p))
  return fail('CHALLENGE_ROLE_FORBIDDEN',403);
 return p;
}
export async function roster(db,sdr,onDate){
 if(!MEMBER.test(sdr))return fail('INVALID_SDR',400);
 const person=await q(db,"SELECT role,active FROM org_people WHERE member_id=? LIMIT 2",[sdr]);
 if(person.length!==1||person[0].role!=='SDR'||Number(person[0].active)!==1)
  return fail('VERIFIED_ACTIVE_SDR_REQUIRED',403);
 const r=await championshipMembershipAsOf(db,sdr,onDate);
 return r.ok?r:fail('DATED_TEAM_MEMBERSHIP_REQUIRED');
}
export async function seasonState(db,month){
 const r=await championshipCurrentSeasonEvent(db,month);
 if(!r.ok)throw Error('Season history unavailable');
 return r;
}
export const editable=state=>state==='OPEN'||state==='REOPENED';
export const races=month=>championshipWeeklyRaces(month);
export const race= (month,week)=>races(month).find(r=>r.weekStart===week)||null;
export async function current(db,table,key,id){
 const x=await q(db,'SELECT e.* FROM '+table+' e WHERE e.'+key+'=? AND '+
  'NOT EXISTS(SELECT 1 FROM '+table+' next WHERE next.previous_event_id=e.event_id) LIMIT 2',
  [id]);
 if(x.length>1)throw Error('Competing immutable event tips');
 return x[0]||null;
}
export const challenge=(db,id)=>one(db,
 'SELECT * FROM championship_challenges WHERE challenge_id=? LIMIT 1',[id]);
export const decision=(db,id)=>one(db,
 'SELECT * FROM championship_challenge_decisions WHERE challenge_id=? LIMIT 1',[id]);
export const settlement=(db,id)=>current(db,'championship_challenge_results','challenge_id',id);
export const dispute=(db,id)=>current(db,'championship_challenge_disputes','challenge_id',id);
export async function lock(db,month,week){
 const x=await q(db,'SELECT e.* FROM championship_race_locks e WHERE e.season_month=? '+
  'AND e.week_start=? AND NOT EXISTS(SELECT 1 FROM championship_race_locks next '+
  'WHERE next.previous_event_id=e.event_id) LIMIT 2',[month,week]);
 if(x.length>1)throw Error('Conflicting race lock');
 return x[0]||null;
}
export const cap=(db,month)=>one(db,
 'SELECT * FROM championship_challenge_caps WHERE season_month=? LIMIT 1',[month]);
export function visible(p,c){
 return isAdmin(p)||
  (p.role==='SDR'&&[c.challenger_sdr_id,c.opponent_sdr_id].includes(p.memberId))||
  (p.role==='ATL'&&[c.challenger_atl_id,c.opponent_atl_id].includes(p.memberId))||
  (p.role==='TL'&&c.tl_member_id===p.memberId);
}
export const manager=(p,c)=>isOwner(p)||
 p?.role==='TL'&&c?.tl_member_id===p.memberId;
export async function bonuses(db,month){
 const groups=await q(db,'SELECT r.beneficiary_atl_id memberId,'+
  'SUM(r.constructor_bonus_points) AS bonusPoints FROM championship_challenge_results r '+
  'JOIN championship_challenges c ON c.challenge_id=r.challenge_id '+
  'WHERE c.season_month=? AND r.beneficiary_atl_id IS NOT NULL '+
  'GROUP BY r.beneficiary_atl_id ORDER BY r.beneficiary_atl_id LIMIT 501',[month]);
 if(groups.length>500||groups.some(x=>!Number.isSafeInteger(Number(x.bonusPoints))||
   Number(x.bonusPoints)<0||Number(x.bonusPoints)%2))throw Error('Invalid signed bonuses');
 return groups.map(x=>({memberId:x.memberId,bonusPoints:Number(x.bonusPoints)}));
}
export async function capUsed(db,month,atl){
 const r=await one(db,'SELECT COALESCE(SUM(r.constructor_bonus_points),0) n '+
 'FROM championship_challenge_results r JOIN championship_challenges c '+
 'ON c.challenge_id=r.challenge_id WHERE c.season_month=? AND r.beneficiary_atl_id=?',
 [month,atl]);
 return Number(r?.n||0);
}
export async function qfrFresh(db,now){
 const r=await one(db,'SELECT status,completed_at FROM qfr_refresh_runs '+
  'ORDER BY started_at DESC LIMIT 1');
 const age=now-Date.parse(r?.completed_at||'');
 return r?.status==='Success'&&Number.isFinite(age)&&age>=-60000&&age<=86400000;
}
export async function productionCertified(env,month){
 const r=await reconcileChampionshipLedger(env,{seasonMonth:month});
 return Boolean(r.ok&&r.consistent);
}
export async function signedWeek(db,month,from,to,participants=null){
 const selection=participants?' AND a.sdr_member_id IN (?,?)':'';
 const x=await q(db,'SELECT a.event_id,a.sdr_member_id,a.atl_member_id,'+
  'a.qbo_kind,a.source_fingerprint FROM championship_scoring_events a '+
  "WHERE a.action='AWARD' AND a.season_month=? "+
  'AND a.achievement_date BETWEEN ? AND ?'+selection+
  ' AND NOT EXISTS(SELECT 1 FROM championship_scoring_events rev WHERE '+
  "rev.action='REVERSE' AND rev.reverses_event_id=a.event_id) "+
  'ORDER BY a.event_id LIMIT 5001',[month,from,to,...(participants||[])]);
 if(x.length>5000)throw Error('Week award population exceeds safe limit');
 return x;
}
export async function unresolvedSources(db,from,to){
 // Exclusion and canonical alias are reviewed independently; a raw row is
 // NOT a championship award until one of those exact evidence paths exists.
 const x=await one(db,
  'WITH src AS (SELECT r.id, CASE WHEN r.refresh_run_id=? THEN ? ELSE ? END ns '+
  'FROM qbo_records r WHERE COALESCE(NULLIF(r.achievement_date,?),'+
  'NULLIF(r.booked_date,?)) BETWEEN ? AND ?), tagged AS (SELECT id, '+
  'CASE WHEN EXISTS(SELECT 1 FROM championship_scoring_events a '+
  "WHERE a.action='AWARD' AND a.canonical_namespace=src.ns "+
  'AND a.canonical_response_id=src.id AND NOT EXISTS(SELECT 1 FROM '+
  "championship_scoring_events rev WHERE rev.action='REVERSE' AND rev.reverses_event_id=a.event_id)) "+
  'OR EXISTS(SELECT 1 FROM championship_season_exclusion_events ex WHERE '+
  "ex.action='EXCLUDE' AND ex.source_namespace=src.ns AND ex.source_response_id=src.id "+
  'AND NOT EXISTS(SELECT 1 FROM championship_season_exclusion_events next WHERE '+
  'next.previous_event_id=ex.event_id)) OR EXISTS(SELECT 1 FROM '+
  'championship_source_equivalence_events eq JOIN championship_scoring_events a ON '+
  'a.canonical_namespace=eq.canonical_namespace AND a.canonical_response_id=eq.canonical_response_id '+
  'WHERE eq.alias_namespace=src.ns AND eq.alias_response_id=src.id '+
  "AND eq.action='LINK' AND a.action='AWARD' AND NOT EXISTS(SELECT 1 FROM "+
  'championship_source_equivalence_events next WHERE next.supersedes_event_id=eq.event_id) '+
  'AND NOT EXISTS(SELECT 1 FROM championship_scoring_events rev WHERE '+
  "rev.action='REVERSE' AND rev.reverses_event_id=a.event_id)) "+
  'THEN 0 ELSE 1 END missing FROM src) SELECT COUNT(*) total,'+
  'COALESCE(SUM(missing),0) pending FROM tagged',
  ['CHUCK_SLACK','CHUCK_SLACK','QFR','','',from,to]);
 const total=Number(x?.total||0),pending=Number(x?.pending||0);
 if(!Number.isSafeInteger(total)||!Number.isSafeInteger(pending)||pending<0||pending>total)
  throw Error('Uncertified weekly QFR coverage');
 return {total,pending};
}
export async function raceSummary(db,month,r){
 const [awards,children]=await Promise.all([
  signedWeek(db,month,r.from,r.to),
  q(db,'SELECT c.challenge_id,c.challenger_sdr_id,c.opponent_sdr_id,'+
   'c.challenger_atl_id,c.opponent_atl_id,d.action decision '+
   'FROM championship_challenges c '+
   'LEFT JOIN championship_challenge_decisions d ON d.challenge_id=c.challenge_id '+
   'WHERE c.season_month=? AND c.week_start=? ORDER BY c.challenge_id LIMIT 501',
   [month,r.weekStart])]);
 if(children.length>500)throw Error('Weekly challenge population exceeds safe limit');
 const results=[];
 for(const c of children){
  const [s,d]=await Promise.all([
   settlement(db,c.challenge_id),dispute(db,c.challenge_id)]);
  // Re-check at LOCK and FINALIZATION, not just when the manager clicked
  // SETTLE: a late eligible QBO added to an unlocked race may change winner.
  const ca=awards.filter(a=>a.sdr_member_id===c.challenger_sdr_id).length;
  const cb=awards.filter(a=>a.sdr_member_id===c.opponent_sdr_id).length;
  const expectedWinner=ca===cb?null:ca>cb?
   c.challenger_sdr_id:c.opponent_sdr_id;
  const expectedAtl=ca===cb?null:ca>cb?c.challenger_atl_id:c.opponent_atl_id;
  const settled=s?.action==='SETTLE';
  const drifted=Boolean(settled&&(
   Number(s.challenger_verified_qbos)!==ca||
   Number(s.opponent_verified_qbos)!==cb||
   s.winner_sdr_id!==expectedWinner||
   s.beneficiary_atl_id!==expectedAtl||
   (expectedWinner===null&&Number(s.constructor_bonus_points)!==0)));
  results.push({id:c.challenge_id,accepted:c.decision==='ACCEPT',
   settlement:settled?s.event_id:null,
   bonus:settled?Number(s.constructor_bonus_points):null,
   openDispute:d?.action==='OPEN',drifted});
 }
 return {awards:awards.map(x=>x.event_id),results};
}
export async function verifyStep10Finalization(env,{seasonMonth}={}){
 if(!validMonth(seasonMonth))return fail('INVALID_MONTH',400);
 const db=env?.CHUCK_DATA_DB;
 try{
  const [ledger,bonus,policy]=await Promise.all([
   reconcileChampionshipLedger(env,{seasonMonth}),bonuses(db,seasonMonth),cap(db,seasonMonth)]);
  const unlockedWeeks=[],unresolvedChallenges=[];
  for(const r of races(seasonMonth)){
   const l=await lock(db,seasonMonth,r.weekStart);
   if(l?.action!=='LOCK')unlockedWeeks.push(r.weekStart);
   const summary=await raceSummary(db,seasonMonth,r);
   for(const x of summary.results){
    if(x.accepted&&!x.settlement||x.openDispute||x.drifted)unresolvedChallenges.push(x.id);
   }
  }
  const capValid=!bonus.length||Boolean(policy&&
   bonus.every(b=>b.bonusPoints<=policy.cap_points_per_atl));
  const ready=ledger.ok&&ledger.consistent&&Number(ledger.activeAwards)>0&&
   capValid&&!unlockedWeeks.length&&!unresolvedChallenges.length;
  return {ok:true,seasonMonth,ready,status:ready?'READY':'INCOMPLETE',
   activeAwards:ledger.ok?Number(ledger.activeAwards):null,
   productionLedgerConsistent:Boolean(ledger.ok&&ledger.consistent),
   capApproved:Boolean(policy),constructorBonusPoints:
    bonus.reduce((a,b)=>a+b.bonusPoints,0),
   bonuses:bonus,unlockedWeeks,unresolvedChallenges,
   noProductionInflation:true,noTargetInflation:true};
 }catch{return fail('RACE_CERTIFICATION_UNAVAILABLE',503)}
}
export async function readChallengeControl(env,{
 publicId,slackMemberId,seasonMonth,now=Date.now()
}={}){
 if(!validMonth(seasonMonth)||!Number.isFinite(now))return fail('INVALID_REQUEST',400);
 const db=env?.CHUCK_DATA_DB,p=await verifiedPrincipal(db,{publicId,slackMemberId});
 if(!p.ok)return p;
 try{
  const state=await seasonState(db,seasonMonth),all=await q(db,
   'SELECT * FROM championship_challenges WHERE season_month=? ORDER BY race_from,'+
   'challenge_id LIMIT 1001',[seasonMonth]);
  if(all.length>1000)throw Error('Challenge list exceeds safe limit');
  const shown=all.filter(x=>visible(p,x)),challenges=[];
  for(const c of shown){
   const [d,s,dis]=await Promise.all([
    decision(db,c.challenge_id),settlement(db,c.challenge_id),
    dispute(db,c.challenge_id)]);
   challenges.push({challengeId:c.challenge_id,weekStart:c.week_start,
    raceFrom:c.race_from,raceTo:c.race_to,challengerId:c.challenger_sdr_id,
    opponentId:c.opponent_sdr_id,challengerAtlId:c.challenger_atl_id,
    opponentAtlId:c.opponent_atl_id,tlId:c.tl_member_id,
    invitationEvidence:c.evidence_ref,decision:d?.action||'PENDING_ACCEPTANCE',
    outcome:s?.action==='SETTLE'?{winnerId:s.winner_sdr_id,
     beneficiaryAtlId:s.beneficiary_atl_id,constructorBonusPoints:Number(s.constructor_bonus_points),
     challengerQbos:Number(s.challenger_verified_qbos),
     opponentQbos:Number(s.opponent_verified_qbos),
     resultEventId:s.event_id}:null,
    correctionPending:s?.action==='REVERSE',
    dispute:dis?{state:dis.action,outcome:dis.outcome||null}:null});
  }
  const schedule=[];
  for(const r of races(seasonMonth)){
   const l=await lock(db,seasonMonth,r.weekStart);
   schedule.push({...r,lockStatus:l?.action||'UNLOCKED'});
  }
  const c=await cap(db,seasonMonth),allBonus=await bonuses(db,seasonMonth);
  let opponents=[];
  if(p.role==='SDR'&&!isAdmin(p)){
   const future=schedule.find(x=>day(now)<x.from);
   if(future&&!all.some(c=>c.week_start===future.weekStart&&
     [c.challenger_sdr_id,c.opponent_sdr_id].includes(p.memberId))){
    const mine=await roster(db,p.memberId,future.from);
    if(mine.ok){
     const occupied=await q(db,'SELECT sdr_member_id FROM championship_challenge_participants '+
      'WHERE season_month=? AND week_start=?',[seasonMonth,future.weekStart]);
     const reserved=new Set(occupied.map(x=>x.sdr_member_id));
     const candidates=await q(db,
      "SELECT member_id,name FROM org_people WHERE role='SDR' AND active=1 AND member_id<>? LIMIT 501",
      [p.memberId]);
     if(candidates.length>500)throw Error('Candidate list too large');
     for(const x of candidates){
      if(reserved.has(x.member_id))continue;
      const verified=await roster(db,x.member_id,future.from);
      if(verified.ok&&verified.tlMemberId===mine.tlMemberId&&
         verified.atlMemberId!==mine.atlMemberId)
       opponents.push({memberId:x.member_id,name:clean(x.name).slice(0,90)});
     }
    }
   }
  }
  let hof=null;
  if(state.state==='FINALIZED'){
   const h=await one(db,'SELECT snapshot_json,snapshot_sha256 FROM championship_hall_of_fame '+
    'WHERE finalization_event_id=? LIMIT 1',[state.event.event_id]);
   if(h&&h.snapshot_sha256===await hash(JSON.parse(h.snapshot_json)))
    hof=JSON.parse(h.snapshot_json);
  }
  return {ok:true,readOnly:true,schema:CHALLENGE_SCHEMA,month:seasonMonth,
   timeZone:'America/Chicago',generatedAtUtc:new Date(now).toISOString(),
   subject:{memberId:p.memberId,role:p.role,administrativeRole:p.adminRole},
   seasonState:state.state,official:state.state==='FINALIZED'&&Boolean(hof),
   races:schedule,challenges,potentialOpponents:opponents,
   cap:c?{perConstructorMonthlyPoints:Number(c.cap_points_per_atl),
    approvedAtUtc:c.approved_at_utc}:null,
   bonuses:p.role==='SDR'&&!isAdmin(p)?allBonus.filter(x=>shown.some(c=>
    c.challenger_atl_id===x.memberId||c.opponent_atl_id===x.memberId)):
    p.role==='ATL'&&!isAdmin(p)?allBonus.filter(x=>x.memberId===p.memberId):
    p.role==='TL'&&!isAdmin(p)?allBonus.filter(x=>shown.some(c=>c.tl_member_id===p.memberId)):
    allBonus,hallOfFame:hof,
   governance:{writeFlag:env?.CHUCK_CHAMPIONSHIP_CHALLENGE_WRITES_ENABLED==='true',
    raceControlFlag:env?.CHUCK_CHAMPIONSHIP_RACE_CONTROL_WRITES_ENABLED==='true',
    ownerOnly:isOwner(p),oneWeeklySlotPerSdr:true,
    constructorBonusOnly:true,noProductionOrTargetInflation:true,
    monthlyCapMustBeReviewed:true,disputesBlockFinalization:true}
  };
 }catch{return fail('RACE_CONTROL_SOURCE_UNAVAILABLE',503)}
}
