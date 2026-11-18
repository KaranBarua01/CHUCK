/**
 * CHUCK Step 08 — evidence-gated Client 360, opportunity intelligence.
 * Server-only. All account permissions derive from CURRENT verified
 * account_team_mapping and org_people; historic QBOs come ONLY from
 * active immutable Championship awards, never raw QFR count guesses.
 * No alias, opportunity progression or inactivity threshold is inferred.
 */
import {resolveChampionshipPrincipal,canAccessChampionship} from './identityAccess.js';
import {championshipMonthBounds,championshipChicagoDate} from './raceBoard.js';

export const CLIENT360_SCHEMA='CHUCK_CLIENT360/v1';
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const ACTORS=new Set(['COE','COE_ATL','COE_TL','APM','PM']);
const error=(reason,status=503)=>({ok:false,status,reason});
const clean=x=>String(x??'').trim().replace(/[\u0000-\u001f<>]/g,'').slice(0,160);
const norm=x=>clean(x).toLowerCase().replace(/\s+/g,' ');
const valid=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const daysBetween=(a,b)=>Math.floor((Date.parse(b+'T00:00:00Z')-
 Date.parse(a+'T00:00:00Z'))/86400000);
const datePlus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+86400000*n)
 .toISOString().slice(0,10);
async function query(db,sql,args=[]){
 const res=await db.prepare(sql).bind(...args).all();
 if(res?.success===false)throw Error('D1 result unavailable');
 return res?.results||[];
}
const first=async(db,sql,args=[])=>(await query(db,sql,args))[0]||null;
const isAdmin=p=>['ADMIN','SUPER_ADMIN'].includes(p.adminRole);

/** Inherit access only through recorded CURRENT managers in the same
 * operational department. A role title alone never grants all clients.
 */
