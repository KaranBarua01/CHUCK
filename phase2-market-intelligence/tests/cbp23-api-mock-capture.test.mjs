import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
 CBP12A_MOCK_MODE,CBP12A_MOCK_STATUS,
 CBP12A_MOCK_MAX_MS,CBP12A_MOCK_MAX_BYTES,
 CBP12A_MOCK_MAX_CHUNKS,CBP12A_MOCK_MAX_FRAME_BYTES,
 makeOhioMachineShopsMockPlan,inspectOhioMachineShopsMock,
 renderOhioMachineShopsMock,
} from '../shared/cbp23ApiMockCapture.js';

const HEADER=['NAME','NAICS2017','ESTAB','EMP','PAYANN','LFO','EMPSZES',
 'state','ESTAB_F','EMP_F','PAYANN_F','YEAR','NAICS2017_LABEL'];
const ROW=['Ohio','332710','17','600','21500','001','001','39',
 '','','','2023','Machine Shops'];
const ASOF='2026-10-16T12:00:00Z';
const table=(header=HEADER,row=ROW)=>Buffer.from(JSON.stringify([header,row]),'utf8');
function response(original=table()){
 const midpoint=Math.max(1,Math.floor(original.length/2));
 return {
  status:200,contentType:'application/json; charset=utf-8',
  contentLength:String(original.length),redirectCount:0,
  attemptCount:1,completedAtMs:30,
  frames:[
   {atMs:5,bytes:original.subarray(0,midpoint)},
   {atMs:20,bytes:original.subarray(midpoint)},
  ],
 };
}
const input=(original=table())=>({asOf:ASOF,response:response(original)});
const review=(x=input())=>inspectOhioMachineShopsMock(x);

test('12A: request preview fixes exact Ohio/332710 API scope and contains no executable transport or credentials',()=>{
 const p=makeOhioMachineShopsMockPlan();
 assert.equal(p.mode,CBP12A_MOCK_MODE);
 assert.equal(p.executable,false);
 assert.equal(p.liveRequestAuthorized,false);
 assert.equal(p.credentialRegistrationAuthorized,false);
 assert.equal(p.method,'GET');
 assert.equal(p.origin,'https://api.census.gov');
 assert.equal(p.path,'/data/2023/cbp');
 assert.deepEqual({...p.query},{
  get:'NAME,NAICS2017,NAICS2017_LABEL,ESTAB,EMP,PAYANN,LFO,EMPSZES,YEAR,ESTAB_F,EMP_F,PAYANN_F',
  for:'state:39',NAICS2017:'332710',LFO:'001',EMPSZES:'001',
 });
 assert.deepEqual({...p.limits},{
  maxFutureRequestsAfterApproval:1,actualRequestsNow:0,
  redirects:0,retries:0,deadlineMs:15000,maxBodyBytes:131072,
 });
 assert.equal(Object.hasOwn(p,'url'),false);
 assert.equal(Object.hasOwn(p.query,'key'),false);
 assert.ok(Object.isFrozen(p));
 assert.ok(Object.isFrozen(p.query));
 assert.ok(Object.isFrozen(p.limits));
});

