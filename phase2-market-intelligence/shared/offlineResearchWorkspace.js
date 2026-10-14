// BUILD_10N: integrated deterministic OFFLINE workspace from 10K/10L/10M.
// Never accepts a preapproved source, performs searches, or infers market direction.
import {assessOfflineEvidenceQuality} from './offlineEvidenceQuality.js';
import {prepareOfflineEvidenceGapQueue,MAX_GAP_TASKS} from './offlineEvidenceGapQueue.js';
import {prepareOfflineHumanResearchReport} from './offlineHumanResearchReview.js';
export const WORKSPACE_MODE='chmi-integrated-offline-research-workspace-v1';
const STATUS='OFFLINE_SYNTHETIC_OR_OPERATOR_RESEARCH_NOT_VERIFIED';
const BLOCKERS=Object.freeze([
 'original_documents_and_reported_values_not_independently_authenticated',
 'publisher_distribution_rights_and_automated_access_not_cleared',
 'reported_publisher_labels_and_original_roots_not_proof_of_independence',
 'human_review_activity_does_not_equal_factual_verification',
 'reported_opposing_tags_do_not_prove_actual_market_contradictions',
 'suppressed_or_missing_values_must_never_be_imputed_as_zero',
 'different_naics_vintages_dates_units_methods_cannot_be_auto_combined',
 'historical_cbp_2023_is_not_current_market_growth',
 'market_analysis_and_publication_not_authorized',
 'production_workers_d1_paid_models_and_searches_disabled',
]);
const freezeList=x=>Object.freeze(x.map(v=>Object.freeze(v)));
const md=s=>String(s).replace(/\\/g,'\\\\')
 .replace(/([*_\x60[\]()|])/g,'\\$1').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const html=s=>String(s).replace(/&/g,'&amp;')
 .replace(/</g,'&lt;').replace(/>/g,'&gt;')
 .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
