import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {previewCbp23CloudflareSecretBinding} from '../shared/cbp23CloudflareSecretBinding.js';

const candidate=JSON.parse(readFileSync(
 new URL('../docs/PART2_BUILD_12A_CLOUDFLARE_BINDING_REVIEW.json',import.meta.url),'utf8'
));
const original=JSON.parse(readFileSync(
 new URL('../chph2-mi-collector/wrangler.jsonc',import.meta.url),'utf8'
));
const handler=readFileSync(
 new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8'
);
const machine=JSON.parse(readFileSync(
 new URL('../docs/CHUCK_MACHINE_HANDOFF.json',import.meta.url),'utf8'
));
const binding=candidate.proposedWranglerPatch.secrets_store_secrets[0];

test('12A: operator Store ID has exact 32 lowercase hex format and does not grant independent Cloudflare proof',()=>{
 assert.match(candidate.nonSecretStoreId,/^[0-9a-f]{32}$/);
 assert.equal(binding.store_id,candidate.nonSecretStoreId);
 assert.equal(candidate.schema,'chmi-12a-cloudflare-store-binding-review-only-v1');
 assert.equal(candidate.status,'REVIEW_ONLY_NOT_APPLIED');
 assert.equal(candidate.scope.operatorConfirmedEnabled,true);
 assert.equal(candidate.scope.independentlyVerifiedByCloudflareConnector,false);
 assert.equal(candidate.independentlyRetrievedCloudflareMetadata,false);
 assert.equal(candidate.actualKeyValueKnown,false);
});

test('12A: Wrangler patch uses only canonical Cloudflare Secrets Store fields',()=>{
 assert.deepEqual(Object.keys(candidate.proposedWranglerPatch),['secrets_store_secrets']);
 assert.equal(candidate.proposedWranglerPatch.secrets_store_secrets.length,1);
 assert.deepEqual(Object.keys(binding).sort(),['binding','secret_name','store_id'].sort());
 assert.equal(binding.binding,'CENSUS_CBP_API_KEY');
 assert.equal(binding.secret_name,'CENSUS_CBP_API_KEY');
 assert.equal(candidate.candidateWorker,'chph2-mi-collector');
 assert.equal(candidate.configurationFile,'chph2-mi-collector/wrangler.jsonc');
 assert.equal(candidate.scope.required,'workers');
 const library=previewCbp23CloudflareSecretBinding({storeId:candidate.nonSecretStoreId});
 assert.deepEqual({...library.wranglerProposedEntry},binding);
 assert.equal(library.bindingCreated,false);
 assert.equal(library.workerDeployed,false);
});

test('12A: proposed patch does not mutate real Worker config, disabled handler or D1 identity',()=>{
 assert.equal(original.name,'chph2-mi-collector');
 assert.equal(original.vars.PHASE2_CRAWLER_ENABLED,'false');
 assert.equal(original.keep_vars,true);
 assert.equal(original.workers_dev,false);
 assert.equal(original.preview_urls,false);
 assert.equal(Object.hasOwn(original,'secrets_store_secrets'),false);
 assert.equal(original.d1_databases[0].database_name,'chph2-mi-db');
 assert.equal(original.d1_databases[0].database_id,'0dd4c6e7-98e7-4427-96b4-6e50ccc66618');
 assert.match(handler,/return new Response\('Not Found', \{status: 404\}\)/);
 assert.doesNotMatch(handler,/await\s+env\.\w+\.get\s*\(/);
 const withPatch={...original,...candidate.proposedWranglerPatch};
 assert.deepEqual(
  Object.fromEntries(Object.entries(withPatch).filter(([k])=>k!=='secrets_store_secrets')),
  original
 );
});

test('12A: no live, key retrieval, binding or billable permission inferred by providing Store ID',()=>{
 for(const val of Object.values(candidate.permissions))assert.equal(val,false);
 for(const name of ['apiCallsMade','workerVersionsSaved','workerDeployments','originalPublisherResponsesCaptured'])
  assert.equal(candidate[name],0);
 assert.equal(machine.permissions.liveCbPDataGet,false);
 assert.equal(machine.permissions.production_worker_deploy,false);
 assert.equal(machine.permissions.production_d1_write,false);
 assert.equal(machine.permissions.new_billed_cloud_resource,false);
 assert.equal(machine.next_milestone.id,'12A');
 assert.equal(machine.progress.phase2_overall_percent_approx,55);
});

test('12A: proposed review file has no Census value, API token, environment variable or executable transport',()=>{
 const raw=readFileSync(
  new URL('../docs/PART2_BUILD_12A_CLOUDFLARE_BINDING_REVIEW.json',import.meta.url),'utf8'
 );
 assert.doesNotMatch(raw,/sk-proj-|api\.census\.gov\/data\/2023\/cbp\?key=/i);
 assert.doesNotMatch(raw,/"(?:Authorization|X-Auth-Key|secretValue|apiKeyValue)"\s*:/i);
 assert.doesNotMatch(raw,/"secretValue"\s*:|"apiKeyValue"\s*:/);
 assert.doesNotMatch(raw,/\bfetch\s*\(|\bwrangler deploy\b|\bsecret get\b/);
 assert.equal(Object.hasOwn(candidate,'key'),false);
});
