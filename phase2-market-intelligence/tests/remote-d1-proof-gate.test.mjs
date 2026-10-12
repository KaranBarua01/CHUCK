import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {constructRemoteD1ProbeConfig,REMOTE_D1_PROOF_RULES}
  from '../shared/remoteD1ProofGate.js';

const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const parse=file=>JSON.parse(read(file));
const baseline=[
 parse('../chph2-mi-api/wrangler.jsonc'),
 parse('../chph2-mi-collector/wrangler.jsonc'),
 parse('../chph2-mi-analyst/wrangler.jsonc'),
];
const name='chmi-ph2-remote-proof-20261012-a1b2c3';
const account='0123456789abcdef0123456789abcdef';
const db='68ce6430-a7d1-48dd-9c66-10102026f4de';
const opts={
 accountId:account,expectedAccountId:account,
 databaseName:name,databaseId:db,
 productionWorkerConfigs:baseline,
 confirmation:'I_APPROVE_ONE_REMOTE_D1_PROBE',
};
const valid=(change={})=>constructRemoteD1ProbeConfig({...opts,...change});

test('a separate, exact-account nonproduction D1 yields an inert loopback Worker config',()=>{
 const config=valid();
 assert.equal(config.name,'chmi-ph2-d1-proof-local-runner');
 assert.equal(config.main,'../worker/localD1QuotaProof.js');
 assert.equal(config.account_id,account);
 assert.equal(config.workers_dev,false);
 assert.equal(config.preview_urls,false);
 assert.equal(config.vars.PHASE2_CRAWLER_ENABLED,'false');
 assert.equal(config.vars.CHUCK_PROBE_GATE,'fixture_runner_local_only');
 assert.equal(config.d1_databases.length,1);
 assert.equal(config.d1_databases[0].binding,'MI_DB');
 assert.equal(config.d1_databases[0].database_name,name);
 assert.equal(config.d1_databases[0].database_id,db);
 assert.equal(config.d1_databases[0].remote,true);
 assert.equal(Object.hasOwn(config,'routes'),false);
 assert.equal(Object.hasOwn(config,'triggers'),false);
 assert.equal(Object.hasOwn(config,'secrets'),false);
 assert.ok(Object.isFrozen(config));
 assert.ok(Object.isFrozen(config.d1_databases));
 assert.equal(REMOTE_D1_PROOF_RULES.workerDeploymentPermitted,false);
 assert.equal(REMOTE_D1_PROOF_RULES.sourceFetchPermitted,false);
 assert.equal(REMOTE_D1_PROOF_RULES.remoteD1RunCompleted,false);
 assert.equal(REMOTE_D1_PROOF_RULES.cloudflareCostCapEnforced,false);
});

test('production UUID, local dummy UUID, malformed/forged UUID all fail closed',()=>{
 for(const id of [
  '0dd4c6e7-98e7-4427-96b4-6e50ccc66618',
  '00000000-0000-4000-8000-000000000009',
  'not-an-id','',
  '00000000-0000-0000-0000-000000000000',
  '68ce6430-a7d1-48dd-9c66-10102026f4df; rm -rf /',
 ]){
  assert.throws(()=>valid({databaseId:id}),/Remote D1 probe blocked/);
 }
});

test('account identity mismatch, blank or fabricated identity, and missing confirmation fail',()=>{
 for(const update of [
  {accountId:'00000000000000000000000000000000',
    expectedAccountId:'00000000000000000000000000000000'},
  {accountId:'0123456789abcdef0123456789abcdee'},
  {expectedAccountId:'0123456789abcdef0123456789abcdee'},
  {accountId:undefined},{expectedAccountId:undefined},
  {confirmation:'approved'},
  {confirmation:undefined},
  {productionWorkerConfigs:[]},
  {productionWorkerConfigs:baseline.slice(1)},
  {productionWorkerConfigs:[baseline[0],baseline[1],{...baseline[2],d1_databases:[]}]},
 ]){
  assert.throws(()=>valid(update),/Remote D1 probe blocked/,JSON.stringify(update));
 }
});

test('remote test naming cannot be an existing production name or injection',()=>{
 for(const input of [
  'chph2-mi-db','chmi-fixture-quota-proof-local','chmi-ph2-remote-proof',
  'chmi-ph2-remote-proof-20261012',
  'chmi-ph2-remote-proof-20261012-a1b2c3;rm -rf',
  'chmi-ph2-remote-proof-20261012-xxxxxx',
  'chmi-ph2-remote-proof-19991012-a1b2c3',
  '../chph2-mi-db',
 ]){
  assert.throws(()=>valid({databaseName:input}),/Remote D1 probe blocked/,input);
 }
});

