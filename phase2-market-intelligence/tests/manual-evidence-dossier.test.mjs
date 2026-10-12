import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 prepareManualEvidenceTemplate,assessManualEvidenceDossier,
 renderManualEvidenceReadiness,DOSSIER_VERSION,
} from '../shared/manualEvidenceDossier.js';

const asOf='2026-10-12T19:29:59Z';
const research={market:'Automotive',region:'USA',
 question:'Where are emerging automotive growth opportunities?',
 signalTypes:['demand','technology','risk'],lookbackDays:30,maxSources:5};
function item(url,sourceId,publisher,signal='demand'){
 return {
  id:'review_'+createHash('sha256').update(sourceId+'\n'+url).digest('hex').slice(0,24),
  sourceId,url,publisher,domain:new URL(url).hostname,
  title:'An index headline about the automotive market',searchLens:signal,
  capturedAt:asOf,status:'pending_operator_review',
  publicationEligible:false,claimVerified:false,articleTextReviewed:false,
  publisherVerified:false,sourceAccessApproved:false,
  regionalRelevanceVerified:false,publisherPublishedAt:null,
  checks:{publisher_identity:'not_checked'},
 };
}
const cards=[
 item('https://news-a.example.net/industry/a','source_discovery_123456abcdef','Publisher Alpha','demand'),
 item('https://news-b.example.org/industry/b','source_discovery_abcdef012345','Publisher Beta','risk'),
];
function queue(items=cards){return {
 mode:'chmi-offline-source-review-v1',status:'NOT_READY',
 decisionReady:false,publishable:false,networkRequests:0,cloudflareWrites:0,
 modelCalls:0,operatorDeclaredProvider:'bing',providerIdentityAuthenticated:false,
 asOf,research,summary:{verifiedClaims:0,eligibleEvidence:0},items,
};}
function complete(observation,polarity){return {
 ...observation,
 claimSummary:'Human authored hypothetical observation based on an inspected article.',
 publisherPublishedAt:'2026-10-10T09:00:00Z',
 observedSignalType:polarity==='contradicts'?'risk':'demand',
 observedPolarity:polarity,publisherIdentityReviewed:true,
 publisherRightsReviewed:true,originalArticleInspected:true,
 marketRelevant:true,regionRelevant:true,primarySourceReferenced:true,
 independentCorroborationReviewed:true,
 operatorNotes:'Manually entered sample; synthetic test data only.',
};}

test('empty live discovery queue creates zero-entry dossier template, never evidence',()=>{
 const q=queue([]),template=prepareManualEvidenceTemplate(q);
 assert.equal(template.version,DOSSIER_VERSION);
 assert.deepEqual(template.observations,[]);
 const report=assessManualEvidenceDossier(q,template);
 assert.equal(report.status,'NOT_READY_FOR_AUTOMATED_ANALYSIS');
 assert.equal(report.summary.eligibleAutomatedEvidence,0);
 assert.equal(report.marketDirectionEstablished,false);
 assert.ok(report.blockers.includes('no_discovered_links'));
 assert.match(renderManualEvidenceReadiness(report),/No article links are available/);
});

test('new templates never assume facts from article titles or query tags',()=>{
 const template=prepareManualEvidenceTemplate(queue());
 assert.equal(template.observations.length,2);
 assert.ok(template.observations.every(o=>o.claimSummary===null&&
  o.publisherPublishedAt===null&&o.observedSignalType===null&&
  o.observedPolarity==='context_only'&&o.originalArticleInspected===false&&
  o.marketRelevant===null&&o.regionRelevant===null));
 const result=assessManualEvidenceDossier(queue(),template);
 assert.equal(result.summary.completeHumanAttestations,0);
 assert.equal(result.summary.independentlyVerifiedClaims,0);
 assert.ok(!result.humanReviewPacketAssembled);
});

