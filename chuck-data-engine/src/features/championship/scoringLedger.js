/**
 * CHUCK Championship Step 03: immutable QBO scoring and reconciliation.
 * Scoring writes are INTERNAL ONLY, gated off in production by default.
 * Never expose these methods on a public HTTP endpoint.
 * D1 batch is transactional: event + two production entries commit together.
 */
import {classifyChampionshipQbo,POINTS_PER_QUALIFIED_QBO} from './scoringSource.js';
import {canAccessChampionship} from './identityAccess.js';

const clean=x=>String(x??'').trim();
const deny=(status,reason)=>({ok:false,status,reason});
const boolEnv=(env,name)=>env?.[name]==='true';
const signedId=/^[UW][A-Z0-9]{8,16}$/;
async function rows(db,sql,params=[]){
 if(!db?.prepare)throw Error('D1 unavailable');
 const r=await db.prepare(sql).bind(...params).all();
 if(r?.success===false)throw Error('D1 query failed');
 return r.results||[];
}
const first=async(db,sql,params=[])=>(await rows(db,sql,params))[0]||null;
async function sha256(data){
 const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data)));
 return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
const baseColumns=[
 'event_id','action','reverses_event_id',
 'source_namespace','source_response_id','canonical_namespace','canonical_response_id','qbo_kind',
 'achievement_date','season_month','week_start',
 'sdr_member_id','atl_member_id','tl_member_id','membership_event_id','verification_event_id',
 'approval_evidence_ref','source_fingerprint','rules_version','evidence_ref',
 'actor_member_id','reason','created_at_utc'
];
function scoringStatement(db,values){
 return db.prepare('INSERT INTO championship_scoring_events ('+baseColumns.join(',')+') VALUES ('+
  baseColumns.map(()=>'?').join(',')+')').bind(...baseColumns.map(name=>values[name]??null));
}
function entryStatement(db,scoring,kind,points){
 const isDriver=kind==='DRIVER_PRODUCTION';
 const memberId=isDriver?scoring.sdr_member_id:scoring.atl_member_id;
 return db.prepare('INSERT INTO championship_point_entries '+
  '(entry_id,scoring_event_id,bucket,member_id,points,achievement_date,season_month,week_start,created_at_utc) '+
  'VALUES(?,?,?,?,?,?,?,?,?)').bind(scoring.event_id+(isDriver?'/D':'/C'),
   scoring.event_id,kind,memberId,points,scoring.achievement_date,scoring.season_month,
   scoring.week_start,scoring.created_at_utc);
}
async function commitTriplet(db,event,points){
 if(!db?.batch)throw Error('D1 transactional batch unavailable');
 await db.batch([
  scoringStatement(db,event),
  entryStatement(db,event,'DRIVER_PRODUCTION',points),
  entryStatement(db,event,'CONSTRUCTOR_PRODUCTION',points)
 ]);
}
function canonicalArgs(candidate){
 return [candidate.canonicalNamespace,candidate.canonicalResponseId,candidate.qboKind];
}
async function activeAwards(db,canonical){
 return rows(db,
  'SELECT a.* FROM championship_scoring_events a WHERE a.action=\'AWARD\' '+
  'AND a.canonical_namespace=? AND a.canonical_response_id=? AND a.qbo_kind=? '+
  'AND NOT EXISTS (SELECT 1 FROM championship_scoring_events r '+
  'WHERE r.action=\'REVERSE\' AND r.reverses_event_id=a.event_id) LIMIT 2',canonical);
}
async function allVersion(db,c){
 return first(db,'SELECT event_id,action,source_fingerprint FROM championship_scoring_events '+
  'WHERE action=\'AWARD\' AND canonical_namespace=? AND canonical_response_id=? '+
  'AND qbo_kind=? AND source_fingerprint=? LIMIT 1',
  [...canonicalArgs(c),c.sourceFingerprint]);
}
const millis=x=>Number.isFinite(x)?x:Date.now();

