import assert from 'node:assert/strict';
import {
  build3916Snapshot,
  makeLiveHarness3916,
  joined3916
} from './live-harness-3.9.16.mjs';
import {
  build3925Context,
  run3925Command,
  memoryFrom3925
} from './fixture-3.9.25web.mjs';
import { deriveMeetingStatus } from '../src/brains/truth/status.js';
import { compileStatusIntent } from '../src/core/statusIntentCompiler.js';
import { runMeetingSearch } from '../src/brains/analysis/meetings.js';

const checks = [];
async function check(group, name, fn) {
  try {
    await fn();
    checks.push({ group, name, pass: true });
    console.log(`PASS [${group}] ${name}`);
  } catch (error) {
    checks.push({ group, name, pass: false, error: error?.stack || String(error) });
    console.error(`FAIL [${group}] ${name}\n${error?.stack || error}`);
  }
}

function statusMeeting(id, verdict, actualDate = '2026-09-08') {
  return {
    id: String(id),
    responseId: String(id),
    kind: 'Meeting',
    qboType: 'Meeting',
    account: 'Closure Account',
    company: `Closure Co ${id}`,
    sdrName: 'Closure SDR',
    bookedDate: actualDate,
    achievementDate: actualDate,
    actualDate,
    executionDate: actualDate,
    verdict,
    event: '',
    startEpoch: Date.UTC(2026, 8, 8, 15, 0),
    endEpoch: Date.UTC(2026, 8, 8, 15, 30),
    blocksCapacity: false
  };
}

function statusSnapshot() {
  const base = build3916Snapshot();
  const meetings = [
    statusMeeting('NS1', 'No Show'),
    statusMeeting('NS2', 'No Show'),
    statusMeeting('CA1', 'Cancelled'),
    statusMeeting('CA2', 'Canceled'),
    statusMeeting('SH1', 'Show')
  ];
  return {
    ...base,
    meetings,
    nonMeetingQbos: [],
    allRecords: meetings
  };
}

await check('cancelled', 'raw canonicalization remains dual: Cancelled raw family + canonical NO_SHOW', async () => {
  const cancelled = deriveMeetingStatus(statusMeeting('CA', 'Cancelled'), { todayCt: '2026-09-12' });
  const canceled = deriveMeetingStatus(statusMeeting('CB', 'Canceled'), { todayCt: '2026-09-12' });
  const noShow = deriveMeetingStatus(statusMeeting('NS', 'No Show'), { todayCt: '2026-09-12' });
  assert.equal(cancelled.rawVerdictFamily, 'CANCELLED');
  assert.equal(cancelled.finalOutcome, 'NO_SHOW');
  assert.equal(canceled.rawVerdictFamily, 'CANCELLED');
  assert.equal(canceled.finalOutcome, 'NO_SHOW');
  assert.equal(noShow.rawVerdictFamily, 'NO_SHOW');
  assert.equal(noShow.finalOutcome, 'NO_SHOW');
});

await check('cancelled', 'canonical No Show query keeps Cancelled inside the family', async () => {
  const snapshot = statusSnapshot();
  const plan = {
    question: 'Show No Show meetings this week',
    statuses: ['No Show'], rawVerdictFamilies: [], accounts: [], people: [],
    dateBasis: 'execution', dates: [], displayTimeZone: 'America/Chicago',
    period: { kind: 'week', label: 'this week', startDate: '2026-09-06', endDate: '2026-09-12' },
    timeWindow: { explicitStart: false, explicitEnd: false }, now: Date.UTC(2026, 8, 12, 18)
  };
  const result = runMeetingSearch(snapshot, plan);
  assert.deepEqual([...result.recordIds].sort(), ['CA1', 'CA2', 'NS1', 'NS2']);
});

await check('cancelled', 'literal Cancelled query remains a raw subset, not the full canonical family', async () => {
  const snapshot = statusSnapshot();
  const setup = build3925Context(snapshot);
  const run = await run3925Command('Show only cancelled meetings this week', {}, setup);
  assert.equal(run.plan.intent, 'meeting_search');
  assert.deepEqual(run.plan.statuses, ['No Show']);
  assert.deepEqual(run.plan.rawVerdictFamilies, ['CANCELLED']);
  assert.deepEqual([...run.result.recordIds].sort(), ['CA1', 'CA2']);
});