test('12A: bounded two-frame fictional JSON produces reproducible local byte hash and zero trust',()=>{
 const original=table(),result=review(input(original));
 assert.equal(result.mode,CBP12A_MOCK_MODE);
 assert.equal(result.status,CBP12A_MOCK_STATUS);
 assert.equal(result.fixtureReceipt.originalByteSha256,
  createHash('sha256').update(original).digest('hex'));
 assert.equal(result.fixtureReceipt.originalByteCount,original.length);
 assert.equal(result.fixtureReceipt.frameCount,2);
 assert.equal(result.fixtureReceipt.declaredElapsedMs,30);
 assert.equal(result.fixtureSummary.checkedRows,1);
 assert.equal(result.fixtureSummary.referenceYear,2023);
 assert.equal(result.fixtureSummary.naics2017,'332710');
 assert.equal(result.fixtureSummary.stateFips,'39');
 assert.equal(result.fixtureSummary.establishments.value,17);
 assert.equal(result.fixtureSummary.employment.value,600);
 assert.equal(result.fixtureSummary.annualPayrollThousands.value,21500);
 assert.equal(result.fixtureSummary.figuresAreFictional,true);
 assert.equal(result.fixtureReceipt.actualTlsObserved,false);
 assert.equal(result.fixtureReceipt.authenticatedTransportReceipt,false);
 assert.equal(result.fixtureReceipt.actualWallClockDeadlineEnforced,false);
 for(const k of ['credentialsAccepted','publisherAuthenticated',
  'operatorApprovalForLiveRequest','sourceAdmitted','marketDirectionProved'])
  assert.equal(result[k],false,k);
 for(const k of ['liveApiRequests','realPublisherFetches','retries','redirects',
  'productionD1Writes','cloudflareDeploys','paidModelCalls','newPaidResources'])
  assert.equal(result[k],0,k);
 assert.equal(review(input(original)).mockReportSha256,result.mockReportSha256);
 assert.ok(Object.isFrozen(result));
 assert.match(renderOhioMachineShopsMock(result),/FICTIONAL REPLAY/);
 assert.match(renderOhioMachineShopsMock(result),/Publisher response captured:\*\* NO/);
 assert.doesNotMatch(JSON.stringify(result),/"bytes":\[/);
});

test('12A: zero remains zero; disclosure flags and missing values remain unavailable',()=>{
 const row=[...ROW];row[2]='0';row[3]='N';row[4]='12345';row[10]='D';
 const r=review(input(table(HEADER,row)));
 assert.equal(r.fixtureSummary.establishments.value,0);
 assert.equal(r.fixtureSummary.employment.value,null);
 assert.equal(r.fixtureSummary.annualPayrollThousands.value,null);
 assert.equal(r.fixtureSummary.employment.status,'MISSING_OR_SUPPRESSED');
 assert.equal(r.fixtureSummary.annualPayrollThousands.status,'FLAGGED_UNAVAILABLE');
});

test('12A: reject every non-200, redirected, replayed or over-deadline mock',()=>{
 const base=input();
 for(const changed of [
  {status:201},{status:206},{status:301},{status:302},{status:304},
  {status:403},{status:500},{redirectCount:1},
  {attemptCount:0},{attemptCount:2},{completedAtMs:-1},
  {completedAtMs:CBP12A_MOCK_MAX_MS+1},{completedAtMs:2.5},
 ]){
  assert.throws(()=>review({...base,response:{...base.response,...changed}}),
   TypeError);
 }
 const atLimit=response();atLimit.completedAtMs=CBP12A_MOCK_MAX_MS;
 atLimit.frames=atLimit.frames.map((f,i)=>({
  ...f,atMs:i===0?500:CBP12A_MOCK_MAX_MS,
 }));
 const ok=review({asOf:ASOF,response:atLimit});
 assert.equal(ok.fixtureReceipt.declaredElapsedMs,CBP12A_MOCK_MAX_MS);
 assert.equal(ok.fixtureReceipt.actualWallClockDeadlineEnforced,false);
});

test('12A: only tightly specified response metadata is accepted',()=>{
 const base=input();
 for(const extra of [
  {contentType:'text/html'},
  {contentType:'application/json; charset=latin1'},
  {contentType:'application/json\nset-cookie: key=abc'},
  {contentType:null},
  {contentLength:'0'},
  {contentLength:'00'},
  {contentLength:'NaN'},
  {contentLength:String(CBP12A_MOCK_MAX_BYTES+1)},
  {contentLength:String(table().length+1)},
  {contentLength:String(table().length-1)},
  {location:'https://unapproved.example/'},
  {headers:{authorization:'secret'}},
  {requestUrl:'https://api.census.gov/data/2023/cbp?key=EXPOSED'},
  {transportVerified:true},
 ]){
  const modified={...base.response,...extra};
  assert.throws(()=>review({...base,response:modified}),TypeError);
 }
 const ok=review({...base,response:{...base.response,contentType:'APPLICATION/JSON'}});
 assert.equal(ok.fixtureReceipt.contentType,'application/json');
});

test('12A: frames are monotonically timed, bounded Buffers; size validated BEFORE joining',()=>{
 const base=input();
 const bytes=table();
 for(const frames of [
  [],[{atMs:0,bytes:'not a Buffer'}],
  [{atMs:0,bytes:Buffer.alloc(0)}],
  [{atMs:0,bytes:Buffer.alloc(CBP12A_MOCK_MAX_FRAME_BYTES+1)}],
  [{atMs:1,bytes:bytes.subarray(0,1)},{atMs:0,bytes:bytes.subarray(1)}],
  [{atMs:0,bytes:bytes.subarray(0,1)},{atMs:40,bytes:bytes.subarray(1)}],
  [...base.response.frames,{atMs:20,bytes:Buffer.from('x')}],
  [{atMs:1,bytes:bytes,approved:true}],
  Array(CBP12A_MOCK_MAX_CHUNKS+1).fill({atMs:1,bytes:Buffer.from('x')}),
 ]){
  assert.throws(()=>review({...base,response:{
   ...base.response,frames,
  }}),TypeError);
 }
 const oversized=[
  {atMs:1,bytes:Buffer.alloc(65536)},
  {atMs:2,bytes:Buffer.alloc(65536)},
  {atMs:3,bytes:Buffer.from('x')},
 ];
 assert.throws(()=>review({...base,response:{
  ...base.response,contentLength:String(CBP12A_MOCK_MAX_BYTES),
  frames:oversized,completedAtMs:4,
 }}),TypeError);
});

test('12A: changed industry, geography, year, LFO, size, duplicates or unknown columns fail closed',()=>{
 const base=input();
 for(const [field,wrong] of [
  [1,'336412'],[5,'002'],[6,'002'],[7,'06'],[11,'2024'],
 ]){
  const row=[...ROW];row[field]=wrong;
  assert.throws(()=>review(input(table(HEADER,row))),TypeError);
 }
 const duplicate=Buffer.from(JSON.stringify([HEADER,ROW,ROW]));
 assert.throws(()=>review(input(duplicate)),TypeError);
 const unknown=Buffer.from(JSON.stringify([
  [...HEADER,'secret_key'],[...ROW,'leak'],
 ]));
 assert.throws(()=>review(input(unknown)),TypeError);
 assert.throws(()=>review(input(Buffer.from('{"ok":true}'))),TypeError);
 assert.throws(()=>review(input(Buffer.from('<html>not JSON</html>'))),TypeError);
 assert.throws(()=>review(input(Buffer.from([0xff,0xfe,0xfd]))),TypeError);
});

test('12A: injected credentials, URLs, approval claims and key-bearing strings never enter audit or exceptions',()=>{
 const token='TOP_SECRET_TOKEN_SHOULD_NEVER_LEAK';
 const base=input();
 for(const modification of [
  {...base,apiKey:token},
  {...base,requestUrl:'https://api.census.gov/data/2023/cbp?key='+token},
  {...base,publisherAuthenticated:true},
  {...base,permissionGranted:true},
  {...base,response:{...base.response,authorization:token}},
  {...base,response:{...base.response,key:token}},
  {...base,response:{...base.response,rawRequestUrl:'https://example/?key='+token}},
  {...base,response:{...base.response,headers:{cookie:token}}},
  {...base,response:{...base.response,sourceAuthenticated:true}},
  {...base,response:{...base.response,frames:[
   {...base.response.frames[0],apiKey:token},base.response.frames[1],
  ]}},
 ]){
  let e;
  try{review(modification);}catch(err){e=err;}
  assert.ok(e instanceof TypeError);
  assert.equal(String(e).includes(token),false);
  assert.equal(JSON.stringify(e).includes(token),false);
 }
 assert.equal(JSON.stringify(review(base)).includes(token),false);
 const report=review(base);
 assert.equal(Object.hasOwn(report.fixtureReceipt,'requestUrl'),false);
 assert.equal(Object.hasOwn(report.fixtureReceipt,'key'),false);
});

test('12A: renderer rejects forged live execution, publisher trust or changed fictional metrics',()=>{
 const report=review();
 for(const changed of [
  {publisherAuthenticated:true},
  {operatorApprovalForLiveRequest:true},
  {credentialsAccepted:true},
  {liveApiRequests:1},
  {productionD1Writes:1},
  {sourceAdmitted:true},
  {marketDirectionProved:true},
  {fixtureReceipt:{...report.fixtureReceipt,authenticatedTransportReceipt:true}},
  {fixtureSummary:{...report.fixtureSummary,figuresAreFictional:false}},
  {fixtureSummary:{...report.fixtureSummary,establishments:{value:9999,status:'VERIFIED'}}},
  {mockReportSha256:'a'.repeat(64)},
  {plan:{...report.plan,executable:true}},
  {plan:{...report.plan,liveRequestAuthorized:true}},
 ]){
  assert.throws(()=>renderOhioMachineShopsMock({...report,...changed}),TypeError);
 }
});

test('12A: built-in demo runs entirely in memory with no credentials, network or files',()=>{
 const path=new URL('../scripts/preview-cbp23-api-mock.mjs',import.meta.url);
 const ok=spawnSync(process.execPath,[path.pathname],{encoding:'utf8'});
 assert.equal(ok.status,0,ok.stderr);
 assert.match(ok.stdout,/FICTIONAL REPLAY/);
 assert.match(ok.stdout,/Live data request approved:\*\* NO/);
 assert.match(ok.stdout,/No network calls, D1 writes/);
 for(const x of [
  ['--live'],['--key','HIDDEN'],['--state','06'],
  ['--url','https://api.census.gov/data/2023/cbp'],
 ]){
  const no=spawnSync(process.execPath,[path.pathname,...x],{encoding:'utf8'});
  assert.notEqual(no.status,0);
  assert.doesNotMatch(no.stderr,/TOP_SECRET_TOKEN/);
 }
});

test('12A: source-only test has no transport, secret registration, production Worker or D1 path',()=>{
 for(const p of [
  '../shared/cbp23ApiMockCapture.js',
  '../scripts/preview-cbp23-api-mock.mjs',
 ]){
  const code=readFileSync(new URL(p,import.meta.url),'utf8');
  assert.doesNotMatch(code,/\bfetch\s*\(|https\.request\s*\(|\bhttp\.request\s*\(|\bnew\s+Request\s*\(/);
  assert.doesNotMatch(code,/\bMI_DB\b|\bwrangler\s+deploy\b|api\.openai\.com/);
  assert.doesNotMatch(code,/process\.env|localStorage|sessionStorage|cloudflare\.com\/client/);
 }
});

test('12A: machine-readable pilot plan matches hardcoded scope and remains explicitly unapproved',()=>{
 const plan=JSON.parse(readFileSync(
  new URL('../docs/PART2_BUILD_12A_OHIO_MACHINE_SHOPS_PILOT_PLAN.json',import.meta.url),
  'utf8'));
 const machine=JSON.parse(readFileSync(
  new URL('../docs/CHUCK_MACHINE_HANDOFF.json',import.meta.url),'utf8'));
 assert.equal(plan.milestone,'BUILD_12A');
 assert.equal(plan.status,'PLANNING_ONLY_LIVE_REQUEST_NOT_APPROVED');
 assert.equal(plan.requestScope.naics2017,'332710');
 assert.equal(plan.requestScope.stateFips,'39');
 assert.equal(plan.requestScope.queryWithoutKey.NAICS2017,'332710');
 assert.equal(plan.requestScope.queryWithoutKey.for,'state:39');
 assert.equal(plan.approvals.liveKeyedGetNow,false);
 assert.equal(plan.approvals.apiKeyRegistrationNow,false);
 assert.equal(plan.approvals.addSecretNow,false);
 assert.equal(plan.proposedEnvelopeAFTERSeparateApproval.maxRequests,1);
 assert.equal(plan.proposedEnvelopeAFTERSeparateApproval.maxResponseBodyBytes,CBP12A_MOCK_MAX_BYTES);
 assert.equal(machine.next_milestone.id,'12A');
 assert.equal(machine.permissions.liveCbPDataGet,false);
 assert.equal(machine.progress.phase2_overall_percent_approx,55);
 assert.equal(plan.actualActionsAtPlanningCheckpoint.apiDataRequests,0);
});
