// BUILD_10M: offline operator research-review ledger, never a verification gate.
// All tasks are regenerated from BUILD_10K input through accepted BUILD_10L.
// Notes, claimed documents and publisher identities are unverified human reports.
import {prepareOfflineEvidenceGapQueue} from './offlineEvidenceGapQueue.js';

export const MANUAL_REVIEW_INPUT_VERSION='chmi-offline-human-research-review-input-v1';
export const MANUAL_REVIEW_REPORT_MODE='chmi-offline-human-research-review-report-v1';
const INPUT_FIELDS=['version','evidence','reviews'];
const REVIEW_FIELDS=['taskId','outcome','checkedAt','notes','limitations','nextAction','citations'];
const CITE_FIELDS=['url','title','section','publisherLabel','publishedOn'];
const OUTCOMES=new Set([
 'manual_document_checked','manual_conflict_noted',
 'manual_evidence_not_located','manual_deferred',
]);
const NEED_CITATIONS=new Set(['manual_document_checked','manual_conflict_noted']);
const UTC=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const MAX_AGE_MS=90*86400000;
const MAX_CITATIONS=3;
const MAX_REVIEW_INPUTS=72;
function exact(value,expected,label){
 if(value===null||typeof value!=='object'||Array.isArray(value)||
  Object.keys(value).length!==expected.length||
  Object.keys(value).some(k=>!expected.includes(k))||
  expected.some(k=>!Object.hasOwn(value,k)))
  throw new TypeError('Invalid '+label+' fields');
}
function strictUtc(value){
 if(typeof value!=='string'||!UTC.test(value))
  throw new TypeError('Review timestamp must be a strict UTC second');
 const ms=Date.parse(value);
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==value.slice(0,19))
  throw new TypeError('Review timestamp has invalid calendar fields');
 return ms;
}
function dateOnly(value,asOf){
 if(value===null)return null;
 if(typeof value!=='string'||!DAY.test(value))
  throw new TypeError('Publication date must be YYYY-MM-DD or null');
 const ms=Date.parse(value+'T00:00:00Z');
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==value||
  ms>Date.parse(asOf)||ms<Date.parse('1990-01-01T00:00:00Z'))
  throw new TypeError('Publication date outside valid review period');
 return value;
}
function textValue(v,min,max,label){
 if(typeof v!=='string'||v.length<min||v.length>max||
  v.trim()!==v||/[\u0000-\u001f\u007f<>]/.test(v))
  throw new TypeError('Invalid human '+label+' text');
 return v;
}
function canonicalPublicUrl(v){
 if(typeof v!=='string'||v.length>512||v.trim()!==v||
  /[\u0000-\u0020\u007f<>\\]/.test(v))
  throw new TypeError('Invalid public HTTPS research citation');
 let u;
 try{u=new URL(v);}catch{throw new TypeError('Malformed research citation URL');}
 if(u.protocol!=='https:'||u.username||u.password||u.port||
  u.search||u.hash||u.href!==v||
  !/^[a-z0-9.-]+$/.test(u.hostname)||!u.hostname.includes('.')||
  u.hostname.startsWith('.')||u.hostname.endsWith('.')||
  u.hostname.endsWith('.local')||u.hostname.endsWith('.internal')||
  /^[0-9.]+$/.test(u.hostname)||u.hostname.includes('..')||
  !/^\/[A-Za-z0-9_./~+-]*$/.test(u.pathname))
  throw new TypeError('Citation needs canonical public HTTPS host and path without credentials/query/fragment');
 return v;
}
function validateCitation(c,asOf){
 exact(c,CITE_FIELDS,'research citation');
 return Object.freeze({
  url:canonicalPublicUrl(c.url),
  title:textValue(c.title,8,150,'citation title'),
  section:textValue(c.section,3,160,'table/section locator'),
  publisherLabel:textValue(c.publisherLabel,3,120,'publisher label'),
  publishedOn:dateOnly(c.publishedOn,asOf),
  assertedByOperatorOnly:true,
  urlFetched:false,sourceAuthenticated:false,contentVerified:false,
 });
}
function reviewEntry(record,task,asOf){
 exact(record,REVIEW_FIELDS,'operator review');
 if(record.taskId!==task.id||!OUTCOMES.has(record.outcome))
  throw new TypeError('Review task ID or outcome not allowed');
 const now=strictUtc(asOf),when=strictUtc(record.checkedAt);
 if(when>now||when<now-MAX_AGE_MS)
  throw new TypeError('Manual check must be within 90 days ending at the input asOf');
 const notes=textValue(record.notes,30,500,'notes');
 const limitations=textValue(record.limitations,30,500,'limitations');
 const nextAction=textValue(record.nextAction,30,500,'next step');
 if(!Array.isArray(record.citations)||record.citations.length>MAX_CITATIONS)
  throw new TypeError('At most three manual source pointers per reviewed task');
 if(NEED_CITATIONS.has(record.outcome)){
  if(record.citations.length<(record.outcome==='manual_conflict_noted'?2:1))
   throw new TypeError('Claim of document inspection needs source pointers');
 }else if(record.citations.length!==0)
  throw new TypeError('Deferred or not-located tasks cannot claim inspected citations');
 const citations=record.citations.map(c=>validateCitation(c,asOf));
 if(new Set(citations.map(c=>c.url)).size!==citations.length)
  throw new TypeError('Repeated citation URLs cannot imitate evidence multiplicity');
 return Object.freeze({
  taskId:task.id,signal:task.signal,priority:task.priority,
  issueCode:task.issueCode,
  outcome:record.outcome,checkedAt:record.checkedAt,
  notes,limitations,nextAction,citations:Object.freeze(citations),
  taskManualReviewLogged:true,
  taskFactuallyResolved:false,sourceIdentityVerified:false,
  citationsIndependentlyInspected:false,
  originalPublisherBytesAuthenticated:false,
  evidenceRightsCleared:false,sourceApproved:false,
  companyIdentificationAllowed:false,
  independentlyCorroborated:false,marketClaimApproved:false,
 });
}
export function createOfflineHumanResearchDraft(evidence){
 // Producing a draft must validate the underlying 10K/10L source first.
 prepareOfflineEvidenceGapQueue(evidence);
 return {version:MANUAL_REVIEW_INPUT_VERSION,evidence,reviews:[]};
}
export function prepareOfflineHumanResearchReport(input){
 exact(input,INPUT_FIELDS,'manual review input');
 if(input.version!==MANUAL_REVIEW_INPUT_VERSION)
  throw new TypeError('Unknown research review input version');
 const gap=prepareOfflineEvidenceGapQueue(input.evidence);
 if(!Array.isArray(input.reviews)||input.reviews.length>MAX_REVIEW_INPUTS)
  throw new TypeError('Only bounded operator research records are allowed');
 const lookup=new Map(gap.tasks.map(t=>[t.id,t]));
 const byId=new Map();
 for(const raw of input.reviews){
  if(!raw||typeof raw.taskId!=='string'||!lookup.has(raw.taskId)||
   byId.has(raw.taskId))
   throw new TypeError('Unknown, omitted or repeated research task reference');
  byId.set(raw.taskId,reviewEntry(raw,lookup.get(raw.taskId),gap.asOf));
 }
 const entries=Object.freeze(gap.tasks.map(t=>Object.freeze({
  taskId:t.id,priority:t.priority,signal:t.signal,
  issueCode:t.issueCode,question:t.question,
  requiredManualProof:t.requiredManualProof,
  scope:t.scope,sourceRefs:t.sourceRefs,
  manualReview:byId.get(t.id)??null,
  state:byId.has(t.id)?'OPERATOR_ACTIVITY_LOGGED_UNVERIFIED':
   'AWAITING_HUMAN_REVIEW',
  factVerified:false,sourcePermissionGranted:false,
  independentlyResolved:false,readyToPublish:false,
 })));
 const outcomes=Object.freeze(Object.fromEntries([...OUTCOMES].sort().map(k=>[
  k,entries.filter(e=>e.manualReview?.outcome===k).length,
 ])));
 const reported=entries.filter(x=>x.manualReview!==null).length;
 const total=gap.summary.totalProposed;
 const omitted=gap.summary.omittedForBound;
 const aggregate=Object.freeze({
  totalProposedResearchTasks:total,
  displayedTasks:entries.length,taskOverflow:omitted,
  operatorActivityLogged:reported,
  stillAwaitingOperatorReview:entries.length-reported,
  unlistedTasksNeverReviewedByThisProtocol:omitted,
  manualOutcomeCounts:outcomes,
  factuallyVerifiedTasks:0,independentlyAuthenticatedPublishers:0,
  trustedSourceApprovals:0,marketDecisionsApproved:0,
 });
 return Object.freeze({
  mode:MANUAL_REVIEW_REPORT_MODE,asOf:gap.asOf,origin:gap.origin,
  research:Object.freeze(gap.research),queueMode:gap.mode,
  queueStatus:gap.status,summary:aggregate,entries,
  unresolvedGlobalIssues:gap.unresolvedGlobalIssues,
  queueIncomplete:gap.incompleteTaskList,
  manualClaimsNeverPublisherProof:true,
  reportStatus:'OFFLINE_OPERATOR_ACTIVITY_LOG_NOT_SOURCE_VERIFICATION',
  factVerificationEstablished:false,publisherByteAuthentication:false,
  independentCorroborationEstablished:false,
  sourceAccessApproved:false,sourceCollectionEnabled:false,
  marketDirectionEstablished:false,economicGrowthEstablished:false,
  decisionReady:false,publicationEligible:false,productionReady:false,
  paidServicesAllowed:false,companyReidentificationAllowed:false,
  scheduledChecks:0,sourceRequests:0,searchRequests:0,modelCalls:0,
  productionD1Writes:0,cloudflareWrites:0,
 });
}
function safe(s){
 return String(s).replace(/\\/g,'\\\\').replace(/([*_\x60[\]()|])/g,'\\$1')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
export function renderOfflineHumanResearchReport(p){
 if(!p||p.mode!==MANUAL_REVIEW_REPORT_MODE||
  p.reportStatus!=='OFFLINE_OPERATOR_ACTIVITY_LOG_NOT_SOURCE_VERIFICATION'||
  p.manualClaimsNeverPublisherProof!==true||
  p.factVerificationEstablished!==false||
  p.publisherByteAuthentication!==false||
  p.independentCorroborationEstablished!==false||
  p.sourceAccessApproved!==false||p.sourceCollectionEnabled!==false||
  p.marketDirectionEstablished!==false||
  p.economicGrowthEstablished!==false||p.decisionReady!==false||
  p.publicationEligible!==false||p.productionReady!==false||
  p.paidServicesAllowed!==false||p.companyReidentificationAllowed!==false||
  p.scheduledChecks!==0||p.sourceRequests!==0||p.searchRequests!==0||
  p.modelCalls!==0||p.productionD1Writes!==0||p.cloudflareWrites!==0||
  !Array.isArray(p.entries)||p.entries.length>MAX_REVIEW_INPUTS||
  p.entries.some(e=>e.factVerified!==false||
   e.sourcePermissionGranted!==false||e.readyToPublish!==false||
   e.independentlyResolved!==false||
   !['AWAITING_HUMAN_REVIEW','OPERATOR_ACTIVITY_LOGGED_UNVERIFIED'].includes(e.state)||
   (e.manualReview===null&&e.state!=='AWAITING_HUMAN_REVIEW')||
   (e.manualReview!==null&&(
    e.state!=='OPERATOR_ACTIVITY_LOGGED_UNVERIFIED'||
    !OUTCOMES.has(e.manualReview.outcome)||
    e.manualReview.taskFactuallyResolved!==false||
    e.manualReview.originalPublisherBytesAuthenticated!==false||
    e.manualReview.sourceApproved!==false||
    e.manualReview.marketClaimApproved!==false||
    e.manualReview.citationsIndependentlyInspected!==false||
    e.manualReview.sourceIdentityVerified!==false||
    e.manualReview.independentlyCorroborated!==false||
    !Array.isArray(e.manualReview.citations)||
    e.manualReview.citations.some(c=>
     c.urlFetched!==false||c.contentVerified!==false||
     c.sourceAuthenticated!==false||c.assertedByOperatorOnly!==true)))))
  throw new TypeError('Cannot render approved or executable manual review packet');
 const s=p.summary;
 const lines=[
  '# CHUCK | Manual Research Activity — UNVERIFIED','',
  '**Input:** '+(p.origin==='fictional_demo'?'FICTIONAL DEMONSTRATION':
    'UNVERIFIED OPERATOR SUBMISSIONS'),
  '**Market:** '+safe(p.research.market),
  '**Research question:** '+safe(p.research.question),
  '**As of:** '+p.asOf,
  '**Warning:** A human looking at a document is NOT independent authentication of its publisher bytes, claims, reuse rights or market direction.','',
  '## Activity (NOT independent factual verification)','',
  '- Queue proposed '+s.totalProposedResearchTasks+
   ' tasks; displayed '+s.displayedTasks+
   '; overflow '+s.taskOverflow,
  '- Logged manual activity: '+s.operatorActivityLogged+
   '; awaiting review: '+s.stillAwaitingOperatorReview,
  '- Verified tasks: 0; source approvals: 0; market decisions: 0','',
 ];
 for(const e of p.entries){
  lines.push('### '+safe(e.taskId)+' ('+safe(e.priority)+')','',
   '- Diagnostic: '+safe(e.issueCode),
   '- Required proof: '+safe(e.requiredManualProof),
   '- State: '+e.state);
  if(e.manualReview!==null){
   const r=e.manualReview;
   lines.push('- Human-reported outcome: '+safe(r.outcome),
    '- Reported date: '+safe(r.checkedAt),
    '- Notes: '+safe(r.notes),
    '- Limitations: '+safe(r.limitations),
    '- Next manual step: '+safe(r.nextAction));
   for(const c of r.citations)
    lines.push('  - Unverified citation: '+safe(c.title)+'; '+safe(c.publisherLabel)+
     '; '+safe(c.section)+'; '+safe(c.url)+
     '; publication date '+safe(c.publishedOn??'UNKNOWN'));
  }
  lines.push('');
 }
 if(p.queueIncomplete)
  lines.push('**INCOMPLETE QUEUE:** '+s.taskOverflow+
   ' proposed lower-priority tasks were never represented by the bounded queue.','');
 lines.push('## Remaining non-delegable gates','');
 for(const issue of p.unresolvedGlobalIssues)
  lines.push('- '+safe(issue.replaceAll('_',' ')));
 lines.push('','**No promoted source, factual verification, publication, industry direction or production collection.** Separate access/reuse review and an independent validation process are required for any real publisher bytes or economic claim.','',
  '**Execution:** 0 publisher requests, 0 search queries, 0 model calls, 0 production D1/Cloudflare writes, 0 scheduled checks.','');
 return lines.join('\n');
}
