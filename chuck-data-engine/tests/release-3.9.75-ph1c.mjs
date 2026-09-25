import assert from 'node:assert/strict';
import { formatMeetingLine } from '../src/brains/analysis/helpers.js';
import { meetingSignalRowsToLines } from '../src/brains/analysis/meetingSignals.js';
import { CHUCK_VERSION, PHASE_1_STATUS, PHASE_1_BASELINE_VERSION } from '../src/config.js';
import { readFile } from 'node:fs/promises';
import { build3916Snapshot, makeLiveHarness3916, joined3916 } from './live-harness-3.9.16.mjs';

function meeting(id, verdict, hour = 15) {
  return {
    id,
    responseId: id,
    kind: 'Meeting',
    qboType: 'Meeting',
    account: 'Prima',
    company: `Company-${id}`,
    sdrName: 'Yuvaraj BV',
    bookedDate: '2026-09-08',
    achievementDate: '2026-09-08',
    actualDate: '2026-09-08',
    executionDate: '2026-09-08',
    verdict,
    event: '',
    startEpoch: Date.UTC(2026, 8, 8, hour, 0),
    endEpoch: Date.UTC(2026, 8, 8, hour, 30),
    blocksCapacity: false
  };
}

function statusSnapshot() {
  const base = build3916Snapshot();
  const meetings = [
    meeting('NS1', 'No Show', 14),
    meeting('NS2', 'No Show', 15),
    meeting('CA1', 'Cancelled', 16),
    meeting('CA2', 'Canceled', 17),
    meeting('SH1', 'Show', 18)
  ];
  return {
    ...base,
    meetings,
    nonMeetingQbos: [],
    allRecords: meetings,
    accounts: ['Prima'],
    accountAliases: { prima: 'Prima' },
    qbos: [],
    ratings: []
  };
}

const snapshot = statusSnapshot();

// A) A complete compound status request must reset a prior Cancelled-only plan.
{
  const h = makeLiveHarness3916(snapshot);
  const channel = 'D3975-COMPOUND-RESET';
  const first = await h.send('Show only cancelled meetings this week', { channel });
  assert.deepEqual(first.plans[0].rawVerdictFamilies, ['CANCELLED']);

  const second = await h.send('How many No Shows were there this week, and how many of those were Cancelled?', { channel });
  assert.equal(second.plans.length, 1);
  assert.deepEqual(second.plans[0].rawVerdictFamilies, [], 'Self-contained compound query must not inherit Cancelled-only raw filter.');
  assert.deepEqual(second.plans[0].statusAggregation, {
    kind: 'canonical_with_raw_subset',
    canonicalOutcome: 'No Show',
    rawVerdictFamily: 'CANCELLED'
  });
  assert.equal(second.results[0].metadata.statusAggregation.canonicalCount, 4);
  assert.equal(second.results[0].metadata.statusAggregation.subsetCount, 2);
  assert.equal(second.results[0].metadata.statusAggregation.rawNoShowCount, 2);
  assert.match(joined3916(second), /No Shows:\*?\s*4/i);
  assert.match(joined3916(second), /Cancelled subset:\*?\s*2/i);
  assert.match(joined3916(second), /Raw No Show subset:\*?\s*2/i);
}

// B) Count follow-up must classify the current text, not inherit the parent's list/fact mode.
{
  const h = makeLiveHarness3916(snapshot);
  const channel = 'D3975-COUNT-FOLLOWUP';
  await h.send('Show No Show meetings this week', { channel });
  const follow = await h.send('How many of those were Cancelled?', { channel });
  assert.equal(follow.plans.length, 1);
  assert.equal(follow.plans[0].questionFunction, 'count');
  assert.equal(follow.results[0].metadata.countOnly, true);
  assert.match(joined3916(follow), /Meetings found:\*?\s*2/i);
  assert.doesNotMatch(joined3916(follow), /Company-CA1|Company-CA2/, 'Count-only follow-up must not render meeting rows.');
}

// C/D) Every individual meeting row must carry Response ID; aggregate counts remain concise.
{
  const line = formatMeetingLine(snapshot.meetings[2], 'America/Chicago');
  assert.match(line, /Response ID:\s*CA1/i);

  const h = makeLiveHarness3916(snapshot);
  const cancelled = await h.send('Show only cancelled meetings this week', { channel: 'D3975-ROWS-CANCELLED' });
  const cancelledText = joined3916(cancelled);
  for (const id of ['CA1', 'CA2']) assert.match(cancelledText, new RegExp(`Response ID:\\s*${id}`, 'i'));
  assert.doesNotMatch(cancelledText, /Response ID:\s*NS1|Response ID:\s*NS2/i);

  const noShows = await h.send('Show No Show meetings this week', { channel: 'D3975-ROWS-NOSHOW' });
  const noShowText = joined3916(noShows);
  for (const id of ['NS1', 'NS2', 'CA1', 'CA2']) assert.match(noShowText, new RegExp(`Response ID:\\s*${id}`, 'i'));
}

// Meeting-signal rendering must not duplicate the same Response ID from sourceRef.
{
  const row = {
    ...snapshot.meetings[2],
    sourceRef: 'QBO Form · Response ID CA1',
    callSummary: 'Supplier timing discussed.',
    callSignals: { summaryAvailable: true, level: 'High', signals: [], positiveSignals: [{ label: 'timing' }], negativeSignals: [] }
  };
  const [line] = meetingSignalRowsToLines([row], 'America/Chicago');
  assert.equal((line.match(/Response ID\s*:?\s*CA1/gi) || []).length, 1, 'Meeting signal row must show Response ID exactly once.');
}

// Build metadata must identify 3.9.75 or an explicitly tested Phase-1 successor.
{
  assert.ok(['3.9.75-ph1c', '3.9.85-ph1c', '3.9.90-ph1', '3.9.91PH1', '3.9.92-ph1', '3.9.93ph1', '3.9.94ph1', '3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(CHUCK_VERSION));
  assert.equal(PHASE_1_STATUS, 'COMPLETE');
  assert.equal(PHASE_1_BASELINE_VERSION, CHUCK_VERSION);
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.version, CHUCK_VERSION);
}

console.log('PASS 3.9.75-ph1c micro-fix acceptance: compound reset, count follow-up, and meeting Response IDs.');
