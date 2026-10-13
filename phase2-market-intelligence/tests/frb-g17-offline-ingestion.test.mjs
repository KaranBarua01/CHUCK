import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,existsSync,rmSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {FRB_G17_MODE,FRB_G17_MAX_BYTES,parseOfflineFrbG17Csv,
 renderOfflineFrbG17Report} from '../shared/offlineFrbG17Dataset.js';

const asOf='2026-10-13T14:00:00Z';
const cli=fileURLToPath(new URL('../scripts/ingest-frb-g17.mjs',import.meta.url));
const SERIES=[
 ['MVA.TOTASS.S','Total motor vehicle assemblies; s.a.'],
 ['MVA.AUTOAS.S','Auto assemblies; s.a.'],
 ['MVA.TRUCKS.S','Truck assemblies; s.a.'],
 ['MVA.LTTRCK.S','Light truck assemblies; s.a.'],
 ['MVA.HMTRCK.S','Heavy and medium truck assemblies; s.a.'],
 ['MVA.AUTLTT.S','Autos and light truck assemblies; s.a.'],
];
const months=Array.from({length:12},(_,i)=>'2025-'+String(i+1).padStart(2,'0'));
const header=['Description:','Unit:','Multiplier:','Currency:',
 'Unique Identifier:','Series Name:',...months];
function fixture({modify=null,appendRow=false}={}){
 const records=SERIES.map(([id,description],i)=>[
  description,'Number','1000000','NA','G17/MVA/'+id,id,
  ...months.map((_,j)=>i>=3&&j<3?'':(i+2+j/10).toFixed(4)),
 ]);
 if(modify)modify(records);
 if(appendRow)records.push([...records[0]]);
 const rows=[header,...records];
 return rows.map(row=>row.map(v=>v.includes(';')?'"'+v+'"':v).join(',')).join('\n')+'\n';
}
const bytes=s=>new TextEncoder().encode(s);

test('bounded real-layout G.17 ingestion retains all series/period identities and exact decimal strings',()=>{
 const source=bytes(fixture());
 const result=parseOfflineFrbG17Csv(source,{capturedAt:asOf});
 assert.equal(result.mode,FRB_G17_MODE);
 assert.equal(result.series.length,6);
 assert.equal(result.monthCount,12);
 assert.equal(result.observationCount,72-9);
 assert.equal(result.earliestMonth,'2025-01');
 assert.equal(result.latestMonth,'2025-12');
 assert.equal(result.rawByteCount,source.length);
 assert.equal(result.rawCsvSha256.length,64);
 assert.deepEqual(result.series.map(x=>x.seriesId),SERIES.map(x=>x[0]));
 assert.equal(result.series[0].latestValueAsReported,'3.1000');
 assert.equal(result.series[3].leadingMissingMonths,3);
 assert.equal(result.observations.find(x=>x.seriesId==='MVA.TOTASS.S'&&
  x.month==='2025-01').valueAsReported,'2.0000');
 assert.equal(result.publisherAuthenticityVerified,false);
 assert.equal(result.publicationDateVerified,false);
 assert.equal(result.licensedReuseVerified,false);
 assert.equal(result.robotsApprovalVerified,false);
 assert.equal(result.approvedCollectionEndpoint,false);
 assert.equal(result.eligibleAutomatedEvidence,0);
 assert.equal(result.factualMarketClaimsVerified,0);
 assert.equal(result.decisionReady,false);
 assert.equal(result.analystAutoRunAllowed,false);
 assert.equal(result.networkRequests,0);
 assert.equal(result.cloudflareWrites,0);
 assert.equal(result.modelCalls,0);
 assert.match(renderOfflineFrbG17Report(result),/NOT READY FOR AUTOMATED ANALYSIS/);
});

