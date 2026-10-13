// Build 10C — OFFLINE G.17 publisher verification worksheet.
// All human-entered statements are untrusted. No source approvals, network
// access, Cloudflare data writes, or executable collection policy exist here.
import {validateSourceCandidate} from './sourceRegistry.js';
import {validateExactHttpsDestination} from './offlineNetworkPolicy.js';
import {FRB_G17_MODE} from './offlineFrbG17Dataset.js';

export const FRB_SOURCE_REVIEW_VERSION='chmi-frb-g17-operator-review-v1';
export const FRB_SOURCE_PACKET_MODE='chmi-frb-g17-verification-gate-v1';
export const FRB_G17_SOURCE_ID='source_us_fed_motor_assemblies';
const HOST='www.federalreserve.gov';
const LANDING='https://www.federalreserve.gov/releases/g17/current/table3.htm';
const ROBOTS='https://www.federalreserve.gov/robots.txt';
const UTC=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const SHA256=/^[a-f0-9]{64}$/;
const CHECKS=Object.freeze([
 Object.freeze({id:'publisher_identity',label:'Publisher and official dataset ownership'}),
 Object.freeze({id:'exact_endpoint',label:'Exact machine-readable data endpoint and method'}),
 Object.freeze({id:'publication_date',label:'Official publisher release date and data freshness'}),
 Object.freeze({id:'revision_policy',label:'Historical revisions and update cadence'}),
 Object.freeze({id:'terms_and_reuse',label:'Publisher access terms, licence and intended reuse'}),
 Object.freeze({id:'robots_automation',label:'Current robots rules and automated access restrictions'}),
 Object.freeze({id:'units_and_methodology',label:'Measurement units, seasonal adjustment and geography'}),
 Object.freeze({id:'independent_corroboration',label:'Independent source and meaningful counter-evidence'}),
]);
const IDS=CHECKS.map(x=>x.id);
const MAX_REVIEW_AGE=30*86400000;