/**
 * Process one unique canonical QBO. No awards unless the source classifier
 * passes ALL gates and the explicit Worker flag is enabled.
 * Retries either return ALREADY_AWARDED, require reversal, or produce one
 * atomic +10 Driver and +10 Constructor event.
 */
export async function awardVerifiedChampionshipQbo(env,responseId,{now=Date.now()}={}){
 if(!boolEnv(env,'CHUCK_CHAMPIONSHIP_SCORING_WRITES_ENABLED'))
  return deny('DISABLED','CHAMPIONSHIP_WRITES_DISABLED');
 const time=millis(now);
 const candidate=await classifyChampionshipQbo(env,responseId,{now:time});
 if(!candidate.ok)return candidate;
 const db=env.CHUCK_DATA_DB;
 try{
  const canonical=canonicalArgs(candidate);
  const active=await activeAwards(db,canonical);
  if(active.length>1)return deny('RECONCILIATION_REQUIRED','MULTIPLE_ACTIVE_AWARDS');
  if(active.length===1)return active[0].source_fingerprint===candidate.sourceFingerprint?
    {ok:true,status:'ALREADY_AWARDED',applied:false,eventId:active[0].event_id}:
    deny('CORRECTION_REQUIRED','EXISTING_AWARD_MUST_BE_REVERSED');
  const prior=await allVersion(db,candidate);
  if(prior)return deny('CORRECTION_REQUIRED','PREVIOUSLY_REVERSED_VERSION');
  const eventId='AWARD-'+await sha256([
   ...canonical,candidate.sourceFingerprint,candidate.rulesVersion
  ]);
  const event={
   event_id:eventId,action:'AWARD',reverses_event_id:null,
   source_namespace:candidate.sourceNamespace,source_response_id:candidate.sourceResponseId,
   canonical_namespace:candidate.canonicalNamespace,canonical_response_id:candidate.canonicalResponseId,
   qbo_kind:candidate.qboKind,achievement_date:candidate.achievementDate,
   season_month:candidate.seasonMonth,week_start:candidate.weekStart,
   sdr_member_id:candidate.sdrMemberId,atl_member_id:candidate.atlMemberId,
   tl_member_id:candidate.tlMemberId,membership_event_id:candidate.membershipEventId,
   verification_event_id:candidate.verificationEventId,
   approval_evidence_ref:candidate.approvalEvidenceRef,
   source_fingerprint:candidate.sourceFingerprint,rules_version:candidate.rulesVersion,
   evidence_ref:candidate.evidenceRef,actor_member_id:'CHUCK_SCORING_SERVICE',
   reason:'Deterministic verified QBO award under '+candidate.rulesVersion,
   created_at_utc:new Date(time).toISOString()
  };
  await commitTriplet(db,event,POINTS_PER_QUALIFIED_QBO);
  return {ok:true,status:'AWARDED',applied:true,eventId,
   driverPoints:POINTS_PER_QUALIFIED_QBO,constructorPoints:POINTS_PER_QUALIFIED_QBO};
 }catch{
  // Retrying after a race is safe. The SQL trigger and unique keys remain
  // the final authority if two Workers score at the same instant.
  try{
   const active=await activeAwards(db,canonicalArgs(candidate));
   if(active.length===1 && active[0].source_fingerprint===candidate.sourceFingerprint)
    return {ok:true,status:'ALREADY_AWARDED',applied:false,eventId:active[0].event_id};
  }catch{}
  return deny('RECONCILIATION_REQUIRED','SCORING_TRANSACTION_NOT_CONFIRMED');
 }
}

/**
 * Reversal must be initiated through server-verified, audited Super Admin
 * context. A no-show alone is NOT an invalidation. Caller must supply an
 * independently evidenced reason; this function never fabricates one.
 */
