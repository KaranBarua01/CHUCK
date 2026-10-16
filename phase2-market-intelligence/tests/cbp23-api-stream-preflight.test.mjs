import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {
 CBP12A_STREAM_MODE,CBP12A_STREAM_STATUS,CBP12A_STREAM_MAX_BYTES,
 CBP12A_STREAM_MAX_CHUNKS,CBP12A_LIVE_REQUEST_ENABLED,
 reviewInjectedOhioCbpStream,runLiveCbpCapture,
} from '../shared/cbp23ApiStreamPreflight.js';
import {makeOhioMachineShopsMockPlan} from '../shared/cbp23ApiMockCapture.js';

const ASOF='2026-10-16T12:00:00Z';
const HEADER=['NAME','NAICS2017','ESTAB','EMP','PAYANN','LFO','EMPSZES',
 'state','ESTAB_F','EMP_F','PAYANN_F','YEAR','NAICS2017_LABEL'];
const ROW=['Ohio','332710','17','600','21500','001','001','39',
 '','','','2023','Machine Shops'];
const bytes=(row=ROW,header=HEADER)=>Buffer.from(JSON.stringify([header,row]),'utf8');
const key='SYNTHETIC_KEY_MUST_NOT_LEAK';
function fixedUrl(changes={}){
 const plan=makeOhioMachineShopsMockPlan();
 const u=new URL(plan.origin+plan.path);
 for(const [name,value] of Object.entries({...plan.query,...changes}))
  u.searchParams.set(name,value);
 u.searchParams.set('key',key);
 return u.toString();
}
function fake(data=bytes(),opts={}){
 const url=opts.url??fixedUrl();
 const status=opts.status??200;
 const redirected=opts.redirected??false;
 const headers=new Headers({
  'content-type':'application/json',
  'content-length':String(data.length),
  ...opts.headers,
 });
 const split=Math.ceil(data.length/2);
 const frames=opts.frames??[data.subarray(0,split),data.subarray(split)];
 const body=new ReadableStream({
  start(c){for(const f of frames)c.enqueue(f);c.close();},
 });
 return {url,status,redirected,headers,body};
}
const inspect=(r=fake(),signal=new AbortController().signal)=>
 reviewInjectedOhioCbpStream({response:r,asOf:ASOF,signal});

test('12A stream: nonexecuting status and no live capture regardless of forged approval or key input',async()=>{
 assert.equal(CBP12A_LIVE_REQUEST_ENABLED,false);
 await assert.rejects(runLiveCbpCapture({key:'SYNTHETIC_KEY',approved:true}),/BLOCKED/);
 await assert.rejects(runLiveCbpCapture(),/BLOCKED/);
});

test('12A stream: fixture intake checks real stream sizes and source shape, never authenticates publisher',async()=>{
 const r=await inspect();
 assert.equal(r.mode,CBP12A_STREAM_MODE);
 assert.equal(r.status,CBP12A_STREAM_STATUS);
 assert.equal(r.stateFips,'39');
 assert.equal(r.naics2017,'332710');
 assert.equal(r.referenceYear,2023);
 assert.equal(r.fixtureReceipt.byteCount,bytes().length);
 assert.equal(r.fixtureReceipt.chunkCount,2);
 assert.equal(r.fixtureReceipt.trueTlsOrDnsOriginObserved,false);
 assert.equal(r.fixtureReceipt.realNetworkDeadlineProved,false);
 assert.equal(r.metricStatuses.employment,'OPERATOR_FILE_NUMBER_UNVERIFIED');
 assert.equal(r.dataAreInjectedAndNotPublisherVerified,true);
 for(const k of ['publisherTransportAuthenticated','censusApiKeyRegistered',
  'operatorLiveRequestApproved','realHttpsRequestMade',
  'sourceAdmitted','productionD1WriteApproved','analysisApproved'])
  assert.equal(r[k],false,k);
 for(const k of ['apiDataCalls','productionD1Writes','cloudflareDeploys',
  'paidModelCalls','additionalSpendAuthorizedUsd'])
  assert.equal(r[k],0,k);
 assert.equal(JSON.stringify(r).includes(key),false);
 assert.equal(JSON.stringify(r).includes('?key='),false);
});

test('12A stream: allows a single response without content-length, bounded by actual byte count',async()=>{
 const r=fake();r.headers.delete('content-length');
 const out=await inspect(r);
 assert.equal(out.fixtureReceipt.byteCount,bytes().length);
});

test('12A stream: declared length must match actual bytes if provided',async()=>{
 for(const declared of ['0','0005','NaN','-1','131073',String(bytes().length+1),String(bytes().length-1)]){
  const r=fake();r.headers.set('content-length',declared);
  await assert.rejects(inspect(r),TypeError);
 }
});

test('12A stream: fail closed on non-200, redirects or wrong mime types and encodings',async()=>{
 for(const status of [201,206,301,302,304,401,403,429,500]){
  await assert.rejects(inspect(fake(bytes(),{status})),TypeError);
 }
 await assert.rejects(inspect(fake(bytes(),{redirected:true})),TypeError);
 for(const headers of [
  {'content-type':'text/html'},
  {'content-type':'application/json; charset=latin-1'},
  {'content-encoding':'gzip'},
  {'location':'https://evil.example/'},
  {'set-cookie':'session=leak'},
 ]){
  await assert.rejects(inspect(fake(bytes(),{headers})),TypeError);
 }
});