test('even complete, multi-domain, counter-claim operator attestations NEVER authorize AI',()=>{
 const template=prepareManualEvidenceTemplate(queue());
 const submitted={...template,observations:[
  complete(template.observations[0],'supports'),
  complete(template.observations[1],'contradicts'),
 ]};
 const result=assessManualEvidenceDossier(queue(),submitted);
 assert.equal(result.summary.completeHumanAttestations,2);
 assert.equal(result.summary.completeAttestationDomains,2);
 assert.equal(result.summary.operatorTaggedContradictions,1);
 assert.equal(result.humanReviewPacketAssembled,true);
 assert.equal(result.analystAutoRunAllowed,false);
 assert.equal(result.decisionReady,false);
 assert.equal(result.publicationEligible,false);
 assert.equal(result.summary.independentlyVerifiedClaims,0);
 assert.equal(result.summary.eligibleAutomatedEvidence,0);
 assert.ok(result.blockers.includes('source_independence_not_verified_by_chuck'));
 assert.match(renderManualEvidenceReadiness(result),/ANALYSIS BLOCKED/);
});

test('stale publisher dates cannot count toward a manually reviewed current source',()=>{
 const original=prepareManualEvidenceTemplate(queue());
 const stale={...complete(original.observations[0],'supports'),
  publisherPublishedAt:'2025-03-01T11:00:00Z'};
 const result=assessManualEvidenceDossier(queue(),{
  ...original,observations:[stale,original.observations[1]],
 });
 assert.equal(result.summary.completeHumanAttestations,0);
 assert.ok(result.observations[0].incompleteChecks.includes('publisherDateWithinWindow'));
});

test('forged review IDs, article URLs and elevated state are rejected',()=>{
 const base=prepareManualEvidenceTemplate(queue());
 for(const alt of [
  {...base.observations[0],reviewId:'review_000000000000000000000000'},
  {...base.observations[0],sourceUrl:'https://different.example.net/a'},
  {...base.observations[0],claimSummary:'short'},
  {...base.observations[0],marketRelevant:'yes'},
  {...base.observations[0],observedPolarity:'supports'},
  {...base.observations[0],publisherPublishedAt:'2026-10-15T19:29:59Z'},
  {...base.observations[0],undocumentedFlag:'approved'},
 ]){
  assert.throws(()=>assessManualEvidenceDossier(queue(),{
   ...base,observations:[alt,base.observations[1]],
  }),TypeError);
 }
 assert.throws(()=>prepareManualEvidenceTemplate({...queue(),status:'READY'}),TypeError);
 assert.throws(()=>prepareManualEvidenceTemplate({...queue(),
  items:[{...cards[0],id:'review_aaaaaaaaaaaaaaaaaaaaaaaa'}]}),TypeError);
});

test('CLI creates a no-clobber local template and assesses without provider quotas',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-dossier-local-'));
 const cli=fileURLToPath(new URL('../scripts/manual-evidence-dossier.mjs',import.meta.url));
 try{
  writeFileSync(join(dir,'news.review-queue.json'),JSON.stringify(queue([])));
  const first=spawnSync(process.execPath,[cli,
   '--review-file','news.review-queue.json',
   '--save-template-file','news.manual-evidence.json',
  ],{cwd:dir,encoding:'utf8'});
  assert.equal(first.status,0,first.stderr);
  assert.match(first.stdout,/CREATED LOCALLY/);
  const template=JSON.parse(readFileSync(join(dir,'news.manual-evidence.json'),'utf8'));
  assert.deepEqual(template.observations,[]);
  const second=spawnSync(process.execPath,[cli,
   '--review-file','news.review-queue.json',
   '--dossier-file','news.manual-evidence.json',
   '--save-report-file','news.readiness.json',
  ],{cwd:dir,encoding:'utf8'});
  assert.equal(second.status,0,second.stderr);
  assert.match(second.stdout,/ANALYSIS BLOCKED/);
  const saved=JSON.parse(readFileSync(join(dir,'news.readiness.json'),'utf8'));
  assert.equal(saved.analystAutoRunAllowed,false);
  const repeat=spawnSync(process.execPath,[cli,
   '--review-file','news.review-queue.json',
   '--save-template-file','news.manual-evidence.json',
  ],{cwd:dir,encoding:'utf8'});
  assert.notEqual(repeat.status,0);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  assert.equal(existsSync(join(dir,'chuck-gdelt-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('module and CLI have no HTTP, Cloudflare, LLM or shell commands',()=>{
 for(const filename of ['../shared/manualEvidenceDossier.js',
  '../scripts/manual-evidence-dossier.mjs']){
  const data=readFileSync(new URL(filename,import.meta.url),'utf8');
  assert.doesNotMatch(data,/\bfetch\s*\(|\bMI_DB\b|wrangler deploy|api\.openai\.com|execSync|spawnSync/);
 }
});