test('changed production bindings cause an immediate gate failure, not silent adoption',()=>{
 const change=(index,cfg)=>{
  const result=[...baseline];
  result[index]=cfg;
  return result;
 };
 for(const configs of [
  change(0,{...baseline[0],d1_databases:[{...baseline[0].d1_databases[0],database_id:db}]}),
  change(1,{...baseline[1],d1_databases:[{...baseline[1].d1_databases[0],database_name:name}]}),
  change(2,{...baseline[2],d1_databases:[]}),
 ]){
  assert.throws(()=>valid({productionWorkerConfigs:configs}),/Remote D1 probe blocked/);
 }
});

test('the gate is pure and unconnected to fetch, remote migration or production handlers',()=>{
 const code=read('../shared/remoteD1ProofGate.js');
 const live=read('../chph2-mi-collector/src/index.js');
 const testWorker=read('./worker/localD1QuotaProof.js');
 assert.doesNotMatch(code,/\bfetch\s*\(|\bd1 execute\b|\bdeploy\s*\(/);
 assert.doesNotMatch(live,/remoteD1ProofGate|localD1QuotaProof/);
 assert.ok(live.includes('status: 404'));
 assert.doesNotMatch(testWorker,/source_fed_board_press|https:\/\/www\.federalreserve\.gov/);
});

test('operator-only remote script requires distinct account, UUID and confirmation',()=>{
 const run=read('../scripts/run-remote-d1-proof.sh');
 const cleanup=read('../scripts/cleanup-remote-d1-proof.sh');
 const generator=read('../scripts/generate-remote-d1-config.mjs');
 assert.ok(run.includes('CHUCK_EXPECTED_CLOUDFLARE_ACCOUNT_ID'));
 assert.ok(run.includes('CHUCK_REMOTE_TEST_CONFIRM'));
 assert.ok(run.includes('CHUCK_PROBE_DB_ID'));
 assert.ok(run.includes('d1 list --json'));
 assert.ok(run.includes("name LIKE 'chmi_%'"));
 assert.ok(run.includes('d1 execute "$CHUCK_PROBE_DB_NAME"'));
 assert.ok(run.includes('--remote'));
 assert.ok(run.includes('--ip 127.0.0.1 --port 8789'));
 assert.doesNotMatch(run,/\bwrangler(?:@[\d.]+)? deploy\b|\b--tunnel\b/);
 assert.ok(generator.includes('constructRemoteD1ProbeConfig'));
 assert.ok(generator.includes("flag:'wx'"));
 assert.ok(cleanup.includes('CHUCK_REMOTE_CLEANUP_CONFIRM'));
 assert.ok(cleanup.includes('DELETE_THIS_NONPRODUCTION_D1'));
 assert.ok(cleanup.includes('d1 list --json'));
 assert.ok(cleanup.includes('d1 delete "$CHUCK_PROBE_DB_NAME"'));
 assert.ok(read('../.gitignore').includes('tests/fixtures/wrangler.remote-d1-generated.jsonc'));
});

test('ordinary CI never launches the operator-only remote scripts',()=>{
 const ci=read('../../.github/workflows/phase2-collection-validate.yml');
 assert.doesNotMatch(ci,/run-remote-d1-proof\.sh|cleanup-remote-d1-proof\.sh/);
 assert.doesNotMatch(ci,/d1 execute[^\n]*--remote/);
 assert.ok(ci.includes('Smoke-test isolated pilot D1 with Wrangler --local only'));
 assert.ok(ci.includes('Verify local Worker D1 transactional batch in isolated Wrangler dev'));
});

test('actual first source remains pending regardless of remote-probe setup',()=>{
 const candidate=parse('../config/first-real-source-candidate.v1.json');
 assert.equal(candidate.trialApprovalStatus,'pending');
 assert.equal(candidate.robotsReviewStatus,'not_verified');
 assert.equal(candidate.claimedPublisherApproval,false);
 assert.equal(candidate.readyForLiveRequest,false);
 assert.equal(candidate.collectionEnabled,false);
 assert.equal(candidate.sourceRegistryEnabled,false);
 const config=valid();
 assert.equal(config.vars.PHASE2_CRAWLER_ENABLED,'false');
});

test('manual remote test and cleanup accept saved OAuth without mandatory API token override',()=>{
 const run=read('../scripts/run-remote-d1-proof.sh');
 const cleanup=read('../scripts/cleanup-remote-d1-proof.sh');
 for(const script of [run,cleanup]){
   assert.match(script,/for var in CLOUDFLARE_ACCOUNT_ID/);
   assert.doesNotMatch(script,/for var in CLOUDFLARE_API_TOKEN/);
   assert.match(script,/CHUCK_EXPECTED_CLOUDFLARE_ACCOUNT_ID/);
   assert.match(script,/CHUCK_PROBE_DB_ID/);
   assert.match(script,/CHUCK_REMOTE_TEST_CONFIRM/);
   assert.match(script,/d1 list --json/);
 }
 assert.match(run,/--remote/);
 assert.match(run,/--ip 127\.0\.0\.1 --port 8789/);
 assert.match(cleanup,/CHUCK_REMOTE_CLEANUP_CONFIRM/);
 assert.match(cleanup,/d1 delete "\$CHUCK_PROBE_DB_NAME"/);
});