function verifiedOwners(principal,account,people){
 const fields=principal.team==='COE'?['coe_member_id']:
  principal.team==='APM'?['apm_member_id','pm_member_id']:[];
 const owners=fields.map(f=>account[f]).filter(x=>MEMBER.test(String(x||'')));
 const allowed=new Set(owners);
 for(const ownerId of owners){
  let direct=people.get(ownerId);
  if(!direct||direct.active!==1||direct.team!==principal.team)continue;
  if(['COE_ATL','COE_TL','PM'].includes(principal.role)&&
      direct.manager_member_id===principal.memberId)
   allowed.add(principal.memberId);
  if(principal.role==='COE_TL'&&MEMBER.test(direct.manager_member_id||'')){
   const mid=people.get(direct.manager_member_id);
   if(mid?.active===1&&mid.team==='COE'&&
       mid.role==='COE_ATL'&&mid.manager_member_id===principal.memberId)
    allowed.add(principal.memberId);
  }
 }
 return [...allowed];
}
export async function authorizedClient360Accounts(db,principal){
 const [accountRows,personRows]=await Promise.all([
  query(db,'SELECT account,coe_member_id,apm_member_id,pm_member_id,'+
   'atl_member_id,active FROM account_team_mapping WHERE active=1 ORDER BY account LIMIT 501'),
  query(db,'SELECT member_id,role,team,manager_member_id,active FROM org_people WHERE active=1 LIMIT 501')
 ]);
 if(accountRows.length>500||personRows.length>500)
  throw Error('Unbounded authorized mapping population');
 const people=new Map(personRows.map(x=>[x.member_id,x]));
 const keys=new Set();
 const result=[];
 for(const a of accountRows){
  const name=clean(a.account),key=norm(name);
  if(!name||key.length<2||keys.has(key))
   throw Error('Conflicting canonical account definitions');
  keys.add(key);
  const ids=verifiedOwners(principal,a,people);
  if(!canAccessChampionship(principal,'championship.client.read',
    {authorizedMemberIds:ids}))continue;
  result.push({name,key,ownerLine:principal.team==='COE'?'COE':
    principal.team==='APM'?'APM':'AUTHORIZED_ADMIN'});
 }
 return result;
}
function latestAlias(rows,raw,date){
 const candidates=rows.filter(x=>x.alias_norm===raw&&x.effective_on<=date);
 if(!candidates.length)return null;
 candidates.sort((a,b)=>b.effective_on.localeCompare(a.effective_on));
 if(candidates.length>1&&candidates[0].effective_on===candidates[1].effective_on)
  return {conflict:true};
 return candidates[0].action==='VERIFY'?{canonical:norm(candidates[0].canonical_account)}:
  {revoked:true};
}
function resolvedAccount(record,canonical,aliases,day){
 const key=norm(record);
 if(!key)return {status:'UNMATCHED'};
 const direct=canonical.get(key);
 const alias=latestAlias(aliases,key,day);
 if(alias?.conflict)return {status:'CONFLICT'};
 if(direct&&alias?.canonical&&direct.key!==alias.canonical)
  return {status:'CONFLICT'};
 if(direct)return {status:'EXACT',key:direct.key};
 if(alias?.canonical&&canonical.has(alias.canonical))
  return {status:'EVIDENCE_ALIAS',key:alias.canonical};
 return {status:'UNMATCHED'};
}
function makeDays(month){
 const b=championshipMonthBounds(month),out=[];
 for(let d=b.start;d<=b.end;d=datePlus(d,1))
  out.push({day:d,verifiedQbos:0,cumulativeVerifiedQbos:0});
 return out;
}
function monthlyMomentum(days,throughDate){
 const earlier=datePlus(throughDate,-13);
 if(!days.length||earlier<days[0].day)
  return {status:'INSUFFICIENT_OBSERVATION',last7:null,previous7:null,delta:null};
 const last=days.filter(d=>d.day>datePlus(throughDate,-7)&&d.day<=throughDate)
  .reduce((a,d)=>a+d.verifiedQbos,0);
 const prev=days.filter(d=>d.day>=earlier&&d.day<=datePlus(throughDate,-7))
  .reduce((a,d)=>a+d.verifiedQbos,0);
 return {status:'OBSERVED_CALENDAR_DAYS',last7:last,previous7:prev,delta:last-prev};
}
function asNumber(x){const n=Number(x);if(!valid(n))throw Error('Invalid counts');return n;}
const emptyMix=()=>({Meeting:0,NDA:0,RFQ:0});
function activeAliasRecords(candidates){
 return candidates.map(x=>({
  alias_norm:norm(x.alias_norm),canonical_account:clean(x.canonical_account),
  action:x.action,effective_on:String(x.effective_on)
 }));
}
async function opportunityProgress(db,account,asOf,allCanon,aliases){
 const data=await query(db,
  'SELECT l.opportunity_key,l.scoring_event_id,l.action,l.effective_on,'+
  's.qbo_kind,s.achievement_date,s.action AS source_action,'+
  's.canonical_namespace,s.canonical_response_id,'+
  'q.account AS source_account,q.qbo AS source_kind,'+
  'q.achievement_date AS source_day,p.points AS driver_points '+
  'FROM championship_client_opportunity_events l '+
  'JOIN championship_scoring_events s ON s.event_id=l.scoring_event_id '+
  'LEFT JOIN qbo_records q ON q.id=s.canonical_response_id '+
  "LEFT JOIN championship_point_entries p ON p.scoring_event_id=s.event_id AND p.bucket='DRIVER_PRODUCTION' "+
  'WHERE l.canonical_account=? AND l.effective_on<=? AND s.achievement_date<=? '+
  'AND NOT EXISTS(SELECT 1 FROM championship_scoring_events rev '+
  "WHERE rev.action='REVERSE' AND rev.reverses_event_id=s.event_id) "+
  'ORDER BY l.opportunity_key,l.effective_on DESC LIMIT 2001',
  [account,asOf,asOf]);
 if(data.length>2000)throw Error('Opportunity evidence exceeds limit');
 const tips=new Map();
 for(const row of data){
  const key=row.opportunity_key+'|'+row.scoring_event_id;
  if(!tips.has(key))tips.set(key,row);
 }
 const groups=new Map();
 for(const row of tips.values()){
  if(row.action!=='LINK'||row.source_action!=='AWARD'||
     !['QFR','CHUCK_SLACK'].includes(row.canonical_namespace)||
     row.qbo_kind!==row.source_kind||
     row.achievement_date!==row.source_day||
     Number(row.driver_points)!==10||
     !['Meeting','NDA','RFQ'].includes(row.qbo_kind))continue;
  const source=resolvedAccount(row.source_account,allCanon,aliases,row.achievement_date);
  if(source.key!==norm(account))continue;
  if(!groups.has(row.opportunity_key))groups.set(row.opportunity_key,[]);
  groups.get(row.opportunity_key).push({
   kind:row.qbo_kind,day:row.achievement_date,eventId:row.scoring_event_id
  });
 }
 let meetingToNda=0,ndaToRfq=0,complete=0;
 const ordered=[];
 for(const events of groups.values()){
  events.sort((a,b)=>a.day.localeCompare(b.day));
  const meeting=events.find(x=>x.kind==='Meeting');
  const nda=events.find(x=>x.kind==='NDA'&&meeting&&x.day>=meeting.day);
  const rfq=events.find(x=>x.kind==='RFQ'&&nda&&x.day>=nda.day);
  if(nda)meetingToNda++;
  if(rfq)ndaToRfq++;
  if(meeting&&nda&&rfq)complete++;
  ordered.push({verifiedStageCount:events.length,
   stages:[...new Set(events.map(x=>x.kind))],
   earliestEvidenceDate:events[0]?.day||null});
 }
 return {status:groups.size?'EVIDENCE_LINKED':'NO_VERIFIED_LINKAGE',
  verifiedLinkedOpportunities:groups.size,
  meetingToNda,ndaToRfq,completeMeetingNdaRfq:complete,
  conversionRate:null,unlinkedProgressionInferred:false,
  examples:ordered.slice(0,12).map((x,i)=>({label:'Opportunity '+(i+1),...x}))};
}
/** An inactivity clock requires an actual signed achievement from any month.
 * No date is derived from unscored QFR rows, and no default rule is applied.
 */