test('rejects manipulated source identities, metadata and duplicate series',()=>{
 for(const mutate of [
  r=>r[0][0]='Opportunity guaranteed by AI',
  r=>r[0][1]='USD',
  r=>r[0][2]='1',
  r=>r[0][3]='USD',
  r=>r[0][4]='G17/MVA/MVA.X.S',
  r=>r[1][5]=r[0][5],
  r=>r[0][6]='=HYPERLINK("evil")',
  r=>r[1][7]='-1.2345',
  r=>r[2][8]='1.2e10',
  r=>r[2][9]='100',
  r=>r[0][8]='',
  r=>r[0][17]='',
 ]){
  assert.throws(()=>parseOfflineFrbG17Csv(bytes(fixture({modify:mutate})),{
   capturedAt:asOf,
  }),TypeError);
 }
 assert.throws(()=>parseOfflineFrbG17Csv(bytes(fixture({appendRow:true})),{
  capturedAt:asOf,
 }),TypeError);
});

test('rejects tampered date columns, malformed quotes and bad capture times',()=>{
 for(const m of [
  '2030-01','2025-13','2025-11','2025-10','2025-99',
 ]){
  const csv=fixture().replace('2025-12',m);
  assert.throws(()=>parseOfflineFrbG17Csv(bytes(csv),{capturedAt:asOf}),TypeError);
 }
 for(const capturedAt of ['yesterday','2025-02-30T12:00:00Z',
  '2024-12-31T23:00:00Z']){
  assert.throws(()=>parseOfflineFrbG17Csv(bytes(fixture()),{capturedAt}),TypeError);
 }
 assert.throws(()=>parseOfflineFrbG17Csv(bytes('"broken,quote'),{
  capturedAt:asOf,
 }),TypeError);
 assert.throws(()=>parseOfflineFrbG17Csv(bytes(fixture().replace(
  'Total motor vehicle assemblies; s.a.','Total motor "vehicle" assemblies; s.a.')),
  {capturedAt:asOf}),TypeError);
 assert.throws(()=>parseOfflineFrbG17Csv(bytes('x'.repeat(FRB_G17_MAX_BYTES+1)),{
  capturedAt:asOf,
 }),TypeError);
});

test('CLI creates local normalized file with exclusive write, no network or budget usage',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-frb-g17-'));
 try{
  writeFileSync(join(dir,'FRB_G17.csv'),fixture());
  const args=['--file','FRB_G17.csv','--as-of',asOf,
   '--save-normalized-file','demo.g17-normalized.json'];
  const run=spawnSync(process.execPath,[cli,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.match(run.stdout,/3912 populated values|63 populated values/);
  assert.match(run.stdout,/NOT READY FOR AUTOMATED ANALYSIS/);
  const output=JSON.parse(readFileSync(join(dir,'demo.g17-normalized.json'),'utf8'));
  assert.equal(output.series.length,6);
  assert.equal(output.observationCount,63);
  assert.equal(output.publicationEligible,false);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  assert.equal(existsSync(join(dir,'chuck-gdelt-budget.json')),false);
  const repeat=spawnSync(process.execPath,[cli,...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(repeat.status,0);
  assert.equal(JSON.parse(readFileSync(join(dir,'demo.g17-normalized.json'),'utf8'))
   .observationCount,63);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('CLI refuses traversal, symlinks, oversized bytes and unsupported options',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-frb-g17-negative-'));
 try{
  writeFileSync(join(dir,'FRB_G17.csv'),fixture());
  writeFileSync(join(dir,'huge.csv'),'x'.repeat(FRB_G17_MAX_BYTES+1));
  symlinkSync(join(dir,'FRB_G17.csv'),join(dir,'linked.csv'));
  for(const args of [
   ['--file','../FRB_G17.csv'],
   ['--file','linked.csv'],
   ['--file','huge.csv'],
   ['--file','missing.csv'],
   ['--file','FRB_G17.csv','--save-normalized-file','../outside.g17-normalized.json'],
   ['--file','FRB_G17.csv','--save-normalized-file','name.json'],
   ['--file','FRB_G17.csv','--network','yes'],
   ['--file','FRB_G17.csv','--as-of','invalid'],
  ]){
   const run=spawnSync(process.execPath,[cli,...args],{cwd:dir,encoding:'utf8'});
   assert.notEqual(run.status,0,JSON.stringify(args));
  }
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('new ingestion paths never connect to publishers, Worker D1, or model APIs',()=>{
 for(const name of ['../shared/offlineFrbG17Dataset.js',
  '../scripts/ingest-frb-g17.mjs']){
  const code=readFileSync(new URL(name,import.meta.url),'utf8');
  assert.doesNotMatch(code,/\bfetch\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
});
