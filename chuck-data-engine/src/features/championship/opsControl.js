/**
 * CHUCK Championship Step 09 — Team Principal & COO Operations Control.
 * Existing D1, identity and evidence engines only. All business issues are
 * explicit reviewed actions; diagnostics are NEVER automatic personnel verdicts.
 * No QBO, role, account, target or scoring write is performed here.
 */
import {resolveChampionshipPrincipal} from './identityAccess.js';
import {championshipAtlHierarchyAsOf} from './targetAllocations.js';
import {championshipChicagoDate,validChampionshipMonth} from './raceBoard.js';
import {authorizedClient360Accounts,readClient360} from './client360Read.js';
import {readChampionshipPerformance} from './performanceRead.js';

export const OPS_CONTROL_SCHEMA='CHUCK_OPS_CONTROL/v1';
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OWNER='U0AVDCE4CNB'; // Step 09 never recognizes the legacy second Super Admin.
const ROLES=new Set(['ATL','TL','COE','COE_ATL','COE_TL','APM','PM']);
const STAGES=['DETECTED','REVIEWED','ASSIGNED','ACTIONED','RESOLVED'];
const PRIORITY=new Set(['LOW','MEDIUM','HIGH','CRITICAL']);
const CATEGORY=new Set(['TARGET_PACE','SAGI_EVIDENCE','CLIENT_COVERAGE',
 'MEETING_EXECUTION','DATA_RECONCILIATION','COACHING_PLAN','OTHER']);
const reason=(code,status=503)=>({ok:false,status,reason:code});
const clean=(x,n=1000)=>typeof x==='string'?x.trim().slice(0,n+1):'';
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&
 !Number.isNaN(Date.parse(x+'T00:00:00Z'))&&
 new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const validNote=s=>s.length>=20&&s.length<=1000&&
 !/[\u0000-\u001f<>]/.test(s);
const validEvidence=s=>s.length>=12&&s.length<=250&&
 !/[\u0000-\u001f<>]/.test(s);
const validScope=(k,x)=>k==='CLIENT'?x.length>=2&&x.length<=160&&
 !/[\u0000-\u001f<>]/.test(x):['ATL','TL'].includes(k)&&MEMBER.test(x);
const isAdmin=p=>['ADMIN','SUPER_ADMIN'].includes(p.adminRole);
const canManage=p=>ROLES.has(p.role)||(p.adminRole==='SUPER_ADMIN'&&p.memberId===OWNER);
const canWrite=p=>p.adminRole==='ADMIN'?false:
 p.adminRole==='SUPER_ADMIN'?p.memberId===OWNER:ROLES.has(p.role);