function taskCard(t,entry){
 if(!entry||entry.taskId!==t.id||entry.priority!==t.priority||
  entry.signal!==t.signal||entry.issueCode!==t.issueCode)
  throw new TypeError('Evidence task and human review mismatch');
 const review=entry.manualReview;
 return Object.freeze({
  taskId:t.id,priority:t.priority,signal:t.signal,
  issueCode:t.issueCode,question:t.question,
  requiredManualProof:t.requiredManualProof,scope:t.scope,
  declaredSources:freezeList(t.sourceRefs.map(s=>({
   sourceId:s.sourceId,publisherLabel:s.publisherLabel,
   reportedOriginal:s.operatorDeclaredOriginal,
   unverifiedSourceUrl:s.sourceUrl,verified:false,
  }))),
  state:entry.state,
  activityOutcome:review?.outcome??null,
  activityReportedAt:review?.checkedAt??null,
  operatorNotes:review?.notes??null,
  limitations:review?.limitations??null,
  nextManualAction:review?.nextAction??null,
  operatorCitationPointers:freezeList((review?.citations??[]).map(c=>({
   title:c.title,section:c.section,publisherLabel:c.publisherLabel,
   unverifiedUrl:c.url,reportedPublicationDate:c.publishedOn,
   inspectedIndependently:false,
  }))),
  factualVerificationEstablished:false,rightsApproved:false,
  readyForMarketConclusion:false,requiresIndependentHumanFollowUp:true,
 });
}
function assertSafeReport(p){
 if(!p||p.mode!==WORKSPACE_MODE||p.status!==STATUS||
  p.inputKind!=='ORIGINAL_10M_UNVERIFIED_REVIEW'||
  p.independentlyVerifiedSources!==0||
  p.independentEvidenceEstablished!==false||
  p.publisherByteAuthentication!==false||
  p.sourceAccessApproved!==false||
  p.sourceCollectionEnabled!==false||
  p.marketDirectionEstablished!==false||
  p.economicGrowthEstablished!==false||
  p.marketVerdict!=='NOT_ESTABLISHED'||
  p.decisionReady!==false||p.publicationEligible!==false||
  p.productionReady!==false||p.analystAutoRunAllowed!==false||
  p.publisherSearchesExecuted!==0||p.publisherDownloadsExecuted!==0||
  p.paidModelCalls!==0||p.d1ProductionWrites!==0||
  p.cloudflareProductionWrites!==0||p.scheduledChecksCreated!==0||
  p.summary?.verifiedClaims!==0||p.summary?.sourceApprovals!==0||
  p.summary?.publishableSignals!==0||
  !Array.isArray(p.signals)||!Array.isArray(p.tasks)||
  !Array.isArray(p.priorityFocus)||!Array.isArray(p.blockers)||
  p.tasks.length>MAX_GAP_TASKS||
  p.tasks.some(t=>t.factualVerificationEstablished!==false||
   t.rightsApproved!==false||t.readyForMarketConclusion!==false||
   t.requiresIndependentHumanFollowUp!==true||
   !['AWAITING_HUMAN_REVIEW','OPERATOR_ACTIVITY_LOGGED_UNVERIFIED'].includes(t.state)||
   !Array.isArray(t.declaredSources)||
   t.declaredSources.some(s=>s.verified!==false)||
   !Array.isArray(t.operatorCitationPointers)||
   t.operatorCitationPointers.some(c=>c.inspectedIndependently!==false))||
  p.signals.some(s=>s.readyForMarketConclusion!==false||
   s.independentPublishersVerified!==0||
   s.verifiedContradictions!==0))
  throw new TypeError('Only blocked offline research workspaces may be rendered');
 return p;
}
export function buildOfflineResearchWorkspace(input){
 // Recompute each accepted module from ORIGINAL user input; never trust
 // precomputed quality, task, or approval objects in lieu of inputs.
 const quality=assessOfflineEvidenceQuality(input?.evidence);
 const queue=prepareOfflineEvidenceGapQueue(input?.evidence);
 const review=prepareOfflineHumanResearchReport(input);
 if(quality.asOf!==queue.asOf||quality.asOf!==review.asOf||
  quality.origin!==review.origin||queue.tasks.length!==review.entries.length||
  review.summary.displayedTasks!==queue.tasks.length||
  review.summary.totalProposedResearchTasks!==queue.summary.totalProposed||
  review.summary.taskOverflow!==queue.summary.omittedForBound)
  throw new TypeError('Inconsistent offline research pipeline data');
 const entries=new Map(review.entries.map(e=>[e.taskId,e]));
 const tasks=freezeList(queue.tasks.map(t=>taskCard(t,entries.get(t.id))));
 const signals=freezeList(quality.research.signalTypes.map(signal=>{
  const d=quality.signals.find(s=>s.signal===signal);
  if(!d)throw new TypeError('Missing quality signal');
  const linked=tasks.filter(t=>t.signal===signal);
  const logged=linked.filter(t=>t.activityOutcome!==null).length;
  return {
   signal,submittedSourceCards:d.cardCount,
   operatorDeclaredOriginals:d.operatorRoots,
   publisherLabelsNotProof:d.publisherLabels,
   suppressedOrMissingMeasurements:d.unknownOrSuppressed,
   staleOrUnknownPublisherDates:d.staleOrUnknownDate,
   numericallyComparableOperatorCards:d.comparableOperatorCards,
   potentialOperatorTaggedOpposition:d.operatorTaggedPotentialOpposition,
   verifiedContradictions:0,independentPublishersVerified:0,
   issueCodes:Object.freeze([...d.issues]),
   scopeComparisons:freezeList(d.scopes.map(x=>({
    indicatorId:x.indicatorId,unit:x.unit,geography:x.geography,
    referenceYear:x.referenceYear,naicsVintage:x.naicsVintage,
    naicsCode:x.naicsCode,methodologyId:x.methodologyId,
    taggedSupports:x.taggedSupports,taggedContradicts:x.taggedContradicts,
    possibleOperatorOpposition:x.operatorTaggedPotentialOpposition,
    independentlyConfirmed:false,
   }))),
   priority0Gaps:linked.filter(t=>t.priority==='P0').length,
   researchTasksDisplayed:linked.length,operatorActivityLogged:logged,
   stillAwaitingActivity:linked.length-logged,
   outstandingIndependentVerification:linked.length,
   readyForMarketConclusion:false,
  };
 }));
 const summary=Object.freeze({
  submittedSourceCards:quality.summary.cards,
  declaredOriginalRoots:quality.summary.operatorDeclaredRoots,
  publisherLabelsNotIndependentProof:quality.summary.publisherLabels,
  repeatedRootFamilies:quality.summary.repeatedRoots,
  missingOrSuppressedValues:quality.summary.missingOrSuppressed,
  staleOrUnknownPublication:quality.summary.staleOrUnknownPublication,
  potentialConflictingSignalTypes:quality.summary.signalsWithPotentialOpposition,
  researchTasksProposed:queue.summary.totalProposed,
  researchTasksDisplayed:tasks.length,
  researchTasksNotDisplayed:queue.summary.omittedForBound,
  priorityP0:queue.summary.P0,priorityP1:queue.summary.P1,priorityP2:queue.summary.P2,
  manualActivityLogged:review.summary.operatorActivityLogged,
  untouchedResearchTasks:review.summary.stillAwaitingOperatorReview,
  operatorClaimedDocumentChecks:review.summary.manualOutcomeCounts.manual_document_checked,
  operatorClaimedConflicts:review.summary.manualOutcomeCounts.manual_conflict_noted,
  operatorUnableToLocate:review.summary.manualOutcomeCounts.manual_evidence_not_located,
  operatorDeferred:review.summary.manualOutcomeCounts.manual_deferred,
  verifiedClaims:0,sourceApprovals:0,publishableSignals:0,
 });
 return Object.freeze({
  mode:WORKSPACE_MODE,status:STATUS,
  inputKind:'ORIGINAL_10M_UNVERIFIED_REVIEW',
  asOf:quality.asOf,origin:quality.origin,
  research:Object.freeze(quality.research),
  components:Object.freeze({
   evidenceQuality:quality.mode,gapQueue:queue.mode,humanReview:review.mode,
  }),
  summary,signals,tasks,priorityFocus:Object.freeze(tasks.slice(0,12)),
  queueIncomplete:queue.incompleteTaskList,blockers:BLOCKERS,
  unresolvedIssueCodes:Object.freeze([...quality.issueCodes]),
  independentlyVerifiedSources:0,independentEvidenceEstablished:false,
  publisherByteAuthentication:false,sourceAccessApproved:false,
  sourceCollectionEnabled:false,marketDirectionEstablished:false,
  economicGrowthEstablished:false,marketVerdict:'NOT_ESTABLISHED',
  decisionReady:false,publicationEligible:false,
  productionReady:false,analystAutoRunAllowed:false,
  publisherSearchesExecuted:0,publisherDownloadsExecuted:0,
  paidModelCalls:0,d1ProductionWrites:0,cloudflareProductionWrites:0,
  scheduledChecksCreated:0,
 });
}
export function renderOfflineResearchWorkspaceMarkdown(report){
 const p=assertSafeReport(report),s=p.summary,lines=[
  '# CHUCK | Integrated Offline Research Workspace — NOT VERIFIED','',
  '**Data:** '+(p.origin==='fictional_demo'?'FICTIONAL DEMONSTRATION':'UNVERIFIED OPERATOR DATA'),
  '**Market:** '+md(p.research.market),
  '**Region:** '+md(p.research.region),
  '**Research question:** '+md(p.research.question),
  '**Snapshot (UTC):** '+md(p.asOf),
  '**Market conclusion:** NOT ESTABLISHED — no independent publisher evidence.','',
  '## Workspace overview','',
  '| Evidence cards | Declared roots | Reposted roots | P0/P1/P2 gaps | Manual activity | Verified claims |',
  '| ---: | ---: | ---: | ---: | ---: | ---: |',
  '| '+s.submittedSourceCards+' | '+s.declaredOriginalRoots+' | '+s.repeatedRootFamilies+
   ' | '+s.priorityP0+'/'+s.priorityP1+'/'+s.priorityP2+
   ' | '+s.manualActivityLogged+' | 0 |','',
  'Tasks proposed '+s.researchTasksProposed+
   ', displayed '+s.researchTasksDisplayed+', omitted '+s.researchTasksNotDisplayed+
   '. All logged work is operator activity, NOT verified research.','',
  '## Evidence quality by research angle','',
 ];
 for(const a of p.signals){
  lines.push('### '+md(a.signal),'',
   '- Cards: '+a.submittedSourceCards+
   '; declared originals: '+a.operatorDeclaredOriginals+
   '; publisher labels (not verified): '+a.publisherLabelsNotProof,
   '- Suppressed/missing: '+a.suppressedOrMissingMeasurements+
   '; stale/undated: '+a.staleOrUnknownPublisherDates,
   '- Possible opposing operator tags: '+
    (a.potentialOperatorTaggedOpposition?'YES, UNVERIFIED':'none established'),
   '- Research tasks: '+a.researchTasksDisplayed+
   '; human activity logged: '+a.operatorActivityLogged+
   '; untouched: '+a.stillAwaitingActivity+
   '; independently verified: 0');
  for(const code of a.issueCodes)
   lines.push('  - Diagnostic: '+md(code.replaceAll('_',' ')));
  lines.push('');
 }
 lines.push('## Next operator tasks (highest '+p.priorityFocus.length+')','');
 for(const t of p.priorityFocus){
  lines.push('### '+md(t.priority)+' · '+md(t.signal)+' · '+md(t.issueCode),'',
   '- Research question: '+md(t.question),
   '- Required independently inspected proof: '+md(t.requiredManualProof),
   '- Reported source IDs: '+
    (t.declaredSources.map(s=>md(s.sourceId)).join(', ')||'none'),
   '- Operator activity: '+md(t.activityOutcome??'not recorded')+
   '; independently resolved: NO');
  if(t.nextManualAction!==null)
   lines.push('- Operator next action: '+md(t.nextManualAction));
  lines.push('');
 }
 if(p.queueIncomplete)
  lines.push('**INCOMPLETE:** '+s.researchTasksNotDisplayed+
   ' additional proposed tasks are omitted, not reviewed.','');
 lines.push('## Hard blockers','');
 for(const code of p.blockers)lines.push('- '+md(code.replaceAll('_',' ')));
 lines.push('','**Execution:** 0 HTTP/search requests, 0 model/API calls, 0 scheduled checks, 0 production D1/Cloudflare writes. The Cloudflare $5 target is not an enforced billing cap.','');
 return lines.join('\n');
}
export function renderOfflineResearchWorkspaceHtml(report){
 const p=assertSafeReport(report),s=p.summary;
 const stat=(label,value)=>'<div class="stat"><strong>'+html(value)+
  '</strong><span>'+html(label)+'</span></div>';
 const angles=p.signals.map(a=>
  '<section class="panel"><div class="eyebrow">RESEARCH ANGLE</div><h2>'+
  html(a.signal)+'</h2><p>'+a.submittedSourceCards+' cards · '+
  a.operatorDeclaredOriginals+' declared original families · '+
  a.researchTasksDisplayed+' research gaps · '+
  a.operatorActivityLogged+' human logs</p>'+
  '<p><strong>Possible conflicting reports:</strong> '+
  (a.potentialOperatorTaggedOpposition?
   'Operator-tagged possible opposition, NOT verified':'None established in submitted matching scopes')+'</p>'+
  '<p>Missing/suppressed: '+a.suppressedOrMissingMeasurements+
  ' · Stale/undated: '+a.staleOrUnknownPublisherDates+'</p>'+
  '<details><summary>Evidence-quality issues</summary><ul>'+
  a.issueCodes.map(code=>'<li>'+html(code.replaceAll('_',' '))+'</li>').join('')+
  '</ul></details><p class="disclaimer">No independent market verification.</p></section>'
 ).join('');
 const cards=p.tasks.map(t=>
  '<article class="panel task"><div class="task-top"><span class="priority">'+
  html(t.priority)+'</span><span>'+html(t.signal)+'</span><span>'+
  html(t.activityOutcome??'AWAITING HUMAN REVIEW')+'</span></div>'+
  '<h3>'+html(t.issueCode.replaceAll('_',' '))+'</h3>'+
  '<p>'+html(t.question)+'</p><p><strong>Proof needed:</strong> '+
  html(t.requiredManualProof)+'</p>'+
  '<p><strong>Operator source IDs:</strong> '+
  html(t.declaredSources.map(ref=>ref.sourceId).join(', ')||'none')+'</p>'+
  (t.nextManualAction===null?'':'<p><strong>Operator next action (unverified):</strong> '+
    html(t.nextManualAction)+'</p>')+
  '<p class="disclaimer">NOT independently resolved; source and market gates remain blocked.</p></article>'
 ).join('');
 const blocked=p.blockers.map(x=>'<li>'+html(x.replaceAll('_',' '))+'</li>').join('');
 const css='*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Arial,sans-serif;color:#1c2d41;background:#f3f6fa}header{background:#162638;color:#fff;padding:42px 20px}header .inner,main{max-width:1140px;margin:auto}header h1{font-size:clamp(25px,3vw,36px);margin:6px 0}header p{color:#dce4ee;margin:5px 0}main{padding:22px 20px 64px}.eyebrow{font-size:11px;letter-spacing:.12em;font-weight:800;text-transform:uppercase;color:#61798a}header .eyebrow{color:#a1d0da}.warning{font-weight:700;color:#603900;background:#fff3dd;border-left:4px solid #a77b1a;padding:12px 15px;margin:12px 0 24px}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:12px}.stat{display:flex;flex-direction:column;background:white;border:1px solid #d6dfe9;border-radius:9px;padding:14px}.stat strong{font-size:27px}.stat span{font-size:12px;color:#516478}h2.section{font-size:22px;margin:32px 0 15px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px}.panel{background:#fff;border:1px solid #d7e0e9;border-radius:10px;padding:18px;overflow-wrap:anywhere}.panel h2{margin:0 0 8px}.panel h3{font-size:17px;margin:8px 0}.panel p{margin:9px 0}.disclaimer{font-size:12px;color:#815700}.task{margin:0 0 12px}.task-top{display:flex;gap:10px;flex-wrap:wrap;font-size:12px;color:#607587}.priority{font-weight:bold;color:#6c490e;border:1px solid #e7d19b;border-radius:5px;padding:0 7px}summary{cursor:pointer;font-weight:bold}li{margin:3px 0}.foot{margin-top:22px;font-size:13px;color:#52677b}';
 // Content is HTML-escaped and intentionally inert: no scripts,
 // external assets, images, links, forms, or network-capable elements.
 return '<!doctype html><html lang="en"><head><meta charset="utf-8">'+
  '<meta name="viewport" content="width=device-width, initial-scale=1">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; connect-src &#39;none&#39;; img-src &#39;none&#39;; form-action &#39;none&#39;; base-uri &#39;none&#39;">'+
  '<title>CHUCK | Offline Research Workspace - Unverified</title><style>'+css+
  '</style></head><body><header><div class="inner"><div class="eyebrow">CHUCK / Phase 2 / Source-only prototype</div>'+
  '<h1>Integrated research workspace</h1><p>Market: '+html(p.research.market)+
  ' · Region: '+html(p.research.region)+'</p><p>Research question: '+
  html(p.research.question)+'</p><p>Snapshot: '+html(p.asOf)+
  ' · '+(p.origin==='fictional_demo'?'FICTIONAL DEMONSTRATION':'OPERATOR NOTES — UNVERIFIED')+
  '</p></div></header><main><div class="warning">NOT VERIFIED · NO MARKET VERDICT · NO PUBLISHER REQUESTS · NO PRODUCTION ACCESS</div>'+
  '<div class="stats">'+stat('Evidence cards',s.submittedSourceCards)+
  stat('Declared original roots',s.declaredOriginalRoots)+
  stat('Reposted roots',s.repeatedRootFamilies)+
  stat('P0 research gaps',s.priorityP0)+stat('P1 research gaps',s.priorityP1)+
  stat('P2 research gaps',s.priorityP2)+
  stat('Human activity logs (unverified)',s.manualActivityLogged)+
  stat('Verified claims',0)+'</div><h2 class="section">Research angles</h2>'+
  '<div class="grid">'+angles+'</div><h2 class="section">Manual research worklist ('+
  s.researchTasksDisplayed+' displayed)</h2><p>Proposed tasks: '+
  s.researchTasksProposed+'; omitted by safety cap: '+
  s.researchTasksNotDisplayed+'. A human activity log does not clear any verification task.</p>'+
  cards+'<h2 class="section">Unresolved evidence and release gates</h2>'+
  '<div class="panel"><ul>'+blocked+'</ul></div>'+
  '<p class="foot">Offline, script-free HTML snapshot with no remote assets or links. No scraping, models, D1 or Workers. Sources are unverified operator assertions; Cloudflare $5/month is a goal, not a billing cap.</p>'+
  '</main></body></html>';
}