async function historicalLastVerified(db,account,asOf,allCanon,aliases){
 const list=await query(db,
  'SELECT s.achievement_date,q.account,q.qbo AS source_kind,'+
  'q.achievement_date AS source_day,s.qbo_kind,p.points AS driver_points '+
  'FROM championship_scoring_events s JOIN qbo_records q '+
  'ON q.id=s.canonical_response_id '+
  "JOIN championship_point_entries p ON p.scoring_event_id=s.event_id AND p.bucket='DRIVER_PRODUCTION' "+
  "WHERE s.action='AWARD' AND s.achievement_date<=? "+
  'AND NOT EXISTS(SELECT 1 FROM championship_scoring_events r '+
  "WHERE r.action='REVERSE' AND r.reverses_event_id=s.event_id) "+
  'ORDER BY s.achievement_date DESC LIMIT 5001',[asOf]);
 if(list.length>5000)throw Error('Historical inactivity baseline too large');
 for(const r of list){
  if(Number(r.driver_points)!==10||r.qbo_kind!==r.source_kind||
     r.achievement_date!==r.source_day)continue;
  const a=resolvedAccount(r.account,allCanon,aliases,r.achievement_date);
  if(a.key===norm(account))return r.achievement_date;
 }
 return null;
}
async function inactivity(db,account,asOf,lastVerified){
 const list=await query(db,
  'SELECT canonical_account,action,threshold_days,effective_on '+
  'FROM championship_client_threshold_events '+
  "WHERE metric='INACTIVITY_CALENDAR_DAYS' AND canonical_account IN (?,?) "+
  'AND effective_on<=? ORDER BY effective_on DESC LIMIT 201',
  [account,'__GLOBAL__',asOf]);
 if(list.length>200)throw Error('Threshold governance exceeds limit');
 const tipFor=name=>list.find(x=>x.canonical_account===name);
 const approved=tipFor(account)||tipFor('__GLOBAL__');
 if(!approved||approved.action!=='APPROVE')
  return {status:'THRESHOLD_NOT_APPROVED',thresholdDays:null,
   daysSinceVerifiedQbo:null,alert:false};
 const threshold=Number(approved.threshold_days);
 if(!Number.isInteger(threshold)||threshold<7||threshold>120)
  throw Error('Invalid approved threshold');
 if(!lastVerified)return {status:'NO_VERIFIED_ACTIVITY_BASELINE',
  thresholdDays:threshold,daysSinceVerifiedQbo:null,alert:false};
 const gap=Math.max(0,daysBetween(lastVerified,asOf));
 return {status:gap>=threshold?'APPROVED_INACTIVITY_TRIGGERED':'WITHIN_APPROVED_THRESHOLD',
  thresholdDays:threshold,daysSinceVerifiedQbo:gap,alert:gap>=threshold};
}
function repeatReview(events){
 const groups=new Map();
 for(const row of events){
  for(const [kind,value] of [
   ['COMPANY_EXACT',norm(row.company_name)],
   ['PROSPECT_EMAIL_EXACT',norm(row.prospect_email)]
  ]){
   if(!value)continue;
   const key=kind+'|'+value;
   if(!groups.has(key))groups.set(key,{kind,
    label:kind==='COMPANY_EXACT'?clean(row.company_name):null,ids:new Set()});
   groups.get(key).ids.add(row.event_id);
  }
 }
 return [...groups.values()].filter(x=>x.ids.size>=2)
  .sort((a,b)=>b.ids.size-a.ids.size).slice(0,20)
  .map((g,i)=>({kind:g.kind,label:g.kind==='COMPANY_EXACT'?g.label:
    'Prospect group '+(i+1),recordCount:g.ids.size,
   classification:'REVIEW_REQUIRED_NOT_AUTOMATIC_DUPLICATE_OR_REPEAT_PITCH'}));
}
export async function readClient360(env,{
 publicId,slackMemberId,seasonMonth,account=null,now=Date.now()
}={}){
 if(typeof publicId!=='string'||!/^[A-Za-z0-9_-]{4,128}$/.test(publicId)||
    !MEMBER.test(String(slackMemberId||''))||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(seasonMonth||''))||
    seasonMonth<'2026-11'||seasonMonth>'2100-12'||
    (account!==null&&(typeof account!=='string'||account.length>160||!clean(account))))
  return error('INVALID_REQUEST',400);
 const db=env?.CHUCK_DATA_DB;
 const principal=await resolveChampionshipPrincipal(db,{publicId,slackMemberId});
 if(!principal.ok)return error('VERIFIED_IDENTITY_REQUIRED',403);
 if(!ACTORS.has(principal.role)&&!isAdmin(principal))
  return error('CLIENT_ROLE_FORBIDDEN',403);
 try{
  const authorized=await authorizedClient360Accounts(db,principal);
  const canon=new Map(authorized.map(a=>[a.key,a]));
  const selected=account===null?null:canon.get(norm(account));
  if(account!==null&&(!selected||selected.name!==clean(account)))
   return error('CLIENT_SCOPE_FORBIDDEN',403);
  const bounds=championshipMonthBounds(seasonMonth);
  const today=championshipChicagoDate(now);
  const asOf=today<bounds.start?null:today>bounds.end?bounds.end:today;
  const [aliasRows,scored,rawSource,refresh]=await Promise.all([
   query(db,'SELECT alias_norm,canonical_account,action,effective_on '+
    'FROM championship_client_alias_events WHERE effective_on<? LIMIT 5001',
    [bounds.endExclusive]),
   query(db,
    'SELECT s.event_id,s.canonical_namespace,s.canonical_response_id,'+
    's.achievement_date,s.qbo_kind,s.sdr_member_id,p.points AS driver_points,'+
    'q.account,q.qbo AS source_kind,q.achievement_date AS source_day,'+
    'q.company_name,q.prospect_name,q.prospect_email,q.canonical_status '+
    'FROM championship_scoring_events s LEFT JOIN qbo_records q '+
    'ON q.id=s.canonical_response_id '+
    "LEFT JOIN championship_point_entries p ON p.scoring_event_id=s.event_id AND p.bucket='DRIVER_PRODUCTION' "+
    "WHERE s.action='AWARD' AND s.season_month=? "+
    'AND NOT EXISTS(SELECT 1 FROM championship_scoring_events r '+
    "WHERE r.action='REVERSE' AND r.reverses_event_id=s.event_id) "+
    'ORDER BY s.achievement_date DESC LIMIT 5001',[seasonMonth]),
   query(db,'SELECT account,achievement_date,COUNT(*) n FROM qbo_records '+
    'WHERE month_key=? GROUP BY account,achievement_date LIMIT 3001',[seasonMonth]),
   first(db,'SELECT status,completed_at FROM qfr_refresh_runs '+
    'ORDER BY started_at DESC LIMIT 1')
  ]);
  if(aliasRows.length>5000||scored.length>5000||rawSource.length>3000)
   throw Error('Bounded read capacity exceeded');
  // Read only current mapped accounts; an alias may affect the source
  // attribution only after a separately reviewed event is recorded.
  const allMappings=await query(db,
   'SELECT account FROM account_team_mapping WHERE active=1 LIMIT 501');
  if(allMappings.length>500)throw Error('Too many source client mappings');
  const allCanon=new Map(allMappings.map(x=>[norm(x.account),{
   key:norm(x.account),name:clean(x.account)}]));
  if(allCanon.size!==allMappings.length)
   throw Error('Canonical account alias collision');
  const aliases=activeAliasRecords(aliasRows);
  const byAccount=new Map(authorized.map(a=>[a.key,{...a,mix:emptyMix(),
   days:makeDays(seasonMonth),events:[],rawSourceRows:0,
   lastVerifiedDate:null}]));
  let ambiguousAwards=0,unmatchedSourceRows=0,scopeExcludedAwards=0;
  for(const row of rawSource){
   const n=asNumber(row.n);
   const r=row.achievement_date?resolvedAccount(row.account,allCanon,aliases,row.achievement_date):{status:'UNMATCHED'};
   if(r.key&&byAccount.has(r.key))byAccount.get(r.key).rawSourceRows+=n;
   else if(isAdmin(principal)&&r.status==='UNMATCHED')unmatchedSourceRows+=n;
  }
  for(const row of scored){
   if(Number(row.driver_points)!==10)throw Error('Signed driver ledger integrity failure');
   if(row.canonical_namespace!=='QFR'&&row.canonical_namespace!=='CHUCK_SLACK'){
    ambiguousAwards++;continue;
   }
   if(!row.account||!row.source_day||row.source_day!==row.achievement_date||
      row.source_kind!==row.qbo_kind||!MEMBER.test(row.sdr_member_id)){
    ambiguousAwards++;continue;
   }
   const res=resolvedAccount(row.account,allCanon,aliases,row.achievement_date);
   if(!res.key){ambiguousAwards++;continue}
   if(!byAccount.has(res.key)){scopeExcludedAwards++;continue}
   const m=byAccount.get(res.key);
   if(!(row.qbo_kind in m.mix)){ambiguousAwards++;continue}
   m.mix[row.qbo_kind]++;
   const point=m.days.find(d=>d.day===row.achievement_date);
   if(!point){ambiguousAwards++;m.mix[row.qbo_kind]--;continue}
   point.verifiedQbos++;
   m.events.push({...row,accountName:m.name});
   if(!m.lastVerifiedDate||m.lastVerifiedDate<row.achievement_date)
    m.lastVerifiedDate=row.achievement_date;
  }
  let grand=emptyMix();
  const accounts=[...byAccount.values()].map(x=>{
   const total=Object.values(x.mix).reduce((a,b)=>a+b,0);
   grand.Meeting+=x.mix.Meeting;grand.NDA+=x.mix.NDA;grand.RFQ+=x.mix.RFQ;
   return {account:x.name,verifiedQbos:total,mix:x.mix,
    rawSourceRows:x.rawSourceRows,
    sourceCoverage:'RAW_SOURCE_ROWS_NOT_EQUIVALENT_TO_VERIFIED_AWARDS',
    lastVerifiedDate:x.lastVerifiedDate,
    ownerLine:x.ownerLine};
  });
  const chosen=selected?byAccount.get(selected.key):null;
  const active=selected?[chosen]:[...byAccount.values()];
  const totalMix=selected?chosen.mix:grand;
  const total=Object.values(totalMix).reduce((a,b)=>a+b,0);
  const series=makeDays(seasonMonth);
  const contributors=new Map(),verifiedEvents=[];
  for(const a of active)for(const row of a.events){
   const d=series.find(x=>x.day===row.achievement_date);
   if(d)d.verifiedQbos++;
   contributors.set(row.sdr_member_id,(contributors.get(row.sdr_member_id)||0)+1);
   verifiedEvents.push(row);
  }
  let cumulative=0;for(const d of series){
   cumulative+=d.verifiedQbos;d.cumulativeVerifiedQbos=cumulative;
  }
  if(cumulative!==total)throw Error('Account/ledger totals do not reconcile');
  const contributorIds=[...contributors.keys()];
  if(contributorIds.length>200)throw Error('Contributor scope exceeds limit');
  const named=contributorIds.length?await query(db,
   'SELECT member_id,name FROM org_people WHERE member_id IN ('+
   contributorIds.map(()=>'?').join(',')+')',contributorIds):[];
  const names=new Map(named.map(p=>[p.member_id,clean(p.name).slice(0,100)]));
  const contributorList=[...contributors].map(([memberId,verifiedQbos])=>({
   memberId,name:names.get(memberId)||'Verified SDR',
   verifiedQbos})).sort((a,b)=>b.verifiedQbos-a.verifiedQbos).slice(0,50);
  let sourceStatus='NO_VERIFIED_LEDGER_AWARDS';
  if(total>0)sourceStatus='VERIFIED_ACCOUNT_LINKS';
  const lastSync=refresh?.completed_at||null;
  const age=lastSync?now-Date.parse(lastSync):NaN;
  const freshness=String(refresh?.status).toLowerCase()==='success'&&
   Number.isFinite(age)&&age>=0&&age<=86400000?'FRESH':'STALE_OR_UNKNOWN';
  let progress=null,threshold=null,repeat=[],meetingView=[];
  if(selected){
   const currentEvents=chosen.events;
   progress=await opportunityProgress(db,selected.name,asOf||bounds.end,allCanon,aliases);
   // Do not diagnose inactivity if there is no certified source baseline.
   const lastEvidence=asOf?await historicalLastVerified(db,selected.name,asOf,allCanon,aliases):null;
   threshold=await inactivity(db,selected.name,asOf||bounds.start,lastEvidence);
   threshold.lastVerifiedDate=lastEvidence;
   repeat=repeatReview(currentEvents);
   meetingView=currentEvents
    .filter(x=>x.qbo_kind==='Meeting')
    .sort((a,b)=>b.achievement_date.localeCompare(a.achievement_date))
    .slice(0,25).map(x=>({
     achievementDate:x.achievement_date,kind:'Meeting',
     company:clean(x.company_name).slice(0,100),
     prospect:clean(x.prospect_name).slice(0,100),
     source:'VERIFIED_QBO_LEDGER',status:'APPROVED_QBO_NOT_ATTENDANCE_PROOF'
    }));
  }
  const issues=[];
  if(isAdmin(principal)&&ambiguousAwards)issues.push({code:'REVIEW_MISMATCHED_VERIFIED_SOURCE_LINKS',
   status:'EVIDENCE_RECONCILIATION_REQUIRED'});
  if(isAdmin(principal)&&unmatchedSourceRows)
   issues.push({code:'REVIEW_UNMATCHED_ACCOUNT_ALIASES',
    status:'REQUIRES_MANUAL_ALIAS_VERIFICATION'});
  if(freshness!=='FRESH')issues.push({code:'QFR_SOURCE_STALENESS',
   status:'REVIEW_REFRESH_BEFORE_FORECAST'});
  if(threshold?.alert)issues.push({code:'APPROVED_CLIENT_INACTIVITY',
   status:'INVESTIGATE_NOT_AN_EMPLOYEE_JUDGMENT'});
  return {
   ok:true,schema:CLIENT360_SCHEMA,readOnly:true,month:seasonMonth,
   generatedAtUtc:new Date(now).toISOString(),timeZone:'America/Chicago',
   subject:{memberId:principal.memberId,role:principal.role,
    administrativeRole:principal.adminRole},
   visibility:isAdmin(principal)?'AUTHORIZED_ADMIN_GLOBAL':'ACCOUNT_OWNER_SCOPED',
   selectedAccount:selected?.name||null,
   accounts,summary:{verifiedQbos:total,mix:totalMix,
    signedLedgerReconciled:true,
    status:sourceStatus,authorizedAccountCount:accounts.length},
   daily:series,momentum:asOf?monthlyMomentum(series,asOf):
    {status:'FUTURE_MONTH',last7:null,previous7:null,delta:null},
   contributors:contributorList,meetings:meetingView,
   repeats:{status:repeat.length?'REVIEW_CANDIDATES':'NO_EXACT_RECURRENCE_SIGNAL',
    candidates:repeat,automaticallyDuplicate:false},
   opportunity:progress||{status:'SELECT_AUTHORIZED_ACCOUNT',
    verifiedLinkedOpportunities:null,meetingToNda:null,ndaToRfq:null,
    completeMeetingNdaRfq:null,conversionRate:null,unlinkedProgressionInferred:false,
    examples:[]},
   inactivity:threshold||{status:'SELECT_AUTHORIZED_ACCOUNT',
    thresholdDays:null,daysSinceVerifiedQbo:null,alert:false},
   sourceCoverage:{freshness,lastSuccessfulQfrRefresh:lastSync,
    rawUnmatchedAliases:isAdmin(principal)?unmatchedSourceRows:null,
    missingSignedSourceLinks:isAdmin(principal)?ambiguousAwards:null,
    scopeExcludedAwards:null,sourceRowsNotAutomaticallyScored:true},
   issues,policy:{clientDetailsNeverPublic:true,accountScopesFromCurrentMapping:true,
    unmatchedAliasesNotGuessed:true,recurrenceNotDuplicateProof:true,
    noUnverifiedStageConversion:true,inactivityRequiresReviewedThreshold:true,
    contributorNamesAuthorizedClientScopeOnly:true}
  };
 }catch{return error('CLIENT360_SOURCE_UNAVAILABLE',503)}
}