await check('cancelled', 'compound No Show + Cancelled question compiles a canonical base with a nested raw subset', async () => {
  const compiled = compileStatusIntent('How many No Shows were there this week, and how many of those were Cancelled?');
  assert.deepEqual(compiled.filters.map(item => [item.field, item.value]), [['outcome', 'No Show']]);
  assert.deepEqual(compiled.aggregation, {
    kind: 'canonical_with_raw_subset',
    canonicalOutcome: 'No Show',
    rawVerdictFamily: 'CANCELLED'
  });
});

await check('cancelled', 'compound count routes to meeting search and reconciles canonical family vs raw subsets', async () => {
  const snapshot = statusSnapshot();
  const setup = build3925Context(snapshot);
  const run = await run3925Command('How many No Shows were there this week, and how many of those were Cancelled?', {}, setup);
  assert.equal(run.plan.intent, 'meeting_search');
  assert.deepEqual(run.plan.statuses, ['No Show']);
  assert.deepEqual(run.plan.rawVerdictFamilies, []);
  assert.deepEqual(run.plan.statusAggregation, {
    kind: 'canonical_with_raw_subset',
    canonicalOutcome: 'No Show',
    rawVerdictFamily: 'CANCELLED'
  });
  assert.deepEqual(run.result.metadata?.statusAggregation, {
    canonicalOutcome: 'No Show',
    canonicalCount: 4,
    rawVerdictFamily: 'CANCELLED',
    subsetCount: 2,
    rawNoShowCount: 2
  });
  assert.equal(run.result.metadata.statusAggregation.canonicalCount,
    run.result.metadata.statusAggregation.subsetCount + run.result.metadata.statusAggregation.rawNoShowCount);
});

await check('cancelled', '"how many of those were Cancelled" preserves prior No Show period and narrows to raw Cancelled', async () => {
  const snapshot = statusSnapshot();
  const setup = build3925Context(snapshot);
  const base = await run3925Command('Show No Show meetings this week', {}, setup);
  const follow = await run3925Command('How many of those were Cancelled?', memoryFrom3925(base), setup);
  assert.equal(follow.plan.intent, 'meeting_search');
  assert.equal(follow.plan.period.startDate, base.plan.period.startDate);
  assert.equal(follow.plan.period.endDate, base.plan.period.endDate);
  assert.deepEqual(follow.plan.statuses, ['No Show']);
  assert.deepEqual(follow.plan.rawVerdictFamilies, ['CANCELLED']);
  assert.deepEqual([...follow.result.recordIds].sort(), ['CA1', 'CA2']);
});

await check('cancelled', 'live router keeps canonical No Show count on deterministic meeting-status route', async () => {
  const h = makeLiveHarness3916(statusSnapshot());
  const run = await h.send('How many No Shows were there this week?', {
    channel: 'D3950-NOSHOW-COUNT', messageTs: '3950.080'
  });
  assert.equal(run.plans[0]?.intent, 'meeting_search');
  assert.match(joined3916(run), /Meetings found:\*?\s*4/i);
  assert.doesNotMatch(joined3916(run), /did not satisfy every required filter|could not prove/i);
});

await check('cancelled', 'live router compound count returns canonical family and Cancelled raw subset without widening or blocking', async () => {
  const h = makeLiveHarness3916(statusSnapshot());
  const run = await h.send('How many No Shows were there this week, and how many of those were Cancelled?', {
    channel: 'D3950-COMPOUND', messageTs: '3950.081'
  });
  assert.equal(run.plans[0]?.intent, 'meeting_search');
  assert.match(joined3916(run), /No Shows:\*?\s*4/i);
  assert.match(joined3916(run), /Cancelled subset:\*?\s*2/i);
  assert.match(joined3916(run), /Raw No Show subset:\*?\s*2/i);
  assert.doesNotMatch(joined3916(run), /did not satisfy every required filter|could not prove/i);
});

