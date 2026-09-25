import assert from 'node:assert/strict';
import { build3916Snapshot, makeLiveHarness3916, joined3916 } from './live-harness-3.9.16.mjs';
import { qboRecord } from './fixture-3.9.16.mjs';

function buildRatingSnapshot() {
  const snapshot = build3916Snapshot();
  const august = snapshot.qbos.filter(row => String(row.bookedDate || '').startsWith('2026-08'));
  const ratings = [3.5, 4.2, 2.4, 3.1, 4.7];
  august.forEach((row, index) => { row.tlRating = ratings[index % ratings.length]; });
  return snapshot;
}

function groups(run) {
  return (run.results?.[0]?.rows || []).map(row => row.group).sort();
}

// BUG 1: equivalent >= rating language must compile identically through the real Slack path.
{
  const snapshot = buildRatingSnapshot();
  const h = makeLiveHarness3916(snapshot);
  const variants = [
    'Show all SDRs with TL Rating at least 3 in August 2026.',
    'Show all SDRs with TL Rating 3 or above in August 2026.',
    'Show all SDRs with TL Rating >= 3 in August 2026.',
    'Show all SDRs with TL Rating greater than or equal to 3 in August 2026.'
  ];
  const runs = [];
  for (let i = 0; i < variants.length; i += 1) {
    runs.push(await h.send(variants[i], { channel: `D3985-RATING-${i}` }));
  }

  for (const run of runs) {
    const analysis = run.plans[0]?.analysis;
    assert.deepEqual(analysis?.metrics, ['avg_tl_rating']);
    assert.equal(analysis?.groupBy, 'sdr');
    assert.deepEqual(analysis?.threshold, { metric: 'avg_tl_rating', operator: '>=', value: 3 });
    assert.equal(analysis?.minimumSampleSize, 0, 'Rating threshold value must not become minimum sample size.');
  }

  const expectedGroups = groups(runs[0]);
  assert.ok(expectedGroups.length > 0, 'Fixture must produce a non-empty >=3 rating population.');
  for (const run of runs.slice(1)) assert.deepEqual(groups(run), expectedGroups);
}

// Explicit sample-size language must still work after separating it from metric threshold syntax.
{
  const snapshot = buildRatingSnapshot();
  const h = makeLiveHarness3916(snapshot);
  const run = await h.send('Show all SDRs with TL Rating at least 3 in August 2026 with at least 2 rated calls.', { channel: 'D3985-SAMPLE' });
  assert.equal(run.plans[0]?.analysis?.minimumSampleSize, 2);
  assert.deepEqual(run.plans[0]?.analysis?.threshold, { metric: 'avg_tl_rating', operator: '>=', value: 3 });
}

// BUG 2: metric change must preserve period/grouping but expire rating-only constraints.
{
  const snapshot = buildRatingSnapshot();
  const h = makeLiveHarness3916(snapshot);
  const channel = 'D3985-METRIC-CHANGE';
  await h.send('Show all SDRs with TL Rating >= 3 in August 2026.', { channel });
  const follow = await h.send('Now rank them by QBOs.', { channel });
  const plan = follow.plans[0];
  assert.equal(plan?.intent, 'universal_analysis');
  assert.equal(plan?.period?.startDate, '2026-08-01');
  assert.equal(plan?.period?.endDate, '2026-08-31');
  assert.equal(plan?.analysis?.groupBy, 'sdr');
  assert.ok(plan?.analysis?.metrics?.includes('qbo_total'));
  assert.equal(plan?.analysis?.sortMetric, 'qbo_total');
  assert.equal(plan?.analysis?.sortDirection, 'desc');
  assert.equal(plan?.analysis?.threshold, null, 'Old TL-rating threshold must expire after metric changes to QBO.');
  assert.equal(plan?.analysis?.minimumSampleSize, 0, 'Old rating sample constraint must expire after metric changes to QBO.');
  assert.ok((follow.results?.[0]?.rows || []).length > 0, 'QBO ranking should return the August SDR population.');
}