async function rows(db,sql,args=[]){
 if(!db?.prepare)throw Error('D1 not configured');
 const r=await db.prepare(sql).bind(...args).all();
 if(r?.success===false)throw Error('D1 read rejected');
 return r?.results||[];
}
const first=async(db,sql,args=[])=>(await rows(db,sql,args))[0]||null;
async function activePerson(db,id){
 if(!MEMBER.test(id||''))return null;
 const r=await rows(db,'SELECT member_id,role,team,active FROM org_people '+
  'WHERE member_id=? LIMIT 2',[id]);
 return r.length===1&&Number(r[0].active)===1?r[0]:null;
}
function issueKey(kind,ref){return kind+':'+ref}
async function allowedScopes(db,p,today){
 const result=new Map();
 const add=(kind,ref,label)=>{
  if(!validScope(kind,ref))return;
  result.set(issueKey(kind,ref),{kind,ref,label});
 };
 if(isAdmin(p)){
  const people=await rows(db,
   "SELECT member_id,name,role FROM org_people WHERE active=1 AND role IN ('ATL','TL') LIMIT 501");
  if(people.length>500)throw Error('Manager scope exceeds safe count');
  for(const x of people)add(x.role,x.member_id,clean(x.name,100)||'Verified manager');
  const accounts=await authorizedClient360Accounts(db,p);
  for(const a of accounts)add('CLIENT',a.name,a.name);
  return {list:[...result.values()],roster:'ADMIN_READ_SCOPE'};
 }
 if(p.role==='ATL'){
  add('ATL',p.memberId,'Own ATL cluster');
  return {list:[...result.values()],roster:'OWN_ATL_SCOPE'};
 }
 if(p.role==='TL'){
  add('TL',p.memberId,'Own department');
  const atls=await rows(db,
   "SELECT member_id,name FROM org_people WHERE active=1 AND role='ATL' LIMIT 501");
  if(atls.length>500)throw Error('ATL population exceeds safe count');
  for(const a of atls){
   const relation=await championshipAtlHierarchyAsOf(db,a.member_id,today);
   if(relation.ok&&relation.tlMemberId===p.memberId)
    add('ATL',a.member_id,clean(a.name,100)||'Verified ATL');
  }
  return {list:[...result.values()],roster:result.size>1?
   'EFFECTIVE_DATED_ATL_HIERARCHY_VERIFIED':'ATL_HIERARCHY_NOT_VERIFIED'};
 }
 if(['COE','COE_ATL','COE_TL','APM','PM'].includes(p.role)){
  const accounts=await authorizedClient360Accounts(db,p);
  for(const a of accounts)add('CLIENT',a.name,a.name);
  return {list:[...result.values()],roster:'CURRENT_VERIFIED_CLIENT_OWNERSHIP'};
 }
 return {list:[],roster:'ROLE_NOT_AUTHORIZED'};
}
/** Owner choices come only from current trusted D1 org/account relations. */
async function ownerOptions(db,scopes,today){
 const [people,accounts]=await Promise.all([
  rows(db,"SELECT member_id,name,role,active FROM org_people WHERE active=1 LIMIT 501"),
  rows(db,"SELECT account,coe_member_id,apm_member_id,pm_member_id FROM account_team_mapping WHERE active=1 LIMIT 501")
 ]);
 if(people.length>500||accounts.length>500)throw Error('Owner directory exceeds limit');
 const byId=new Map(people.map(x=>[x.member_id,x]));
 const byAccount=new Map(accounts.map(x=>[x.account,x]));
 const atlByTl=new Map();
 for(const x of people.filter(p=>p.role==='ATL')){
  const rel=await championshipAtlHierarchyAsOf(db,x.member_id,today);
  if(rel.ok){
   if(!atlByTl.has(rel.tlMemberId))atlByTl.set(rel.tlMemberId,[]);
   atlByTl.get(rel.tlMemberId).push(x.member_id);
  }
 }
 return scopes.map(scope=>{
  const candidates=scope.kind==='ATL'?[scope.ref]:
   scope.kind==='TL'?[scope.ref,...(atlByTl.get(scope.ref)||[])]:
   (()=>{const a=byAccount.get(scope.ref);return a?
    [a.coe_member_id,a.apm_member_id,a.pm_member_id]:[]})();
  const ids=[...new Set(candidates)].filter(x=>typeof x==='string'&&byId.has(x));
  return {...scope,ownerOptions:ids.map(id=>({
   memberId:id,name:clean(byId.get(id).name,100)||'Verified owner'
  }))};
 });
}
async function identity(db,publicId,slackMemberId){
 if(typeof publicId!=='string'||!/^[A-Za-z0-9_-]{4,128}$/.test(publicId)||
    !MEMBER.test(slackMemberId||''))return reason('INVALID_SESSION',400);
 const principal=await resolveChampionshipPrincipal(db,{publicId,slackMemberId});
 if(!principal.ok)return reason('VERIFIED_CHUCK_ORGANIZATION_IDENTITY_REQUIRED',403);
 if(!canManage(principal)&&!isAdmin(principal))
  return reason('COO_ROLE_NOT_AUTHORIZED',403);
 return {ok:true,principal};
}
async function history(db){
 const all=await rows(db,
  'SELECT event_id,case_id,request_id,request_hash,previous_event_id,stage,'+
  'scope_kind,scope_ref,category,priority,observation,source_evidence_ref,'+
  'step_evidence_ref,after_evidence_ref,owner_member_id,due_on,'+
  'actor_member_id,recorded_at_utc FROM championship_ops_events '+
  'ORDER BY recorded_at_utc ASC,event_id ASC LIMIT 2001');
 if(all.length>2000)throw Error('Operations Control queue capacity needs pagination');
 const cases=new Map();
 for(const event of all){
  if(!cases.has(event.case_id))cases.set(event.case_id,[]);
  cases.get(event.case_id).push(event);
 }
 const latest=[];
 for(const events of cases.values()){
  const old=new Set(events.map(x=>x.previous_event_id).filter(Boolean));
  const tip=events.filter(x=>!old.has(x.event_id));
  if(tip.length!==1)throw Error('Action chain has conflicting heads');
  latest.push({tip:tip[0],events});
 }
 return latest;
}
function projectCase(tip,events){
 return {
  caseId:tip.case_id,eventId:tip.event_id,stage:tip.stage,
  scopeKind:tip.scope_kind,scopeRef:tip.scope_ref,
  category:tip.category,priority:tip.priority,observation:tip.observation,
  ownerMemberId:tip.owner_member_id,dueOn:tip.due_on,
  sourceEvidenceRef:tip.source_evidence_ref,stepEvidenceRef:tip.step_evidence_ref,
  afterEvidenceRef:tip.after_evidence_ref,createdAtUtc:events[0].recorded_at_utc,
  updatedAtUtc:tip.recorded_at_utc,history:events.map(x=>({
   eventId:x.event_id,stage:x.stage,actorMemberId:x.actor_member_id,
   priority:x.priority,observation:x.observation,
   stepEvidenceRef:x.step_evidence_ref,afterEvidenceRef:x.after_evidence_ref,
   ownerMemberId:x.owner_member_id,dueOn:x.due_on,atUtc:x.recorded_at_utc
  }))
 };
}
function performanceProjection(x){
 if(!x?.ok||x.schema!=='CHUCK_CHAMPIONSHIP_PERFORMANCE/v1'||
    x.readOnly!==true||x.sourceIntegrity?.ledgerConsistent!==true)
  return {status:'EVIDENCE_UNAVAILABLE',verifiedQbos:null,
   target:null,sagi:null,atlComparison:[],diagnostics:[]};
 const numeric=n=>Number.isSafeInteger(n)&&n>=0?n:null;
 const perf=x.production||{},sagi=x.sagi||{};
 const diagnostics=(Array.isArray(x.diagnostics)?x.diagnostics:[]).filter(d=>
  ['REVIEW_SAGI_OUTCOME_COVERAGE','VERIFY_SAGI_IDENTITY_LINKS',
   'REVIEW_VERIFIED_TARGET_PACE'].includes(d.code)).slice(0,5).map(d=>({
    code:d.code,interpretation:String(d.interpretation||'').slice(0,180),
    classification:'INVESTIGATION_PROMPT_NOT_EMPLOYEE_JUDGMENT'
  }));
 return {status:'VERIFIED_SCOPED_CHAMPIONSHIP_EVIDENCE',
  verifiedQbos:numeric(perf.verifiedQbos),
  productiveDays:numeric(perf.productiveDays),
  target:perf.target?{targetQbos:perf.target.targetQbos,
   remainingQbos:perf.target.remainingQbos,
   forecastStatus:String(perf.target.forecastStatus||'').slice(0,80)}:null,
  sagi:{status:String(sagi.status||'UNVERIFIED').slice(0,80),
   outboundCalls:numeric(sagi.outboundCalls),
   unknownDispositionCalls:numeric(sagi.unknownDispositionCalls),
   individualCallLogsExposed:false,conversionRate:null},
  atlComparison:(Array.isArray(x.team?.constructors)?x.team.constructors:[])
   .slice(0,60).map(c=>({memberId:c.memberId,
    verifiedQbos:numeric(c.verifiedQbos),productionPoints:numeric(c.productionPoints)})),
  pacing:{status:String(perf.paceAcceleration?.status||'UNVERIFIED').slice(0,80),
   last7Qbos:numeric(perf.paceAcceleration?.last7Qbos),
   previous7Qbos:numeric(perf.paceAcceleration?.previous7Qbos)},
  diagnostics
 };
}
async function inputSources(env,p,month,now,publicId,slackMemberId){
 let manager={status:'STEP07_NOT_RELEASED',verifiedQbos:null,target:null,
  sagi:null,atlComparison:[],diagnostics:[]};
 let client={status:'STEP08_NOT_RELEASED',verifiedQbos:null,authorizedAccounts:null,
  issues:[]};
 if((['ATL','TL'].includes(p.role)||isAdmin(p))&&
    env.CHUCK_CHAMPIONSHIP_PERFORMANCE_ENABLED==='true'&&
    env.CHUCK_CHAMPIONSHIP_DASHBOARD_ENABLED==='true'){
  const r=await readChampionshipPerformance(env,{
   publicId,slackMemberId,seasonMonth:month,now});
  manager=performanceProjection(r);
 }
 if((['COE','COE_ATL','COE_TL','APM','PM'].includes(p.role)||isAdmin(p))&&
    env.CHUCK_CHAMPIONSHIP_CLIENT360_ENABLED==='true'){
  const r=await readClient360(env,{publicId,slackMemberId,seasonMonth:month,now});
  if(r.ok&&r.readOnly===true&&r.schema==='CHUCK_CLIENT360/v1'){
   client={status:'VERIFIED_SCOPED_CLIENT_360',
    verifiedQbos:r.summary.verifiedQbos,
    authorizedAccounts:r.summary.authorizedAccountCount,
    issues:(r.issues||[]).slice(0,8).map(x=>({
     code:String(x.code||'').slice(0,100),
     classification:'INVESTIGATION_PROMPT_NOT_EMPLOYEE_JUDGMENT'
    }))};
  }else client={status:'CLIENT_360_SOURCE_UNAVAILABLE',
   verifiedQbos:null,authorizedAccounts:null,issues:[]};
 }
 return {manager,client};
}
export async function readOpsControl(env,{
 publicId,slackMemberId,month,now=Date.now()
}={}){
 if(!validChampionshipMonth(month)||month<'2026-11'||month>'2100-12'||
    !Number.isFinite(now))return reason('INVALID_REQUEST',400);
 const db=env?.CHUCK_DATA_DB;
 const verified=await identity(db,publicId,slackMemberId);
 if(!verified.ok)return verified;
 const p=verified.principal;
 try{
  const scopes=await allowedScopes(db,p,championshipChicagoDate(now));
  const permitted=new Set(scopes.list.map(s=>issueKey(s.kind,s.ref)));
  const ownerScopes=await ownerOptions(db,scopes.list,championshipChicagoDate(now));
  const caseList=(await history(db)).filter(x=>permitted.has(issueKey(
   x.tip.scope_kind,x.tip.scope_ref))).map(x=>projectCase(x.tip,x.events))
   .sort((a,b)=>b.updatedAtUtc.localeCompare(a.updatedAtUtc)).slice(0,200);
  const counts={detected:0,reviewed:0,assigned:0,actioned:0,resolved:0,
   overdue:0,open:0};
  const today=championshipChicagoDate(now);
  for(const c of caseList){
   counts[c.stage.toLowerCase()]++;
   if(c.stage!=='RESOLVED'){
    counts.open++;
    if(c.dueOn&&c.dueOn<today)counts.overdue++;
   }
  }
  const source=await inputSources(env,p,month,now,publicId,slackMemberId);
  return {
   ok:true,readOnly:true,schema:OPS_CONTROL_SCHEMA,month,
   generatedAtUtc:new Date(now).toISOString(),timeZone:'America/Chicago',
   subject:{memberId:p.memberId,role:p.role,administrativeRole:p.adminRole},
   visibility:isAdmin(p)?'AUTHORIZED_ADMIN_GLOBAL':
    p.role==='ATL'?'ATL_CURRENT_SCOPE':p.role==='TL'?
    'TL_VERIFIED_HIERARCHY':'VERIFIED_CLIENT_ASSIGNMENTS',
   sourceIntegrity:{historicalAttribution:scopes.roster,
    noInferredEmployeeJudgment:true,individualSagiLogsExcluded:true,
    sourceAvailability:source},
   operations:{writeEnabled:env?.CHUCK_CHAMPIONSHIP_OPS_WRITES_ENABLED==='true'&&
    canWrite(p),scopeCount:scopes.list.length,
    scopes:ownerScopes.slice(0,500),cases:caseList,
    counts,queueMayRequirePagination:caseList.length===200},
   policy:{actionQueueAppendOnly:true,allTransitionsHaveEvidence:true,
    noAutomaticCaseCreation:true,adminReadOnly:p.adminRole==='ADMIN',
    noEmployeeRoleOrQboMutation:true,missingSourceNotZeroPerformance:true}
  };
 }catch{return reason('OPERATIONS_EVIDENCE_UNAVAILABLE',503)}
}
async function ownerAllowed(db,owner,kind,ref,scopes,today){
 const person=await activePerson(db,owner);
 if(!person)return false;
 if(kind==='ATL')return person.member_id===ref&&person.role==='ATL';
 if(kind==='TL'){
  if(person.member_id===ref&&person.role==='TL')return true;
  if(person.role!=='ATL')return false;
  const evidence=await championshipAtlHierarchyAsOf(db,owner,today);
  return evidence.ok&&evidence.tlMemberId===ref;
 }
 if(kind==='CLIENT'){
  const account=await first(db,
   'SELECT coe_member_id,apm_member_id,pm_member_id FROM account_team_mapping '+
   'WHERE account=? AND active=1 LIMIT 1',[ref]);
  return Boolean(account&&[account.coe_member_id,account.apm_member_id,
   account.pm_member_id].includes(owner)&&
   ((person.team==='COE'&&['COE','COE_ATL','COE_TL'].includes(person.role))||
    (person.team==='APM'&&['APM','PM'].includes(person.role))));
 }
 return false;
}
async function fingerprint(value){
 const bytes=new TextEncoder().encode(JSON.stringify(value));
 const result=await crypto.subtle.digest('SHA-256',bytes);
 return [...new Uint8Array(result)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
function recordStatement(db,e){
 const fields=Object.keys(e);
 return db.prepare('INSERT INTO championship_ops_events ('+
  fields.join(',')+') VALUES ('+fields.map(()=>'?').join(',')+')')
  .bind(...fields.map(f=>e[f]));
}
export async function applyOpsControlAction(env,{
 publicId,slackMemberId,requestId,stage,caseId=null,previousEventId=null,
 scopeKind=null,scopeRef=null,category=null,priority=null,
 observation,evidenceRef,ownerMemberId=null,dueOn=null,
 now=Date.now()
}={}){
 if(env?.CHUCK_CHAMPIONSHIP_OPS_WRITES_ENABLED!=='true')
  return reason('OPERATIONS_WRITES_DISABLED',404);
 if(!Number.isFinite(now)||!UUID.test(requestId||'')||
    !STAGES.includes(stage)||!validNote(clean(observation))||
    !validEvidence(clean(evidenceRef,251))||
    (priority!==null&&!PRIORITY.has(priority)))
  return reason('INVALID_ACTION',400);
 const db=env?.CHUCK_DATA_DB,verified=await identity(db,publicId,slackMemberId);
 if(!verified.ok)return verified;
 const p=verified.principal;
 if(!canWrite(p))return reason('OPERATIONS_WRITE_FORBIDDEN',403);
 try{
  const today=championshipChicagoDate(now);
  const scopes=await allowedScopes(db,p,today);
  const permitted=new Set(scopes.list.map(x=>issueKey(x.kind,x.ref)));
  const start=stage==='DETECTED';
  if(start?caseId!==null||previousEventId!==null||
     !validScope(scopeKind,clean(scopeRef,160))||!CATEGORY.has(category)||
     !PRIORITY.has(priority)||ownerMemberId!==null||dueOn!==null:
     typeof caseId!=='string'||!/^ops-[0-9a-f-]{36}$/i.test(caseId)||
     typeof previousEventId!=='string'||!/^ops-event-[0-9a-f-]{36}$/i.test(previousEventId)||
     scopeKind!==null||scopeRef!==null||category!==null)
   return reason('INVALID_ACTION',400);
 const normal={
  id:requestId,actor:p.memberId,stage,caseId,previousEventId,
  scopeKind,scopeRef:scopeRef===null?null:clean(scopeRef,160),category,priority,
  observation:clean(observation),evidenceRef:clean(evidenceRef,251),
  ownerMemberId,dueOn
 };
 const hash=await fingerprint(normal);
 const previousRequest=await first(db,
  'SELECT event_id,case_id,request_hash,actor_member_id,stage '+
  'FROM championship_ops_events WHERE request_id=? LIMIT 1',[requestId]);
 if(previousRequest){
  if(previousRequest.request_hash===hash&&previousRequest.actor_member_id===p.memberId)
   return {ok:true,applied:false,status:'ALREADY_APPLIED',
    caseId:previousRequest.case_id,eventId:previousRequest.event_id,stage};
  return reason('REQUEST_ID_ALREADY_USED',409);
 }
 let previous=null,key,scope,kind,prio,source,owner,due,after=null;
 if(start){
  key=clean(scopeRef,160);scope=scopeKind;kind=category;prio=priority;
  source=normal.evidenceRef;owner=null;due=null;
 }else{
  const events=await rows(db,
   'SELECT e.* FROM championship_ops_events e WHERE e.case_id=? AND '+
   'NOT EXISTS(SELECT 1 FROM championship_ops_events n WHERE n.previous_event_id=e.event_id) LIMIT 2',
   [caseId]);
  if(events.length!==1)return reason('CASE_NOT_FOUND_OR_CONFLICTED',409);
  previous=events[0];
  if(previous.event_id!==previousEventId)return reason('STALE_CASE_VERSION',409);
  const step=STAGES.indexOf(stage),from=STAGES.indexOf(previous.stage);
  if(step!==from+1)return reason('INVALID_STAGE_TRANSITION',409);
  key=previous.scope_ref;scope=previous.scope_kind;kind=previous.category;
  prio=priority||previous.priority;source=previous.source_evidence_ref;
  owner=previous.owner_member_id;due=previous.due_on;
  if(stage==='ASSIGNED'){
   if(!MEMBER.test(ownerMemberId||'')||!day(dueOn)||
      dueOn<today||dueOn>new Date(now+366*86400000).toISOString().slice(0,10))
    return reason('INVALID_OWNER_OR_DUE_DATE',400);
   owner=ownerMemberId;due=dueOn;
   if(!await ownerAllowed(db,owner,scope,key,scopes.list,today))
    return reason('UNVERIFIED_OWNER_SCOPE',403);
  }else if(ownerMemberId!==null||dueOn!==null){
   return reason('OWNER_CHANGES_REQUIRE_REVIEW',400);
  }
  if(stage==='ACTIONED'){
   if(p.memberId!==owner&&!(p.adminRole==='SUPER_ADMIN'&&p.memberId===OWNER))
    return reason('ACTION_OWNER_REQUIRED',403);
   after=normal.evidenceRef;
  }else if(stage==='RESOLVED'){
   if(p.memberId===owner&&p.adminRole!=='SUPER_ADMIN')
    return reason('INDEPENDENT_MANAGER_REVIEW_REQUIRED',403);
   after=normal.evidenceRef;
  }
 }
 if(!permitted.has(issueKey(scope,key)))return reason('SCOPE_FORBIDDEN',403);
 if(stage!=='ASSIGNED'&&(ownerMemberId!==null||dueOn!==null))
  return reason('OWNER_FIELDS_ONLY_ALLOWED_ON_ASSIGNMENT',400);
 const eventId='ops-event-'+crypto.randomUUID();
 const issueId=start?'ops-'+crypto.randomUUID():caseId;
 const event={
  event_id:eventId,case_id:issueId,request_id:requestId,request_hash:hash,
  previous_event_id:start?null:previousEventId,stage,
  scope_kind:scope,scope_ref:key,category:kind,priority:prio,
  observation:normal.observation,source_evidence_ref:source,
  step_evidence_ref:normal.evidenceRef,after_evidence_ref:after,
  owner_member_id:owner,due_on:due,actor_member_id:p.memberId,
  recorded_at_utc:new Date(now).toISOString()
 };
 try{await recordStatement(db,event).run();}
 catch{
  const possible=await first(db,
   'SELECT event_id,case_id,request_hash,actor_member_id FROM championship_ops_events '+
   'WHERE request_id=? LIMIT 1',[requestId]);
  if(possible?.request_hash===hash&&possible.actor_member_id===p.memberId)
   return {ok:true,status:'ALREADY_APPLIED',applied:false,
    caseId:possible.case_id,eventId:possible.event_id,stage};
  return reason('STALE_CASE_OR_WRITE_CONFLICT',409);
 }
 return {ok:true,applied:true,status:stage,
  caseId:issueId,eventId,stage};
 }catch{return reason('OPERATIONS_ACTION_UNAVAILABLE',503)}
}
