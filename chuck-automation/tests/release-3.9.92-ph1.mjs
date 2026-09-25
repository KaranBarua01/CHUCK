import assert from 'node:assert/strict';
import { makeLiveHarness3916, joined3916, build3916Snapshot } from './live-harness-3.9.16.mjs';
import { qboRecord } from './fixture-3.9.16.mjs';
import { runDiagnostics } from '../src/diagnostics/engine.js';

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

function rfqSnapshot() {
  const snapshot = build3916Snapshot();
  const oldRfq = qboRecord('274', {
    kind: 'RFQ', qboType: 'RFQ', account: 'Equimin', company: 'Old Prospect',
    bookedDate: '2026-08-10', achievementDate: '2026-08-10', qboAchievementDate: '2026-08-10',
    actualDate: '', executionDate: '', qboExecutionDate: '', approvedBoolean: false, approved: '', qboEligible: true
  });
  const latestRfq = qboRecord('275', {
    kind: 'RFQ', qboType: 'RFQ', account: 'Equimin', company: 'Latest Prospect',
    bookedDate: '2026-08-26', achievementDate: '2026-08-26', qboAchievementDate: '2026-08-26',
    actualDate: '', executionDate: '', qboExecutionDate: '', approvedBoolean: false, approved: '', qboEligible: true
  });
  snapshot.qbos.push(oldRfq, latestRfq);
  snapshot.nonMeetingQbos.push(oldRfq, latestRfq);
  snapshot.allRecords.push(oldRfq, latestRfq);
  snapshot.counts.rfqQbos = Number(snapshot.counts.rfqQbos || 0) + 2;
  snapshot.counts.totalEligibleQbos = Number(snapshot.counts.totalEligibleQbos || 0) + 2;
  return snapshot;
}

function attendanceSnapshot() {
  const snapshot = build3916Snapshot();
  const row = snapshot.meetings.find(item => item.responseId === 'Q1');
  Object.assign(row, { verdict: 'No Show', currentStatus: 'No Show', status: 'No Show' });
  return snapshot;
}

function ratingNoMatchSnapshot() {
  const snapshot = build3916Snapshot();
  for (const row of snapshot.qbos) {
    row.bookedDate = '2026-09-10';
    row.achievementDate = '2026-09-10';
    row.qboAchievementDate = '2026-09-10';
    row.tlRating = 4;
    row.approvedBoolean = true;
    row.approved = 'Yes';
    row.kind = 'Meeting';
    row.qboType = 'Meeting';
  }
  for (const row of snapshot.meetings) row.tlRating = 4;
  return snapshot;
}

await test('human shorthand find <account> RFQ returns most recent historical RFQ via temporal lookup', async () => {
  const h = makeLiveHarness3916(rfqSnapshot());
  const run = await h.send('find Equimin RFQ', { channel: 'D3992-RFQ' });
  const text = joined3916(run);
  assert.equal(run.plans[0]?.intent, 'temporal_lookup', `expected temporal_lookup, got ${run.plans[0]?.intent || 'none'}`);
  assert.match(text, /most recent RFQ was\/is 2026-08-26/i);
  assert.match(text, /Response ID:\s*275/i);
  assert.doesNotMatch(text, /0 QBOs.*this month/i);
});


await test('Help classifies find <account> RFQ as QFR performance/history, not a Drive document command', async () => {
  const h = makeLiveHarness3916();
  const qboHelp = joined3916(await h.send('Help 1', { channel: 'D3992-HELP-QBO' }));
  const docsHelp = joined3916(await h.send('Help 5', { channel: 'D3992-HELP-DOCS' }));
  assert.match(qboHelp, /find Equimin RFQ/i);
  assert.match(qboHelp, /QFR|history/i);
  assert.doesNotMatch(docsHelp, /find Equimin RFQ/i);
});