function exact(value,keys,label){
 if(value===null||typeof value!=='object'||Array.isArray(value)||
  Object.keys(value).length!==keys.length||
  Object.keys(value).some(k=>!keys.includes(k))||
  keys.some(k=>!Object.hasOwn(value,k)))
  throw new TypeError('Invalid '+label+' fields');
}
function utc(value){
 if(typeof value!=='string'||!UTC.test(value))throw new TypeError('Strict UTC date required');
 const ms=Date.parse(value);
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==value.slice(0,19))
  throw new TypeError('Invalid UTC timestamp');
 return ms;
}
function declaredDate(value,asOf){
 if(value===null)return null;
 const ms=typeof value==='string'&&DATE.test(value)?Date.parse(value+'T00:00:00Z'):NaN;
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==value||
  ms>asOf)
  throw new TypeError('Invalid or future operator-reported publisher date');
 return value;
}
function canonicalPublicUrl(url,publisherOnly){
 if(typeof url!=='string'||url.length>2048||url!==url.trim())
  throw new TypeError('Invalid manual review reference URL');
 let parsed;
 try{parsed=new URL(url);}catch{throw new TypeError('Invalid manual review reference URL');}
 if(parsed.search||parsed.hash||
  !validateExactHttpsDestination(url,url,parsed.hostname)||
  (publisherOnly&&parsed.hostname!==HOST))
  throw new TypeError('Only canonical public HTTPS review URLs are accepted');
 return url;
}
function note(value){
 return typeof value==='string'&&value===value.trim()&&
  value.length>=30&&value.length<=400&&
  !/[\u0000-\u001f\u007f<>]/.test(value);
}
function assertSourceCandidate(catalog){
 exact(catalog,['version','market','region','candidates'],'publisher catalog');
 if(catalog.version!=='chmi-publisher-first-catalog-v1'||
  catalog.market!=='Automotive'||catalog.region!=='USA'||
  !Array.isArray(catalog.candidates)||catalog.candidates.length<1||
  catalog.candidates.length>10)
  throw new TypeError('Wrong publisher-first market catalog');
 const matches=catalog.candidates.filter(c=>c?.source?.id===FRB_G17_SOURCE_ID);
 if(matches.length!==1)throw new TypeError('Missing or duplicate Federal Reserve G.17 source');
 const c=matches[0];
 exact(c,['signal','researchUse','reviewPriority','source','method'],'catalog entry');
 exact(c.source,['id','organization','hostname','sourceClass','allowedMethods','seedUrl'],'catalog source');
 if(c.signal!=='capacity'||c.method!=='public_html'||
  c.source.hostname!==HOST||c.source.seedUrl!==LANDING||
  c.source.sourceClass!=='official_statistics'||
  c.source.allowedMethods?.length!==1||
  c.source.allowedMethods[0]!=='public_html')
  throw new TypeError('Unsupported publisher or unreviewed G.17 landing page');
 const source=validateSourceCandidate(c.source);
 if(source.enabled!==false||source.reviewStatus!=='pending'||source.maxPagesPerDay!==0)
  throw new TypeError('Publisher catalog is not disabled');
 return source;
}
export function createFrbG17SourceReviewDraft(){
 return {
  version:FRB_SOURCE_REVIEW_VERSION,
  sourceId:FRB_G17_SOURCE_ID,
  claimedReleaseDate:null,
  candidateDataEndpointUrl:null,
  checks:Object.fromEntries(IDS.map(id=>[id,{
   state:'not_checked',referenceUrl:null,notes:null,checkedAt:null,
  }])),
 };
}
function checkDraft(review,asOf){
 exact(review,['version','sourceId','claimedReleaseDate','candidateDataEndpointUrl','checks'],'operator review');
 if(review.version!==FRB_SOURCE_REVIEW_VERSION||review.sourceId!==FRB_G17_SOURCE_ID)
  throw new TypeError('Wrong source or unsupported review version');
 exact(review.checks,IDS,'manual review checkpoints');
 const release=declaredDate(review.claimedReleaseDate,asOf);
 const endpoint=review.candidateDataEndpointUrl===null?null:
  canonicalPublicUrl(review.candidateDataEndpointUrl,true);
 const evaluated=[];
 for(const spec of CHECKS){
  const c=review.checks[spec.id];
  exact(c,['state','referenceUrl','notes','checkedAt'],'manual checkpoint');
  if(c.state!=='not_checked'&&c.state!=='operator_reported')
   throw new TypeError('Operator cannot self-approve a source checkpoint');
  if(c.state==='not_checked'){
   if(c.referenceUrl!==null||c.notes!==null||c.checkedAt!==null)
    throw new TypeError('Unchecked source fields must remain empty');
  }else{
   if(!note(c.notes))throw new TypeError('Operator report needs bounded explanation');
   const checked=utc(c.checkedAt);
   if(checked>asOf||checked<asOf-MAX_REVIEW_AGE)
    throw new TypeError('Operator report date must be recent and nonfuture');
   canonicalPublicUrl(c.referenceUrl,spec.id!=='independent_corroboration');
   const origin=new URL(c.referenceUrl).hostname;
   if(spec.id==='robots_automation'&&c.referenceUrl!==ROBOTS)
    throw new TypeError('Robots review must reference exact publisher robots.txt');
   if(spec.id==='independent_corroboration'&&origin===HOST)
    throw new TypeError('Corroboration should cite another publisher domain');
  }
  evaluated.push(Object.freeze({
   id:spec.id,label:spec.label,state:c.state,
   referenceUrl:c.referenceUrl,notes:c.notes,checkedAt:c.checkedAt,
   independentlyVerified:false,operatorAssertionOnly:c.state==='operator_reported',
  }));
 }
 if((release!==null)!==(review.checks.publication_date.state==='operator_reported'))
  throw new TypeError('Reported release date requires its evidence checkpoint');
 if((endpoint!==null)!==(review.checks.exact_endpoint.state==='operator_reported'))
  throw new TypeError('Reported endpoint requires its evidence checkpoint');
 return {release,endpoint,evaluated};
}
function datasetSummary(packet,source){
 if(packet===null)return null;
 if(!packet||packet.mode!==FRB_G17_MODE||
  packet.declaredSourceId!==source.id||
  packet.declaredReleaseReference!==LANDING||
  packet.publisherAuthenticityVerified!==false||
  packet.publicationDateVerified!==false||
  packet.licensedReuseVerified!==false||
  packet.robotsApprovalVerified!==false||
  packet.approvedCollectionEndpoint!==false||
  packet.sourceAccessApproved!==false||
  packet.eligibleAutomatedEvidence!==0||packet.networkRequests!==0||
  packet.cloudflareWrites!==0||packet.modelCalls!==0||
  !SHA256.test(packet.rawCsvSha256)||
  !Number.isInteger(packet.rawByteCount)||packet.rawByteCount<1||
  packet.rawByteCount>65536||
  !Number.isInteger(packet.monthCount)||packet.monthCount<12||
  !Number.isInteger(packet.observationCount)||packet.observationCount<1)
  throw new TypeError('Only a blocked, offline G.17 parser output can be linked');
 return Object.freeze({
  origin:'operator_supplied_file_only',sha256:packet.rawCsvSha256,
  rawByteCount:packet.rawByteCount,firstMonth:packet.earliestMonth,
  lastMonth:packet.latestMonth,monthCount:packet.monthCount,
  populatedValues:packet.observationCount,
  authenticatedPublisherBytes:false,verifiedMarketEvidence:false,
 });
}
export function buildFrbG17SourceVerification({catalog,review,localDataset=null,asOf}={}){
 const asOfMs=utc(asOf);
 const source=assertSourceCandidate(catalog);
 const entered=checkDraft(review,asOfMs);
 const localCsv=datasetSummary(localDataset,source);
 const reported=entered.evaluated.filter(c=>c.operatorAssertionOnly).length;
 const pending=entered.evaluated.filter(c=>!c.operatorAssertionOnly).map(c=>c.id);
 const blockers=Object.freeze([
  ...pending.map(id=>'manual_check_not_reported:'+id),
  'operator_claims_not_independently_attested',
  'publisher_bytes_not_authenticated',
  'publisher_release_date_not_independently_verified',
  'trusted_source_review_not_approved',
  'automated_access_rights_and_robots_not_authorized',
  'independent_release_gate_not_passed',
 ]);
 return Object.freeze({
  mode:FRB_SOURCE_PACKET_MODE,asOf,
  source:Object.freeze({
   id:source.id,organization:source.organization,hostname:source.hostname,
   landingPage:LANDING,reviewStatus:'pending',enabled:false,
  }),
  declaredReleaseDate:entered.release,
  proposedDataEndpointUrl:entered.endpoint,
  proposedEndpointVerified:false,
  localCsv,reviewChecks:Object.freeze(entered.evaluated),
  reportedCheckCount:reported,pendingCheckCount:pending.length,
  sourceStatus:'HUMAN_SOURCE_VERIFICATION_REQUIRED',
  blockers,
  plannedSafety:Object.freeze({
   proposedMaximumRequestsPerDay:1,activeMaximumRequestsPerDay:0,
   minimumIntervalSeconds:86400,maxResponseBytes:65536,
   requestTimeoutMs:10000,maxRedirects:0,
   executable:false,collectionEnabled:false,
  }),
  actualPublisherTermsVerified:false,actualRobotsPermissionVerified:false,
  publisherAuthenticityVerified:false,independentCorroborationVerified:false,
  trustedSourceApproval:false,sourceCollectionEnabled:false,
  analystEnabled:false,productionReady:false,publicationEligible:false,
  decisionReady:false,eligibleAutomatedEvidence:0,
  networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}
function md(value){
 return String(value).replace(/\\/g,'\\\\')
  .replace(/([*_\x60\[\]()|])/g,'\\$1')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
export function renderFrbG17SourceVerification(packet){
 if(!packet||packet.mode!==FRB_SOURCE_PACKET_MODE||
  packet.sourceStatus!=='HUMAN_SOURCE_VERIFICATION_REQUIRED'||
  packet.sourceCollectionEnabled!==false||packet.analystEnabled!==false||
  packet.productionReady!==false||packet.publicationEligible!==false||
  packet.decisionReady!==false||packet.networkRequests!==0||
  packet.cloudflareWrites!==0||packet.modelCalls!==0||
  !Array.isArray(packet.reviewChecks)||packet.reviewChecks.length!==CHECKS.length)
  throw new TypeError('Only blocked offline G.17 source packets are reportable');
 const out=[
  '# CHUCK | G.17 Publisher Review — NOT APPROVED','',
  '**Source:** '+md(packet.source.organization),
  '**Official documentation candidate:** '+md(packet.source.landingPage),
  '**As-of (operator clock, UTC):** '+md(packet.asOf),
  '**Operator-claimed publisher release date:** '+md(packet.declaredReleaseDate??'not supplied'),
  '**Candidate data endpoint:** '+md(packet.proposedDataEndpointUrl??'not identified'),
  '**Endpoint approved:** NO; source collection enabled: NO','',
  '## Manual review gates','',
 ];
 for(const x of packet.reviewChecks){
  out.push('- **'+md(x.label)+'**: '+(x.state==='operator_reported'?
   'OPERATOR-REPORTED ONLY (not verified)':'NOT CHECKED'));
  if(x.referenceUrl!==null)out.push('  - Reference provided: '+md(x.referenceUrl));
  if(x.notes!==null)out.push('  - Operator notes: '+md(x.notes));
 }
 out.push('','## Source-data link (local only)','');
 if(packet.localCsv)
  out.push('- Operator-supplied CSV SHA-256: '+packet.localCsv.sha256,
   '- Months: '+md(packet.localCsv.firstMonth)+' to '+md(packet.localCsv.lastMonth)+
   '; populated values: '+packet.localCsv.populatedValues,
   '- File parsing does NOT establish publisher authenticity or permissions.');
 else out.push('- No operator CSV supplied. No dataset-content claims established.');
 out.push('','## Release safeguards (not active)','',
  '- Proposed max publisher requests per day: 1; ACTIVE max: 0.',
  '- Minimum future interval: 86400 seconds; response cap: 65536 bytes.',
  '- Redirects: 0; timeout: 10000 ms; no approved endpoint is executable.',
  '- Operator statements, even when all eight fields are filled, never constitute an approval.','',
  '## Blocking issues','');
 for(const x of packet.blockers)out.push('- '+md(x));
 out.push('','**STATUS: HUMAN SOURCE VERIFICATION REQUIRED — NOT READY FOR AUTOMATED COLLECTION OR ANALYSIS.**',
  'Zero network requests, Cloudflare writes, deployments, or AI calls.','');
 return out.join('\n');
}
