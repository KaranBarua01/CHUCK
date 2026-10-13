import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync,symlinkSync}
 from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {FRB_G17_TEXT_MODE,FRB_G17_TEXT_MAX_BYTES,parseOfflineFrbG17Text,
 compareFrbG17TextToCsv,renderOfflineFrbG17TextReport}
 from '../shared/offlineFrbG17Text.js';
import {parseOfflineFrbG17Csv} from '../shared/offlineFrbG17Dataset.js';

const ASOF='2026-10-13T14:00:00Z';
const CLI=fileURLToPath(new URL('../scripts/ingest-frb-g17-text.mjs',import.meta.url));
const SPECS=[
 ['TOTASS','Total motor vehicle assemblies','MVA.TOTASS.S','Total motor vehicle assemblies; s.a.',2024],
 ['AUTOAS','Auto assemblies','MVA.AUTOAS.S','Auto assemblies; s.a.',2024],
 ['TRUCKS','Truck assemblies','MVA.TRUCKS.S','Truck assemblies; s.a.',2024],
 ['LTTRCK','Light truck assemblies','MVA.LTTRCK.S','Light truck assemblies; s.a.',2025],
 ['HMTRCK','Heavy and medium truck assemblies','MVA.HMTRCK.S','Heavy and medium truck assemblies; s.a.',2025],
 ['AUTLTT','Autos and light truck assemblies','MVA.AUTLTT.S','Autos and light truck assemblies; s.a.',2025],
];
const bytes=x=>new TextEncoder().encode(x);
const value=(i,y,m)=>(i+1+(y-2024)/10+m/100).toFixed(4);
function textFixture(){
 const rows=[];
 for(const [i,[code,label,,,first]] of SPECS.entries()){
  rows.push(`"${code}: ${label}"`);
  for(let y=first;y<=2026;y++){
   const end=y===2026?8:12;
   rows.push(`"${code}"  ${y}  ${Array.from({length:end},(_,m)=>value(i,y,m+1)).join('  ')}`);
  }
 }
 return rows.join('\r\n')+'\r\n';
}
function csvFixture(change=null){
 const months=[];
 for(let y=2024;y<=2026;y++)for(let m=1;m<=(y===2026?8:12);m++)
  months.push(`${y}-${String(m).padStart(2,'0')}`);
 const header=['Description:','Unit:','Multiplier:','Currency:',
  'Unique Identifier:','Series Name:',...months];
 const records=SPECS.map(([,,id,desc,first],i)=>[
  desc,'Number','1000000','NA','G17/MVA/'+id,id,
  ...months.map(month=>Number(month.slice(0,4))<first?'':value(i,Number(month.slice(0,4)),Number(month.slice(5)))),
 ]);
 if(change)change(records);
 return [header,...records].map(x=>x.join(',')).join('\n')+'\n';
}
const readTxt=s=>parseOfflineFrbG17Text(bytes(s),{capturedAt:ASOF});
const readCsv=s=>parseOfflineFrbG17Csv(bytes(s),{capturedAt:ASOF});

