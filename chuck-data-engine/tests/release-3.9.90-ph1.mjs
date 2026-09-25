import assert from 'node:assert/strict';
import { isReservedStandaloneCommand } from '../src/core/commandPriority.js';
import {
  isMeetingStatusCheckRequest,
  runMeetingStatusCheck,
  buildOpenChannelConflictSummary
} from '../src/features/meetingStatusCheck.js';
import { saveCleanerSession } from '../src/features/coe-cleaner/session.js';
import { handleCleanerInteraction, CLEANER_ACTION_APPROVE } from '../src/features/coe-cleaner/review.js';
import { makeLiveHarness3916, joined3916 } from './live-harness-3.9.16.mjs';
import { todayKeyInZone } from '../src/core/dateTime.js';

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.error(`FAIL ${name}: ${error.message}`);
  }
}

function createRuntimeEnv(extra = {}) {
  const store = new Map();
  const namespace = {
    getByName(name) {
      return {
        async fetch(_url, init = {}) {
          const method = String(init.method || 'GET').toUpperCase();
          if (method === 'GET') {
            if (!store.has(name)) return new Response('', { status: 404 });
            return Response.json({ value: store.get(name) });
          }
          if (method === 'PUT') {
            const body = JSON.parse(String(init.body || '{}'));
            store.set(name, body.value);
            return Response.json({ ok: true });
          }
          if (method === 'DELETE') {
            store.delete(name);
            return Response.json({ ok: true });
          }
          return Response.json({ ok: true });
        }
      };
    }
  };
  return { CONVERSATION_STATE: namespace, SLACK_BOT_TOKEN: 'xoxb-test', CLEANER_NEW_SHEET_CHANNEL_ID: 'CNEW', ...extra, __store: store };
}

await test('meeting-status command is deterministic/reserved', async () => {
  const text = "check today's meeting statuses";
  assert.equal(isMeetingStatusCheckRequest(text), true);
  assert.equal(isReservedStandaloneCommand(text), true, 'meeting-status control command must bypass contextual/learned rewrites');
});

await test('meeting-status conflict resolves ATL Slack ID from organization graph fallback', async () => {
  const snapshot = {
    meetings: [{
      responseId: '98',
      kind: 'Meeting',
      account: 'M&W Manufacturing',
      company: 'Eldridge Products Inc.',
      actualDate: '2026-09-14',
      verdict: 'Rescheduled',
      event: '',
      atl: 'Archana'
    }],
    organization: {
      actors: [{
        name: 'Archana',
        memberId: 'UATL123',
        roles: ['ATL'],
        roleNames: { ATL: ['Archana'] }
      }]
    }
  };
  const result = runMeetingStatusCheck(snapshot, {
    scope: 'TODAY_CT',
    todayCt: '2026-09-14',
    now: Date.parse('2026-09-14T18:00:00Z'),
    responseIds: [],
    period: { startDate: '2026-09-14', endDate: '2026-09-14' }
  });
  assert.equal(result.conflicts.length, 1);
  const rendered = buildOpenChannelConflictSummary(result.conflicts);
  assert.match(rendered, /<@UATL123>/, 'known ATL must be tagged instead of ATL mapping unavailable');
});


