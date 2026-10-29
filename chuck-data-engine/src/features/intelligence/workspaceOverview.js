import {listCases,listCaseEvents} from './workspaceCases.js';
import {createRequestArchive} from './sharedGateway.js';

const CASE=/^case_[a-f0-9]{40}$/;
const EVENT=/^event_[a-f0-9]{40}$/;
const ISO=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
const MAX_CASE_PAGES=2,MAX_CASES=50,MAX_EVENT_PAGES=5,MAX_EVENTS=50,DAY=86_400_000;
const MAX_R2_OPERATIONS=400;
const LIFECYCLES=['draft','investigating','contacted','advanced','disqualified','closed'];
const REVIEW_STATES=['pending','in_review','approved','rejected'];
const METRICS=[
 'visible_cases',...LIFECYCLES.map(value=>'cases_'+value),
 ...REVIEW_STATES.map(value=>'cases_review_'+value),
 'human_reviews_completed','human_decisions','actions_recorded','reported_outcomes_unverified','verified_outcomes'
];

function requestPeriod(input,now){
 if(!input||typeof input!=='object'||Array.isArray(input)||
  Object.keys(input).some(key=>!['periodStart','periodEnd'].includes(key))||
  (input.periodStart===undefined)!==(input.periodEnd===undefined))throw Error('INVALID_OVERVIEW_REQUEST');
 if(input.periodStart===undefined)return {start:new Date(now.getTime()-30*DAY).toISOString(),end:now.toISOString()};
 if(!ISO(input.periodStart)||!ISO(input.periodEnd)||Date.parse(input.periodStart)>=Date.parse(input.periodEnd)||
  Date.parse(input.periodEnd)>now.getTime()||Date.parse(input.periodEnd)-Date.parse(input.periodStart)>366*DAY)
  throw Error('INVALID_OVERVIEW_PERIOD');
 return {start:input.periodStart,end:input.periodEnd};
}