export async function reverseChampionshipAward(env,{
 awardEventId,reason,evidenceRef,principal,now=Date.now()
}={}){
 if(!boolEnv(env,'CHUCK_CHAMPIONSHIP_SCORING_WRITES_ENABLED'))
  return deny('DISABLED','CHAMPIONSHIP_WRITES_DISABLED');
 if(!canAccessChampionship(principal,'championship.points.reverse'))
  return deny('FORBIDDEN','VERIFIED_SUPER_ADMIN_REQUIRED');
 if(!signedId.test(clean(principal.memberId))||
    typeof awardEventId!=='string'||!/^AWARD-[0-9a-f]{64}$/.test(awardEventId)||
    typeof reason!=='string'||reason.trim()!==reason||reason.length<12||
    reason.length>500||typeof evidenceRef!=='string'||evidenceRef.trim()!==evidenceRef||
    evidenceRef.length<8||evidenceRef.length>256||
    /[\u0000-\u001f<>]/.test(reason+evidenceRef)||!Number.isFinite(now))
  return deny('INVALID','INVALID_REVERSAL_EVIDENCE');
 const db=env.CHUCK_DATA_DB;
 try{
  const original=await first(db,
   'SELECT * FROM championship_scoring_events WHERE event_id=? AND action=\'AWARD\' LIMIT 1',
   [awardEventId]);
  if(!original)return deny('NOT_FOUND','AWARD_EVENT_MISSING');
  const previous=await first(db,
   'SELECT event_id FROM championship_scoring_events WHERE action=\'REVERSE\' AND reverses_event_id=? LIMIT 1',
   [awardEventId]);
  if(previous)return {ok:true,status:'ALREADY_REVERSED',applied:false,eventId:previous.event_id};
  const reverseId='REVERSE-'+await sha256(['REVERSE',awardEventId]);
  const event={...original,event_id:reverseId,action:'REVERSE',reverses_event_id:awardEventId,
   evidence_ref:evidenceRef,actor_member_id:principal.memberId,reason,
   created_at_utc:new Date(now).toISOString()};
  await commitTriplet(db,event,-POINTS_PER_QUALIFIED_QBO);
  return {ok:true,status:'REVERSED',applied:true,eventId:reverseId,
   driverPoints:-POINTS_PER_QUALIFIED_QBO,
   constructorPoints:-POINTS_PER_QUALIFIED_QBO};
 }catch{
  try{
   const existing=await first(db,
    'SELECT event_id FROM championship_scoring_events WHERE action=\'REVERSE\' AND reverses_event_id=?',
    [awardEventId]);
   if(existing)return {ok:true,status:'ALREADY_REVERSED',applied:false,eventId:existing.event_id};
  }catch{}
  return deny('RECONCILIATION_REQUIRED','REVERSAL_TRANSACTION_NOT_CONFIRMED');
 }
}
/**
 * Reconciliation returns only aggregate counters. All scores recompute from
 * immutable events and point rows. Exposes no named prospect/client data.
 */
