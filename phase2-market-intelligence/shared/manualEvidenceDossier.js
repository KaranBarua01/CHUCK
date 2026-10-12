// Chuck Build 08B: offline, explicitly human-authored source observations.
// No publisher fetch, credentials, D1, verification claims, or model calls.
// Untrusted local documents never become verified evidence by being filled in.
import {createHash} from 'node:crypto';

export const DOSSIER_VERSION='chmi-manual-evidence-dossier-v1';
export const REVIEW_QUEUE_VERSION='chmi-offline-source-review-v1';
const STATUSES=new Set(['supports','contradicts','mixed','context_only']);
const CLOCK=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const REVIEW_ID=/^review_[a-f0-9]{24}$/;
const SAFE_ID=/^source_discovery_[a-z0-9_]{3,45}$/;
const UNCHECKED='not_checked';
const FIELDS=Object.freeze([
 'reviewId','sourceId','sourceUrl','publisherLabel',
 'claimSummary','publisherPublishedAt','observedSignalType','observedPolarity',
 'publisherIdentityReviewed','publisherRightsReviewed','originalArticleInspected',
 'marketRelevant','regionRelevant','primarySourceReferenced',
 'independentCorroborationReviewed','operatorNotes',
]);
const FIELDS_SET=new Set(FIELDS);
const requiredBool=['publisherIdentityReviewed','publisherRightsReviewed',
 'originalArticleInspected','marketRelevant','regionRelevant',
 'primarySourceReferenced','independentCorroborationReviewed'];

function assertObject(v,name){
 if(v===null||typeof v!=='object'||Array.isArray(v))
  throw new TypeError(name+' must be an object');
}
function assertFields(v,expected,name){
 assertObject(v,name);
 if(Object.keys(v).length!==expected.size||
  Object.keys(v).some(k=>!expected.has(k)))
  throw new TypeError(name+' contains unexpected or missing fields');
}
function time(value,name){
 if(typeof value!=='string'||!CLOCK.test(value))
  throw new TypeError(name+' must use strict UTC');
 const n=Date.parse(value);
 if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,19)!==value.slice(0,19))
  throw new TypeError('Invalid '+name+' timestamp');
 return n;
}
function line(v,min,max){
 return typeof v==='string'&&v===v.trim()&&v.length>=min&&v.length<=max&&
  !/[\u0000-\u001f\u007f<>]/.test(v);
}
function safeUrl(raw){
 if(typeof raw!=='string'||raw.length>2048||/[()<>\[\]\s]/.test(raw))return false;
 try{
  const url=new URL(raw);
  if(url.protocol!=='https:'||url.toString()!==raw||url.username||url.password||
   url.port||url.hash||!/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(url.hostname)||
   /(?:^|\.)(?:localhost|local|internal|onion|invalid|test)$/.test(url.hostname)||
   /^\d+(?:\.\d+){3}$/.test(url.hostname)||
   [...url.searchParams.keys()].some(k=>/^(?:token|key|api_key|access_token|secret|auth|password)$/i.test(k)))
   return false;
  return true;
 }catch{return false;}
}
function checkedQueue(queue){
 assertObject(queue,'Review queue');
 if(queue.mode!==REVIEW_QUEUE_VERSION||queue.status!=='NOT_READY'||
  queue.decisionReady!==false||queue.publishable!==false||
  queue.networkRequests!==0||queue.cloudflareWrites!==0||queue.modelCalls!==0||
  queue.providerIdentityAuthenticated!==false||
  !queue.summary||queue.summary.verifiedClaims!==0||
  queue.summary.eligibleEvidence!==0||
  !['bing','gdelt'].includes(queue.operatorDeclaredProvider)||
  !Array.isArray(queue.items)||queue.items.length>30)
  throw new TypeError('Only unverified, offline, pending source queues can be used');
 assertObject(queue.research,'Research request');
 if(!line(queue.research.market,3,120)||!line(queue.research.region,2,80)||
  !line(queue.research.question,10,500)||
  !Array.isArray(queue.research.signalTypes)||
  queue.research.signalTypes.length<1||queue.research.signalTypes.length>8||
  !Number.isInteger(queue.research.lookbackDays)||
  queue.research.lookbackDays<1||queue.research.lookbackDays>365)
  throw new TypeError('Review queue must identify a bounded research request');
 const clock=time(queue.asOf,'Queue capture');
 const byId=new Map(),urls=new Set();
 for(const item of queue.items){
  assertObject(item,'Review item');
  if(!REVIEW_ID.test(item.id)||!SAFE_ID.test(item.sourceId)||
   item.id!=='review_'+createHash('sha256').update(item.sourceId+'\n'+item.url).digest('hex').slice(0,24)||
   !safeUrl(item.url)||!line(item.title,3,240)||
   !line(item.publisher,3,160)||
   item.status!=='pending_operator_review'||item.publicationEligible!==false||
   item.claimVerified!==false||item.articleTextReviewed!==false||
   item.publisherVerified!==false||item.sourceAccessApproved!==false||
   item.publisherPublishedAt!==null||item.regionalRelevanceVerified!==false||
   !item.checks||Object.values(item.checks).some(v=>v!==UNCHECKED)||
   !queue.research.signalTypes.includes(item.searchLens)||
   time(item.capturedAt,'Review item capture')>clock+300000)
   throw new TypeError('Review item is not an unverified source link');
  if(byId.has(item.id)||urls.has(item.url))
   throw new TypeError('Duplicate review source identity or canonical URL');
  byId.set(item.id,item);urls.add(item.url);
 }
 return byId;
}