await check('thread', 'thread More Detail carries real validation metadata into its AnswerEnvelope', async () => {
  const h = makeLiveHarness3916();
  const channel = 'C3950-THREAD-VALIDATION';
  await h.send('<@UCHUCK> Ojas QBOs last month', {
    channel, channelType: 'channel', type: 'app_mention', messageTs: '3950.100'
  });
  await h.send('more detail', {
    channel, channelType: 'channel', type: 'message', threadTs: '3950.100', messageTs: '3950.101'
  });
  const why = await h.send('Why?', {
    channel, channelType: 'channel', type: 'message', threadTs: '3950.100', messageTs: '3950.102'
  });
  const audit = await h.send('audit this answer', {
    channel, channelType: 'channel', type: 'message', threadTs: '3950.100', messageTs: '3950.103'
  });
  const whyText = joined3916(why);
  const auditText = joined3916(audit);
  assert.match(whyText, /Validation:\s*PASS(?:_WITH_WARNINGS)?/i);
  assert.doesNotMatch(whyText, /Validation:\s*BLOCKED/i);
  const whyAnswerId = /Answer ID:\s*(ans_[A-Za-z0-9]+)/i.exec(whyText)?.[1];
  const auditAnswerId = /Answer ID:\s*(ans_[A-Za-z0-9]+)/i.exec(auditText)?.[1];
  assert.ok(whyAnswerId && auditAnswerId, 'Why/Audit must expose target Answer IDs.');
  assert.equal(whyAnswerId, auditAnswerId, 'Why and Audit must target the same thread detail AnswerEnvelope.');
  assert.match(auditText, /Invariant:\s*PASS/i);
  assert.match(auditText, /Validation:\s*PASS(?:_WITH_WARNINGS)?/i);
  assert.match(auditText, /"validation"\s*:\s*\{[\s\S]*?"ok"\s*:\s*true/i);
  assert.match(auditText, /"invariant"\s*:\s*\{[\s\S]*?"ok"\s*:\s*true/i);
});

await check('thread', 'thread period transformation revalidates the transformed result instead of blindly inheriting parent validation', async () => {
  const h = makeLiveHarness3916();
  const channel = 'C3950-THREAD-REVALIDATE';
  await h.send('<@UCHUCK> Ojas QBOs last month', {
    channel, channelType: 'channel', type: 'app_mention', messageTs: '3950.200'
  });
  await h.send('this month', {
    channel, channelType: 'channel', type: 'message', threadTs: '3950.200', messageTs: '3950.201'
  });
  const audit = await h.send('audit this answer', {
    channel, channelType: 'channel', type: 'message', threadTs: '3950.200', messageTs: '3950.202'
  });
  const text = joined3916(audit);
  assert.match(text, /Period[^\n]*this month|2026-09-01/i);
  assert.match(text, /Invariant:\s*PASS/i);
  assert.match(text, /Validation:\s*PASS(?:_WITH_WARNINGS)?/i);
  assert.match(text, /"request_id"\s*:\s*"slack-event:E3916-/i);
});


await check('diagnostic', 'detailed diagnostic declares all six Phase-1 closure assertions', async () => {
  const diagnostics = await import('../src/diagnostics/engine.js');
  assert.equal(typeof diagnostics.phase1ClosureDiagnosticCoverage, 'function');
  const coverage = diagnostics.phase1ClosureDiagnosticCoverage();
  assert.deepEqual(coverage.map(item => item.id), [
    'PH1C-STATUS-001',
    'PH1C-STATUS-002',
    'PH1C-STATUS-003',
    'PH1C-THREAD-001',
    'PH1C-THREAD-002',
    'PH1C-THREAD-003'
  ]);
});

await check('cancelled', 'literal Cancelled audit exposes both canonical NO_SHOW and raw CANCELLED constraints', async () => {
  const h = makeLiveHarness3916(statusSnapshot());
  const channel = 'D3950-CANCELLED-AUDIT';
  await h.send('Show only cancelled meetings this week', { channel, messageTs: '3950.090' });
  const audit = await h.send('audit this answer', { channel, messageTs: '3950.091' });
  const text = joined3916(audit);
  assert.match(text, /\"statuses\"\s*:\s*\[\s*\"No Show\"/i);
  assert.match(text, /\"rawVerdictFamilies\"\s*:\s*\[\s*\"CANCELLED\"/i);
  assert.match(text, /Invariant:\s*PASS/i);
  assert.match(text, /Validation:\s*PASS(?:_WITH_WARNINGS)?/i);
});


await check('release', 'runtime remains Phase 1 complete with the current frozen baseline marker', async () => {
  const config = await import('../src/config.js');
  assert.ok(String(config.CHUCK_VERSION || '').trim());
  assert.equal(config.PHASE_1_STATUS, 'COMPLETE');
  assert.equal(config.PHASE_1_BASELINE_VERSION, config.CHUCK_VERSION);
  assert.match(config.CHUCK_PHASE?.status || '', /Phase 1 Complete/i);
});

const passed = checks.filter(item => item.pass).length;
const failed = checks.length - passed;
console.log(JSON.stringify({ release: '3.9.50PH1C', passed, failed, total: checks.length, checks }, null, 2));
if (failed) process.exitCode = 1;
