import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import api from '../chph2-mi-api/src/index.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const sql = readFileSync(new URL('../db/migrations/0001_phase2_foundation.sql', import.meta.url), 'utf8');
const token = 'integration-test-only-operator-token-value';
const sample = {market: 'precision manufacturing', region: 'United States',
  question: 'Is demand rising for precision machined components?'};

function inMemoryD1() {
  const connection = new DatabaseSync(':memory:');
  connection.exec(sql);
  const statement = (sqlText, params = []) => ({
    bind(...args) {return statement(sqlText, args);},
    async first() {return connection.prepare(sqlText).get(...params) ?? null;},
    async all() {return {results: connection.prepare(sqlText).all(...params)};},
    async run() {return {meta: {changes: connection.prepare(sqlText).run(...params).changes}};},
  });
  const binding = {
    prepare: (text) => statement(text),
    async batch(statements) {
      connection.exec('BEGIN');
      try {
        const results = [];
        for (const command of statements) results.push(await command.run());
        connection.exec('COMMIT');
        return results;
      } catch (error) {
        connection.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return {connection, binding};
}

function apiRequest(path, options = {}) {
  return new Request('https://phase2.example' + path,
    {...options, headers: {authorization: 'Bearer ' + token, ...options.headers}});
}
function newJob(key) {
  return apiRequest('/v1/research/jobs', {
    method: 'POST', headers: {'idempotency-key': key, 'content-type': 'application/json'},
    body: JSON.stringify(sample),
  });
}

test('authenticated API verifies all 8 migrated D1 tables without writes', async () => {
  const {connection, binding} = inMemoryD1();
  try {
    const response = await api.fetch(apiRequest('/v1/system/db-status'),
      {MI_API_TOKEN: token, MI_DB: binding});
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      database: 'chph2-mi-db', schema: {ready: true, missing: [], expected: 8},
    });
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_jobs').get().n, 0);
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_audit').get().n, 0);
  } finally {connection.close();}
});

test('bounded jobs: disabled by default, idempotent, cancellable, and daily quota enforced', async () => {
  const {connection, binding} = inMemoryD1();
  const env = {MI_API_TOKEN: token, MI_DB: binding, PHASE2_MAX_JOBS_DAILY: '2'};
  try {
    assert.equal((await api.fetch(newJob('request-001'), env)).status, 503);
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_jobs').get().n, 0);
    env.PHASE2_INTEL_ENABLED = 'true';
    const created = await api.fetch(newJob('request-001'), env);
    assert.equal(created.status, 201);
    const one = (await created.json()).job;
    assert.equal(one.state, 'planned');
    assert.equal(one.plan.collectionEnabled, false);
    assert.equal(one.plan.analysisEnabled, false);
    assert.deepEqual(one.plan.sourceIds, []);
    const repeated = await api.fetch(newJob('request-001'), env);
    assert.equal(repeated.status, 200);
    assert.equal((await repeated.json()).job.id, one.id);
    const second = await api.fetch(newJob('request-002'), env);
    assert.equal(second.status, 201);
    const blocked = await api.fetch(newJob('request-003'), env);
    assert.equal(blocked.status, 429);
    const read = await api.fetch(apiRequest('/v1/research/jobs/' + one.id), env);
    assert.equal((await read.json()).job.state, 'planned');
    const evidence = await api.fetch(apiRequest('/v1/research/jobs/' + one.id + '/evidence'), env);
    assert.equal(evidence.status, 200);
    assert.deepEqual((await evidence.json()).evidence, []);
    const cancelled = await api.fetch(apiRequest('/v1/research/jobs/' + one.id + '/cancel',
      {method: 'POST'}), env);
    assert.equal((await cancelled.json()).job.state, 'cancelled');
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_jobs').get().n, 2);
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_evidence').get().n, 0);
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_observations').get().n, 0);
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_audit').get().n, 3);
    assert.equal(connection.prepare('SELECT allowed_count AS n FROM chmi_budget_daily WHERE operation = ?')
      .get('new_jobs').n, 2);
  } finally {connection.close();}
});

test('invalid credentials never access the D1 database', async () => {
  const env = {MI_API_TOKEN: token, MI_DB: {prepare() {throw new Error('Must not access D1');}}};
  const response = await api.fetch(new Request('https://phase2.example/v1/system/db-status', {
    headers: {authorization: 'Bearer invalid-token'},
  }), env);
  assert.equal(response.status, 403);
});
