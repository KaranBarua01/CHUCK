import assert from 'node:assert/strict';
import mappingAdmin from '../src/features/admin/mappingAdmin.js';
import reuseFeature from '../src/features/coe/reuse.js';
import outreachFeature from '../src/features/coe/outreachUpdate.js';
import dbUpsertFeature from '../src/features/coe/bridgeUpsert.js';
import { setMappingAdminState } from '../src/features/admin/mapping/state.js';
import { startReuseSession, getReuseSession } from '../src/features/coe/reuse/session.js';
import { startOutreachSession, getOutreachSession } from '../src/features/coe/outreach/session.js';
import { startBridgeUpsertSession, getBridgeUpsertSession } from '../src/features/coe/cleaner/bridgeUpsertSession.js';

function fakeEnv() {
  const values = new Map();
  return {
    CHUCK_ADMIN_USER_IDS: 'U_TEST',
    CHUCK_DATA_DB: {},
    SLACK_BOT_TOKEN: 'test-token',
    CONVERSATION_STATE: {
      getByName(name) {
        return {
          async fetch(url, options = {}) {
            if (new URL(url).pathname !== '/infra/value') return new Response('{}', { status: 404 });
            const method = String(options.method || 'GET').toUpperCase();
            if (method === 'GET') {
              return values.has(name)
                ? new Response(JSON.stringify({ value: values.get(name) }), { status: 200, headers: { 'content-type': 'application/json' } })
                : new Response('{}', { status: 404 });
            }
            if (method === 'PUT') {
              const body = JSON.parse(String(options.body || '{}'));
              values.set(name, body.value);
              return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            if (method === 'DELETE') {
              values.delete(name);
              return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
            }
            return new Response('{}', { status: 405 });
          }
        };
      }
    }
  };
}

function context(env, text = 'cancel') {
  return {
    env,
    text,
    channelId: 'C_TEST',
    userId: 'U_TEST',
    actorId: 'U_TEST',
    conversationKey: 'C_TEST:root:U_TEST',
    event: { type: 'message', channel: 'C_TEST', user: 'U_TEST', text },
    __testPostSlackMessage: async () => ({ ts: '1.000' })
  };
}

const env = fakeEnv();
const bare = context(env);

assert.equal(await mappingAdmin.match(bare), false, 'Mapping Admin must not globally steal bare cancel');
assert.equal(await reuseFeature.match(bare), false);
assert.equal(await outreachFeature.match(bare), false);
assert.equal(await dbUpsertFeature.match(bare), false);

await setMappingAdminState(env, 'U_TEST', { mode: 'account-select', options: ['Example'] }, bare.conversationKey);
assert.equal(await mappingAdmin.match(bare), true, 'Active Mapping Admin should own its own cancel');

// Use isolated envs so simultaneous state cannot obscure ownership.
const reuseEnv = fakeEnv();
const reuseCtx = context(reuseEnv);
await startReuseSession(reuseCtx, { approvedClients: ['Example'] });
assert.equal(await reuseFeature.match(reuseCtx), true);
await reuseFeature.run(reuseCtx);
assert.equal(await getReuseSession(reuseCtx, reuseEnv), null, 'bare cancel should clear active Reuse');

const outreachEnv = fakeEnv();
const outreachCtx = context(outreachEnv);
await startOutreachSession(outreachCtx);
assert.equal(await outreachFeature.match(outreachCtx), true);
await outreachFeature.run(outreachCtx);
assert.equal(await getOutreachSession(outreachCtx, outreachEnv), null, 'bare cancel should clear active Outreach');

const dbEnv = fakeEnv();
const dbCtx = context(dbEnv);
await startBridgeUpsertSession(dbCtx);
assert.equal(await dbUpsertFeature.match(dbCtx), true);
await dbUpsertFeature.run(dbCtx);
assert.equal(await getBridgeUpsertSession(dbCtx, dbEnv), null, 'bare cancel should clear active DB Upsert');

console.log('Active workflow cancel routing PASS');
