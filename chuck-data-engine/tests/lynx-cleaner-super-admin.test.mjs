import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLynxCleanerActor, listLynxCleanerClients, serveLynxCleaner } from '../src/features/coe/cleaner/lynxSource.js';
import { verifyCleanerOperationIdentity, verifySuperAdminCleanerIdentity } from '../src/data/db/cleaner/numericDirectory.js';
import { serveLynxData } from '../src/features/coe/lynxData.js';

const TOKEN = 't'.repeat(40), HASH = 'a'.repeat(64);
function env({ superAdminRow = { slack_member_id: 'U0AVDCE4CNB', user_id: 1005, name: 'Karan' }, adminCleaner = { requester_user_id: 1005, client_id: 2001 } } = {}) {
  const reads = [];
  const queue = { sent: [], async send(m) { this.sent.push(m); } };
  const store = new Map();
  return {
    reads, queue,
    CHUCK_QBO_INSIGHTS_TOKEN: TOKEN, CHUCK_CANONICAL_COE_SCOPE_ENABLED: 'true', CHUCK_NUMERIC_ID_CLEANER_ENABLED: 'true',
    COE_CLEANER_PIPELINE: queue, COE_CLEANER_DB: { prepare() { return { bind() { return this; }, async first() { return null; }, async all() { return { results: [] }; } }; } },
    CHUCK_COE_CV_R2: { async put(k, v) { store.set(k, v); }, async get(k) { return store.has(k) ? { text: async () => String(store.get(k)) } : null; } },
    CHUCK_DATA_DB: { prepare(sql) { return { args: [], bind(...a) { this.args = a; reads.push({ sql, args: a }); return this; },
      async first() {
        if (sql.includes('lynx_otp_sessions') && sql.includes("p.team='COE'")) return null;
        if (sql.includes('lynx_otp_sessions') && sql.includes('lynx_admin_full_grants')) return superAdminRow;
        if (sql.includes('FROM v_canonical_coe_scope_current') && sql.includes('WHERE slack_member_id=?')) return null;
        if (sql.includes('FROM lynx_otp_identities i') && sql.includes('lynx_admin_full_grants')) return this.args[1] && ['U0AVDCE4CNB', 'U0BGWJ4LFBM'].includes(this.args[1]) ? adminCleaner : null;
        return null;
      },
      async all() {
        if (sql.includes('FROM client_registry c WHERE c.operational_active=1')) return { results: [{ client_id: 2001, account: 'Example Client', name: 'Example Client' }, { client_id: 2002, account: 'Other Client', name: 'Other Client' }] };
        return { results: [] };
      } }; } }
  };
}

test('a verified Super Admin (not on the COE team) resolves as Super Admin and sees every COE client', async () => {
  const e = env();
  const actor = await resolveLynxCleanerActor(e, HASH);
  assert.deepEqual(actor, { slackMemberId: 'U0AVDCE4CNB', userId: 1005, name: 'Karan', role: 'SUPER_ADMIN', superAdmin: true });
  const q = e.reads.find(r => r.sql.includes('lynx_admin_full_grants'));
  assert.match(q.sql, /ag\.permission='lynx\.admin' AND ag\.revoked_at_utc IS NULL/);
  assert.match(q.sql, /g\.revoked_at_utc IS NULL/);
  assert.deepEqual(q.args.slice(-2), ['U0AVDCE4CNB', 'U0BGWJ4LFBM'], 'only the two approved Super Admin Slack IDs');
  assert.deepEqual((await listLynxCleanerClients(e, actor)).map(c => c.clientId), [2001, 2002]);
});

test('without the Super Admin grants the session is refused', async () => {
  assert.equal(await resolveLynxCleanerActor(env({ superAdminRow: null }), HASH), null);
});

test('the Super Admin fallback only applies when a LYNX job asks for it, and only for approved IDs', async () => {
  const e = env();
  await assert.rejects(verifyCleanerOperationIdentity(e, { requesterSlackMemberId: 'U0AVDCE4CNB', clientAccount: 'Example Client' }), /rejected/, 'Slack path unchanged');
  const ok = await verifyCleanerOperationIdentity(e, { requesterSlackMemberId: 'U0AVDCE4CNB', clientAccount: 'Example Client', allowSuperAdmin: true });
  assert.deepEqual(ok, { requesterUserId: 1005, clientId: 2001, requesterSlackMemberId: 'U0AVDCE4CNB', clientAccount: 'Example Client', superAdmin: true });
  await assert.rejects(verifyCleanerOperationIdentity(e, { requesterSlackMemberId: 'U0SOMEONE', clientAccount: 'Example Client', allowSuperAdmin: true }), /rejected/);
  assert.equal(await verifySuperAdminCleanerIdentity(env({ adminCleaner: null }), { requesterSlackMemberId: 'U0AVDCE4CNB', clientAccount: 'Example Client' }), null);
});

test('Super Admin can open the Cleaner but not the COE data actions', async () => {
  const e = env();
  const headers = { 'x-chuck-insights-token': TOKEN, 'x-lynx-session-hash': HASH };
  const options = await (await serveLynxCleaner(new Request('https://x/v1/coe/lynx-cleaner/options', { headers }), e)).json();
  assert.equal(options.ok, true);
  assert.equal(options.clients.length, 2);
  const data = await serveLynxData(new Request('https://x/v1/coe/lynx-data/access', { headers }), e);
  assert.equal(data.status, 403);
});
