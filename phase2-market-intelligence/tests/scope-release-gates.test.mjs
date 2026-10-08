import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateResearchRequest, SIGNAL_TYPES} from '../shared/contracts.js';

function json(path) {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
}
const scope = json('../config/market-intelligence-scope.v1.json');
const schema = json('../contracts/research-request-v1.schema.json');

test('scope defaults forbid collection, AI, publishing, and Phase 1 writes', () => {
  assert.equal(scope.status, 'part1_foundation_only');
  assert.equal(scope.activationDefaults.externalFetching, false);
  assert.equal(scope.activationDefaults.aiInference, false);
  assert.equal(scope.activationDefaults.publication, false);
  assert.equal(scope.activationDefaults.researchCreation, false);
  assert.equal(scope.phase1Boundary.mayWritePhase1, false);
  assert.deepEqual(scope.phase1Boundary.frozenWorkers, ['chuck-automation','chuck-data-engine']);
  assert.equal(scope.sourcePolicy.approvedSourceOnly, true);
});

test('documented request schema agrees with runtime allowed types and bounds', () => {
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['market','region','question']);
  assert.deepEqual(schema.properties.signalTypes.items.enum, SIGNAL_TYPES);
  assert.equal(schema.properties.maxSources.maximum, scope.jobLimits.maxSourcesPerJob);
  assert.equal(schema.properties.lookbackDays.maximum, scope.jobLimits.maxLookbackDays);
  assert.equal(schema.properties.signalTypes.maxItems, SIGNAL_TYPES.length);
  assert.equal(validateResearchRequest({market:'manufacturing',region:'US',
    question:'Are new orders accelerating?'}).maxSources, scope.jobLimits.maxSourcesPerJob);
  assert.throws(() => validateResearchRequest({market:'manufacturing',region:'US',
    question:'Are new orders accelerating?',maxSources:11}), TypeError);
});

test('each phase 2 Worker binds its own intended D1 and has safe default flags', () => {
  const workers = [
    ['chph2-mi-api','PHASE2_INTEL_ENABLED'],
    ['chph2-mi-collector','PHASE2_CRAWLER_ENABLED'],
    ['chph2-mi-analyst','PHASE2_AI_ENABLED'],
  ];
  for (const [name,flag] of workers) {
    const config = readFileSync(new URL('../'+name+'/wrangler.jsonc',import.meta.url),'utf8');
    assert.ok(config.includes('"name": "'+name+'"'));
    assert.ok(config.includes('"'+flag+'": "false"'));
    if (name === 'chph2-mi-api') {
      assert.ok(config.includes('"PHASE2_ACCEPTANCE_MODE": "false"'));
      assert.ok(config.includes('"PHASE2_ACCEPTANCE_START_EPOCH": "0"'));
      assert.ok(config.includes('"PHASE2_ACCEPTANCE_END_EPOCH": "0"'));
    }
    assert.ok(config.includes('"binding": "MI_DB"'));
    assert.ok(config.includes('"database_name": "chph2-mi-db"'));
    assert.ok(config.includes('"database_id": "0dd4c6e7-98e7-4427-96b4-6e50ccc66618"'));
    assert.ok(!config.includes('injcoedb'));
    assert.ok(!config.includes('coecleanerdb'));
    assert.ok(!config.includes('"service": "chuck-data-engine"'));
    assert.ok(!config.includes('"service": "chuck-automation"'));
    assert.ok(!config.includes('"consumers"'));
    assert.ok(!config.includes('"triggers"'));
  }
});

test('collector and analyst are inert until a reviewed future release', async () => {
  const collector = await import('../chph2-mi-collector/src/index.js');
  const analyst = await import('../chph2-mi-analyst/src/index.js');
  for (const candidate of [collector.default, analyst.default]) {
    assert.deepEqual(Object.keys(candidate), ['fetch']);
    const response = await candidate.fetch(new Request('https://test.invalid/'));
    assert.equal(response.status, 404);
  }
});
