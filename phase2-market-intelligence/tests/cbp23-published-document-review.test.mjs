import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 inspectCbp23OfficialDocumentEvidence,
 renderCbp23OfficialDocumentEvidence,
 PUBLISHED_REVIEW_MODE,PUBLISHED_REVIEW_STATUS,
} from '../shared/cbp23PublishedSourceReview.js';
import {CENSUS_ZIP} from '../shared/cbp23SourceProvenance.js';
const read=()=>JSON.parse(readFileSync(
 new URL('../docs/CBP23_OFFICIAL_DOCUMENT_EVIDENCE_11E.json',import.meta.url),
 'utf8'));
const run=data=>inspectCbp23OfficialDocumentEvidence(data??read());

test('11E: exact Census source-document snapshot is valid, but NEVER producer or source authorization',()=>{
 const data=read(),r=run(data);
 assert.equal(r.mode,PUBLISHED_REVIEW_MODE);
 assert.equal(r.status,PUBLISHED_REVIEW_STATUS);
 assert.equal(r.sourceId,'census_cbp_state_2023');
 assert.equal(r.officialArchiveCandidateUrl,CENSUS_ZIP);
 assert.equal(r.researchAsOfDateUTC,'2026-10-16');
 assert.equal(r.officialReferenceYear,2023);
 assert.equal(r.declaredNaicsVintage,'2017');
 assert.equal(r.documentedPublisherReleaseDate,'2025-06-26');
 assert.equal(r.recordCount,10);
 assert.equal(r.requiredUnresolvedGates,10);
 assert.equal(r.localDocumentFingerprintSha256.length,64);
 assert.equal(r.originalPublisherBytesAuthenticated,false);
 assert.equal(r.currentWww2RobotsAccessVerified,false);
 assert.equal(r.originalArchiveEditionAuthenticated,false);
 assert.equal(r.bulkZipRightsCleared,false);
 assert.equal(r.officialReleaseErrataChainComplete,false);
 assert.equal(r.rightToFetchApproved,false);
 assert.equal(r.sourcePublicationApproved,false);
 assert.equal(r.reporterWebsiteContentNotCryptographicCensusReceipt,true);
 assert.equal(r.originalZipDownloaded,false);
 assert.equal(r.collectorRequests,0);
 assert.equal(r.productionD1Writes,0);
 assert.equal(r.cloudflareDeploys,0);
 assert.equal(r.newSpendUsd,0);
 assert.equal(r.aiCalls,0);
 assert.match(renderCbp23OfficialDocumentEvidence(data,r),/BLOCKED/);
 assert.match(renderCbp23OfficialDocumentEvidence(data,r),/One-shot GET authorization:\*\* ZERO/);
});

test('11E: official 2023 release and static ZIP directory are observed without reading file bytes',()=>{
 const data=read();
 const release=data.publisherDocuments.find(x=>x.id==='dataset_release');
 const directory=data.publisherDocuments.find(x=>x.id==='archive_directory');
 assert.equal(release.url,'https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html');
 assert.equal(directory.url,'https://www2.census.gov/programs-surveys/cbp/datasets/2023/');
 assert.match(release.conclusion,/2025-06-26/);
 assert.match(directory.conclusion,/cbp23st.zip/);
 assert.match(directory.conclusion,/rounded size 11M/);
 assert.equal(data.exactArchiveCandidateUrl,CENSUS_ZIP);
 assert.equal(data.originalZipDownloadedThisBuild,false);
 assert.equal(data.exactArchiveSignedDigestAttested,false);
 assert.equal(data.publisherReleaseRevisionsComplete,false);
});

test('11E: site-specific www2 robots could not be retrieved and www hostname is not equivalent',()=>{
 const data=read();
 const docs=data.publisherDocuments;
 assert.equal(docs.find(x=>x.id==='www2_robots_exact_host').observation,
  'INACCESSIBLE_TO_REVIEW_BROWSER');
 assert.equal(docs.find(x=>x.id==='www_robots_different_host').observation,
  'VISIBLE_BUT_DIFFERENT_HOST');
 assert.equal(data.realWww2RobotsFetchedAndVerified,false);
 assert.equal(data.staticZipAutomatedDownloadRightsIndependentlyCleared,false);
 assert.equal(data.apiTermsGrantZipCrawlingRights,false);
 assert.equal(data.authorizationGates.find(x=>
  x.id==='exact_www2_robots_and_automation_rules').status,'BLOCKED');
});

test('11E: public release listing and citation policy do not prove rights or original version',()=>{
 const data=read();
 assert.equal(data.documentedPublicDistributionPagePresent,true);
 assert.equal(data.originalPublisherEditionAndErrataAuthenticated,false);
 assert.equal(data.externalDocumentReviewGrantsCollection,false);
 assert.equal(data.local10IHashIsPublisherSignature,false);
 assert.equal(data.sourceRegistrationAllowed,false);
 assert.equal(data.analystAutoRunAllowed,false);
 assert.equal(data.publicationEligible,false);
 assert.equal(data.miProductionReady,false);
 assert.ok(data.publisherDocuments.find(x=>x.id==='general_errata')
  .observation==='DYNAMIC_PAGE_INCONCLUSIVE');
 assert.ok(data.authorizationGates.every(x=>x.status==='BLOCKED'&&
  x.independentlyCleared===false));
});

