import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 compareOfflineQcewCohorts,renderOfflineQcewCohorts,QCEW_COHORT_MODE,
 QCEW_COHORT_STATUS,
} from '../shared/offlineQcewCohortComparison.js';

const sample=readFileSync(new URL('../examples/synthetic.qcew-annual.csv',import.meta.url),'utf8');
const CLI=fileURLToPath(new URL('../scripts/compare-qcew-local-years.mjs',import.meta.url));
const ASOF='2026-10-15T00:00:00Z';
const raw=s=>Buffer.from(s,'utf8');
const old=()=>sample.replaceAll(',2025,A,',',2024,A,')
 .replace('51,5400,482000000,1716','50,5000,450000000,1600');
const input=(before=old(),after=sample)=>({
 baseline:{bytes:raw(before),dataset:'qcew_annual',referenceYear:2024,naicsVintage:'2022'},
 candidate:{bytes:raw(after),dataset:'qcew_annual',referenceYear:2025,naicsVintage:'2022'},
 naicsCodes:['336412','333242'],asOf:ASOF,
});
const make=(before=old(),after=sample)=>compareOfflineQcewCohorts(input(before,after));

test('2024-25 QCEW compares matched local year cohorts with exact integer arithmetic and no market approval',()=>{
 const packet=make();
 assert.equal(packet.mode,QCEW_COHORT_MODE);
 assert.equal(packet.status,QCEW_COHORT_STATUS);
 assert.equal(packet.cohortRowCount,3);
 assert.equal(packet.rowMissingInOneYear,0);
 assert.equal(packet.sourceFiles[0].sha256.length,64);
 assert.equal(packet.sourceFiles[1].sha256.length,64);
 const ohio=packet.rows.find(x=>x.geographyCode==='39000'&&x.naics==='336412');
 assert.ok(ohio);
 const emp=ohio.metrics.annualAverageEmployment;
 assert.deepEqual(emp,{
  status:'LOCAL_DESCRIPTIVE_ARITHMETIC_ONLY',
  baseline:'5000',candidate:'5400',difference:'400',percentChange:'8.00',
 });
 assert.deepEqual(ohio.metrics.totalAnnualWagesUsd,{
  status:'LOCAL_DESCRIPTIVE_ARITHMETIC_ONLY',baseline:'450000000',
  candidate:'482000000',difference:'32000000',percentChange:'7.11',
 });
 assert.equal(packet.referenceYears[0],2024);
 assert.equal(packet.referenceYears[1],2025);
 for(const key of ['sourceIdentityVerified','releaseRevisionsVerified',
  'sourceRightsApproved','naicsCrosswalkVerified',
  'methodologyComparabilityIndependentlyVerified',
  'currentMarketDirectionEstablished','marketGrowthEstablished',
  'publicationEligible','analystAutoRunAllowed','sourceCollectionEnabled',
  'productionReady'])assert.equal(packet[key],false,key);
 for(const key of ['networkRequests','cloudflareWrites','modelCalls'])
  assert.equal(packet[key],0);
 assert.match(renderOfflineQcewCohorts(packet),/NOT ALLOWED/);
 assert.match(renderOfflineQcewCohorts(packet),/8\.00/);
});
test('suppression and missing year-cohort entries never produce synthetic zero or percent changes',()=>{
 const packet=make();
 const hidden=packet.rows.find(r=>r.naics==='333242');
 assert.equal(hidden.metrics.annualAverageEmployment.status,'SUPPRESSED_OR_MISSING');
 assert.equal(hidden.metrics.annualAverageEmployment.baseline,null);
 assert.equal(hidden.metrics.annualAverageEmployment.candidate,null);
 assert.equal(hidden.metrics.annualAverageEmployment.difference,null);
 const missing=make(old().replace(/^09000.*\r?\n/m,''),sample);
 assert.equal(missing.rowMissingInOneYear,1);
 const item=missing.rows.find(r=>r.geographyCode==='09000'&&r.naics==='336412');
 assert.equal(item.scopePresentBothYears,false);
 assert.equal(item.metrics.annualAverageEmployment.status,'COHORT_ROW_ABSENT');
 assert.equal(item.metrics.annualAverageEmployment.difference,null);
 assert.ok(missing.issueCodes.includes('cohort_missing_in_one_year_not_zero'));
});
test('zero baseline yields a descriptive difference but never infinite percentage',()=>{
 const baseline=old().replace('50,5000,450000000,1600','50,0,450000000,1600');
 const p=make(baseline,sample);
 const ohio=p.rows.find(r=>r.geographyCode==='39000'&&r.naics==='336412');
 assert.deepEqual(ohio.metrics.annualAverageEmployment,{
  status:'ZERO_BASELINE_PERCENT_UNDEFINED',
  baseline:'0',candidate:'5400',difference:'5400',percentChange:null,
 });
 assert.ok(p.issueCodes.includes('zero_baseline_percentage_undefined'));
});
test('negative changes preserve sign, exact large integer text and correctly rounded rate',()=>{
 const later=sample.replace('51,5400,482000000,1716',
  '49,3000,449999999,1700');
 const p=make(old(),later);
 const ohio=p.rows.find(r=>r.geographyCode==='39000'&&r.naics==='336412');
 assert.equal(ohio.metrics.annualAverageEmployment.difference,'-2000');
 assert.equal(ohio.metrics.annualAverageEmployment.percentChange,'-40.00');
 assert.equal(ohio.metrics.totalAnnualWagesUsd.difference,'-1');
 assert.equal(ohio.metrics.totalAnnualWagesUsd.percentChange,'-0.00');
 // Negative near-zero percentages are descriptive, not a market trend.
});
test('reject cross-vintage, cross-dataset, reversed/nonconsecutive years and forged input flags',()=>{
 const base=input();
 for(const mutation of [
  {...base,candidate:{...base.candidate,naicsVintage:'2017'}},
  {...base,candidate:{...base.candidate,dataset:'cbp_state_2023'}},
  {...base,candidate:{...base.candidate,referenceYear:2024}},
  {...base,candidate:{...base.candidate,referenceYear:2026}},
  {...base,baseline:{...base.baseline,referenceYear:2025}},
  {...base,naicsCodes:['336412','336412']},
  {...base,naicsCodes:['336*12']},
  {...base,sourceApproval:true},
  {...base,baseline:{...base.baseline,publisherBytesAuthenticated:true}},
  {...base,asOf:'2025-02-30T00:00:00Z'},
 ]){
  assert.throws(()=>compareOfflineQcewCohorts(mutation),TypeError);
 }
 const p=make();
 for(const forged of [
  {...p,publicationEligible:true},
  {...p,sourceIdentityVerified:true},
  {...p,networkRequests:1},
  {...p,status:'APPROVED'},
  {...p,rows:[{...p.rows[0],geographyCode:'<script>'},...p.rows.slice(1)]},
 ]){
  assert.throws(()=>renderOfflineQcewCohorts(forged),TypeError);
 }
});
test('CLI is local and read-only, with strict filenames, no overwrites or network mode',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-qcew-years-'));
 try{
  writeFileSync(join(dir,'before.qcew-annual.csv'),old());
  writeFileSync(join(dir,'after.qcew-annual.csv'),sample);
  const args=['--baseline-file','before.qcew-annual.csv',
   '--candidate-file','after.qcew-annual.csv','--baseline-year','2024',
   '--candidate-year','2025','--vintage','2022',
   '--codes','336412,333242','--as-of',ASOF];
  const pass=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(pass.status,0,pass.stderr);
  assert.match(pass.stdout,/QCEW historical cohort comparison/);
  assert.match(pass.stdout,/NOT ALLOWED/);
  for(const bad of [
   [...args,'--live','true'],
   [...args,'--baseline-file','../outside.qcew-annual.csv'],
   [...args,'--baseline-file','https://host/before.qcew-annual.csv'],
   [...args,'--candidate-file','before.qcew-annual.csv'],
   [...args,'--vintage','2025'],
   [...args,'--baseline-year','2023'],
   [...args,'--codes','*'],
  ]){
   const r=spawnSync(process.execPath,[CLI,...bad],{cwd:dir,encoding:'utf8'});
   assert.notEqual(r.status,0,bad.join(' '));
  }
  const alias=join(dir,'alias.qcew-annual.csv');
  try{symlinkSync(join(dir,'before.qcew-annual.csv'),alias);}
  catch(error){
   if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(error?.code)){
    t.diagnostic('Local platform blocked symbolic-link creation');return;
   }
   throw error;
  }
  const link=spawnSync(process.execPath,[CLI,...args.slice(0,1),
   'alias.qcew-annual.csv',...args.slice(2)],{cwd:dir,encoding:'utf8'});
  assert.notEqual(link.status,0,'must reject linked CSV');
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('new source-only backend helper and CLI contain no remote or production operation',()=>{
 for(const path of [
  '../shared/offlineQcewCohortComparison.js',
  '../scripts/compare-qcew-local-years.mjs',
 ]){
  const contents=readFileSync(new URL(path,import.meta.url),'utf8');
  assert.doesNotMatch(contents,
   /\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
});