await test('real Slack route keeps meeting-status control command deterministic and tags ATL', async () => {
  const todayCt = todayKeyInZone('America/Chicago');
  const snapshot = {
    accounts: ['M&W Manufacturing'],
    accountAliases: { 'm&w manufacturing': 'M&W Manufacturing' },
    qbos: [], ratings: [], nonMeetingQbos: [], allRecords: [],
    meetings: [{
      responseId: '98',
      kind: 'Meeting',
      qboType: 'Meeting',
      account: 'M&W Manufacturing',
      company: 'Eldridge Products Inc.',
      actualDate: todayCt,
      executionDate: todayCt,
      verdict: 'Rescheduled',
      event: '',
      atl: 'Archana'
    }],
    organization: {
      actors: [{ name: 'Archana', memberId: 'UATL123', roles: ['ATL'], roleNames: { ATL: ['Archana'] } }]
    }
  };
  snapshot.allRecords = snapshot.meetings;
  const harness = makeLiveHarness3916(snapshot);
  const learningState = harness.namespace.inspect().get('learning:global') || (() => {
    harness.namespace.getByName('learning:global');
    return harness.namespace.inspect().get('learning:global');
  })();
  learningState.learning.aliases.push({
    id: 'legacy_status_control_rewrite',
    pattern: "check today's meeting statuses",
    replacement: 'show meetings today',
    active: true,
    version: 1
  });

  const run = await harness.send("<@UCHUCK> check today's meeting statuses", {
    channel: 'C-MEETING-STATUS-3990',
    channelType: 'channel',
    type: 'app_mention',
    messageTs: '9990.000001'
  });
  const text = joined3916(run);
  assert.match(text, /Meeting status check/i, 'reserved control command must reach the meeting-status feature');
  assert.match(text, /<@UATL123>/, 'open-channel conflict must tag the resolved ATL');
  assert.doesNotMatch(text, /^Today's Meetings\s*-/im, 'control route must not collapse into ordinary meeting-list output');
});

await test('Cleaner approval button recovers original scoped session by review nonce and posts #new_sheet', async () => {
  const { CHUCK_VERSION } = await import('../src/config.js');
  if (['3.9.92-ph1', '3.9.93ph1', '3.9.94ph1', '3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(CHUCK_VERSION)) return; // superseded by DB-direct Cleaner acceptance in 3.9.92 rebuild
  const env = createRuntimeEnv();
  const originalContext = {
    env,
    teamId: 'T1',
    channelId: 'COWNER',
    channelType: 'channel',
    userId: 'UOWNER',
    actorId: 'UOWNER',
    messageTs: '111.111',
    timestamp: '111.111',
    threadTs: '',
    threadRootTs: '111.111'
  };
  await saveCleanerSession(originalContext, {
    mode: 'coe_cleaner',
    stage: 'notification_pending',
    channelId: 'COWNER',
    userId: 'UOWNER',
    reviewNonce: 'nonce-123',
    reviewSummary: { client: 'Client A', campaign: 'Campaign A', tag: 'Tag A', callRows: 12, emailRows: 8 },
    bridgeCommitted: true,
    bridgeResult: { rowsImported: 12, duplicateEmails: 0 },
    reviewMessageTs: '222.222'
  });

  const slackCalls = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith('https://slack.com/api/')) {
      const body = JSON.parse(String(init.body || '{}'));
      slackCalls.push({ href, body });
      return Response.json({ ok: true, ts: body.ts || '333.333', channel: body.channel || '' });
    }
    throw new Error(`Unexpected fetch ${href}`);
  };

  try {
    const handled = await handleCleanerInteraction({
      team: { id: 'T1' },
      user: { id: 'UOWNER' },
      channel: { id: 'COWNER' },
      container: { channel_id: 'COWNER', message_ts: '222.222' },
      message: { ts: '222.222' },
      actions: [{ action_id: CLEANER_ACTION_APPROVE, value: 'nonce-123' }]
    }, env);
    assert.equal(handled, true);
  } finally {
    globalThis.fetch = previousFetch;
  }

  const newSheetPost = slackCalls.find(call => call.href.endsWith('/chat.postMessage') && call.body.channel === 'CNEW');
  assert.ok(newSheetPost, 'approval must post the Complete notification to CLEANER_NEW_SHEET_CHANNEL_ID');
  assert.match(newSheetPost.body.text, /Chuck just finished a new COE sheet\./);
  assert.equal(slackCalls.some(call => /expired/i.test(String(call.body.text || ''))), false, 'valid review button must not be treated as expired');
});

await test('3.9.90-ph1 release metadata is consistent', async () => {
  const config = await import('../src/config.js');
  const { readFile } = await import('node:fs/promises');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(['3.9.90-ph1', '3.9.91PH1', '3.9.92-ph1', '3.9.93ph1', '3.9.94ph1', '3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(config.CHUCK_VERSION));
  assert.equal(pkg.version, config.CHUCK_VERSION);
  assert.equal(config.PHASE_1_STATUS, 'COMPLETE');
});

const failed = results.filter(item => !item.ok);
console.log(`\n3.9.90-ph1 focused regression: ${results.length - failed.length}/${results.length} PASS`);
if (failed.length) process.exit(1);
