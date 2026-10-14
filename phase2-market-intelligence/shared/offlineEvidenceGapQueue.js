// BUILD_10L: source-only offline research-gap queue from BUILD_10K inputs.
// Recalculates BUILD_10K diagnostics. Never accepts a user-asserted approved
// quality report, fetches sources, authorizes access, calls AI, or writes D1.
import {assessOfflineEvidenceQuality} from './offlineEvidenceQuality.js';

export const GAP_QUEUE_MODE='chmi-offline-evidence-gap-queue-v1';
export const MAX_GAP_TASKS=72;
const CATALOG=Object.freeze({
 missing_signal_evidence:Object.freeze({
  priority:'P0',kind:'locate_primary_signal',
  question:'Which attributable primary source first defines and measures this missing market signal?',
  proof:'Record the original publication, responsible publisher, metric definition, geography, reference period, source rights and disclosure caveats.',
 }),
 source_claims_and_values_not_independently_verified:Object.freeze({
  priority:'P0',kind:'authenticate_primary_fact',
  question:'What does the actual original publication say, and do its units, numbers and caveats support the operator note?',
  proof:'Inspect the original source manually; record exact table or section, date, units, methodology, data limitations and publisher origin. A human claim is not independent verification.',
 }),
 missing_or_suppressed_must_not_be_zero:Object.freeze({
  priority:'P0',kind:'preserve_disclosure_unknown',
  question:'Is this metric withheld or unavailable, and what published disclosure rule explains that absence?',
  proof:'Record the publisher flag and suppression methodology; preserve null, not zero. Consider a separately sourced aggregate only after review.',
 }),
 unverified_2017_2022_naics_crosswalk:Object.freeze({
  priority:'P0',kind:'verify_code_specific_crosswalk',
  question:'Do the relevant 2017 and 2022 NAICS definitions describe the same industry and geographical scope?',
  proof:'Obtain a documented code-specific official crosswalk and definition notes; do not automatically join identically numbered six-digit codes.',
 }),
 same_original_has_opposing_operator_tags:Object.freeze({
  priority:'P0',kind:'resolve_one_source_tag_conflict',
  question:'Why did separate operator notes from one claimed original receive opposite labels?',
  proof:'Examine the original release and correct labeling/units/period boundaries in manual notes, without declaring a verified market contradiction.',
 }),
 scope_matched_opposing_operator_tags:Object.freeze({
  priority:'P0',kind:'adjudicate_apparent_opposition',
  question:'Do the two separately claimed origins actually report opposing measurements of the same defined indicator?',
  proof:'Inspect each original publication, data table, dates and methodology, then document whether the apparent opposition is real or a unit/definition/reposting error.',
 }),
 stale_or_unknown_publisher_date:Object.freeze({
  priority:'P1',kind:'verify_publication_date',
  question:'What is the publisher publication or release date, and does it fall within the selected lookback window?',
  proof:'Record primary publisher publication and revision timestamps. A feed capture or repost date cannot substitute for the original date.',
 }),
 historical_values_do_not_prove_current_market_demand:Object.freeze({
  priority:'P1',kind:'seek_current_period_evidence',
  question:'Is there a genuinely current, comparable measure before drawing conclusions about demand, CapEx or orders?',
  proof:'Label historical evidence by its true reference year and identify later comparable primary series or state that current-period evidence is absent.',
 }),
 different_reference_years_not_comparable:Object.freeze({
  priority:'P1',kind:'align_reference_period',
  question:'Do the original datasets measure the same time period and seasonal treatment?',
  proof:'Record distinct reference dates, survey windows and revision policies; do not calculate changes without a verified comparable series.',
 }),
 different_indicators_units_geographies_or_methods_not_comparable:Object.freeze({
  priority:'P1',kind:'align_measurement_definition',
  question:'Do indicator, unit, geography, ownership, coverage, base and calculation methodology truly match?',
  proof:'Manually verify measurement dictionaries and source layout, including USD versus thousand USD, annual versus point-in-time and state versus national scopes.',
 }),
 source_independence_not_verified:Object.freeze({
  priority:'P1',kind:'trace_publisher_independence',
  question:'Are the apparent publishers independently reporting primary evidence or sharing an upstream release?',
  proof:'Trace each observation to its original publication and owner; document citations, syndication, shared datasets and independently collected facts.',
 }),
 republication_not_independent_confirmation:Object.freeze({
  priority:'P1',kind:'collapse_republication',
  question:'Do different URLs or outlets merely reproduce a single underlying original document?',
  proof:'Identify original source, root release and republication chain; count one upstream fact family rather than multiple confirmations.',
 }),
 no_scope_matched_counter_signal_from_distinct_reported_roots:Object.freeze({
  priority:'P1',kind:'plan_counter_evidence_search',
  question:'Which independent primary dataset or report could falsify the operator-tagged claim on the identical metric and scope?',
  proof:'Specify competing primary source class, indicator, date, units and geography; record a manual counter-search result or explicit evidence gap. No search runs here.',
 }),
 no_recent_comparable_numeric_observations:Object.freeze({
  priority:'P1',kind:'seek_comparable_measure',
  question:'Which recent, published numeric series uses the relevant indicator and comparable scope?',
  proof:'Locate and validate a primary numeric observation with published date, year, units, geography, methodology and disclosure status; otherwise record unavailable.',
 }),
 qualitative_tags_are_not_numeric_corroboration:Object.freeze({
  priority:'P2',kind:'separate_qualitative_context',
  question:'Is the claim qualitative context only, and can it be corroborated without mislabeling it as a numeric measurement?',
  proof:'Keep it qualitative, inspect primary wording and seek an appropriate independent numeric measure only if the research question requires it.',
 }),
});
const PRIORITY=Object.freeze({P0:0,P1:1,P2:2});
const TASK_STATUS='PENDING_HUMAN_RESEARCH';
const GLOBAL_ISSUES=Object.freeze([
 'no_authenticated_cross_publisher_independence',
 'market_thesis_or_publication_not_authorized',
]);
function scopeKey(a){
 return JSON.stringify([a.signalType,a.indicatorId,a.unit,a.geography,
  a.referenceYear,a.naicsVintage,a.naicsCode,a.methodologyId]);
}
function referrals(rows){
 const seen=new Set();
 return Object.freeze(rows.map(x=>Object.freeze({
  sourceId:x.sourceId,sourceUrl:x.url,
  operatorDeclaredOriginal:x.rootDocumentId,
  publisherLabel:x.publisher,
  sourceRoleReported:x.sourceRole,
  factualVerification:false,
 })).filter(x=>{
  const key=x.sourceId+'\n'+x.sourceUrl;
  if(seen.has(key))return false;
  seen.add(key);return true;
 }).sort((a,b)=>a.sourceId.localeCompare(b.sourceId)||
  a.sourceUrl.localeCompare(b.sourceUrl)));
}
function selectRelevant(rows,code,asOfYear){
 if(code==='stale_or_unknown_publisher_date')
  return rows.filter(x=>x.outsideLookback);
 if(code==='missing_or_suppressed_must_not_be_zero')
  return rows.filter(x=>['missing','suppressed'].includes(x.valueStatus));
 if(code==='qualitative_tags_are_not_numeric_corroboration')
  return rows.filter(x=>x.unit==='qualitative');
 if(code==='historical_values_do_not_prove_current_market_demand')
  return rows.filter(x=>x.referenceYear!==null&&x.referenceYear<asOfYear-1);
 if(code==='republication_not_independent_confirmation'){
  const byRoot=new Map();
  for(const x of rows){
   if(!byRoot.has(x.rootDocumentId))byRoot.set(x.rootDocumentId,[]);
   byRoot.get(x.rootDocumentId).push(x);
  }
  const roots=new Set([...byRoot.entries()].filter(([,a])=>
   new Set(a.map(x=>x.url)).size>1).map(([id])=>id));
  return rows.filter(x=>roots.has(x.rootDocumentId));
 }
 if(code==='same_original_has_opposing_operator_tags'){
  const roots=new Set(rows.map(x=>x.rootDocumentId).filter(id=>
   rows.some(x=>x.rootDocumentId===id&&x.polarity==='supports')&&
   rows.some(x=>x.rootDocumentId===id&&x.polarity==='contradicts')));
  return rows.filter(x=>roots.has(x.rootDocumentId));
 }
 if(code==='unverified_2017_2022_naics_crosswalk')
  return rows.filter(x=>x.naicsVintage!==null);
 if(code==='no_recent_comparable_numeric_observations')
  return rows.filter(x=>x.valueStatus==='reported'||x.valueStatus==='suppressed'||x.valueStatus==='missing');
 return rows;
}
function task(spec,signal,issue,refs,scope=null,index=0){
 const id='gap_'+signal+'_'+spec.kind+(scope===null?'':'_'+index);
 return Object.freeze({
  id,priority:spec.priority,signal,issueCode:issue,
  question:spec.question,requiredManualProof:spec.proof,
  scope:scope===null?null:Object.freeze({
   indicatorId:scope.indicatorId,unit:scope.unit,
   geography:scope.geography,referenceYear:scope.referenceYear,
   naicsVintage:scope.naicsVintage,naicsCode:scope.naicsCode,
   methodologyId:scope.methodologyId,
  }),
  sourceRefs:referrals(refs),
  status:TASK_STATUS,
  sourceIndependentlyVerified:false,
  rightsApproved:false,
  executed:false,
  resolvesMarketDirection:false,
  publicationEligible:false,
 });
}
export function prepareOfflineEvidenceGapQueue(input){
 // Recompute from the bounded original input; never trust a submitted
 // report/status/approved checkbox or user-controlled priority/URL fetch.
 const quality=assessOfflineEvidenceQuality(input);
 const all=[],asOfYear=Number(quality.asOf.slice(0,4));
 for(const d of quality.signals){
  const rows=quality.annotations.filter(x=>x.signalType===d.signal);
  for(const code of d.issues){
   if(!Object.hasOwn(CATALOG,code))
    throw new TypeError('Unmapped evidence-quality issue: '+code);
   all.push(task(CATALOG[code],d.signal,code,
    selectRelevant(rows,code,asOfYear)));
  }
  let index=0;
  for(const scope of d.scopes){
   if(!scope.operatorTaggedPotentialOpposition)continue;
   index++;
   all.push(task(CATALOG.scope_matched_opposing_operator_tags,d.signal,
    'scope_matched_opposing_operator_tags',
    rows.filter(x=>scopeKey(x)===scope.scopeId),
    scope,index));
  }
 }
 const order=new Map(quality.research.signalTypes.map((s,i)=>[s,i]));
 all.sort((a,b)=>PRIORITY[a.priority]-PRIORITY[b.priority]||
  order.get(a.signal)-order.get(b.signal)||
  a.issueCode.localeCompare(b.issueCode)||
  a.id.localeCompare(b.id));
 const unique=new Set();
 for(const x of all){
  if(unique.has(x.id))throw new TypeError('Duplicate deterministic research task');
  unique.add(x.id);
 }
 const tasks=Object.freeze(all.slice(0,MAX_GAP_TASKS));
 const overflow=all.length-tasks.length;
 const counts=Object.freeze({
  totalProposed:all.length,listed:tasks.length,omittedForBound:overflow,
  P0:tasks.filter(x=>x.priority==='P0').length,
  P1:tasks.filter(x=>x.priority==='P1').length,
  P2:tasks.filter(x=>x.priority==='P2').length,
  signalsWithGaps:quality.signals.filter(x=>x.issues.length>0).length,
  independentlyVerifiedSources:0,
 });
 return Object.freeze({
  mode:GAP_QUEUE_MODE,asOf:quality.asOf,origin:quality.origin,
  research:Object.freeze(quality.research),
  inputAssessmentMode:quality.mode,
  findingsAreOperatorReported:true,
  summary:counts,tasks,
  unresolvedGlobalIssues:GLOBAL_ISSUES,
  issueCodes:Object.freeze([...quality.issueCodes]),
  status:'HUMAN_RESEARCH_TASKS_ONLY_NOT_EXECUTABLE',
  prioritiesRepresentReviewOrderNotMarketImpact:true,
  incompleteTaskList:overflow>0,
  manuallyVerifiedSources:0,independentCorroborationEstablished:false,
  marketDirectionEstablished:false,economicGrowthEstablished:false,
  analystAutoRunAllowed:false,publicationEligible:false,decisionReady:false,
  sourceCollectionEnabled:false,sourceAccessApproved:false,
  productionReady:false,scheduledTasksCreated:0,
  networkRequests:0,searchEngineRequests:0,paidModelCalls:0,
  cloudflareWrites:0,d1Writes:0,localWrites:0,
 });
}
function safe(x){
 return String(x).replace(/\\/g,'\\\\')
  .replace(/([*_\x60[\]()|])/g,'\\$1')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
export function renderOfflineEvidenceGapQueue(packet){
 if(!packet||packet.mode!==GAP_QUEUE_MODE||
  packet.status!=='HUMAN_RESEARCH_TASKS_ONLY_NOT_EXECUTABLE'||
  packet.prioritiesRepresentReviewOrderNotMarketImpact!==true||
  packet.independentCorroborationEstablished!==false||
  packet.marketDirectionEstablished!==false||
  packet.economicGrowthEstablished!==false||
  packet.analystAutoRunAllowed!==false||
  packet.publicationEligible!==false||packet.decisionReady!==false||
  packet.sourceCollectionEnabled!==false||packet.sourceAccessApproved!==false||
  packet.productionReady!==false||packet.networkRequests!==0||
  packet.searchEngineRequests!==0||packet.paidModelCalls!==0||
  packet.cloudflareWrites!==0||packet.d1Writes!==0||
  packet.localWrites!==0||packet.scheduledTasksCreated!==0||
  !Array.isArray(packet.tasks)||packet.tasks.length>MAX_GAP_TASKS||
  packet.tasks.some(x=>x.status!==TASK_STATUS||
   x.executed!==false||x.rightsApproved!==false||
   x.sourceIndependentlyVerified!==false||
   x.publicationEligible!==false||x.resolvesMarketDirection!==false))
  throw new TypeError('Only offline, unapproved human research queues may be rendered');
 const sum=packet.summary,lines=[
  '# CHUCK | Offline Evidence Gap Research Queue - NOT VERIFIED','',
  '**Data:** '+(packet.origin==='fictional_demo'?'FICTIONAL DEMO ONLY':
   'OPERATOR-SUPPLIED, UNVERIFIED'),
  '**Market:** '+safe(packet.research.market),
  '**Region:** '+safe(packet.research.region),
  '**Question:** '+safe(packet.research.question),
  '**As of UTC:** '+safe(packet.asOf),
  '**Status:** Human research guidance only; searches NOT executed.','',
  '## Prioritized manual work','',
  '- Proposed tasks: '+sum.totalProposed+'; listed: '+sum.listed+
   '; omitted by cap: '+sum.omittedForBound,
  '- P0: '+sum.P0+'; P1: '+sum.P1+'; P2: '+sum.P2+
   ' (research-review order, NOT market impact)',
  '- Independently verified claims or source origins: 0',
  '- Automatic source collection, data publication, analysis, D1 and AI calls: DISABLED','',
 ];
 for(const p of ['P0','P1','P2']){
  const group=packet.tasks.filter(x=>x.priority===p);
  if(group.length===0)continue;
  lines.push('## '+p+' manual verification tasks','');
  for(const x of group){
   lines.push('### '+safe(x.id),'',
    '**Signal:** '+safe(x.signal)+'; **Diagnostic:** '+safe(x.issueCode),
    '- Research question: '+safe(x.question),
    '- Needed proof: '+safe(x.requiredManualProof),
    '- Linked operator source IDs: '+(x.sourceRefs.length?
     x.sourceRefs.map(r=>safe(r.sourceId)).join(', '):'none recorded'));
   if(x.scope!==null)
    lines.push('- Exact reported scope: '+safe(x.scope.indicatorId)+
     ' / '+safe(x.scope.unit)+' / '+safe(x.scope.geography)+
     ' / '+x.scope.referenceYear+
     ' / NAICS '+safe(x.scope.naicsVintage??'none')+
     ' / '+safe(x.scope.methodologyId));
   lines.push('- Status: PENDING HUMAN RESEARCH; no approval or verification.','');
  }
 }
 if(packet.incompleteTaskList)
  lines.push('**Important:** '+sum.omittedForBound+
   ' lower-priority proposed tasks are outside the bounded display. The queue is incomplete.','');
 lines.push('## Standing unresolved gates','');
 for(const code of packet.unresolvedGlobalIssues)
  lines.push('- '+safe(code.replaceAll('_',' ')));
 lines.push('','**Boundary:** This list does not search the web, authenticate sources, establish publisher rights, fill suppressed data, infer 2026 demand from 2023 CBP, or approve any company harvesting, collection, spending or publication. Tasks require separate manual verification and any future actual source request requires separate operator authorization.','',
  '**Execution:** zero network/search requests, automated schedules, Cloudflare/D1 writes, or model/API calls.','');
 return lines.join('\n');
}