test('12A stream: reject different host, path, scheme, fragment, port, query state and industry',async()=>{
 const base=fixedUrl();
 for(const url of [
  base.replace('https://','http://'),
  base.replace('api.census.gov','api.census.gov.evil.example'),
  base.replace('/2023/cbp','/2022/cbp'),
  base+'&state=06',
  base.replace('state%3A39','state%3A06'),
  base.replace('332710','336412'),
  base+'#fragment',
  base.replace('api.census.gov','api.census.gov:8443'),
  base.replace('SYNTHETIC_KEY_MUST_NOT_LEAK',''),
  'not a valid url',
 ]){
  await assert.rejects(inspect(fake(bytes(),{url})),TypeError);
 }
});

test('12A stream: reject all unsupported or duplicate secret parameters without echoing them',async()=>{
 for(const url of [
  fixedUrl()+'&key=SECOND_SECRET',
  fixedUrl()+'&auth=TOP_SECRET',
  fixedUrl()+'&NAICS2017=332710',
  fixedUrl().replace('get=','Get='),
 ]){
  let caught;try{await inspect(fake(bytes(),{url}));}catch(e){caught=e;}
  assert.ok(caught instanceof TypeError);
  assert.equal(String(caught).includes('SECRET'),false);
 }
});

test('12A stream: actual chunk count capped even when cumulative bytes are tiny',async()=>{
 const chunks=Array(CBP12A_STREAM_MAX_CHUNKS+1).fill(Uint8Array.of(65));
 const r=fake(bytes(),{frames:chunks});r.headers.delete('content-length');
 await assert.rejects(inspect(r),TypeError);
});

test('12A stream: actual byte ceiling applies without content-length',async()=>{
 const big=Buffer.alloc(CBP12A_STREAM_MAX_BYTES+1,65);
 const r=fake(big,{frames:[big]});r.headers.delete('content-length');
 await assert.rejects(inspect(r),TypeError);
});

test('12A stream: empty and malformed frames rejected',async()=>{
 for(const frames of [[new Uint8Array()],['bad'],[123],[null]]){
  const r=fake(bytes(),{frames});r.headers.delete('content-length');
  await assert.rejects(inspect(r),TypeError);
 }
});

test('12A stream: cancelled input signal prevents consumption of fake transport',async()=>{
 const c=new AbortController();c.abort();
 await assert.rejects(inspect(fake(),c.signal),/rejected|aborted/);
});

test('12A stream: missing signal and injected approval fields fail closed',async()=>{
 const r=fake();
 await assert.rejects(
  reviewInjectedOhioCbpStream({response:r,asOf:ASOF,signal:null}),TypeError);
 await assert.rejects(
  reviewInjectedOhioCbpStream({response:r,asOf:ASOF,signal:new AbortController().signal,live:true}),TypeError);
});

test('12A stream: no synthetic metric promotion and 2017/2023 fixed scope',async()=>{
 const masked=[...ROW];masked[2]='0';masked[3]='N';masked[4]='99';masked[10]='D';
 const okay=await inspect(fake(bytes(masked)));
 assert.equal(okay.metricStatuses.establishments,'OPERATOR_FILE_NUMBER_UNVERIFIED');
 assert.equal(okay.metricStatuses.employment,'MISSING_OR_SUPPRESSED');
 assert.equal(okay.metricStatuses.payroll,'FLAGGED_UNAVAILABLE');
 for(const [i,bad] of [[1,'336412'],[5,'002'],[6,'002'],[7,'06'],[11,'2024']]){
  const row=[...ROW];row[i]=bad;
  await assert.rejects(inspect(fake(bytes(row))),TypeError);
 }
});

test('12A stream: reject copied duplicate row and unknown metadata columns',async()=>{
 const duplicated=Buffer.from(JSON.stringify([HEADER,ROW,ROW]));
 await assert.rejects(inspect(fake(duplicated)),TypeError);
 const h=[...HEADER,'apiKey'];const row=[...ROW,'x'];
 await assert.rejects(inspect(fake(bytes(row,h))),TypeError);
});

test('12A stream: CLI is a keyless zero-argument preview and cannot be used to fetch',()=>{
 const path=new URL('../scripts/preview-cbp23-api-approval.mjs',import.meta.url);
 const ok=spawnSync(process.execPath,[path.pathname],{encoding:'utf8'});
 assert.equal(ok.status,0,ok.stderr);
 assert.match(ok.stdout,/Machine Shops 332710/);
 assert.match(ok.stdout,/Approval to send a real GET: NO/);
 assert.match(ok.stdout,/Current code contains no live publisher transport/);
 assert.doesNotMatch(ok.stdout,/SYNTHETIC_KEY_MUST_NOT_LEAK/);
 for(const a of [
  ['--live'],['--key','SYNTHETIC_KEY_MUST_NOT_LEAK'],['--url','https://api.census.gov/data/2023/cbp'],
 ]){
  const no=spawnSync(process.execPath,[path.pathname,...a],{encoding:'utf8'});
  assert.notEqual(no.status,0);
  assert.doesNotMatch(no.stderr,/SYNTHETIC_KEY_MUST_NOT_LEAK/);
 }
});

test('12A stream: new module and CLI contain no actual dispatch, credentials or deployment paths',()=>{
 for(const p of [
  '../shared/cbp23ApiStreamPreflight.js',
  '../scripts/preview-cbp23-api-approval.mjs',
 ]){
  const code=readFileSync(new URL(p,import.meta.url),'utf8');
  assert.doesNotMatch(code,/\bfetch\s*\(|https\.request\s*\(|http\.request\s*\(|\bnew\s+Request\s*\(/);
  assert.doesNotMatch(code,/process\.env|\bMI_DB\b|\bwrangler\s+deploy\b|api\.openai\.com/);
 }
});