export function prepareManualEvidenceTemplate(queue){
 const byId=checkedQueue(queue);
 const observations=[...byId.values()].map(item=>Object.freeze({
  reviewId:item.id,sourceId:item.sourceId,sourceUrl:item.url,
  publisherLabel:item.publisher,
  claimSummary:null,publisherPublishedAt:null,
  observedSignalType:null,observedPolarity:'context_only',
  publisherIdentityReviewed:false,publisherRightsReviewed:false,
  originalArticleInspected:false,marketRelevant:null,regionRelevant:null,
  primarySourceReferenced:false,independentCorroborationReviewed:false,
  operatorNotes:null,
 }));
 return Object.freeze({
  version:DOSSIER_VERSION,asOf:queue.asOf,
  market:queue.research.market,region:queue.research.region,
  providerDeclared:queue.operatorDeclaredProvider,
  observations:Object.freeze(observations),
 });
}

function inspectObservation(v,item,queue,asOfMs){
 assertFields(v,FIELDS_SET,'Manual observation');
 if(v.reviewId!==item.id||v.sourceId!==item.sourceId||
  v.sourceUrl!==item.url||v.publisherLabel!==item.publisher)
  throw new TypeError('Observation source identity must exactly match the queued source');
 for(const key of requiredBool){
  if(v[key]!==null&&typeof v[key]!=='boolean')
   throw new TypeError('Invalid observation checklist value: '+key);
 }
 if(v.claimSummary!==null&&!line(v.claimSummary,20,450))
  throw new TypeError('Manual claim summary must be 20 to 450 safe characters');
 if(v.operatorNotes!==null&&!line(v.operatorNotes,5,450))
  throw new TypeError('Operator notes must be concise plain text');
 if(v.observedSignalType!==null&&
  !queue.research.signalTypes.includes(v.observedSignalType))
  throw new TypeError('Observed signal must match requested research angles');
 if(!STATUSES.has(v.observedPolarity))
  throw new TypeError('Invalid operator polarity');
 if(v.publisherPublishedAt!==null){
  const pub=time(v.publisherPublishedAt,'Publisher publication date');
  if(pub>asOfMs+300000)throw new TypeError('Publication date is after capture');
 }
 const humanClaim=v.claimSummary!==null;
 if(!humanClaim&&(v.observedSignalType!==null||v.observedPolarity!=='context_only'))
  throw new TypeError('Cannot assign factual polarity or signal without a manual claim');
 const dateKnown=v.publisherPublishedAt!==null;
 const withinPeriod=dateKnown&&Date.parse(v.publisherPublishedAt)>=
  asOfMs-queue.research.lookbackDays*86400000;
 const submitted=humanClaim||dateKnown||v.originalArticleInspected===true;
 const conditions={
  manualClaimProvided:humanClaim,
  articleManuallyInspected:v.originalArticleInspected===true,
  publisherIdentityAttested:v.publisherIdentityReviewed===true,
  publisherRightsAttested:v.publisherRightsReviewed===true,
  marketRelevanceAttested:v.marketRelevant===true,
  regionRelevanceAttested:v.regionRelevant===true,
  publisherDateWithinWindow:withinPeriod,
  primarySourceReferenceAttested:v.primarySourceReferenced===true,
  observedSignalProvided:v.observedSignalType!==null,
 };
 const needs=Object.entries(conditions).filter(([,ok])=>!ok).map(([key])=>key);
 return Object.freeze({
  reviewId:v.reviewId,sourceId:v.sourceId,sourceUrl:v.sourceUrl,
  publisherLabel:v.publisherLabel,headline:item.title,
  // Contents below are explicitly human-reported, NOT independently verified.
  humanClaimSummary:v.claimSummary,operatorSignal:v.observedSignalType,
  operatorPolarity:v.observedPolarity,operatorNotes:v.operatorNotes,
  publisherDateClaimed:v.publisherPublishedAt,
  dateWithinWindow:withinPeriod,manuallySubmitted:submitted,
  humanAttestationComplete:needs.length===0,
  incompleteChecks:Object.freeze(needs),
  independentlyVerified:false,eligibleAutomatedEvidence:false,
 });
}

