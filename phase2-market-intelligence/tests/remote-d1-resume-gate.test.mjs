import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 EXPECTED_PROBE_TABLES,
 rowsFromOneD1Statement,
 assertMigratedEmptyRemoteProbe,
 assertReadOnlyWorkerD1Ready,
} from '../shared/remoteD1ResumeGate.js';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const payload=rows=>[{success:true,results:rows}];
const schema=()=>payload(EXPECTED_PROBE_TABLES.map(name=>({name})));
const empty=()=>payload([Object.fromEntries(EXPECTED_PROBE_TABLES.map(name=>[name,0]))]);

test('resume gate pins exactly the tables created by the three reviewed migrations',()=>{
 const found=['0001_phase2_foundation.sql','0002_phase2_source_reviews.sql',
  '0003_phase2_pilot_quota.sql'].flatMap(path=>
    [...read('../db/migrations/'+path).matchAll(/CREATE TABLE IF NOT EXISTS\s+(chmi_\w+)/g)]
      .map(x=>x[1]));
 assert.equal(EXPECTED_PROBE_TABLES.length,14);
 assert.deepEqual([...EXPECTED_PROBE_TABLES].sort(),found.sort());
});

test('resume accepts exact migrated schema with all synthetic data tables empty',()=>{
 const status=assertMigratedEmptyRemoteProbe(schema(),empty());
 assert.deepEqual(status,{
  schemaVerified:true,verifiedTableCount:14,emptyBeforeProof:true,
  canRunResumeOnly:true,
 });
 assert.equal(Object.isFrozen(status),true);
});

test('resume accepts one verified D1 statement object as well as one-item array',()=>{
 assert.equal(rowsFromOneD1Statement(schema()[0]).length,14);
 assert.equal(rowsFromOneD1Statement(empty()[0]).length,1);
 assert.equal(assertMigratedEmptyRemoteProbe(schema()[0],empty()[0]).emptyBeforeProof,true);
});

test('resume fails on missing, extra, duplicate, or incorrect migrated table names',()=>{
 const original=schema()[0].results;
 const cases=[
  original.slice(1),
  [...original,{name:'chmi_extra'}],
  [...original.slice(1),original[1]],
  original.map((x,i)=>i===1?{name:'sqlite_sequence'}:x),
  original.map((x,i)=>i===1?{name:null}:x),
 ];
 for(const rows of cases)
  assert.throws(()=>assertMigratedEmptyRemoteProbe(payload(rows),empty()),
   /Remote D1 resume blocked/);
});

test('resume refuses ANY previously seeded source, quota, job or document row',()=>{
 for(const name of EXPECTED_PROBE_TABLES){
  const nonEmpty=empty();
  nonEmpty[0].results[0][name]=1;
  assert.throws(()=>assertMigratedEmptyRemoteProbe(schema(),nonEmpty),
   /Remote D1 resume blocked/,name);
 }
});

test('resume fails closed on malformed, partial, and failed Wrangler JSON results',()=>{
 const bad=[
  null,[],{},[{success:false,results:[]}],
  [{results:null}],[{results:[]},{results:[]}],
  [{results:{}}],'plain text',
 ];
 for(const invalid of bad){
  assert.throws(()=>assertMigratedEmptyRemoteProbe(invalid,empty()),
   /Remote D1 resume blocked/);
  assert.throws(()=>assertMigratedEmptyRemoteProbe(schema(),invalid),
   /Remote D1 resume blocked/);
 }
});

test('resume requires exact numeric 0 for every count and rejects missing result fields',()=>{
 for(const value of ['0',null,undefined,-1,0.5,NaN,Infinity]){
  const bad=empty();
  bad[0].results[0].chmi_sources=value;
  assert.throws(()=>assertMigratedEmptyRemoteProbe(schema(),bad),
   /Remote D1 resume blocked/);
 }
 for(const missing of ['chmi_sources','chmi_pilot_request_reservations']){
  const bad=empty();
  delete bad[0].results[0][missing];
  assert.throws(()=>assertMigratedEmptyRemoteProbe(schema(),bad),
   /Remote D1 resume blocked/);
 }
});

