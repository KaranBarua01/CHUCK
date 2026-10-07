import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CLAIM_COMPLETED,
  CLAIM_PROCESSING,
  completeRuntimeClaim,
  decideRuntimeClaim
} from '../src/infrastructure/runtimeClaimLifecycle.js';

const now = 1_000_000;

const first = decideRuntimeClaim(null, {
  now,
  leaseSeconds: 30,
  retryAttempt: 1,
  claimOwner: 'Ev-test',
  requestId: 'slack-event:Ev-test'
});
assert.equal(first.acquire, true);
assert.equal(first.duplicate, false);
assert.equal(first.record.status, CLAIM_PROCESSING);

const pairedDelivery = decideRuntimeClaim(first.record, {
  now: now + 1000,
  leaseSeconds: 30,
  retryAttempt: 1,
  claimOwner: 'Ev-test',
  requestId: 'slack-event:Ev-test'
});
assert.equal(pairedDelivery.acquire, false);
assert.equal(pairedDelivery.duplicate, true);
assert.equal(pairedDelivery.inFlight, true);

const queueRetry = decideRuntimeClaim(first.record, {
  now: now + 2000,
  leaseSeconds: 30,
  retryAttempt: 2,
  claimOwner: 'Ev-test',
  requestId: 'slack-event:Ev-test'
});
assert.equal(queueRetry.acquire, true);
assert.equal(queueRetry.duplicate, false);
assert.equal(queueRetry.recovered, true);
assert.equal(queueRetry.recoveryReason, 'queue-retry');
assert.equal(queueRetry.record.retryAttempt, 2);

const completed = completeRuntimeClaim(queueRetry.record, {
  now: now + 3000,
  claimOwner: 'Ev-test',
  requestId: 'slack-event:Ev-test'
});
assert.equal(completed.status, CLAIM_COMPLETED);

const retryAfterCompletion = decideRuntimeClaim(completed, {
  now: now + 4000,
  leaseSeconds: 30,
  retryAttempt: 3,
  claimOwner: 'Ev-test',
  requestId: 'slack-event:Ev-test'
});
assert.equal(retryAfterCompletion.acquire, false);
assert.equal(retryAfterCompletion.duplicate, true);
assert.equal(retryAfterCompletion.state, CLAIM_COMPLETED);

const expiredLease = decideRuntimeClaim(first.record, {
  now: now + 31_000,
  leaseSeconds: 30,
  retryAttempt: 1,
  claimOwner: 'Ev-test',
  requestId: 'slack-event:Ev-test'
});
assert.equal(expiredLease.acquire, true);
assert.equal(expiredLease.recovered, true);
assert.equal(expiredLease.recoveryReason, 'lease-expired');

const legacyClaim = { claimedAt: now, claimOwner: 'legacy', requestId: 'legacy' };
const legacyRetry = decideRuntimeClaim(legacyClaim, {
  now: now + 2000,
  leaseSeconds: 30,
  retryAttempt: 2,
  claimOwner: 'Ev-test',
  requestId: 'slack-event:Ev-test'
});
assert.equal(legacyRetry.acquire, true);
assert.equal(legacyRetry.recovered, true);

const pipeline = await readFile(new URL('../src/infrastructure/requestPipeline.js', import.meta.url), 'utf8');
const router = await readFile(new URL('../src/integrations/slack/router.js', import.meta.url), 'utf8');
const durable = await readFile(new URL('../src/infrastructure/durableRuntimeState.js', import.meta.url), 'utf8');
const stateDo = await readFile(new URL('../src/conversation/state/conversationStateDO.js', import.meta.url), 'utf8');

assert.match(pipeline, /message\?\.attempts/);
assert.match(pipeline, /queueAttempt/);
assert.match(router, /retryAttempt:\s*Math\.max/);
assert.match(router, /completeSlackDedup/);
assert.match(durable, /completeRuntimeKeyClaim/);
assert.match(stateDo, /decideRuntimeClaim/);
assert.match(stateDo, /completeRuntimeClaim/);

console.log('Slack retry/dedupe lifecycle PASS');