// BUG 3: sentence-initial Show is a display verb for a self-contained meeting/date request.
{
  const snapshot = buildRatingSnapshot();
  const sep15 = qboRecord('SEP15-1', {
    sdrName: 'Ojas Singh',
    memberId: 'USDR1',
    account: 'Sigma',
    company: 'Sep 15 Fixture Co',
    bookedDate: '2026-09-10',
    actualDate: '2026-09-15',
    startEpoch: Date.UTC(2026, 8, 15, 16, 0, 0),
    endEpoch: Date.UTC(2026, 8, 15, 16, 30, 0),
    verdict: ''
  });
  snapshot.qbos.push(sep15);
  if (snapshot.meetings !== snapshot.qbos) snapshot.meetings.push(sep15);
  if (snapshot.allRecords !== snapshot.qbos && snapshot.allRecords !== snapshot.meetings) snapshot.allRecords.push(sep15);

  const h = makeLiveHarness3916(snapshot);
  const channel = 'D3985-SHOW-DISPLAY';
  await h.send('Show all SDRs with TL Rating at least 3 in August 2026.', { channel });
  const run = await h.send('Show meetings on September 15, 2026.', { channel });
  assert.equal(run.plans.length, 1, 'Display-verb meeting query must route to the deterministic business planner.');
  const plan = run.plans[0];
  assert.equal(plan.intent, 'meeting_search');
  assert.equal(plan.conversationMeta?.operation, 'new_query');
  assert.equal(plan.dateBasis, 'execution');
  assert.deepEqual(plan.statuses || [], [], 'Sentence-initial Show must not add canonical SHOW outcome.');
  assert.equal(plan.period?.startDate, '2026-09-15');
  assert.equal(plan.period?.endDate, '2026-09-15');
  assert.match(joined3916(run), /Response ID:\s*SEP15-1/i);
}

// Existing status meaning of "showed" must remain intact.
{
  const snapshot = buildRatingSnapshot();
  const historical = qboRecord('SHOW-HISTORY-1', {
    bookedDate: '2026-09-10',
    actualDate: '2026-09-11',
    startEpoch: Date.UTC(2026, 8, 11, 16, 0, 0),
    endEpoch: Date.UTC(2026, 8, 11, 16, 30, 0),
    verdict: 'Show',
    event: 'Rescheduled',
    eventHistory: 'Rescheduled'
  });
  snapshot.qbos.push(historical);
  if (snapshot.meetings !== snapshot.qbos) snapshot.meetings.push(historical);
  if (snapshot.allRecords !== snapshot.qbos && snapshot.allRecords !== snapshot.meetings) snapshot.allRecords.push(historical);
  const h = makeLiveHarness3916(snapshot);
  const run = await h.send('Show meetings this week that were rescheduled but eventually showed.', { channel: 'D3985-STATUS-SHOW' });
  assert.equal(run.plans[0]?.intent, 'meeting_search');
  assert.ok((run.plans[0]?.statuses || []).includes('Show'));
}

// Frozen Phase-1 status and Response-ID fixes remain green.
{
  const snapshot = buildRatingSnapshot();
  const h = makeLiveHarness3916(snapshot);
  const cancelled = await h.send('Show only cancelled meetings this week.', { channel: 'D3985-CANCELLED' });
  assert.deepEqual(cancelled.plans[0]?.rawVerdictFamilies, ['CANCELLED']);
  const compound = await h.send('How many No Shows were there this week, and how many of those were Cancelled?', { channel: 'D3985-COMPOUND' });
  assert.deepEqual(compound.plans[0]?.statusAggregation, {
    kind: 'canonical_with_raw_subset',
    canonicalOutcome: 'No Show',
    rawVerdictFamily: 'CANCELLED'
  });
}


// Release metadata identifies the target build while Phase 1 remains a complete candidate pending deployed live acceptance.
{
  const config = await import('../src/config.js');
  const { readFile } = await import('node:fs/promises');
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(['3.9.85-ph1c', '3.9.90-ph1', '3.9.91PH1', '3.9.92-ph1', '3.9.93ph1', '3.9.94ph1', '3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(config.CHUCK_VERSION));
  assert.equal(pkg.version, config.CHUCK_VERSION);
  assert.match(config.CHUCK_PHASE?.status || '', /Phase 1 Complete Candidate/i);
}

console.log('PASS 3.9.85-ph1c conversation hardening acceptance.');