export function createWorkspaceOverviewService({
 listCasesImpl=listCases,listCaseEventsImpl=listCaseEvents,clock=()=>new Date()
}={}){
 if(typeof listCasesImpl!=='function'||typeof listCaseEventsImpl!=='function'||typeof clock!=='function')
  throw Error('INVALID_OVERVIEW_DEPENDENCY');
 return async function readWorkspaceOverview(env,actor,input={}){
  const nowValue=clock(),now=nowValue instanceof Date?new Date(nowValue):new Date(nowValue);
  if(!Number.isFinite(now.getTime()))throw Error('INVALID_OVERVIEW_CLOCK');
  const period=requestPeriod(input,now);
  let requestEnv=env,workLimitReached=false;
  if(env?.CHUCK_CB_ARCHIVE){
   const {archive}=createRequestArchive(env.CHUCK_CB_ARCHIVE,MAX_R2_OPERATIONS);
   // Readers share the full bucket shape; mutation methods fail closed.
   requestEnv={...env,CHUCK_CB_ARCHIVE:{...archive,
    async put(){throw Error('OVERVIEW_READ_ONLY');},
    async delete(){throw Error('OVERVIEW_READ_ONLY');}
   }};
  }
  const cases=[],caseIds=new Set(),latest=[];
  let partial=false,cursor=null,directoryComplete=false,candidateCount=0;
  for(let pageNumber=0;pageNumber<MAX_CASE_PAGES;pageNumber++){
   let page;
   try{page=await listCasesImpl(requestEnv,actor,cursor?{cursor}:{});}
   catch(error){
    if(String(error?.message||'')!=='REQUEST_WORK_LIMIT')throw error;
    partial=true;workLimitReached=true;break;
   }
   if(page?.ok!==true||page.status!=='current'||!Array.isArray(page.items)||page.items.length>25||
    typeof page.hasMore!=='boolean'||(page.hasMore&&
     (typeof page.nextCursor!=='string'||page.nextCursor.length<1||page.nextCursor.length>256))||
    (!page.hasMore&&page.nextCursor!==null))throw Error('OVERVIEW_CASE_DIRECTORY_UNAVAILABLE');
   candidateCount+=page.items.length;
   for(const item of page.items){
    if(!item||typeof item!=='object'||Array.isArray(item)||!CASE.test(String(item.caseId)))throw Error('OVERVIEW_CASE_DIRECTORY_INVALID');
    if(item.status==='stale'){partial=true;continue;}
    if(item.status!=='current'||!Number.isSafeInteger(item.revision)||item.revision<1||item.revision>51||
     !LIFECYCLES.includes(item.lifecycle)||!REVIEW_STATES.includes(item.reviewStatus)||!ISO(item.updatedAt)||
     caseIds.has(item.caseId))throw Error('OVERVIEW_CASE_DIRECTORY_INVALID');
    caseIds.add(item.caseId);cases.push(item);
   }
   if(!page.hasMore){directoryComplete=true;break;}
   cursor=page.nextCursor;
  }
  if(!directoryComplete||candidateCount>MAX_CASES)partial=true;

  const counts={};for(const id of METRICS)counts[id]=0;
  const eventIds={human_reviews_completed:new Set(),human_decisions:new Set(),actions_recorded:new Set(),reported_outcomes_unverified:new Set()};
  const seenEventIds=new Set();
  const excludedCases=new Set();
  let eventSampleSize=0;
  for(const item of cases){
   if(workLimitReached)break;
   const staged=[],seenPageIds=new Set();
   let eventComplete=false,total=null;
   for(let pageNumber=0;pageNumber<MAX_EVENT_PAGES;pageNumber++){
    const offset=pageNumber*10;
    let page;
    try{page=await listCaseEventsImpl(requestEnv,actor,{caseId:item.caseId,offset});}
    catch(error){
     if(String(error?.message||'')!=='REQUEST_WORK_LIMIT')throw error;
     partial=true;workLimitReached=true;break;
    }
    if(page?.ok!==true||!['current','stale'].includes(page.status))throw Error('OVERVIEW_CASE_HISTORY_UNAVAILABLE');
    if(page.status==='stale'||page.revision!==item.revision){
     partial=true;excludedCases.add(item.caseId);break;
    }
    if(page.caseId!==item.caseId||!Number.isSafeInteger(page.total)||page.total<0||page.total>MAX_EVENTS||
     page.offset!==offset||offset>page.total||!Array.isArray(page.events)||
     page.events.length!==Math.min(10,page.total-offset)||
     typeof page.hasMore!=='boolean'||page.hasMore!==(offset+page.events.length<page.total)||
     (page.hasMore?page.nextOffset!==offset+10:page.nextOffset!==null)||
     (total!==null&&total!==page.total))throw Error('OVERVIEW_CASE_HISTORY_INVALID');
    total=page.total;
    for(const event of page.events){
     if(!event||typeof event!=='object'||Array.isArray(event)||!EVENT.test(String(event.eventId))||
      !['decision','action','outcome','review'].includes(event.category)||!ISO(event.recordedAt)||
      event.verificationStatus!=='unverified'||seenPageIds.has(event.eventId))throw Error('OVERVIEW_CASE_HISTORY_INVALID');
     if(seenEventIds.has(event.eventId))throw Error('OVERVIEW_CASE_HISTORY_INVALID');
     seenEventIds.add(event.eventId);
     seenPageIds.add(event.eventId);staged.push(event);
    }
    if(!page.hasMore){
     if(offset+page.events.length!==page.total)throw Error('OVERVIEW_CASE_HISTORY_INVALID');
     eventComplete=true;break;
    }
   }
   if(!eventComplete){partial=true;continue;}
   eventSampleSize+=staged.length;
   for(const event of staged){
    latest.push(event.recordedAt);
    if(Date.parse(event.recordedAt)<Date.parse(period.start)||Date.parse(event.recordedAt)>=Date.parse(period.end))continue;
    if(event.category==='review'&&['approved','rejected'].includes(event.status))eventIds.human_reviews_completed.add(event.eventId);
    if(event.category==='decision')eventIds.human_decisions.add(event.eventId);
    if(event.category==='action')eventIds.actions_recorded.add(event.eventId);
    if(event.category==='outcome')eventIds.reported_outcomes_unverified.add(event.eventId);
   }
  }
  const currentCases=cases.filter(item=>!excludedCases.has(item.caseId));
  for(const item of currentCases){
   counts['cases_'+item.lifecycle]++;
   counts['cases_review_'+item.reviewStatus]++;
   latest.push(item.updatedAt);
  }
  counts.visible_cases=currentCases.length;
  counts.human_reviews_completed=eventIds.human_reviews_completed.size;
  counts.human_decisions=eventIds.human_decisions.size;
  counts.actions_recorded=eventIds.actions_recorded.size;
  counts.reported_outcomes_unverified=eventIds.reported_outcomes_unverified.size;
  const dataAsOf=latest.length?latest.sort().at(-1):null;
  const completedAt=new Date(clock());
  if(!Number.isFinite(completedAt.getTime())||completedAt.getTime()<now.getTime())throw Error('INVALID_OVERVIEW_CLOCK');
  const computedAt=completedAt.toISOString();
  const state=partial?'partial':'current';
  const exclusions=partial?[
   'stale_or_incomplete_case_records_excluded',
   ...(workLimitReached?['bounded_work_limit_reached']:[])
  ]: [];
  const reliabilityNote=workLimitReached
   ?`Actor-scoped R2 work stopped at ${MAX_R2_OPERATIONS} operations; totals are incomplete and this is not an atomic point-in-time snapshot.`
   :'Actor-scoped R2 records were revalidated during this request; this is not an atomic point-in-time snapshot.';
  function metric(id,value,unit,sampleSize=currentCases.length,metricState=state,metricExclusions=exclusions,reliability=reliabilityNote){
   return {id,value,unit,periodStart:period.start,periodEnd:period.end,sampleSize,denominator:null,
    sourceSets:['client_private:bremer'],permissionScope:'current_actor',lastComputedAt:computedAt,
    dataAsOf,basis:id==='visible_cases'||id.startsWith('cases_')?'current_snapshot':'recorded_at_in_period',
    state:metricState,exclusions:metricExclusions,reliabilityNote:reliability};
  }
  const metrics=[
   metric('visible_cases',counts.visible_cases,'cases',currentCases.length),
   ...LIFECYCLES.map(value=>metric('cases_'+value,counts['cases_'+value],'cases')),
   ...REVIEW_STATES.map(value=>metric('cases_review_'+value,counts['cases_review_'+value],'cases')),
   metric('human_reviews_completed',counts.human_reviews_completed,'events',eventSampleSize),
   metric('human_decisions',counts.human_decisions,'events',eventSampleSize),
   metric('actions_recorded',counts.actions_recorded,'events',eventSampleSize),
   metric('reported_outcomes_unverified',counts.reported_outcomes_unverified,'events',eventSampleSize),
   metric('verified_outcomes',null,'events',0,'unavailable',
    [...exclusions,'current_event_contract_does_not_support_independent_outcome_verification'],
    'Reported outcome events remain unverified; this service does not promote them.')
  ];
  return {ok:true,schema:'CHUCK_MI10_WORKSPACE_OVERVIEW/v1',status:state,
   scopeDescriptor:'client_private:bremer',period,metrics,
   sourceAvailability:{r2:partial?'partial':'revalidated_per_request',indexedSearch:'not_used'},
   reconciliationState:state,computedAt};
 };
}

export const readWorkspaceOverview=createWorkspaceOverviewService();
