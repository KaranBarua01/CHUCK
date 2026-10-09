import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const load=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
const manifest=JSON.parse(load('../config/part1-foundation-freeze.v1.json'));

test('explicit freeze is restricted to the single-operator non-executing foundation',()=>{
 assert.equal(manifest.schemaVersion,1);
 assert.equal(manifest.freezeState,'frozen_scoped_single_operator');
 assert.match(manifest.acceptanceScope,/100%.*single-operator foundation acceptance/i);
 assert.match(manifest.note,/not general-purpose Market Intelligence launch approval/i);
 assert.equal(manifest.dedicatedDatabase,'chph2-mi-db');
 assert.equal(manifest.dedicatedDatabaseId,'0dd4c6e7-98e7-4427-96b4-6e50ccc66618');
});

test('frozen scope has zero future activation defaults and explicit deferred permissions',()=>{
 assert.ok(Object.values(manifest.activationDefaults).length>=5);
 assert.ok(Object.values(manifest.activationDefaults).every(v=>v===false));
 const deferred=manifest.deferredForNextExplicitlyApprovedReleases.join(' ');
 for(const term of ['LYNX','reviewer','publisher','network','Cloudflare D1','Workers AI']){
   assert.ok(deferred.includes(term), 'Missing deferred gate: '+term);
 }
 assert.match(manifest.costPolicy,/not a verified hard account limit/i);
 assert.match(manifest.sourceVsProduction,/SOURCE-ONLY/);
 assert.match(manifest.nextReleaseRequires,/new production readiness tests/i);
});

test('freeze records concrete immutable test evidence and existing production baseline',()=>{
 assert.match(manifest.testedSourceCommit,/^[a-f0-9]{40}$/);
 assert.equal(manifest.testedSourceCommit,'a600b4139addc4733130c6d3dac5f6349973944b');
 assert.equal(manifest.phase1BaselineMainSha,'731c58ead1fab8bb9c917a654669186450ea1e92');
 assert.equal(manifest.lastDeployedApiCloudflareVersion,'a06ca485-8d6b-4625-ac58-33038b6db2a3');
 assert.equal(manifest.evidence.sourceHardeningTestsRun,37942797247);
 assert.equal(manifest.evidence.sourceHardeningTestsPassed,65);
 assert.equal(manifest.evidence.sourceHardeningTestsFailed,0);
 assert.deepEqual(manifest.evidence.retiredActions,[
  'phase2-acceptance-window.yml','phase2-d1-readonly-audit.yml'
 ]);
});