export async function reconcileChampionshipLedger(env,{seasonMonth=null}={}){
 const db=env?.CHUCK_DATA_DB;
 if(seasonMonth!==null&&
   (typeof seasonMonth!=='string'||!/^\d{4}-\d{2}$/.test(seasonMonth)))
  return deny('INVALID','INVALID_SEASON');
 const where=seasonMonth===null?'':' WHERE season_month=?';
 const bind=seasonMonth===null?[]:[seasonMonth];
 try{
  const events=await first(db,
   'SELECT COUNT(*) scoringEvents,'+
   "SUM(CASE WHEN action='AWARD' THEN 1 ELSE 0 END) awards,"+
   "SUM(CASE WHEN action='REVERSE' THEN 1 ELSE 0 END) reversals"+
   ' FROM championship_scoring_events'+where,bind);
  const points=await rows(db,
   'SELECT bucket,COUNT(*) rows,SUM(points) points FROM championship_point_entries'+
   where+' GROUP BY bucket',bind);
  const totals=Object.fromEntries(points.map(x=>[x.bucket,
   {entries:Number(x.rows||0),points:Number(x.points||0)}]));
  const pDriver=totals.DRIVER_PRODUCTION||{entries:0,points:0};
  const pTeam=totals.CONSTRUCTOR_PRODUCTION||{entries:0,points:0};
  const issue=await first(db,
   'SELECT COUNT(*) invalid FROM ('+
   'SELECT s.event_id,COUNT(p.entry_id) n,'+
   "SUM(CASE WHEN p.bucket='DRIVER_PRODUCTION' THEN 1 ELSE 0 END) driverN,"+
   "SUM(CASE WHEN p.bucket='CONSTRUCTOR_PRODUCTION' THEN 1 ELSE 0 END) teamN "+
   'FROM championship_scoring_events s LEFT JOIN championship_point_entries p '+
   'ON p.scoring_event_id=s.event_id'+
   (seasonMonth===null?'':' WHERE s.season_month=?')+
   ' GROUP BY s.event_id HAVING n<>2 OR driverN<>1 OR teamN<>1)',
   bind);
  const orphan=await first(db,
   'SELECT COUNT(*) n FROM championship_point_entries p '+
   'LEFT JOIN championship_scoring_events s ON p.scoring_event_id=s.event_id '+
   'WHERE s.event_id IS NULL'+(seasonMonth===null?'':' AND p.season_month=?'),bind);
  const duplicates=await first(db,
   'SELECT COUNT(*) n FROM ('+
   'SELECT a.canonical_namespace,a.canonical_response_id,a.qbo_kind,COUNT(*) active '+
   "FROM championship_scoring_events a WHERE a.action='AWARD' "+
   (seasonMonth===null?'':'AND a.season_month=? ')+
   'AND NOT EXISTS(SELECT 1 FROM championship_scoring_events r '+
   "WHERE r.action='REVERSE' AND r.reverses_event_id=a.event_id) "+
   'GROUP BY a.canonical_namespace,a.canonical_response_id,a.qbo_kind HAVING active>1)',bind);
  const count=Number(events?.scoringEvents||0),
   awards=Number(events?.awards||0),reversals=Number(events?.reversals||0),
   expected=POINTS_PER_QUALIFIED_QBO*(awards-reversals);
  const consistent=Number(issue?.invalid||0)===0 && Number(orphan?.n||0)===0 &&
   Number(duplicates?.n||0)===0 && pDriver.entries===count&&pTeam.entries===count &&
   pDriver.points===expected&&pTeam.points===expected;
  return {ok:true,seasonMonth,consistent,
   scoringEvents:count,awards,reversals,activeAwards:awards-reversals,
   driver:pDriver,constructor:pTeam,
   missingOrMalformedPairs:Number(issue?.invalid||0),orphanEntries:Number(orphan?.n||0),
   multipleActiveCanonical:Number(duplicates?.n||0),
   rule:'CHAMPIONSHIP-QBO-1.0',challengeBonusExcluded:true};
 }catch{return deny('UNAVAILABLE','LEDGER_RECONCILIATION_UNAVAILABLE')}
}
export async function championshipProductionTotals(env,{seasonMonth,bucket}={}){
 if(typeof seasonMonth!=='string'||!/^\d{4}-\d{2}$/.test(seasonMonth)||
    !['DRIVER_PRODUCTION','CONSTRUCTOR_PRODUCTION'].includes(bucket))
  return deny('INVALID','INVALID_PERIOD_OR_BUCKET');
 try{
  const results=await rows(env.CHUCK_DATA_DB,
   'SELECT member_id,SUM(points) AS points,COUNT(*) AS ledgerEntries '+
   'FROM championship_point_entries WHERE season_month=? AND bucket=? '+
   'GROUP BY member_id ORDER BY points DESC,member_id LIMIT 500',[seasonMonth,bucket]);
  return {ok:true,seasonMonth,bucket,source:'IMMUTABLE_LEDGER',totals:results};
 }catch{return deny('UNAVAILABLE','LEDGER_TOTALS_UNAVAILABLE')}
}
