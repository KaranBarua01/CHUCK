import assert from 'node:assert/strict';
import { applyLearnedAliases, validateSafeAlias } from '../src/learning/registry.js';
import { planBusinessQuestion } from '../src/ai/planner.js';
import { runMeetingSearch } from '../src/brains/analysis/meetings.js';
import { composeBusinessResponse } from '../src/ai/composer.js';
import { build3916Snapshot, makeLiveHarness3916, joined3916 } from './live-harness-3.9.16.mjs';

function learningEnv(aliases) {
  const registry = { version: 2, aliases, candidates: [], entityCandidates: [], observations: [], feedbackEvents: [], audit: [] };
  return {
    CHUCK_AI_ENABLED: 'false', CHUCK_DEFAULT_TIMEZONE: 'America/Chicago',
    CONVERSATION_STATE: { getByName() { return { async fetch(url, init = {}) {
      const path = new URL(url).pathname; const method = String(init.method || 'GET').toUpperCase();
      if (path === '/infra/learning' && method === 'GET') return new Response(JSON.stringify({ registry }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (path === '/infra/learning' && method === 'POST') return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response('{}', { status: 404 });
    } }; } }
  };
}

function meeting(id, verdict) {
  return { id, responseId: id, kind: 'Meeting', qboType: 'Meeting', account: 'A', company: `C-${id}`, sdrName: 'S',
    bookedDate: '2026-09-08', achievementDate: '2026-09-08', actualDate: '2026-09-08', executionDate: '2026-09-08',
    verdict, event: '', startEpoch: Date.UTC(2026, 8, 8, 15, 0), endEpoch: Date.UTC(2026, 8, 8, 15, 30), blocksCapacity: false };
}

function statusSnapshot() {
  const base = build3916Snapshot();
  const meetings = [meeting('NS1','No Show'), meeting('NS2','No Show'), meeting('CA1','Cancelled'), meeting('CA2','Canceled'), meeting('SH1','Show')];
  return { ...base, meetings, nonMeetingQbos: [], allRecords: meetings, accounts: ['A'], accountAliases: { a: 'A' }, qbos: [], ratings: [] };
}

async function planThroughIngress(raw, env, snap, memory = null) {
  const learned = await applyLearnedAliases(env, raw);
  const context = { env, text: learned.text, rawText: raw, canonicalHumanText: raw, activeInstruction: raw, actorId: 'U1', userId: 'U1' };
  const plan = await planBusinessQuestion(context, snap, memory);
  return { learned, plan };
}

function activateLegacyAlias(harness) {
  harness.namespace.getByName('learning:global');
  const state = harness.namespace.inspect().get('learning:global');
  state.learning.aliases.push({ id:'legacy_cancelled_to_no_show', pattern:'cancelled', replacement:'no show', active:true, version:1 });
}

const destructiveAlias = [{ id:'alias_legacy_cancelled', pattern:'cancelled', replacement:'no show', active:true }];
const env = learningEnv(destructiveAlias);
const snap = statusSnapshot();

// Direct ingress reproduction: the learning layer must preserve raw Verdict vocabulary.
{
  const raw = 'Show only cancelled meetings this week';
  const { learned, plan } = await planThroughIngress(raw, env, snap);
  assert.match(learned.text, /cancelled/i, 'Learning must not rewrite an explicit raw Cancelled business verdict into No Show.');
  assert.deepEqual(plan.statuses, ['No Show']);
  assert.deepEqual(plan.rawVerdictFamilies, ['CANCELLED']);
  const result = runMeetingSearch(snap, plan);
  assert.deepEqual([...result.recordIds].sort(), ['CA1','CA2']);
}

// Full Slack -> learning -> planner -> executor path with the legacy alias active.
{
  const h = makeLiveHarness3916(snap);
  activateLegacyAlias(h);
  const run = await h.send('Show only cancelled meetings this week', { channel:'D-PH1C-CANCELLED-LIVE' });
  assert.equal(run.plans.length, 1);
  assert.deepEqual(run.plans[0].statuses, ['No Show']);
  assert.deepEqual(run.plans[0].rawVerdictFamilies, ['CANCELLED'], 'Slack production path must retain raw CANCELLED after learning aliases.');
  assert.deepEqual([...run.results[0].recordIds].sort(), ['CA1','CA2']);
}

{
  const raw = 'How many No Shows were there this week, and how many of those were Cancelled?';
  const { learned, plan } = await planThroughIngress(raw, env, snap);
  assert.match(learned.text, /Cancelled/i);
  assert.deepEqual(plan.statuses, ['No Show']);
  assert.deepEqual(plan.rawVerdictFamilies, []);
  assert.deepEqual(plan.statusAggregation, { kind:'canonical_with_raw_subset', canonicalOutcome:'No Show', rawVerdictFamily:'CANCELLED' });
  const result = runMeetingSearch(snap, plan);
  assert.deepEqual(result.metadata.statusAggregation, { canonicalOutcome:'No Show', canonicalCount:4, rawVerdictFamily:'CANCELLED', subsetCount:2, rawNoShowCount:2 });
  const response = await composeBusinessResponse(result, plan, env);
  assert.match(response, /No Shows:\*?\s*4/i);
  assert.match(response, /Cancelled subset:\*?\s*2/i);
  assert.match(response, /Raw No Show subset:\*?\s*2/i);
}

// Full Slack compound path must retain the nested subset model too.
{
  const h = makeLiveHarness3916(snap);
  activateLegacyAlias(h);
  const run = await h.send('How many No Shows were there this week, and how many of those were Cancelled?', { channel:'D-PH1C-COMPOUND-LIVE' });
  assert.equal(run.plans.length, 1);
  assert.deepEqual(run.plans[0].statusAggregation, { kind:'canonical_with_raw_subset', canonicalOutcome:'No Show', rawVerdictFamily:'CANCELLED' });
  assert.equal(run.results[0].metadata.statusAggregation.canonicalCount, 4);
  assert.equal(run.results[0].metadata.statusAggregation.subsetCount, 2);
  assert.equal(run.results[0].metadata.statusAggregation.rawNoShowCount, 2);
  assert.match(joined3916(run), /No Shows:\*?\s*4/i);
  assert.match(joined3916(run), /Cancelled subset:\*?\s*2/i);
  assert.match(joined3916(run), /Raw No Show subset:\*?\s*2/i);
}

// Full Slack follow-up preserves the parent canonical population and adds only the raw subset.
{
  const h = makeLiveHarness3916(snap);
  activateLegacyAlias(h);
  const channel = 'D-PH1C-FOLLOWUP-LIVE';
  await h.send('Show No Show meetings this week', { channel });
  const follow = await h.send('How many of those were Cancelled?', { channel });
  assert.equal(follow.plans.length, 1);
  assert.deepEqual(follow.plans[0].statuses, ['No Show']);
  assert.deepEqual(follow.plans[0].rawVerdictFamilies, ['CANCELLED']);
  assert.deepEqual([...follow.results[0].recordIds].sort(), ['CA1','CA2']);
}

// Why/Audit must expose both canonical and raw constraints after the literal query.
{
  const h = makeLiveHarness3916(snap);
  activateLegacyAlias(h);
  const channel = 'D-PH1C-WHY-AUDIT-LIVE';
  await h.send('Show only cancelled meetings this week', { channel });
  const why = await h.send('Why?', { channel });
  const audit = await h.send('audit this answer', { channel });
  const whyText = joined3916(why);
  const auditText = joined3916(audit);
  assert.match(whyText, /raw_verdict_family[\s\S]*CANCELLED/i);
  assert.match(whyText, /outcome[\s\S]*No Show/i);
  assert.match(whyText, /Validation:\s*PASS/i);
  assert.match(auditText, /rawVerdictFamilies[\s\S]*CANCELLED/i);
  assert.match(auditText, /Invariant:\s*PASS/i);
  assert.match(auditText, /Validation:\s*PASS/i);
}

{
  const base = await planThroughIngress('Show No Show meetings this week', env, snap);
  const baseResult = runMeetingSearch(snap, base.plan);
  const memory = { activePlan:base.plan, lastPlan:base.plan, lastResult:baseResult, pendingClarification:null, pending:null, recentTurns:[] };
  const follow = await planThroughIngress('How many of those were Cancelled?', env, snap, memory);
  assert.deepEqual(follow.plan.statuses, ['No Show']);
  assert.deepEqual(follow.plan.rawVerdictFamilies, ['CANCELLED']);
  assert.equal(follow.plan.period.startDate, base.plan.period.startDate);
  assert.equal(follow.plan.period.endDate, base.plan.period.endDate);
  assert.deepEqual([...runMeetingSearch(snap, follow.plan).recordIds].sort(), ['CA1','CA2']);
}

{
  const safety = validateSafeAlias('cancelled', 'no show');
  assert.notEqual(safety.kind, 'safe-language', 'Raw Verdict vocabulary must never auto-activate as safe-language aliases.');
}

// The detailed diagnostic must no longer pre-inject the answer it is supposed to test.
{
  const { readFile } = await import('node:fs/promises');
  const diagnosticsSource = await readFile(new URL('../src/diagnostics/engine.js', import.meta.url), 'utf8');
  assert.match(diagnosticsSource, /runClosureStatusThroughProductionPath[\s\S]*applyLearnedAliases[\s\S]*planBusinessQuestion/, 'Closure diagnostic must traverse learning ingress and the real planner.');
  assert.doesNotMatch(diagnosticsSource, /function closureMeetingPlan\s*\(/, 'Closure diagnostic must not use a synthetic prebuilt meeting plan.');
}

console.log('PASS cancelled production-path regression: Slack literal subset, compound subset, follow-up, Why/Audit, diagnostics, and legacy learned-alias protection.');
