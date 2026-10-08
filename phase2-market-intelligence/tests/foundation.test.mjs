import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {validateResearchRequest, buildResearchPlan} from '../shared/contracts.js';
import {bearerAuthorized, sourceEligibleForUrl} from '../shared/security.js';
import api from '../chph2-mi-api/src/index.js';
import collector from '../chph2-mi-collector/src/index.js';
import analyst from '../chph2-mi-analyst/src/index.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const request = {market: 'precision manufacturing', region: 'US', question: 'Is demand rising for machined parts?'};

test('rejects missing, unknown and over-limit research fields', () => {
  assert.throws(() => validateResearchRequest({market: 'steel'}), TypeError);
  assert.throws(() => validateResearchRequest({...request, maxSources: 99}), TypeError);
  assert.throws(() => validateResearchRequest({...request, companyTargets: ['A']}), TypeError);
  assert.throws(() => validateResearchRequest({...request, signalTypes: ['demand', 'demand']}), TypeError);
});

test('creates a bounded deterministic plan with counter evidence', () => {
  const normalized = validateResearchRequest(request);
  const a = buildResearchPlan(normalized);
  assert.deepEqual(a, buildResearchPlan(normalized));
  assert.equal(a.mode, 'registry_first');
  assert.deepEqual(a.sourceIds, []);
  assert.equal(a.collectionEnabled, false);
  assert.equal(a.analysisEnabled, false);
  assert.ok(a.angles.some((x) => x.kind === 'counter_evidence'));
});

test('token auth fails closed and checks valid secrets', async () => {
  const secret = 'absolutely-long-private-secret-2026';
  assert.equal(await bearerAuthorized('Bearer '+secret, secret), true);
  assert.equal(await bearerAuthorized('Bearer invalid', secret), false);
  assert.equal(await bearerAuthorized('Bearer '+secret, undefined), false);
});

test('unapproved sources and unsafe URLs fail closed', () => {
  const approved = {enabled: 1, review_status: 'approved', approved_by: 'reviewer', reviewed_at: '2026-10-01', hostname: 'www.bls.gov'};
  assert.equal(sourceEligibleForUrl({...approved, enabled: 0}, 'https://www.bls.gov/feed'), false);
  assert.equal(sourceEligibleForUrl(approved, 'http://www.bls.gov/feed'), false);
  assert.equal(sourceEligibleForUrl(approved, 'https://127.0.0.1/'), false);
  assert.equal(sourceEligibleForUrl(approved, 'https://www.bls.gov.evil.test/'), false);
  assert.equal(sourceEligibleForUrl(approved, 'https://www.bls.gov/feed'), true);
});

test('api health is safe, private routes fail without credentials', async () => {
  const health = await api.fetch(new Request('https://api.example/health'), {});
  assert.equal(health.status, 200);
  const missing = await api.fetch(new Request('https://api.example/v1/research/jobs'), {});
  assert.equal(missing.status, 503);
  const env = {MI_API_TOKEN: 'absolutely-long-private-secret-2026'};
  const unauthorized = await api.fetch(new Request('https://api.example/v1/research/jobs'), env);
  assert.equal(unauthorized.status, 403);
});

test('research creation disabled even with token and database binding', async () => {
  const token = 'absolutely-long-private-secret-2026';
  const req = new Request('https://api.example/v1/research/jobs', {
    method: 'POST', headers: {authorization:'Bearer '+token, 'idempotency-key': 'demo-req-0001'},
    body: JSON.stringify(request),
  });
  const result = await api.fetch(req, {MI_API_TOKEN: token, MI_DB: {}, PHASE2_INTEL_ENABLED: 'false'});
  assert.equal(result.status, 503);
});

test('collector and analyst have no active outbound processing handlers', async () => {
  assert.equal((await collector.fetch()).status, 404);
  assert.equal((await analyst.fetch()).status, 404);
  assert.deepEqual(Object.keys(collector), ['fetch']);
  assert.deepEqual(Object.keys(analyst), ['fetch']);
});

test('authenticated database status reports absent Phase 2 schema without attempting writes', async () => {
  const token = 'absolutely-long-private-secret-2026';
  const db = {
    prepare(sql) {
      assert.match(sql, /sqlite_master/);
      return { async all() { return { results: [] }; } };
    },
  };
  const result = await api.fetch(new Request('https://api.example/v1/system/db-status', {
    headers: { authorization: 'Bearer ' + token },
  }), {MI_API_TOKEN: token, MI_DB: db});
  assert.equal(result.status, 503);
  assert.deepEqual((await result.json()).schema.missing.length, 8);
});
