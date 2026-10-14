import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync,symlinkSync}
 from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 PACKET_MODE,CENSUS_ZIP,LOCAL_SHA256,
 createCbp23ProvenanceReviewDraft,buildCbp23ProvenancePacket,
 renderCbp23ProvenancePacket,
} from '../shared/cbp23SourceProvenance.js';

const ASOF='2026-10-14T13:00:00Z';
const CHECKED='2026-10-14T12:00:00Z';
const OFFICIAL='https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html';
const DIRECTORY='https://www2.census.gov/programs-surveys/cbp/datasets/2023/';
const CLI=fileURLToPath(new URL('../scripts/review-cbp23-provenance.mjs',import.meta.url));
const make=(x={})=>buildCbp23ProvenancePacket({
 review:createCbp23ProvenanceReviewDraft(),asOf:ASOF,...x,
});
function reported(review,key,url=OFFICIAL,notes=
 'Operator cited an official page. This is a manual claim, not government byte authentication.'){
 review.checks[key]={state:'operator_reported',referenceUrl:url,notes,checkedAt:CHECKED};
 return review;
}

test('10J.2 default packet has seven unchecked gates and no authentic source',()=>{
 const p=make();
 assert.equal(p.mode,PACKET_MODE);
 assert.equal(p.source.canonicalArchiveUrl,CENSUS_ZIP);
 assert.equal(p.reviewChecks.length,7);
 assert.equal(p.pendingCount,7);
 assert.equal(p.reportedCount,0);
 assert.equal(p.officialPublishedMetadata.referenceYear,2023);
 assert.equal(p.officialPublishedMetadata.naicsVintage,'2017');
 assert.equal(p.operatorLocalEvidence.zipSha256,LOCAL_SHA256);
 assert.equal(p.operatorLocalEvidence.rowsInspected,348204);
 assert.equal(p.operatorLocalEvidence.sourceBytesAuthenticated,false);
 for(const k of ['archiveBytesAuthenticated','releaseVersionAuthenticated',
  'publisherChecksumIndependentlyVerified','independentPublisherSignatureVerified',
  'trustedSourceApproval','sourceCollectionEnabled','analystEnabled',
  'productionReady','publicationEligible','economicGrowthInferenceAllowed'])
  assert.equal(p[k],false,k);
 for(const k of ['automatedPublisherRequests','cloudflareProductionWrites',
  'modelCalls','eligibleAutomatedEvidence'])assert.equal(p[k],0,k);
 assert.match(renderCbp23ProvenancePacket(p),/NOT AUTHENTICATED/);
});
test('even all manually reported checks and matching SHA cannot self-approve',()=>{
 const review=createCbp23ProvenanceReviewDraft();
 for(const key of Object.keys(review.checks))
  reported(review,key,key==='archive_listing'?DIRECTORY:OFFICIAL);
 review.operatorClaimedOfficialSha256=LOCAL_SHA256;
 const p=make({review});
 assert.equal(p.pendingCount,0);
 assert.equal(p.reportedCount,7);
 assert.equal(p.claimedHashTextComparison,'UNVERIFIED_MANUAL_STRING_MATCH');
 assert.equal(p.archiveBytesAuthenticated,false);
 assert.equal(p.releaseVersionAuthenticated,false);
 assert.equal(p.publisherChecksumIndependentlyVerified,false);
 assert.equal(p.trustedSourceApproval,false);
 assert.equal(p.sourceCollectionEnabled,false);
 assert.equal(p.eligibleAutomatedEvidence,0);
 assert.ok(p.blockers.some(b=>b.includes('not_independently_authenticated')));
 assert.match(renderCbp23ProvenancePacket(p),/OPERATOR REPORTED ONLY/);
});
test('different manually claimed digest is only a string mismatch',()=>{
 const r=createCbp23ProvenanceReviewDraft();
 reported(r,'official_checksum');
 r.operatorClaimedOfficialSha256='a'.repeat(64);
 const p=make({review:r});
 assert.equal(p.claimedHashTextComparison,'UNVERIFIED_MANUAL_STRING_MISMATCH');
 assert.equal(p.archiveBytesAuthenticated,false);
});
test('forged approvals, swapped source and non-Census links fail closed',()=>{
 const base=createCbp23ProvenanceReviewDraft();
 const edits=[
  r=>r.trustedSourceApproval=true,
  r=>r.version='bad',
  r=>r.sourceId='other',
  r=>r.sourceZipUrl='https://example.com/cbp23st.zip',
  r=>r.sourceZipUrl=CENSUS_ZIP+'?token=bad',
  r=>r.checks.publisher_release.state='verified',
  r=>r.checks.publisher_release.state='approved',
  r=>r.checks.publisher_release.referenceUrl=OFFICIAL,
  r=>r.checks.extra={state:'not_checked'},
  r=>reported(r,'publisher_release','http://www.census.gov/a'),
  r=>reported(r,'publisher_release','https://localhost/a'),
  r=>reported(r,'publisher_release','https://www.census.gov.evil.example/a'),
  r=>reported(r,'publisher_release','https://user:pw@www.census.gov/a'),
  r=>reported(r,'publisher_release','https://www.census.gov/a?token=x'),
  r=>reported(r,'publisher_release','https://www.census.gov/a#fragment'),
  r=>reported(r,'publisher_release','https://www.census.gov:8080/a'),
  r=>reported(r,'archive_listing',OFFICIAL),
  r=>reported(r,'publisher_release',OFFICIAL,'short'),
  r=>{reported(r,'publisher_release');r.checks.publisher_release.checkedAt='2025-01-01T00:00:00Z';},
  r=>{reported(r,'publisher_release');r.checks.publisher_release.checkedAt='2026-10-14T14:00:00Z';},
  r=>r.operatorClaimedOfficialSha256=LOCAL_SHA256,
  r=>{reported(r,'official_checksum');r.operatorClaimedOfficialSha256='xyz';},
 ];
 for(const edit of edits){
  const r=structuredClone(base);edit(r);
  assert.throws(()=>make({review:r}),TypeError,String(edit));
 }
 for(const bad of ['bad','2026-02-30T00:00:00Z',
  '2026-10-14T13:00Z','2026-10-14T13:00:00+00:00'])
  assert.throws(()=>make({asOf:bad}),TypeError);
});
test('report notes remain escaped and approval fields cannot be forged',()=>{
 const r=createCbp23ProvenanceReviewDraft();
 reported(r,'publisher_release',OFFICIAL,
  'Operator note includes **formatting** and [a link](https://example.com). Unverified.');
 const packet=make({review:r});
 const rendered=renderCbp23ProvenancePacket(packet);
 assert.match(rendered,/NOT AUTHENTICATED/);
 assert.doesNotMatch(rendered,/\*\*formatting\*\*/);
 assert.throws(()=>renderCbp23ProvenancePacket({...packet,productionReady:true}),TypeError);
});
test('default CLI produces only a blocked stdout report; help is read-only',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10j-default-'));
 try{
  const proc=spawnSync(process.execPath,[CLI,'--as-of',ASOF],
   {cwd:dir,encoding:'utf8'});
  assert.equal(proc.status,0,proc.stderr);
  assert.match(proc.stdout,/SOURCE NOT AUTHENTICATED/);
  assert.equal(existsSync(join(dir,'cbp23st.zip')),false);
  assert.equal(existsSync(join(dir,'draft.cbp-provenance-review.json')),false);
  const help=spawnSync(process.execPath,[CLI,'--help'],{cwd:dir,encoding:'utf8'});
  assert.equal(help.status,0,help.stderr);
  assert.match(help.stdout,/Strictly offline/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('CLI draft and blocked packet are opt-in, no-clobber and safe to re-read',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10j-write-'));
 try{
  const args=['--as-of',ASOF,
   '--save-draft-file','sample.cbp-provenance-review.json',
   '--save-packet-file','sample.cbp-provenance-packet.json'];
  const proc=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(proc.status,0,proc.stderr);
  const draft=JSON.parse(readFileSync(join(dir,args[3]),'utf8'));
  const p=JSON.parse(readFileSync(join(dir,args[5]),'utf8'));
  assert.equal(draft.sourceZipUrl,CENSUS_ZIP);
  assert.equal(p.archiveBytesAuthenticated,false);
  assert.equal(p.sourceCollectionEnabled,false);
  assert.equal(p.automatedPublisherRequests,0);
  const again=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(again.status,0);
  const read=spawnSync(process.execPath,[CLI,'--review-file',args[3],
   '--as-of',ASOF],{cwd:dir,encoding:'utf8'});
  assert.equal(read.status,0,read.stderr);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('CLI refuses traversal, ZIP fetching, duplicate flags and forged review files',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10j-invalid-'));
 try{
  const file='input.cbp-provenance-review.json';
  const r=createCbp23ProvenanceReviewDraft();
  writeFileSync(join(dir,file),JSON.stringify(r));
  const examples=[
   ['--review-file','../'+file],
   ['--review-file','missing.cbp-provenance-review.json'],
   ['--save-draft-file','wrong.json'],
   ['--save-packet-file','../evil.cbp-provenance-packet.json'],
   ['--fetch',CENSUS_ZIP],
   ['--zip-file','cbp23st.zip'],
   ['--as-of',ASOF,'--as-of',ASOF],
   ['--review-file',file,'--save-draft-file','other.cbp-provenance-review.json'],
  ];
  for(const args of examples){
   const p=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
   assert.notEqual(p.status,0,args.join(' '));
  }
  r.checks.publisher_release.state='approved';
  writeFileSync(join(dir,'forged.cbp-provenance-review.json'),JSON.stringify(r));
  const forged=spawnSync(process.execPath,[CLI,'--review-file',
   'forged.cbp-provenance-review.json','--as-of',ASOF],{cwd:dir,encoding:'utf8'});
  assert.notEqual(forged.status,0);
  writeFileSync(join(dir,'bad.cbp-provenance-review.json'),'{bad');
  const invalid=spawnSync(process.execPath,[CLI,'--review-file',
   'bad.cbp-provenance-review.json','--as-of',ASOF],{cwd:dir,encoding:'utf8'});
  assert.notEqual(invalid.status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('symlinked review inputs are rejected when symlinks can be created',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10j-links-'));
 try{
  const original=join(dir,'original.cbp-provenance-review.json');
  const alias=join(dir,'alias.cbp-provenance-review.json');
  writeFileSync(original,JSON.stringify(createCbp23ProvenanceReviewDraft()));
  try{symlinkSync(original,alias);}catch{
   t.diagnostic('Symlinks not permitted on this OS');return;
  }
  const p=spawnSync(process.execPath,[CLI,'--review-file',
   'alias.cbp-provenance-review.json','--as-of',ASOF],{cwd:dir,encoding:'utf8'});
  assert.notEqual(p.status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