test('11E: falsified permission, trust, original ZIP download or real-spend booleans reject',()=>{
 const original=read();
 for(const [field,value] of [
  ['exactArchiveSignedDigestAttested',true],
  ['originalPublisherBytesAuthenticated',true],
  ['originalPublisherEditionAndErrataAuthenticated',true],
  ['realWww2RobotsFetchedAndVerified',true],
  ['staticZipAutomatedDownloadRightsIndependentlyCleared',true],
  ['apiTermsGrantZipCrawlingRights',true],
  ['publisherReleaseRevisionsComplete',true],
  ['local10IHashIsPublisherSignature',true],
  ['externalDocumentReviewGrantsCollection',true],
  ['exactSourceOperatorOneGetApproved',true],
  ['originalZipDownloadedThisBuild',true],
  ['sourceRegistrationAllowed',true],
  ['publicationEligible',true],
  ['miProductionReady',true],
  ['totalCollectorPublisherRequests',1],
  ['d1Writes',1],['workerDeploys',1],['modelCalls',1],
  ['newBilledSpendAuthorizedUsd',0.01],
  ['enforceableHardBillingCap',true],
 ]){
  assert.throws(()=>run({...original,[field]:value}),TypeError,field);
 }
});

test('11E: report cannot substitute another Census file, new reference year, funding or expanded attempt limit',()=>{
 const original=read();
 for(const [field,value] of [
  ['exactArchiveCandidateUrl','https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23co.zip'],
  ['sourceId','census_cbp_2024'],
  ['documentedPublisherReleaseDate','2026-10-16'],
  ['declaredNaicsVintage','2022'],
  ['declaredReferenceYear',2024],
  ['proposedZipMaxBytes',50000000],
  ['proposedTimeoutMs',120000],
  ['proposedRetries',1],
  ['proposedRedirects',1],
  ['proposedMaxAttempts',2],
  ['proposedCloudflareTargetUsdMonthly',500],
  ['researchAsOfDateUTC','2030-01-01'],
 ]){
  assert.throws(()=>run({...original,[field]:value}),TypeError,field);
 }
});

test('11E: only exact official documentary URLs and bounded notes, not alternate hosts or signed-looking hashes',()=>{
 const original=read();
 const cases=[
  {...original,publisherDocuments:original.publisherDocuments.slice(1)},
  {...original,publisherDocuments:[
   {...original.publisherDocuments[0],url:'https://www.census.gov.evil.invalid/data/datasets/2023/econ/cbp/2023-cbp.html'},
   ...original.publisherDocuments.slice(1)]},
  {...original,publisherDocuments:[
   {...original.publisherDocuments[0],observation:'CENSUS_PUBLISHER_BYTES_AUTHENTICATED'},
   ...original.publisherDocuments.slice(1)]},
  {...original,publisherDocuments:[
   {...original.publisherDocuments[1],url:CENSUS_ZIP},
   ...original.publisherDocuments.slice(2)]},
  {...original,publisherDocuments:[
   {...original.publisherDocuments[0],approval:true},
   ...original.publisherDocuments.slice(1)]},
  {...original,publisherDocuments:[
   {...original.publisherDocuments[0],conclusion:'short'},
   ...original.publisherDocuments.slice(1)]},
 ];
 for(const packet of cases)assert.throws(()=>run(packet),TypeError);
});

test('11E: extra or missing approval gates, reordered gates and changed status all fail',()=>{
 const original=read();
 const g=original.authorizationGates;
 const changed=[
  {...original,authorizationGates:g.slice(1)},
  {...original,authorizationGates:[...g].reverse()},
  {...original,authorizationGates:[
   {...g[0],status:'APPROVED'},...g.slice(1)]},
  {...original,authorizationGates:[
   {...g[0],independentlyCleared:true},...g.slice(1)]},
  {...original,authorizationGates:[
   {...g[0],operatorAuthorized:true},...g.slice(1)]},
  {...original,sourceApproved:true},
 ];
 for(const packet of changed)assert.throws(()=>run(packet),TypeError);
});

test('11E: documentary summary cannot be forged or treated as source signed',()=>{
 const original=read(),r=run(original);
 for(const altered of [
  {...r,bulkZipRightsCleared:true},
  {...r,sourcePublicationApproved:true},
  {...r,collectorRequests:1},
  {...r,localDocumentFingerprintSha256:'0'.repeat(64)},
  {...r,status:'TRUSTED_CENSUS_RELEASE'},
  {...r,reporterWebsiteContentNotCryptographicCensusReceipt:false},
 ])assert.throws(()=>renderCbp23OfficialDocumentEvidence(original,altered),TypeError);
});

test('11E: no actual network, Worker, D1, LYNX or model entrypoint in policy-review-only module',()=>{
 const source=readFileSync(new URL(
  '../shared/cbp23PublishedSourceReview.js',import.meta.url),'utf8');
 assert.doesNotMatch(source,
  /\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 assert.doesNotMatch(source,
  /new\s+Request\s*\(|\blocalStorage\b|\bsessionStorage\b/);
 assert.equal(read().totalCollectorPublisherRequests,0);
});
