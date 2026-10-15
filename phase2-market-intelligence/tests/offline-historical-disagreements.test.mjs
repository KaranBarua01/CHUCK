import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 assessOfflineHistoricalDisagreements,renderOfflineHistoricalDisagreements,
 HISTORICAL_GAPS_MODE,HISTORICAL_GAPS_STATUS,HISTORICAL_GAPS_MAX_FLAGS,
} from '../shared/offlineHistoricalDisagreements.js';
import {prepareOfflineEvidenceGapQueue} from '../shared/offlineEvidenceGapQueue.js';

const qualityPath=new URL('../examples/synthetic.evidence-quality.json',import.meta.url);
const sampleQcew=readFileSync(
 new URL('../examples/synthetic.qcew-annual.csv',import.meta.url),'utf8');
const CLI=fileURLToPath(new URL('../scripts/assess-historical-disagreements.mjs',import.meta.url));
const evidence=()=>JSON.parse(readFileSync(qualityPath,'utf8'));
const old=()=>sampleQcew.replaceAll(',2025,A,',',2024,A,')
 .replace('51,5400,482000000,1716','50,5000,450000000,1600');
const raw=x=>Buffer.from(x,'utf8');
const pair=(before=old(),after=sampleQcew,quality=evidence())=>({
 evidenceInput:quality,
 cohortInput:{
  baseline:{bytes:raw(before),dataset:'qcew_annual',
   referenceYear:2024,naicsVintage:'2022'},
  candidate:{bytes:raw(after),dataset:'qcew_annual',
   referenceYear:2025,naicsVintage:'2022'},
  naicsCodes:['336412','333242'],asOf:quality.brief.asOf,
 },
});
const run=(before,after,quality)=>assessOfflineHistoricalDisagreements(
 pair(before,after,quality));