test('resume script cannot create DBs, repeat migrations, deploy Workers, or fetch publishers',()=>{
 const script=read('../scripts/resume-remote-d1-proof.sh');
 const commands=script.split('\n').filter(s=>!/^\s*#/.test(s)).join('\n');
 assert.match(script,/scripts\/generate-remote-d1-config\.mjs/);
 assert.match(script,/CHUCK_EXPECTED_CLOUDFLARE_ACCOUNT_ID/);
 assert.match(script,/CHUCK_PROBE_DB_ID/);
 assert.match(script,/CHUCK_REMOTE_TEST_CONFIRM/);
 assert.match(script,/d1 list --json/);
 assert.match(script,/sqlite_master/);
 assert.match(script,/verify-remote-d1-resume\.mjs/);
 assert.match(script,/--remote/);
 assert.match(script,/--ip 127\.0\.0\.1 --port 8789/);
 assert.match(script,/node tests\/local-d1-worker-proof\.mjs/);
 assert.doesNotMatch(commands,/\bd1 create\b|\bd1 delete\b|\bdeploy\b|\b--file\b/);
 assert.doesNotMatch(commands,/db\/migrations\/000[123]/);
 assert.doesNotMatch(commands,/www\.federalreserve\.gov/);
 assert.doesNotMatch(commands,/curl\s+https?:\/\//);
});

test('resume verifier is pure and the GitHub CI does not perform remote tests',()=>{
 const helper=read('../scripts/verify-remote-d1-resume.mjs');
 const ci=read('../../.github/workflows/phase2-collection-validate.yml');
 assert.match(helper,/assertMigratedEmptyRemoteProbe/);
 assert.doesNotMatch(helper,/\bfetch\s*\(|\bexec\s*\(|\bspawn\s*\(/);
 assert.doesNotMatch(ci,/resume-remote-d1-proof\.sh|run-remote-d1-proof\.sh/);
 assert.doesNotMatch(ci,/d1 execute[^\n]*--remote/);
});

test('read-only Worker D1 status must be fully verified before fictional writes',()=>{
 const clean={mode:'offline_d1_worker_fixture',global:0,source:0,
   reservations:0,clocks:0};
 assert.deepEqual(assertReadOnlyWorkerD1Ready(clean),{
   workerD1ReadVerified:true,emptyBeforeProof:true,
 });
 const unsafe=[null,{},[],{...clean,global:1},{...clean,clocks:1},
  {...clean,source:'0'},{...clean,reservations:null},
  {...clean,mode:'offline_d1_worker_fixture',unexpected:0},
  {...clean,mode:'something_else'}];
 for(const snapshot of unsafe){
   assert.throws(()=>assertReadOnlyWorkerD1Ready(snapshot),
     /Remote D1 resume blocked/);
 }
 const script=read('../scripts/resume-remote-d1-proof.sh');
 const proofPos=script.indexOf('node scripts/verify-remote-d1-worker.mjs');
 const writePos=script.indexOf('node tests/local-d1-worker-proof.mjs');
 assert.ok(proofPos>0 && writePos>proofPos,
   'Worker binding read must precede all synthetic test writes');
 assert.match(script,/\/fixture\/status/);
 assert.doesNotMatch(script,/tail -n .*worker\.log/);
});

test('diagnostic classification never emits raw Wrangler logs or credentials',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {fileURLToPath}=await import('node:url');
 const path=fileURLToPath(new URL('../scripts/remote-preview-diagnose.mjs',import.meta.url));
 const dir=mkdtempSync(join(tmpdir(),'chmi-preview-test-'));
 try{
  const logs=[
   ['Sign in - Cloudflare Access','CLOUDFLARE_ACCESS_CHALLENGE'],
   ['Error 1031: Invalid Workers Preview configuration','INVALID_WORKERS_PREVIEW_CONFIGURATION'],
   ['Could not create remote preview session on your account','REMOTE_PROXY_SESSION_UNAVAILABLE'],
  ];
  for(const [message,expected] of logs){
   const file=join(dir,'wrangler.log');
   writeFileSync(file,message+'\\nCLOUDFLARE_API_TOKEN=secret-1234\\naccount_id=private');
   const result=spawnSync(process.execPath,[path,file],{encoding:'utf8'});
   assert.equal(result.status,0,result.stderr);
   assert.match(result.stdout,new RegExp('REMOTE_PREVIEW_DIAGNOSIS='+expected));
   assert.doesNotMatch(result.stdout,/secret-1234|account_id=private|CLOUDFLARE_API_TOKEN=/);
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('Wrangler JSON commands ignore debug settings without disabling preview debugging',()=>{
 const script=read('../scripts/resume-remote-d1-proof.sh');
 assert.match(script,/wrangler_json\(\)[\s\S]*?unset WRANGLER_LOG WRANGLER_LOG_PATH WRANGLER_LOG_SANITIZE/);
 assert.match(script,/wrangler_json d1 list --json/);
 assert.equal([...script.matchAll(/wrangler_json d1 execute /g)].length,2);
 assert.doesNotMatch(script,/npx --yes wrangler@4\.68\.0 d1 (?:list|execute)/);
 assert.match(script,/npx --yes wrangler@4\.149\.0 dev --config/);
 assert.match(script,/node scripts\/verify-remote-d1-resume\.mjs/);
});


test('whitelisted preview debug details do not expose secrets, URLs or account identifiers',async()=>{
 const {spawnSync}=await import('node:child_process');
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {fileURLToPath}=await import('node:url');
 const diagnose=fileURLToPath(new URL('../scripts/remote-preview-diagnose.mjs',import.meta.url));
 const dir=mkdtempSync(join(tmpdir(),'chmi-preview-debug-'));
 try{
  const file=join(dir,'debug.log');
  writeFileSync(file,[
   'GET /accounts/0123456789abcdef0123456789abcdef/workers/subdomain/edge-preview',
   'HTTP 400',
   'Error 1031 - Invalid Workers Preview configuration.',
   'Cloudflare Ray ID: a43f015fe804679a',
   'Content-Type: text/html',
   'CLOUDFLARE_API_TOKEN=secret-token-value',
   'Authorization: Bearer secret-token-value',
   'https://sensitive-account.example.dev/path?key=secret-token-value',
  ].join('\n'));
  const output=spawnSync(process.execPath,[diagnose,file],{encoding:'utf8'});
  assert.equal(output.status,0,output.stderr);
  assert.match(output.stdout,/REMOTE_PREVIEW_DIAGNOSIS=INVALID_WORKERS_PREVIEW_CONFIGURATION/);
  assert.match(output.stdout,/PREVIEW_ENDPOINT_TYPE=SUBDOMAIN_EDGE_PREVIEW/);
  assert.match(output.stdout,/KNOWN_CLOUDFLARE_ERROR_CODES=1031/);
  assert.match(output.stdout,/HTTP_ERROR_STATUSES_SEEN=400/);
  assert.match(output.stdout,/HTML_RESPONSE_INDICATOR=YES/);
  assert.match(output.stdout,/CLOUDFLARE_RAY_IDS=a43f015fe804679a/);
  assert.doesNotMatch(output.stdout,/0123456789abcdef0123456789abcdef|secret-token-value|Authorization|Bearer|sensitive-account\.example\.dev/);
  writeFileSync(file,'Could not create remote preview session on your account');
  const limited=spawnSync(process.execPath,[diagnose,file],{encoding:'utf8'});
  assert.equal(limited.status,0,limited.stderr);
  assert.match(limited.stdout,/REMOTE_PREVIEW_DIAGNOSIS=REMOTE_PROXY_SESSION_UNAVAILABLE/);
  assert.match(limited.stdout,/KNOWN_CLOUDFLARE_ERROR_CODES=NOT_OBSERVED/);
  assert.match(limited.stdout,/PREVIEW_ENDPOINT_TYPE=NOT_OBSERVED/);
 }finally{rmSync(dir,{force:true,recursive:true});}
});

test('preview-only mode pins verified Wrangler and stops before any fixture writes',()=>{
 const script=read('../scripts/resume-remote-d1-proof.sh');
 assert.match(script,/CHUCK_PREVIEW_ONLY/);
 assert.match(script,/preview_only="\$\{CHUCK_PREVIEW_ONLY:-0\}"/);
 assert.match(script,/CHUCK_PREVIEW_ONLY must be 0 or 1/);
 assert.match(script,/npx --yes wrangler@4\.149\.0 dev --config/);
 assert.equal([...script.matchAll(/npx --yes wrangler@4\.149\.0 dev --config/g)].length,1);
 assert.doesNotMatch(script,/npx --yes wrangler@4\.68\.0 dev --config/);
 const readGate=script.indexOf('node scripts/verify-remote-d1-worker.mjs');
 const earlyExit=script.indexOf("if [ \"$preview_only\" = '1' ]; then\n  echo 'PASS: Wrangler 4.149.0");
 const seed=script.indexOf('CHUCK_REMOTE_PROOF_ACTIVE=1 node tests/local-d1-worker-proof.mjs');
 assert.ok(readGate>0&&earlyExit>readGate&&seed>earlyExit,
  'preview mode must exit after D1 read verification but before fictional writes');
 const code=script.split('\n').filter(line=>!/^[ \t]*#/.test(line)).join('\n');
 assert.doesNotMatch(code,/\bd1 create\b|\bd1 delete\b|\bdeploy\b|db\/migrations\/000[123]/);
});

test('remote fixture runner requires confirmation and reports remote results accurately',()=>{
 const driver=read('../tests/local-d1-worker-proof.mjs');
 const script=read('../scripts/resume-remote-d1-proof.sh');
 assert.match(driver,/CHUCK_REMOTE_PROOF_ACTIVE/);
 assert.match(driver,/CHUCK_REMOTE_TEST_CONFIRM/);
 assert.match(driver,/I_APPROVE_ONE_REMOTE_D1_PROBE/);
 assert.match(driver,/PASS remote test-only D1/);
 assert.match(driver,/PASS local-only/);
 assert.match(driver,/http:\/\/127\.0\.0\.1:8789/);
 assert.doesNotMatch(driver,/https?:\/\/[^'"]*\.workers\.dev/);
 assert.match(script,/CHUCK_REMOTE_PROOF_ACTIVE=1 node tests\/local-d1-worker-proof\.mjs/);
 assert.doesNotMatch(script,/npx --yes wrangler@latest dev/);
 assert.doesNotMatch(script,/npx --yes wrangler@4\.68\.0 dev/);
});
