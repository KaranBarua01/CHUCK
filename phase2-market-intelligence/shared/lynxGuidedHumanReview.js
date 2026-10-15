// BUILD_10R: deterministic offline input adapter for human-reported research
// activity. The ORIGINAL accepted 10M/10N contracts remain authoritative.
// No source URL is fetched; records do not approve source identity or market claims.
import {QUALITY_INPUT_VERSION} from './offlineEvidenceQuality.js';
import {MANUAL_REVIEW_INPUT_VERSION,createOfflineHumanResearchDraft,prepareOfflineHumanResearchReport} from './offlineHumanResearchReview.js';
import {buildOfflineResearchWorkspace} from './offlineResearchWorkspace.js';

export const LYNX_REVIEW_ENTRY_VERSION='chmi-lynx-local-human-review-v1';
const FORM=['taskId','outcome','checkedOn','notes','limitations','nextAction','citations'];
const CITE=['url','title','section','publisherLabel','publishedOn'];
const OUTCOMES=new Set([
 'manual_document_checked','manual_conflict_noted',
 'manual_evidence_not_located','manual_deferred',
]);
const REQUIRE_POINTERS=new Set(['manual_document_checked','manual_conflict_noted']);
const DAY=/^\d{4}-\d{2}-\d{2}$/;
function error(message){throw new TypeError('LYNX offline human review: '+message);}
function exact(record,keys,label){
 if(!record||typeof record!=='object'||Array.isArray(record)||
  Object.keys(record).length!==keys.length||
  keys.some(k=>!Object.hasOwn(record,k))||
  Object.keys(record).some(k=>!keys.includes(k)))
  error(label+' has unexpected fields');
}
function clone(input){
 // Input must first pass 10M validation. Cloning protects the accepted
 // frozen pipeline report against subsequent user form mutations.
 return JSON.parse(JSON.stringify(input));
}
function day(value,label){
 if(typeof value!=='string'||!DAY.test(value))error(label+' needs YYYY-MM-DD');
 const instant=Date.parse(value+'T00:00:00Z');
 if(!Number.isFinite(instant)||new Date(instant).toISOString().slice(0,10)!==value)
  error('invalid '+label);
 return value;
}
function citation(c){
 exact(c,CITE,'operator citation');
 // The original 10M validator rechecks URL, identity, text bounds,
 // duplication and period; this adapter only normalizes blank date.
 return {url:c.url,title:c.title,section:c.section,
  publisherLabel:c.publisherLabel,
  publishedOn:c.publishedOn===null||c.publishedOn===''?null:
   day(c.publishedOn,'publication date')};
}
export function openLynxHumanReview(input){
 if(!input||typeof input!=='object'||Array.isArray(input))
  error('expected original offline 10K or 10M JSON, not a report');
 let draft;
 if(input.version===QUALITY_INPUT_VERSION)
  draft=createOfflineHumanResearchDraft(input);
 else if(input.version===MANUAL_REVIEW_INPUT_VERSION)
  draft=input;
 else
  error('only original 10K evidence or original 10M activity input can be reviewed');
 prepareOfflineHumanResearchReport(draft); // rejects mismatched tasks and forged approvals
 const normalized=clone(draft);
 buildOfflineResearchWorkspace(normalized);
 return normalized;
}
export function inspectLynxHumanReview(input){
 const report=prepareOfflineHumanResearchReport(input);
 const workspace=buildOfflineResearchWorkspace(input);
 if(report.summary.displayedTasks!==workspace.tasks.length||
  report.summary.operatorActivityLogged!==workspace.summary.manualActivityLogged||
  report.summary.stillAwaitingOperatorReview!==workspace.summary.untouchedResearchTasks)
  error('10M and 10N task accounting disagree');
 return {report,workspace};
}
export function recordLynxHumanReview(input,form){
 const {report}=inspectLynxHumanReview(input);
 exact(form,FORM,'form input');
 if(!report.entries.some(t=>t.taskId===form.taskId))
  error('review must belong to a displayed, existing research task');
 if(!OUTCOMES.has(form.outcome))
  error('unknown manual activity outcome');
 if(!Array.isArray(form.citations)||form.citations.length>3)
  error('at most three operator citation pointers');
 if(REQUIRE_POINTERS.has(form.outcome)&&form.citations.length<
  (form.outcome==='manual_conflict_noted'?2:1))
  error('inspected/conflicted activity requires one/two unverified citation pointers');
 if(!REQUIRE_POINTERS.has(form.outcome)&&form.citations.length!==0)
  error('deferred/not located outcomes cannot claim inspected citations');
 const record={
  taskId:form.taskId,
  outcome:form.outcome,
  // Human enters calendar day only. Midnight UTC is a normalizing
  // convention, NOT an assertion of observed check time.
  checkedAt:day(form.checkedOn,'reported check day')+'T00:00:00Z',
  notes:form.notes,
  limitations:form.limitations,
  nextAction:form.nextAction,
  citations:form.citations.map(citation),
 };
 const prior=input.reviews.filter(r=>r.taskId!==form.taskId);
 const updated={
  version:input.version,evidence:input.evidence,
  reviews:[...prior,record],
 };
 // Strict accepted 10M contract: no future/outside-90d checks,
 // unsupported URLs, re-used task IDs or trust promotions.
 inspectLynxHumanReview(updated);
 return clone(updated);
}
export function removeLynxHumanReview(input,taskId){
 const {report}=inspectLynxHumanReview(input);
 if(typeof taskId!=='string'||
  !report.entries.some(e=>e.taskId===taskId&&e.manualReview!==null))
  error('no logged human activity to remove for this task');
 const updated={
  version:input.version,evidence:input.evidence,
  reviews:input.reviews.filter(r=>r.taskId!==taskId),
 };
 inspectLynxHumanReview(updated);
 return clone(updated);
}
