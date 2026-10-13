import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 INDUSTRIAL_CSV_MAX_BYTES,parseIndustrialCsv,
} from '../shared/industrialCsvReader.js';
import {
 OFFLINE_STATS_MODE,parseOfflineIndustryStatistics,
 renderOfflineIndustryStatistics,
} from '../shared/offlineIndustryStatistics.js';
import {
 validateNaicsHypotheses,previewNaicsHypotheses,renderNaicsHypotheses,
} from '../shared/naicsHypothesisPreview.js';

const cbp=readFileSync(new URL('../examples/synthetic.cbp-state.csv',import.meta.url));
const qcew=readFileSync(new URL('../examples/synthetic.qcew-annual.csv',import.meta.url));
const targets=JSON.parse(readFileSync(
 new URL('../config/industrial-naics-hypotheses.v1.json',import.meta.url),'utf8'));
const statCli=fileURLToPath(new URL('../scripts/import-industry-statistics.mjs',import.meta.url));
const naicsCli=fileURLToPath(new URL('../scripts/preview-naics-targets.mjs',import.meta.url));
const asOf='2026-10-13T16:00:00Z';
const codes=['336412','333242'];
const opts=(dataset)=>({dataset,referenceYear:dataset==='cbp_state_2023'?2023:2025,
 naicsVintage:dataset==='cbp_state_2023'?'2017':'2022',naicsCodes:codes,asOf});