export function assessManualEvidenceDossier(queue,input){
 const byId=checkedQueue(queue);
 assertObject(input,'Manual evidence dossier');
 if(Object.keys(input).length!==6||
  Object.keys(input).some(key=>!['version','asOf','market','region','providerDeclared','observations'].includes(key))||
  input.version!==DOSSIER_VERSION||input.asOf!==queue.asOf||
  input.market!==queue.research.market||input.region!==queue.research.region||
  input.providerDeclared!==queue.operatorDeclaredProvider||
  !Array.isArray(input.observations)||input.observations.length!==byId.size)
  throw new TypeError('Dossier must match the exact source-review queue');
 const asOfMs=time(queue.asOf,'Queue capture');
 const seen=new Set(),results=[];
 for(const observation of input.observations){
  const item=byId.get(observation?.reviewId);
  if(!item||seen.has(observation.reviewId))
   throw new TypeError('Unknown or duplicate reviewed source identity');
  seen.add(item.id);
  results.push(inspectObservation(observation,item,queue,asOfMs));
 }
 const complete=results.filter(r=>r.humanAttestationComplete);
 const sourceDomains=new Set(complete.map(r=>new URL(r.sourceUrl).hostname));
 const contradictory=complete.filter(r=>r.operatorPolarity==='contradicts').length;
 const blockers=[];
 if(!results.length)blockers.push('no_discovered_links');
 if(!complete.length)blockers.push('no_complete_manual_source_attestations');
 if(sourceDomains.size<2)blockers.push('fewer_than_two_source_domains_with_complete_attestations');
 if(contradictory===0)blockers.push('counter_evidence_not_attested');
 blockers.push('source_independence_not_verified_by_chuck');
 blockers.push('operator_claims_not_independently_verified');
 blockers.push('publisher_rights_not_technically_verified');
 blockers.push('automated_analysis_not_authorized');
 return Object.freeze({
  mode:'chmi-offline-evidence-readiness-v1',
  asOf:queue.asOf,market:queue.research.market,region:queue.research.region,
  summary:Object.freeze({
   totalQueuedSources:results.length,manuallySubmitted:results.filter(r=>r.manuallySubmitted).length,
   completeHumanAttestations:complete.length,
   completeAttestationDomains:sourceDomains.size,
   operatorTaggedContradictions:contradictory,
   independentlyVerifiedClaims:0,eligibleAutomatedEvidence:0,
  }),
  observations:Object.freeze(results),blockers:Object.freeze(blockers),
  humanReviewPacketAssembled:complete.length>=2&&sourceDomains.size>=2&&contradictory>0,
  analystAutoRunAllowed:false,marketDirectionEstablished:false,
  publicationEligible:false,decisionReady:false,status:'NOT_READY_FOR_AUTOMATED_ANALYSIS',
  networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}

function escaped(s){return String(s).replace(/\\/g,'\\\\').replace(/[\x60*_[\]()|]/g,'\\$&').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
export function renderManualEvidenceReadiness(report){
 if(!report||report.mode!=='chmi-offline-evidence-readiness-v1'||
  report.analystAutoRunAllowed!==false||report.publicationEligible!==false||
  report.decisionReady!==false||report.networkRequests!==0)
  throw new TypeError('Only a blocked offline readiness packet may be rendered');
 const s=report.summary;
 const out=['# CHUCK | Manual Evidence Dossier — ANALYSIS BLOCKED','',
  '**Market:** '+escaped(report.market),'**Region:** '+escaped(report.region),
  '**As of UTC:** '+report.asOf,
  '**Status:** '+report.status,'',
  '## Operator-submitted source metadata','',
  '- Queued article links: '+s.totalQueuedSources,
  '- Source records with manual entries: '+s.manuallySubmitted,
  '- Complete manual attestations (NOT independently verified): '+s.completeHumanAttestations,
  '- Domains associated with complete attestations: '+s.completeAttestationDomains,
  '- Contradictory claims tagged by operator: '+s.operatorTaggedContradictions,
  '- Independently verified factual claims: 0','',
  '## Unresolved readiness gates',''];
 for(const b of report.blockers)out.push('- '+b.replaceAll('_',' '));
 out.push('','## Source-by-source next checks','');
 if(!report.observations.length)out.push('No article links are available. No evidence can be promoted.');
 for(const r of report.observations){
  out.push('- ['+escaped(r.publisherLabel)+']('+r.sourceUrl+') — '+escaped(r.headline));
  out.push('  - '+r.reviewId+'; attestation complete: '+r.humanAttestationComplete);
  for(const check of r.incompleteChecks)out.push('  - Pending: '+check);
 }
 out.push('',
  '**Boundary:** Operator statements, publisher labels, rights checks and polarity tags are unverified local assertions. This packet neither grants crawling rights nor establishes facts. AI analysis, automatic publication, Cloudflare writes and model calls remain disabled.','');
 return out.join('\n');
}
