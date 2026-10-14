// BUILD_10J.2 - OFFLINE Census CBP 2023 provenance worksheet.
// Manual claims cannot authenticate source bytes. No network or cloud code.
export const REVIEW_VERSION='chmi-cbp23-provenance-review-v1';
export const PACKET_MODE='chmi-cbp23-provenance-packet-v1';
export const SOURCE_ID='census_cbp_state_2023';
export const CENSUS_ZIP='https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip';
export const LOCAL_SHA256='9fc306ecc4f9633092e2432c2db2acdf53798da0480e6f6beeb953d583b41ede';
const CHECKS=Object.freeze([
 {id:'publisher_release',label:'Official release identity and date'},
 {id:'archive_listing',label:'Official state archive listing and version'},
 {id:'layout_naics',label:'Record layout, NAICS vintage and suppressed values'},
 {id:'release_revisions',label:'Archive revisions, corrections and errata'},
 {id:'citation_reuse',label:'Published citation and intended reuse rules'},
 {id:'automation_access',label:'Automated access, robots and restrictions'},
 {id:'official_checksum',label:'Official published checksum or signature'},
].map(x=>Object.freeze(x)));
const IDS=CHECKS.map(x=>x.id);
const SHA256=/^[0-9a-f]{64}$/;
const UTC=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
function exact(obj,keys,name){
 if(!obj||typeof obj!=='object'||Array.isArray(obj)||
  Object.keys(obj).length!==keys.length||
  Object.keys(obj).some(k=>!keys.includes(k))||
  keys.some(k=>!Object.hasOwn(obj,k)))
  throw new TypeError('Invalid '+name+' fields');
}
function utc(t){
 if(typeof t!=='string'||!UTC.test(t))throw new TypeError('Strict UTC timestamp required');
 const ms=Date.parse(t);
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==t.slice(0,19))
  throw new TypeError('Invalid UTC timestamp');
 return ms;
}
function censusUrl(text){
 if(typeof text!=='string'||text.length>512||text!==text.trim()||
  /[\u0000-\u0020\u007f<>]/.test(text))
  throw new TypeError('Expected bounded canonical Census URL');
 let u;
 try{u=new URL(text);}catch{throw new TypeError('Invalid Census URL');}
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||
  !['www.census.gov','www2.census.gov'].includes(u.hostname)||u.href!==text)
  throw new TypeError('Only canonical public Census HTTPS citations permitted');
 return text;
}
function validNote(note){
 return typeof note==='string'&&note===note.trim()&&
  note.length>=30&&note.length<=400&&
  !/[\u0000-\u001f\u007f<>]/.test(note);
}
export function createCbp23ProvenanceReviewDraft(){
 return {
  version:REVIEW_VERSION,sourceId:SOURCE_ID,sourceZipUrl:CENSUS_ZIP,
  operatorClaimedOfficialSha256:null,
  checks:Object.fromEntries(IDS.map(id=>[id,{
   state:'not_checked',referenceUrl:null,notes:null,checkedAt:null,
  }])),
 };
}
function validateReview(review,asOf){
 exact(review,['version','sourceId','sourceZipUrl','operatorClaimedOfficialSha256','checks'],
  'review');
 if(review.version!==REVIEW_VERSION||review.sourceId!==SOURCE_ID||
  review.sourceZipUrl!==CENSUS_ZIP)
  throw new TypeError('Wrong source or provenance version');
 exact(review.checks,IDS,'review checkpoints');
 const checks=[];
 for(const spec of CHECKS){
  const c=review.checks[spec.id];
  exact(c,['state','referenceUrl','notes','checkedAt'],'manual checkpoint');
  if(!['not_checked','operator_reported'].includes(c.state))
   throw new TypeError('Only unchecked or operator-reported states allowed');
  if(c.state==='not_checked'){
   if(c.referenceUrl!==null||c.notes!==null||c.checkedAt!==null)
    throw new TypeError('Unchecked entries must have empty fields');
  }else{
   if(!validNote(c.notes))throw new TypeError('Explanatory note must be bounded');
   const reviewed=utc(c.checkedAt);
   if(reviewed>asOf||reviewed<asOf-30*86400000)
    throw new TypeError('Reported review timestamp is stale or future');
   censusUrl(c.referenceUrl);
   if(spec.id==='archive_listing'&&
    !c.referenceUrl.startsWith('https://www2.census.gov/programs-surveys/cbp/'))
    throw new TypeError('Archive listing must cite official CBP file host');
  }
  checks.push(Object.freeze({
   id:spec.id,label:spec.label,state:c.state,
   referenceUrl:c.referenceUrl,notes:c.notes,checkedAt:c.checkedAt,
   independentlyVerified:false,operatorAssertionOnly:c.state==='operator_reported',
  }));
 }
 const checksum=review.operatorClaimedOfficialSha256;
 if(checksum!==null&&
  (typeof checksum!=='string'||!SHA256.test(checksum)||
   review.checks.official_checksum.state!=='operator_reported'))
  throw new TypeError('Claimed checksum must be 64 lowercase hex with a manual official citation');
 return {checks,checksum};
}
function md(s){
 return String(s).replace(/\\/g,'\\\\')
  .replace(/([*_\x60[\]()|])/g,'\\$1')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
export function buildCbp23ProvenancePacket({review,asOf}={}){
 const result=validateReview(review,utc(asOf));
 const pending=result.checks.filter(c=>!c.operatorAssertionOnly);
 const claimed=result.checksum;
 return Object.freeze({
  mode:PACKET_MODE,asOf,
  source:Object.freeze({
   id:SOURCE_ID,publisher:'United States Census Bureau',
   canonicalArchiveUrl:CENSUS_ZIP,enabled:false,reviewStatus:'pending',
  }),
  officialPublishedMetadata:Object.freeze({
   releasePage:'https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html',
   releaseAnnouncement:'https://www.census.gov/programs-surveys/cbp/news-updates/updates/june-2025.html',
   directory:'https://www2.census.gov/programs-surveys/cbp/datasets/2023/',
   layout:'https://www.census.gov/programs-surveys/cbp/technical-documentation/record-layouts/state-record-layout.html',
   methodology:'https://www.census.gov/programs-surveys/cbp/technical-documentation/methodology.html',
   citation:'https://www.census.gov/about/policies/citation.html',
   documentedReleaseDate:'2025-06-26',reviewedOn:'2026-10-14',
   referenceYear:2023,naicsVintage:'2017',
   confidence:'OFFICIAL_PUBLISHED_METADATA_NOT_BYTE_ATTESTATION',
  }),
  operatorLocalEvidence:Object.freeze({
   evidenceClass:'OPERATOR_LOCAL_10I_PARSER_PROOF_NOT_PUBLISHER_AUTHENTICITY',
   zipSha256:LOCAL_SHA256,
   memberSha256:'41a4c6161fb9cc5c59a74fea80667ef5f6203ce9136ba4cc2696e7098095ab0c',
   expandedBytes:92967992,rowsInspected:348204,selectedRows:3,
   sourceBytesAuthenticated:false,
  }),
  operatorClaimedOfficialSha256:claimed,
  claimedHashTextComparison:claimed===null?'NO_MANUAL_CLAIM':
   claimed===LOCAL_SHA256?'UNVERIFIED_MANUAL_STRING_MATCH':'UNVERIFIED_MANUAL_STRING_MISMATCH',
  reviewChecks:Object.freeze(result.checks),
  reportedCount:result.checks.length-pending.length,pendingCount:pending.length,
  blockers:Object.freeze([
   ...pending.map(c=>'manual_check_not_reported:'+c.id),
   'official_checksum_or_signature_not_independently_authenticated',
   'operator_archive_origin_not_cryptographically_authenticated',
   'exact_publisher_archive_revision_and_errata_unverified',
   'publisher_access_and_reuse_not_approved',
   '2017_2022_naics_crosswalk_not_verified',
   'separate_operator_production_release_missing',
  ]),
  sourceStatus:'HUMAN_PROVENANCE_REVIEW_REQUIRED',
  archiveBytesAuthenticated:false,releaseVersionAuthenticated:false,
  publisherChecksumIndependentlyVerified:false,independentPublisherSignatureVerified:false,
  trustedSourceApproval:false,sourceCollectionEnabled:false,analystEnabled:false,
  productionReady:false,publicationEligible:false,economicGrowthInferenceAllowed:false,
  automatedPublisherRequests:0,cloudflareProductionWrites:0,modelCalls:0,
  eligibleAutomatedEvidence:0,
 });
}
export function renderCbp23ProvenancePacket(packet){
 if(!packet||packet.mode!==PACKET_MODE||
  packet.sourceStatus!=='HUMAN_PROVENANCE_REVIEW_REQUIRED'||
  packet.archiveBytesAuthenticated!==false||packet.releaseVersionAuthenticated!==false||
  packet.trustedSourceApproval!==false||packet.sourceCollectionEnabled!==false||
  packet.productionReady!==false||packet.publicationEligible!==false||
  packet.analystEnabled!==false||packet.automatedPublisherRequests!==0||
  packet.cloudflareProductionWrites!==0||packet.modelCalls!==0||
  packet.eligibleAutomatedEvidence!==0||
  !Array.isArray(packet.reviewChecks)||packet.reviewChecks.length!==CHECKS.length)
  throw new TypeError('Only blocked Census provenance packets may be rendered');
 const out=[
  '# CHUCK | CBP 2023 STATE ARCHIVE - NOT AUTHENTICATED','',
  '**Official ZIP candidate:** '+md(packet.source.canonicalArchiveUrl),
  '**Census publication date (metadata):** 2025-06-26',
  '**Reference year / NAICS vintage:** 2023 / 2017',
  '**As of:** '+md(packet.asOf),'',
  '## Evidence classes','',
  '- Census release/layout: publisher PUBLIC DOCUMENTATION only.',
  '- Build 10I local SHA-256: '+packet.operatorLocalEvidence.zipSha256,
  '- Local ZIP integrity does NOT authenticate Census release bytes.',
  '- Operator-claimed official digest: '+md(packet.operatorClaimedOfficialSha256??'NOT PROVIDED'),
  '- Claimed string comparison: '+md(packet.claimedHashTextComparison),
  '- Matching an operator-entered digest is NOT independent verification.','',
  '## Human-reported checkpoints (never approval)','',
 ];
 for(const c of packet.reviewChecks){
  out.push('- **'+md(c.label)+'**: '+
   (c.operatorAssertionOnly?'OPERATOR REPORTED ONLY':'NOT CHECKED'));
  if(c.referenceUrl!==null)out.push('  - Source: '+md(c.referenceUrl));
  if(c.notes!==null)out.push('  - Notes: '+md(c.notes));
 }
 out.push('','## Blocking issues','');
 for(const b of packet.blockers)out.push('- '+md(b));
 out.push('','**STATUS: SOURCE NOT AUTHENTICATED. LIVE COLLECTION OFF.**',
  'No publisher ZIP downloaded; no production D1, deployment, paid API or model calls.','');
 return out.join('\n');
}