await test('human agent help opens Trusted Agents & Learning help instead of social chat', async () => {
  const h = makeLiveHarness3916();
  const run = await h.send('agent help', { channel: 'D3992-AGENT-HELP' });
  const text = joined3916(run);
  assert.match(text, /CHUCK HELP\s+—\s+TRUSTED AGENTS & LEARNING/i);
  assert.match(text, /daily qbo post <date>/i);
});

await test('human daily qbo post is a safe preview and never an official post', async () => {
  const snapshot = build3916Snapshot();
  const q = snapshot.qbos[0];
  q.bookedDate = q.achievementDate = q.qboAchievementDate = '2026-09-15';
  const h = makeLiveHarness3916(snapshot);
  const run = await h.send('daily qbo post September 15, 2026', { channel: 'D3992-DAILY-PREVIEW' });
  const text = joined3916(run);
  assert.match(text, /PREVIEW\s+—\s+nothing has been posted or marked by Chuck/i);
  assert.doesNotMatch(text, /^QBO update posted\./im);
});

await test('human show/no show for Response ID returns deterministic attendance status', async () => {
  const h = makeLiveHarness3916(attendanceSnapshot());
  const run = await h.send('show/no show for Q1', { channel: 'D3992-ATTENDANCE' });
  const text = joined3916(run);
  assert.match(text, /Attendance\s+—\s+Response ID Q1/i);
  assert.match(text, /Canonical Outcome:\s*\*?No Show\*?/i);
  assert.match(text, /Raw Verdict:\s*No Show/i);
});

await test('grouped TL-rating query for this month always terminates visibly when no account is below threshold', async () => {
  const h = makeLiveHarness3916(ratingNoMatchSnapshot());
  const run = await h.send('which accounts have average TL Rating below 3 this month?', { channel: 'D3992-RATING-ZERO', enforceCompletion: true });
  const text = joined3916(run);
  assert.ok(run.posts.length > 0, 'expected a visible terminal Slack reply');
  assert.match(text, /no (?:accounts?|matching (?:groups?|results?)|results?|matches?)/i);
  assert.doesNotMatch(text, /casual|what.s on your mind|how.s your day/i);
});

await test('detailed diagnostic Phase-1 No Show/Cancelled closure fixtures stay inside the current week', async () => {
  const h = makeLiveHarness3916();
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input || '');
    if (url.includes('slack.com/api/auth.test')) {
      return Response.json({ ok: true, user: 'Chuck', team: 'Test', user_id: 'UCHUCK' });
    }
    return Response.json({ ok: true, files: [] });
  };
  try {
    const context = {
      env: h.env,
      channelId: 'D3992-DIAG',
      actorId: 'U0AVDCE4CNB',
      userId: 'U0AVDCE4CNB',
      text: 'Chuck detailed test',
      messageTs: '3992.900001',
      requestId: 'E3992-DIAG'
    };
    const report = await runDiagnostics(context, 'detailed');
    for (const id of ['PH1C-STATUS-001', 'PH1C-STATUS-002', 'PH1C-STATUS-003']) {
      const row = report.tests.find(item => item.id === id);
      assert.ok(row, `${id} missing from detailed diagnostics`);
      assert.equal(row.status, 'PASS', `${id} should PASS but was ${row.status}: ${row.actual}`);
    }
  } finally {
    globalThis.fetch = previousFetch;
  }
});

await test('3.9.92-ph1 release contract remains valid in superseding Phase-1 builds', async () => {
  const config = await import('../src/config.js');
  const { readFile } = await import('node:fs/promises');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(['3.9.92-ph1', '3.9.93ph1', '3.9.94ph1', '3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(config.CHUCK_VERSION));
  assert.equal(pkg.version, config.CHUCK_VERSION);
  assert.equal(config.PHASE_1_STATUS, 'COMPLETE');
});

const failed = results.filter(item => !item.ok);
console.log(`\n3.9.92-ph1 focused regression: ${results.length - failed.length}/${results.length} PASS`);
if (failed.length) process.exit(1);