test('10D parses six text series into exact, nonpublishable monthly records',()=>{
 const d=readTxt(textFixture());
 assert.equal(d.mode,FRB_G17_TEXT_MODE);
 assert.equal(d.series.length,6);
 assert.equal(d.earliestMonth,'2024-01');
 assert.equal(d.latestMonth,'2026-08');
 assert.equal(d.monthCount,32);
 assert.equal(d.observationCount,156);
 assert.equal(d.series[4].leadingMissingMonths,12);
 assert.equal(d.series[4].latestValueAsReported,value(4,2026,8));
 assert.equal(d.observations.find(x=>x.month==='2024-01'&&
  x.seriesId==='MVA.TOTASS.S').valueAsReported,'1.0100');
 assert.equal(d.fileUnit,null);
 assert.equal(d.sourcePublicationDateInText,null);
 for(const k of ['publisherAuthenticityVerified','publicationDateVerified',
  'licensedReuseVerified','robotsApprovalVerified','sourceAccessApproved',
  'sourceCollectionEnabled','trustedSourceApproval','productionReady',
  'decisionReady','publicationEligible','analystAutoRunAllowed'])
  assert.equal(d[k],false,k);
 assert.equal(d.networkRequests,0);
 assert.equal(d.cloudflareWrites,0);
 assert.equal(d.modelCalls,0);
 assert.match(renderOfflineFrbG17TextReport(d),/NOT READY FOR AUTOMATED COLLECTION OR ANALYSIS/);
});
test('10D comparison matches exact synthetic CSV observation keys and decimals',()=>{
 const txt=readTxt(textFixture()),csv=readCsv(csvFixture());
 const c=compareFrbG17TextToCsv(txt,csv);
 assert.equal(c.match,true);
 assert.equal(c.mismatchCount,0);
 assert.equal(c.textObservationCount,156);
 assert.equal(c.csvObservationCount,156);
 assert.equal(c.authenticatedPublisherBytes,false);
 assert.equal(c.sourceCollectionEnabled,false);
 assert.match(renderOfflineFrbG17TextReport(txt,c),/EXACT DATA MATCH/);
 const different=readCsv(csvFixture(rows=>rows[0][6]='5.0000'));
 const mismatched=compareFrbG17TextToCsv(txt,different);
 assert.equal(mismatched.match,false);
 assert.equal(mismatched.mismatchCount,1);
 assert.equal(mismatched.mismatchExamples[0].month,'2024-01');
 assert.equal(mismatched.mismatchExamples[0].seriesId,'MVA.TOTASS.S');
 assert.throws(()=>compareFrbG17TextToCsv({},csv),TypeError);
});
test('10D denies altered headings, series identity, row width and decimal injections',()=>{
 const source=textFixture();
 for(const altered of [
  source.replace('TOTASS: Total motor','TOTASS: Other motor'),
  source.replace('"TOTASS"  2024','"AUTOAS"  2024'),
  source.replace('"TOTASS"  2024','"TOTASS"  2023'),
  source.replace('"TOTASS"  2025','"TOTASS"  2027'),
  source.replace('"TOTASS"  2024','"TOTASS"  2024  1.0000'),
  source.replace('1.0100','-1.0100'),
  source.replace('1.0100','1.01e0'),
  source.replace('1.0100','1.01001'),
  source.replace('1.0100','=HYPERLINK'),
  source.replace('"AUTOAS: Auto assemblies"','"TOTASS: Total motor vehicle assemblies"'),
  source+'"UNEXPECTED"  2026  1.0000\r\n',
  source.replace('"TRUCKS"  2025','"TRUCKS"  2024'),
  source.replace('"TOTASS"  2026','"TOTASS"  2028'),
  source.replace('\r\n','\r'),
  source.replace('1.0100','1.0100\u0000'),
  source.replace('1.0100','1.0100\u2603'),
 ])assert.throws(()=>readTxt(altered),TypeError);
 assert.throws(()=>readTxt(''),TypeError);
 assert.throws(()=>readTxt('x'.repeat(FRB_G17_TEXT_MAX_BYTES+1)),TypeError);
 assert.throws(()=>parseOfflineFrbG17Text(bytes(textFixture()),{
  capturedAt:'2025-02-30T00:00:00Z',
 }),TypeError);
 assert.throws(()=>parseOfflineFrbG17Text(bytes(textFixture()),{
  capturedAt:'2026-07-30T00:00:00Z',
 }),TypeError);
});
test('10D CLI preserves file, exports only explicit no-clobber local JSON',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10d-text-'));
 try{
  writeFileSync(join(dir,'auto_sa.txt'),textFixture());
  writeFileSync(join(dir,'FRB_G17.csv'),csvFixture());
  const args=['--as-of',ASOF,'--csv-file','FRB_G17.csv',
   '--save-normalized-file','demo.g17-text-normalized.json'];
  const p=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
  assert.match(p.stdout,/EXACT DATA MATCH/);
  assert.match(p.stdout,/NOT READY FOR AUTOMATED COLLECTION OR ANALYSIS/);
  const exported=JSON.parse(readFileSync(join(dir,'demo.g17-text-normalized.json'),'utf8'));
  assert.equal(exported.observationCount,156);
  assert.equal(exported.sourceCollectionEnabled,false);
  assert.equal(exported.publicationEligible,false);
  const again=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(again.status,0);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  assert.equal(existsSync(join(dir,'chuck-gdelt-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10D CLI rejects unsafe paths, malformed options and differing CSV before save',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10d-invalid-'));
 try{
  writeFileSync(join(dir,'auto_sa.txt'),textFixture());
  writeFileSync(join(dir,'FRB_G17.csv'),csvFixture());
  writeFileSync(join(dir,'different.csv'),csvFixture(r=>r[0][6]='9.0000'));
  writeFileSync(join(dir,'big.txt'),'x'.repeat(FRB_G17_TEXT_MAX_BYTES+1));
  const failed=[
   ['--file','../auto_sa.txt'],['--file','missing.txt'],
   ['--file','big.txt'],['--file','auto_sa.txt','--csv-file','../FRB_G17.csv'],
   ['--save-normalized-file','../bad.g17-text-normalized.json'],
   ['--save-normalized-file','bad.json'],['--network','yes'],
   ['--file','auto_sa.txt','--file','auto_sa.txt'],
   ['--as-of','invalid'],
  ];
  for(const args of failed){
   const p=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
   assert.notEqual(p.status,0,JSON.stringify(args));
  }
  const p=spawnSync(process.execPath,[CLI,'--as-of',ASOF,'--csv-file','different.csv',
   '--save-normalized-file','mismatch.g17-text-normalized.json'],{cwd:dir,encoding:'utf8'});
  assert.notEqual(p.status,0);
  assert.match(p.stdout,/MISMATCH/);
  assert.equal(existsSync(join(dir,'mismatch.g17-text-normalized.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10D rejects symlinked local source where OS can create a symlink',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-10d-link-'));
 try{
  writeFileSync(join(dir,'auto_sa.txt'),textFixture());
  try{symlinkSync(join(dir,'auto_sa.txt'),join(dir,'linked.txt'),'file');}
  catch(error){
   if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(error?.code)){
    t.skip('Windows denies symlink creation; CI exercises symlink rejection');
    return;
   }
   throw error;
  }
  const p=spawnSync(process.execPath,[CLI,'--file','linked.txt'],{cwd:dir,encoding:'utf8'});
  assert.notEqual(p.status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10D code has no publisher networking, Cloudflare or AI calls',()=>{
 for(const name of ['../shared/offlineFrbG17Text.js',
  '../scripts/ingest-frb-g17-text.mjs']){
  const s=readFileSync(new URL(name,import.meta.url),'utf8');
  assert.doesNotMatch(s,/\bfetch\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
});
