// Part 1 freeze security boundary, checked in CI without Cloudflare access.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import collector from '../chph2-mi-collector/src/index.js';
import analyst from '../chph2-mi-analyst/src/index.js';

const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
const config=(name)=>JSON.parse(read('../'+name+'/wrangler.jsonc'));
const api=config('chph2-mi-api');
const fetcher=config('chph2-mi-collector');
const thinker=config('chph2-mi-analyst');
const configScope=JSON.parse(read('../config/market-intelligence-scope.v1.json'));
const disabledWorkflows=[
  read('../../.github/workflows/phase2-acceptance-window.yml'),
  read('../../.github/workflows/phase2-d1-readonly-audit.yml'),
];

test('all Phase 2 D1 and Worker bindings remain isolated from frozen Phase 1',()=>{
 const expected='0dd4c6e7-98e7-4427-96b4-6e50ccc66618';
 for(const c of [api,fetcher,thinker]){
   assert.deepEqual(c.d1_databases.map(x=>x.database_id),[expected]);
   assert.deepEqual(c.d1_databases.map(x=>x.database_name),['chph2-mi-db']);
   assert.deepEqual(c.d1_databases.map(x=>x.binding),['MI_DB']);
   assert.equal(c.keep_vars,true);
   assert.equal(c.queues,undefined);
   assert.equal(c.services,undefined);
   assert.equal(c.triggers,undefined);
   assert.equal(c.r2_buckets,undefined);
   assert.equal(c.kv_namespaces,undefined);
 }
 assert.deepEqual([api.name,fetcher.name,thinker.name],[
   'chph2-mi-api','chph2-mi-collector','chph2-mi-analyst'
 ]);
 assert.deepEqual(configScope.phase1Boundary.frozenWorkers,['chuck-automation','chuck-data-engine']);
 assert.equal(configScope.phase1Boundary.mayWritePhase1,false);
});

test('safe default flags, zero AI quota and no published collector/analyst paths',async()=>{
 assert.equal(api.vars.PHASE2_INTEL_ENABLED,'false');
 assert.equal(api.vars.PHASE2_ACCEPTANCE_MODE,'false');
 assert.equal(api.vars.PHASE2_ACCEPTANCE_START_EPOCH,'0');
 assert.equal(api.vars.PHASE2_ACCEPTANCE_END_EPOCH,'0');
 assert.equal(fetcher.vars.PHASE2_CRAWLER_ENABLED,'false');
 assert.equal(thinker.vars.PHASE2_AI_ENABLED,'false');
 assert.equal(thinker.vars.PHASE2_MAX_AI_UNITS_DAILY,'0');
 assert.equal(fetcher.workers_dev,false);
 assert.equal(thinker.workers_dev,false);
 for(const c of [collector,analyst]){
   assert.deepEqual(Object.keys(c),['fetch']);
   assert.equal((await c.fetch(new Request('https://example.invalid/'))).status,404);
 }
 assert.ok(configScope.activationDefaults);
 assert.deepEqual(Object.values(configScope.activationDefaults),[false,false,false,false]);
});

test('API authenticates before assigning a trusted operator identity or querying D1',()=>{
 const source=read('../chph2-mi-api/src/index.js');
 const authentication=source.indexOf("await bearerAuthorized(request.headers.get('authorization'), env.MI_API_TOKEN)");
 const principal=source.indexOf('const principal = currentOperatorPrincipal()');
 const database=source.indexOf('const status = await inspectDatabaseSchema(env.MI_DB)');
 assert.ok(authentication>0 && principal>authentication && database>principal);
 assert.match(source,/canPerform\(principal, 'read_own_job', row.requester_id\)/);
 assert.match(source,/canPerform\(principal, 'cancel_own_job', initial.requester_id\)/);
 assert.match(source,/acceptanceWindowStatus\(env\)\.active/);
 assert.match(source,/isSyntheticRequest\(payload\)/);
 assert.doesNotMatch(source,/request\.headers\.get\(['"]x-mi-role/);
 assert.doesNotMatch(source,/request\.headers\.get\(['"]x-mi-requester-id/);
 assert.doesNotMatch(source,/console\.log\(.{0,50}(MI_API_TOKEN|authorization)/i);
});

test('one-shot production activation and failed remote-D1 audit workflows are retired',()=>{
 for(const workflow of disabledWorkflows){
   assert.match(workflow,/Retired after Part 1 acceptance/);
   assert.match(workflow,/    if: >-\n      false &&\n      github\.ref == 'refs\/heads\/phase2\/market-intelligence'/);
 }
 const acceptance=disabledWorkflows[0];
 assert.match(acceptance,/PHASE2_MAX_JOBS_DAILY='1'/);
 assert.match(acceptance,/PHASE2_ACCEPTANCE_MODE='true'/);
 assert.match(acceptance,/sleep 420/);
 assert.match(acceptance,/if: always\(\)/);
 assert.match(acceptance,/wrangler@4\.68\.0 deploy --config wrangler\.jsonc/);
 const validation=read('../../.github/workflows/phase2-validate.yml');
 assert.doesNotMatch(validation,/^\s+npx[^\n]*wrangler[^\n]*deploy(?![^\n]*--dry-run)/m);
});

test('Part 1 budget is an operational gate, not a falsely guaranteed billing limit',()=>{
 assert.equal(configScope.activationDefaults.externalFetching,false);
 assert.equal(configScope.activationDefaults.aiInference,false);
 assert.equal(configScope.activationDefaults.publication,false);
 assert.match(configScope.costTarget,/not a guaranteed account billing cap/i);
 assert.equal(configScope.jobLimits.maxNewJobsPerDay,5);
 assert.equal(api.vars.PHASE2_MAX_JOBS_DAILY,'5');
 assert.equal(thinker.vars.PHASE2_MAX_AI_UNITS_DAILY,'0');
 const apiSource=read('../chph2-mi-api/src/index.js');
 assert.match(apiSource,/reserveDaily\(env\.MI_DB, 'new_jobs', limit\)/);
 const collectorSource=read('../chph2-mi-collector/src/index.js');
 const analystSource=read('../chph2-mi-analyst/src/index.js');
 assert.doesNotMatch(collectorSource,/^\s+(async )?(queue|scheduled)\(/m);
 assert.doesNotMatch(analystSource,/^\s+(async )?(queue|scheduled)\(/m);
 assert.doesNotMatch(analystSource,/\bAI\.run\s*\(/);
});
