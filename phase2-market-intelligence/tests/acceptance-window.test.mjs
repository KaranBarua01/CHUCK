import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ACCEPTANCE_WINDOW_SECONDS, SYNTHETIC_REQUEST,
  acceptanceWindowStatus, isSyntheticRequest, isAcceptanceIdempotencyKey,
} from '../shared/acceptanceWindow.js';

const now = 1791500000;
function testEnv(overrides={}) {
  return {
    PHASE2_INTEL_ENABLED:'true', PHASE2_ACCEPTANCE_MODE:'true',
    PHASE2_MAX_JOBS_DAILY:'1',
    PHASE2_ACCEPTANCE_START_EPOCH:String(now-2),
    PHASE2_ACCEPTANCE_END_EPOCH:String(now+400),
    ...overrides,
  };
}

test('short window requires all distinct enable gates', () => {
  assert.equal(MAX_ACCEPTANCE_WINDOW_SECONDS, 420);
  assert.equal(acceptanceWindowStatus(testEnv(),now).active,true);
  for(const override of [
    {PHASE2_INTEL_ENABLED:'false'},
    {PHASE2_ACCEPTANCE_MODE:'false'},
    {PHASE2_MAX_JOBS_DAILY:'5'},
    {PHASE2_ACCEPTANCE_START_EPOCH:'0'},
    {PHASE2_ACCEPTANCE_END_EPOCH:'0'},
    {PHASE2_ACCEPTANCE_START_EPOCH:'bogus'},
    {PHASE2_ACCEPTANCE_END_EPOCH:String(now+99999)},
    {PHASE2_ACCEPTANCE_START_EPOCH:String(now+1)},
    {PHASE2_ACCEPTANCE_END_EPOCH:String(now)},
    {PHASE2_CRAWLER_ENABLED:'true'},
    {PHASE2_AI_ENABLED:'true'},
  ]){
    const actual=acceptanceWindowStatus(testEnv(override),now);
    assert.equal(actual.active,false,JSON.stringify(override));
    assert.equal(actual.expiresAt,null);
  }
});

test('an activated acceptance deployment automatically expires even if never disabled', () => {
  const env=testEnv();
  assert.equal(acceptanceWindowStatus(env, now+399).active,true);
  assert.equal(acceptanceWindowStatus(env, now+400).active,false);
  assert.equal(acceptanceWindowStatus(env, now+1000).active,false);
  assert.equal(acceptanceWindowStatus(testEnv({PHASE2_ACCEPTANCE_END_EPOCH:String(now+421)}), now).active,false);
});

test('synthetic requests must match the complete approved acceptance template', () => {
  assert.equal(isSyntheticRequest(SYNTHETIC_REQUEST),true);
  assert.equal(isSyntheticRequest({...SYNTHETIC_REQUEST,market:'Company Target'}),false);
  assert.equal(isSyntheticRequest({...SYNTHETIC_REQUEST,signalTypes:['demand','risk']}),false);
  assert.equal(isSyntheticRequest({...SYNTHETIC_REQUEST,maxSources:10}),false);
  assert.equal(isSyntheticRequest(null),false);
});

test('acceptance keys are bounded and single-purpose', () => {
  assert.equal(isAcceptanceIdempotencyKey('acceptance-'+('a'.repeat(32))),true);
  assert.equal(isAcceptanceIdempotencyKey('acceptance-'+('A'.repeat(32))),false);
  assert.equal(isAcceptanceIdempotencyKey('regular-request-1'),false);
  assert.equal(isAcceptanceIdempotencyKey('acceptance-'+('a'.repeat(36))),false);
});