test('Census 2023 state CBP slice respects noise flags, units and legal forms',()=>{
 const packet=parseOfflineIndustryStatistics(cbp,opts('cbp_state_2023'));
 assert.equal(packet.mode,OFFLINE_STATS_MODE);
 assert.equal(packet.matchedRecordCount,3);
 assert.equal(packet.rawCsvDataRows,5);
 assert.equal(packet.referenceYear,2023);
 assert.equal(packet.naicsVintage,'2017');
 assert.equal(packet.publisherBytesAuthenticated,false);
 const state=packet.rows.find(r=>r.stateFips==='39'&&r.naics==='336412');
 assert.equal(state.establishments,'45');
 assert.equal(state.employment,'5600');
 assert.equal(state.annualPayrollThousandUsd,'350000');
 assert.equal(state.sourceNoiseFlags.annualPayroll,'J');
 assert.equal(state.valuesAreNoiseInfused,true);
 const withheld=packet.rows.find(r=>r.stateFips==='09');
 assert.equal(withheld.establishments,'10');
 assert.equal(withheld.employment,null);
 assert.equal(withheld.annualPayrollThousandUsd,null);
 assert.equal(withheld.suppressionApplied,true);
 assert.equal(packet.sourceCollectionEnabled,false);
 assert.equal(packet.trustedSourceApproval,false);
 assert.equal(packet.productionReady,false);
 assert.equal(packet.independentMarketClaims,0);
 for(const key of ['networkRequests','cloudflareWrites','modelCalls'])
  assert.equal(packet[key],0);
 assert.match(renderOfflineIndustryStatistics(packet),/thousands of USD/);
});
test('BLS 2025 QCEW annual slice honors suppression and ownership/size filters',()=>{
 const packet=parseOfflineIndustryStatistics(qcew,opts('qcew_annual'));
 assert.equal(packet.matchedRecordCount,3);
 assert.equal(packet.rawCsvDataRows,4);
 assert.equal(packet.naicsVintage,'2022');
 const ohio=packet.rows.find(r=>r.geographyCode==='39000'&&r.naics==='336412');
 assert.equal(ohio.annualAverageEmployment,'5400');
 assert.equal(ohio.totalAnnualWagesUsd,'482000000');
 assert.equal(ohio.employmentLocationQuotient,'1.60');
 assert.equal(ohio.annualAverageWeeklyWageUsd,'1716');
 const suppressed=packet.rows.find(r=>r.naics==='333242');
 assert.equal(suppressed.annualAverageEmployment,null);
 assert.equal(suppressed.totalAnnualWagesUsd,null);
 assert.equal(suppressed.employmentLocationQuotient,null);
 assert.equal(suppressed.suppressionApplied,true);
 assert.equal(packet.targetMapVintageVerified,false);
 assert.match(renderOfflineIndustryStatistics(packet),/QCEW total wage unit/);
});
test('NAICS sector map represents hypotheses and rejects unverified 2017/2022 joins',()=>{
 const audit=validateNaicsHypotheses(targets);
 assert.deepEqual(audit,{sectorCount:5,uniqueCodeCount:9});
 const p=previewNaicsHypotheses(targets);
 assert.equal(p.exactNaicsVintageMatch,true);
 assert.equal(p.establishesMarketGrowth,false);
 assert.equal(p.classifiesCompanies,false);
 assert.equal(p.networkRequests,0);
 assert.match(renderNaicsHypotheses(p),/NOT VERIFIED GROWTH/);
 const old=previewNaicsHypotheses(targets,{referenceVintage:'2017'});
 assert.equal(old.status,'NAICS_CROSSWALK_REQUIRED');
 assert.equal(old.automaticCrosswalkAllowed,false);
 assert.match(renderNaicsHypotheses(old),/NAICS_CROSSWALK_REQUIRED/);
 assert.throws(()=>previewNaicsHypotheses(targets,{referenceVintage:'2025'}),TypeError);
 assert.throws(()=>validateNaicsHypotheses({...targets,naicsCrosswalkVerified:true}),TypeError);
 assert.throws(()=>validateNaicsHypotheses({...targets,sectors:[
  {...targets.sectors[0],codes:[{...targets.sectors[0].codes[0],code:'123'}]},
  ...targets.sectors.slice(1),
 ]}),TypeError);
 const proc=spawnSync(process.execPath,[naicsCli,'--vintage','2017'],{encoding:'utf8'});
 assert.equal(proc.status,0,proc.stderr);
 assert.match(proc.stdout,/NAICS_CROSSWALK_REQUIRED/);
});
test('generic CSV decoding rejects bad UTF-8, formula-style headers, malformed quoting and resource exhaustion',()=>{
 const csv=Buffer.from('"fipstate","naics","lfo"\n"39","336412","-"\n');
 const table=parseIndustrialCsv(csv);
 assert.equal(table.records[0].fipstate,'39');
 for(const bad of [
  Buffer.alloc(INDUSTRIAL_CSV_MAX_BYTES+1),
  Buffer.from('a,b\n"unterminated,b\n'),
  Buffer.from('a,b\na"bad",b\n'),
  Buffer.from('a,b\na,"b"x\n'),
  Buffer.from('a,a\nb,c\n'),
  Buffer.from('a,b\nc\n'),
  Buffer.from('=CMD,b\nc,d\n'),
  Buffer.from('a,b\n"multi\nline",d\n'),
  Buffer.from('a,b\nc,d\rx\n'),
  Uint8Array.of(255),
 ]){
  assert.throws(()=>parseIndustrialCsv(bad),TypeError);
 }
});
test('CBP requires 2017 NAICS vintage, correct year, numeric data and unique totals',()=>{
 assert.throws(()=>parseOfflineIndustryStatistics(cbp,{
  ...opts('cbp_state_2023'),naicsVintage:'2022',
 }),TypeError);
 assert.throws(()=>parseOfflineIndustryStatistics(cbp,{
  ...opts('cbp_state_2023'),referenceYear:2024,
 }),TypeError);
 assert.throws(()=>parseOfflineIndustryStatistics(cbp,{
  ...opts('cbp_state_2023'),asOf:'2023-02-30T00:00:00Z',
 }),TypeError);
 const source=cbp.toString('utf8');
 for(const modified of [
  source.replace(',350000,45',',-350000,45'),
  source.replace('39,336412,-,G','39,336412,-,BAD'),
  source.replace('39,336412,-,G','XX,336412,-,G'),
  source+source.split('\n')[1]+'\n',
 ]){
  assert.throws(()=>parseOfflineIndustryStatistics(Buffer.from(modified),
   opts('cbp_state_2023')),TypeError);
 }
 assert.throws(()=>parseOfflineIndustryStatistics(cbp,{
  ...opts('cbp_state_2023'),naicsCodes:['999999'],
 }),TypeError);
});
test('QCEW rejects bad vintage metadata, invalid quarters, future years and disclosure flags',()=>{
 const source=qcew.toString('utf8');
 for(const changed of [
  source.replace('2025,A,','2025,Q,'),
  source.replace('2025,A,','2027,A,'),
  source.replace('2025,A,N,','2025,A,XX,'),
  source.replace('1.60','-1.60'),
 ]){
  assert.throws(()=>parseOfflineIndustryStatistics(Buffer.from(changed),
   opts('qcew_annual')),TypeError);
 }
 assert.throws(()=>parseOfflineIndustryStatistics(qcew,{
  ...opts('qcew_annual'),referenceYear:2027,
 }),TypeError);
 assert.throws(()=>parseOfflineIndustryStatistics(qcew,{
  ...opts('qcew_annual'),naicsCodes:['336412','336412'],
 }),TypeError);
});
test('CSV import CLI is limited to local extracts, rejects unknown and unsafe paths',()=>{
 const cbpArgs=['--dataset','cbp_state_2023','--file','examples/synthetic.cbp-state.csv',
  '--year','2023','--naics-vintage','2017','--codes','336412,333242',
  '--as-of',asOf];
 const good=spawnSync(process.execPath,[statCli,...cbpArgs],{encoding:'utf8'});
 assert.equal(good.status,0,good.stderr);
 assert.match(good.stdout,/3/);
 assert.match(good.stdout,/NOT authenticated publisher data/);
 const qArgs=['--dataset','qcew_annual','--file','examples/synthetic.qcew-annual.csv',
  '--year','2025','--naics-vintage','2022','--codes','336412,333242',
  '--as-of',asOf];
 const q=spawnSync(process.execPath,[statCli,...qArgs],{encoding:'utf8'});
 assert.equal(q.status,0,q.stderr);
 assert.match(q.stdout,/482000000/);
 for(const extra of [
  ['--file','../../secrets.csv'],['--file','https://example.com/data.csv'],
  ['--fetch','true'],['--codes','336412,=HYPERLINK'],
  ['--year','2023'],['--as-of','2026-02-30T00:00:00Z'],
 ]){
  const p=spawnSync(process.execPath,[statCli,...cbpArgs,...extra],{encoding:'utf8'});
  assert.notEqual(p.status,0,JSON.stringify(extra));
 }
});
test('local CLI rejects symlinks when supported',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10h-'));
 try{
  writeFileSync(join(dir,'source.csv'),cbp);
  try{symlinkSync(join(dir,'source.csv'),join(dir,'linked.csv'),'file');}
  catch(e){
   if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(e?.code)){
    t.skip('Windows symlink privilege not available, CI checks rejection');
    return;
   }
   throw e;
  }
  const run=spawnSync(process.execPath,[statCli,
   '--dataset','cbp_state_2023','--file','linked.csv','--year','2023',
   '--naics-vintage','2017','--codes','336412','--as-of',asOf],
   {cwd:dir,encoding:'utf8'});
  assert.notEqual(run.status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('Build 10H modules contain no network, deployment, D1 binding or AI calls',()=>{
 for(const path of [
  '../shared/industrialCsvReader.js','../shared/offlineIndustryStatistics.js',
  '../shared/naicsHypothesisPreview.js',
  '../scripts/import-industry-statistics.mjs',
  '../scripts/preview-naics-targets.mjs',
 ]){
  const text=readFileSync(new URL(path,import.meta.url),'utf8');
  assert.doesNotMatch(text,/\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
});

test('metadata-only AIES and experimental robotics cannot enter the live collector',()=>{
 const data=JSON.parse(readFileSync(
  new URL('../config/industrial-statistics-datasets.v1.json',import.meta.url),'utf8'));
 assert.equal(data.collectorEnabled,false);
 assert.equal(data.publisherOutreachPlanned,false);
 assert.equal(data.liveApiCallsPermitted,0);
 assert.equal(data.datasets.length,5);
 const map=new Map(data.datasets.map(x=>[x.id,x]));
 assert.equal(map.get('census_naics_2022').implementation,'offline_hypothesis_map');
 assert.equal(map.get('census_cbp_state_2023').implementation,'bounded_offline_csv_parser');
 assert.equal(map.get('bls_qcew_annual').implementation,'bounded_offline_csv_parser');
 assert.equal(map.get('census_aies_2024').implementation,'metadata_registered_only');
 assert.equal(map.get('census_robotics_2022').implementation,'metadata_registered_only');
 assert.match(map.get('census_robotics_2022').limitations.join(' '),/Experimental|experimental/i);
 assert.ok(data.datasets.every(x=>x.status!=='approved'&&x.status!=='live'));
});