const review=(r,source)=>r.qcewOperatorChecks.find(x=>x.sourceId===source);
function alignEvidence(value='5400'){
 const q=evidence();
 const note=q.annotations.find(n=>n.sourceId==='source_test_capacity');
 Object.assign(note,{
  indicatorId:'qcew_employment',methodologyId:'qcew_annual',
  unit:'persons',geography:'39',referenceYear:2025,
  naicsVintage:'2022',naicsCode:'336412',
  valueStatus:'reported',value,
 });
 return q;
}
test('10X rebuilds original 10K/10L and 10W from raw input, never establishes market facts',()=>{
 const p=run();
 const q=prepareOfflineEvidenceGapQueue(evidence());
 assert.equal(p.mode,HISTORICAL_GAPS_MODE);
 assert.equal(p.status,HISTORICAL_GAPS_STATUS);
 assert.equal(p.origin,'fictional_demo');
 assert.equal(p.summary.inputCards,6);
 assert.equal(p.summary.qcewLocalCohorts,3);
 assert.equal(p.summary.inheritedTenLTasks,q.tasks.length);
 assert.deepEqual(p.inheritedHumanResearch.map(x=>x.taskId),
  q.tasks.map(x=>x.id));
 assert.ok(p.inheritedHumanResearch.every(x=>x.status==='PENDING_HUMAN_RESEARCH'));
 assert.equal(p.summary.authenticatedSourceFamilies,0);
 assert.equal(p.summary.verifiedContradictions,0);
 for(const k of [
  'sourceIdentityVerified','independentCorroborationEstablished',
  'originalDataAuthenticated','sourceRightsApproved',
  'methodologyComparabilityVerified','marketDirectionEstablished',
  'marketGrowthEstablished','publicationEligible','analystAutoRunAllowed',
  'sourceCollectionEnabled','productionReady',
 ])assert.equal(p[k],false,k);
 for(const k of ['networkRequests','cloudflareWrites','modelCalls'])
  assert.equal(p[k],0,k);
 assert.match(renderOfflineHistoricalDisagreements(p),/NOT ESTABLISHED/);
 assert.match(renderOfflineHistoricalDisagreements(p),/No approved source/i);
});
test('unequal numeric operator notes are candidate issues, same-root reprints not independent proof',()=>{
 const p=run();
 assert.equal(p.rootValueDisagreements.length,1);
 const item=p.rootValueDisagreements[0];
 assert.equal(item.kind,'DIFFERENT_REPORTED_ORIGINALS_HAVE_UNEQUAL_NUMBERS');
 assert.equal(item.reportedRoots,2);
 assert.deepEqual(item.textValues,['105.1','89.5']);
 assert.deepEqual(item.operatorSourceIds,
  ['source_test_council','source_test_mirror','source_test_survey']);
 assert.equal(item.realContradictionEstablished,false);
 const modified=evidence();
 modified.annotations[2].rootDocumentId=modified.annotations[0].rootDocumentId;
 const single=run(old(),sampleQcew,modified);
 assert.equal(single.rootValueDisagreements[0].kind,
  'ONE_REPORTED_ORIGINAL_HAS_INCONSISTENT_NOTES');
 assert.equal(single.rootValueDisagreements[0].reportedRoots,1);
 assert.ok(!single.rootValueDisagreements.some(x=>
  x.kind==='DIFFERENT_REPORTED_ORIGINALS_HAVE_UNEQUAL_NUMBERS'));
});
test('operator numeric format normalization is exact decimal text, never floating point',()=>{
 const q=evidence();
 const council=q.annotations.find(x=>x.sourceId==='source_test_council');
 const mirror=q.annotations.find(x=>x.sourceId==='source_test_mirror');
 council.value='105.1000';
 mirror.value='105.1';
 const p=run(old(),sampleQcew,q);
 assert.equal(p.rootValueDisagreements.length,1);
 assert.deepEqual(p.rootValueDisagreements[0].textValues,['105.1','89.5']);
 const allSame=evidence();
 allSame.annotations[2].value='105.1';
 assert.equal(run(old(),sampleQcew,allSame).rootValueDisagreements.length,0);
});
test('suppressed observations, one-year absence and undefined zero-baseline rates remain review flags',()=>{
 const p=run();
 assert.ok(p.historicalFlags.filter(x=>
  x.code==='SUPPRESSED_OR_MISSING_NOT_ZERO').length>=4);
 const missing=run(old().replace(/^09000.*\r?\n/m,''),sampleQcew);
 assert.ok(missing.historicalFlags.some(x=>
  x.code==='COHORT_YEAR_ABSENT_NOT_ZERO'&&x.area==='09000'));
 const zero=run(old().replace('50,5000,450000000,1600',
  '50,0,450000000,1600'),sampleQcew);
 assert.ok(zero.historicalFlags.some(x=>
  x.code==='ZERO_DENOMINATOR_RATE_UNDEFINED'&&
  x.metric==='annualAverageEmployment'));
 assert.equal(zero.marketGrowthEstablished,false);
 assert.equal(zero.sourceCollectionEnabled,false);
});
test('different directions of establishment and employment historical figures prompt review, not conclusion',()=>{
 const alternate=sampleQcew.replace('51,5400,482000000,1716',
  '49,5400,482000000,1716');
 const p=run(old(),alternate);
 assert.ok(p.historicalFlags.some(x=>
  x.area==='39000'&&
  x.code==='DIFFERENT_METRIC_DIRECTIONS_NOT_TRUE_CONTRADICTION'));
 assert.equal(p.verifiedContradictions,0);
});
test('QCEW note alignment is a hypothetical equality check, not source authorization',()=>{
 const good=run(old(),sampleQcew,alignEvidence());
 assert.equal(review(good,'source_test_capacity').status,'SAME_UNVERIFIED_OPERATOR_TEXT');
 assert.equal(good.summary.qcewTextDisagreements,0);
 assert.equal(good.sourceIdentityVerified,false);
 const bad=run(old(),sampleQcew,alignEvidence('5300'));
 assert.equal(review(bad,'source_test_capacity').status,
  'DIFFERENT_UNVERIFIED_OPERATOR_TEXT');
 assert.equal(bad.summary.qcewTextDisagreements,1);
 assert.equal(bad.verifiedContradictions,0);
});
test('strict NAICS vintage, unit, source method, reference year and disclosure forbid automatic joins',()=>{
 for(const [update,status] of [
  [{naicsVintage:'2017'},'NAICS_VINTAGE_MISMATCH'],
  [{unit:'usd'},'UNIT_MISMATCH'],
  [{methodologyId:'other_survey'},'DIFFERENT_METHODOLOGY'],
  [{referenceYear:2023},'REFERENCE_YEAR_MISMATCH'],
  [{naicsCode:'336413'},'INDUSTRY_OUTSIDE_REQUEST'],
  [{geography:'09'},'DIFFERENT_UNVERIFIED_OPERATOR_TEXT'],
  [{naicsCode:'333242'},'EXTRACT_VALUE_SUPPRESSED_OR_MISSING'],
  [{valueStatus:'suppressed',value:null},'OPERATOR_NOTE_WITHHELD_OR_MISSING'],
  [{indicatorId:'qcew_unknown'},'INDICATOR_UNMAPPED'],
 ]){
  const q=alignEvidence();
  Object.assign(q.annotations.find(x=>x.sourceId==='source_test_capacity'),update);
  const p=run(old(),sampleQcew,q);
  assert.equal(review(p,'source_test_capacity').status,status,JSON.stringify(update));
  assert.equal(p.publicationEligible,false);
 }
});
test('only original 10K and original local CSV bytes are accepted; forged trust or cross-dataset merges fail',()=>{
 const x=pair();
 const invalid=[
  {...x,sourceApproved:true},
  {...x,evidenceInput:{...x.evidenceInput,publicationEligible:true}},
  {...x,evidenceInput:{...x.evidenceInput,
   annotations:x.evidenceInput.annotations.map((a,i)=>i===0?
    {...a,sourceRole:'verified'}:a)}},
  {...x,cohortInput:{...x.cohortInput,sourceApproved:true}},
  {...x,cohortInput:{...x.cohortInput,candidate:{
   ...x.cohortInput.candidate,dataset:'cbp_state_2023'}}},
  {...x,cohortInput:{...x.cohortInput,candidate:{
   ...x.cohortInput.candidate,naicsVintage:'2017'}}},
  {...x,cohortInput:{...x.cohortInput,
   asOf:'2026-10-13T14:00:00Z'}},
 ];
 for(const item of invalid)
  assert.throws(()=>assessOfflineHistoricalDisagreements(item),TypeError);
 const p=run();
 for(const forged of [
  {...p,publicationEligible:true},{...p,status:'APPROVED'},
  {...p,modelCalls:1},{...p,sourceIdentityVerified:true},
  {...p,verifiedContradictions:1},
  {...p,historicalFlags:Array(HISTORICAL_GAPS_MAX_FLAGS+1).fill(p.historicalFlags[0])},
 ]){
  assert.throws(()=>renderOfflineHistoricalDisagreements(forged),TypeError);
 }
});
test('read-only CLI accepts synthetic inputs, rejects unsafe filenames, symlinks, forged JSON and live mode',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-historical-10X-'));
 try{
  const q=evidence();
  writeFileSync(join(dir,'example.operator-evidence-quality.json'),JSON.stringify(q));
  writeFileSync(join(dir,'before.qcew-annual.csv'),old());
  writeFileSync(join(dir,'after.qcew-annual.csv'),sampleQcew);
  const args=['--quality-file','example.operator-evidence-quality.json',
   '--baseline-file','before.qcew-annual.csv',
   '--candidate-file','after.qcew-annual.csv',
   '--baseline-year','2024','--candidate-year','2025',
   '--vintage','2022','--codes','336412,333242'];
  const good=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(good.status,0,good.stderr);
  assert.match(good.stdout,/NOT ESTABLISHED/);
  assert.match(good.stdout,/Pipelines recomputed/);
  for(const bad of [
   [...args,'--live','true'],
   [...args,'--quality-file','../outside.operator-evidence-quality.json'],
   [...args,'--baseline-file','https://malicious.example.org/before.qcew-annual.csv'],
   [...args,'--candidate-file','before.qcew-annual.csv'],
   [...args,'--candidate-year','2026'],
   [...args,'--vintage','2017','--vintage','2022'],
  ]){
   const r=spawnSync(process.execPath,[CLI,...bad],{cwd:dir,encoding:'utf8'});
   assert.notEqual(r.status,0,bad.join(' '));
  }
  writeFileSync(join(dir,'forged.operator-evidence-quality.json'),
   '{"version":"approved","sourceIdentityVerified":true}');
  const fake=spawnSync(process.execPath,[CLI,'--quality-file',
   'forged.operator-evidence-quality.json',...args.slice(2)],{
    cwd:dir,encoding:'utf8'});
  assert.notEqual(fake.status,0);
  try{
   symlinkSync(join(dir,'before.qcew-annual.csv'),join(dir,'linked.qcew-annual.csv'));
  }catch(error){
   if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(error?.code)){
    t.diagnostic('Symlinks unavailable on Windows; Linux CI covers the case');
    return;
   }
   throw error;
  }
  const link=spawnSync(process.execPath,[CLI,...args.slice(0,3),
   'linked.qcew-annual.csv',...args.slice(4)],{cwd:dir,encoding:'utf8'});
  assert.notEqual(link.status,0);
 }finally{rmSync(dir,{force:true,recursive:true});}
});
test('10X backend module and CLI cannot perform network, LYNX, D1, Worker or AI operations',()=>{
 for(const path of [
  '../shared/offlineHistoricalDisagreements.js',
  '../scripts/assess-historical-disagreements.mjs',
 ]){
  const code=readFileSync(new URL(path,import.meta.url),'utf8');
  assert.doesNotMatch(code,
   /\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
  assert.doesNotMatch(code,/\blocalStorage\b|\bsessionStorage\b/);
 }
});
