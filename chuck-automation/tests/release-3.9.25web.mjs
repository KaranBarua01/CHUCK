import assert from 'node:assert/strict';
import { run3925Command, memoryFrom3925, build3925Context } from './fixture-3.9.25web.mjs';
import { deriveMeetingStatus, meetingStatusBucket } from '../src/brains/truth/status.js';
import { canonicalOutcomeOf } from '../src/brains/truth/canonicalRecord.js';
import { compileStatusIntent } from '../src/core/statusIntentCompiler.js';
import { runMeetingSearch } from '../src/brains/analysis/meetings.js';
import { prepareAnswerEnvelope } from '../src/memory/answerEnvelope.js';
import { buildEnvelopeAuditPayload } from '../src/features/whyThisAnswer.js';
import { makeLiveHarness3916, build3916Snapshot, joined3916, fakeDurableNamespace3916 } from './live-harness-3.9.16.mjs';
import {
  runMeetingStatusCheck,
  buildDmConflictSummaryWithEscalations,
  handleMeetingStatusInteraction,
  loadMeetingStatusEscalation,
  MEETING_STATUS_ACTION_REQUEST_ATL_UPDATE
} from '../src/features/meetingStatusCheck.js';
import { advertisedHelpExamples } from '../src/core/capabilityRegistry.js';
import lineCardFeature from '../src/features/lineCard.js';
import lineCardAdminHelpFeature from '../src/features/lineCardAdminHelp.js';
import { commitConversationAnswerPointer } from '../src/memory/conversation.js';
import { CHUCK_VERSION } from '../src/config.js';

const focus = (() => {
  const idx = process.argv.indexOf('--focus');
  return idx >= 0 ? String(process.argv[idx + 1] || '').toLowerCase() : '';
})();
const checks = [];
async function check(group, name, fn) {
  if (focus && group !== focus) return;
  try {
    await fn();
    checks.push({ group, name, pass: true });
    console.log(`PASS [${group}] ${name}`);
  } catch (error) {
    checks.push({ group, name, pass: false, error: error?.stack || String(error) });
    console.error(`FAIL [${group}] ${name}\n${error?.stack || error}`);
  }
}

const setup = build3925Context();

await check('diagnostic', 'CMD-008 final Show keeps historical reschedule as annotation only', async () => {
  const run = await run3925Command(
    'Show me the meetings in August 2026 that finally ended as Show, and tell me which of them had been rescheduled earlier.',
    {},
    setup
  );
  assert.equal(run.plan.intent, 'meeting_search');
  assert.deepEqual(run.plan.statuses, ['Show']);
  assert.equal(run.plan.annotateRescheduleHistory, true);
  assert.equal(run.plan.clarification, null);
  assert.equal(run.result.kind, 'meeting-search');
  assert.ok((run.result.metadata?.meetings || []).every(row => row.finalOutcome === 'SHOW'));
});

await check('conversation', 'CONV-201 bare Why explains LAST_RESULT while complete WHY stays fresh', async () => {
  const base = await run3925Command('How is Equimin doing in July 2026?', {}, setup);
  const memory = memoryFrom3925(base);
  const fresh = await run3925Command('Why did QBOs fall in August 2026?', memory, setup);
  const explain = await run3925Command('Why?', memory, setup);
  assert.equal(fresh.plan.intent, 'qbo_compare');
  assert.equal(fresh.plan.questionFunction, 'cause');
  assert.deepEqual(fresh.plan.accounts || [], []);
  assert.equal(explain.turn?.operation, 'explain_last');
  assert.equal(explain.plan.intent, 'explain_last');
  assert.equal(explain.result.kind, 'explain-last');
});

await check('conversation', 'CONV-202 date-only correction does not invoke fuzzy entity clarification', async () => {
  const base = await run3925Command('How many QBOs did Equimin achieve in August 2026?', {}, setup);
  const corrected = await run3925Command('No, I meant September 2026.', memoryFrom3925(base), setup);
  assert.equal(corrected.turn?.operation, 'correction');
  assert.equal(corrected.plan.period?.startDate, '2026-09-01');
  assert.deepEqual(corrected.plan.accounts || [], ['Equimin']);
  assert.equal(corrected.plan.clarification, null);
  assert.notEqual(corrected.result.kind, 'clarification');
});

await check('conversation', 'CONV-206 methodology follow-up explains retained comparison methodology', async () => {
  const base = await run3925Command("Compare Equimin's Meeting, NDA and RFQ QBOs in August 2026 with July 2026.", {}, setup);
  assert.equal(base.plan.clarification, null);
  assert.equal(base.result.kind, 'qbo-comparison');
  const follow = await run3925Command('Tell me exactly what filters and date basis you used.', memoryFrom3925(base), setup);
  assert.equal(follow.turn?.operation, 'explain_last');
  assert.equal(follow.plan.intent, 'explain_last');
  assert.equal(follow.plan.questionFunction, 'methodology');
  assert.equal(follow.plan.clarification, null);
  assert.equal(follow.result.kind, 'explain-last');
  assert.ok((follow.result.facts || []).some(value => /Booked Date/i.test(String(value))));
  assert.ok((follow.result.facts || []).some(value => /Equimin/i.test(String(value))));
});


function syntheticMeeting(id, verdict, event = '') {
  return {
    id: String(id), responseId: String(id), kind: 'Meeting', qboType: 'Meeting',
    account: 'Status Account', company: `Status Co ${id}`, sdrName: 'Status SDR',
    bookedDate: '2026-09-01', achievementDate: '2026-09-01', actualDate: '2026-09-08', executionDate: '2026-09-08',
    verdict, event, startEpoch: Date.UTC(2026, 8, 8, 15, 0), endEpoch: Date.UTC(2026, 8, 8, 15, 30), blocksCapacity: false
  };
}

await check('status', 'Cancelled preserves raw verdict while canonicalizing to NO_SHOW', async () => {
  const row = syntheticMeeting('C1', 'Cancelled');
  const truth = deriveMeetingStatus(row, { todayCt: '2026-09-13' });
  assert.equal(truth.rawVerdict, 'Cancelled');
  assert.equal(truth.rawVerdictFamily, 'CANCELLED');
  assert.equal(truth.finalOutcome, 'NO_SHOW');
  assert.equal(truth.finalOutcomeLabel, 'No Show');
  assert.equal(canonicalOutcomeOf(row), 'NO_SHOW');
  assert.equal(meetingStatusBucket(row, { todayCt: '2026-09-13' }), 'No Show');
});

await check('status', 'No Show family and cancelled-only subset compile independently', async () => {
  const family = compileStatusIntent('Show No Show meetings this week');
  assert.deepEqual(family.filters.map(x => [x.field, x.value]), [['outcome', 'No Show']]);
  const cancelled = compileStatusIntent('Show only cancelled meetings this week');
  assert.deepEqual(cancelled.filters.map(x => [x.field, x.value]), [
    ['outcome', 'No Show'],
    ['raw_verdict_family', 'CANCELLED']
  ]);
});

await check('status', 'natural-language cancelled query compiles canonical outcome plus raw subset', async () => {
  const run = await run3925Command('Show only cancelled meetings this week', {}, setup);
  assert.equal(run.plan.intent, 'meeting_search');
  assert.deepEqual(run.plan.statuses, ['No Show']);
  assert.deepEqual(run.plan.rawVerdictFamilies, ['CANCELLED']);
  assert.equal(run.plan.clarification, null);
});

await check('status', 'cancelled correction replaces only status dimension and preserves scope', async () => {
  const base = await run3925Command('Show meetings for Equimin this month', {}, setup);
  const run = await run3925Command('Only cancelled meetings.', memoryFrom3925(base), setup);
  assert.equal(run.plan.intent, 'meeting_search');
  assert.deepEqual(run.plan.accounts, ['Equimin']);
  assert.deepEqual(run.plan.statuses, ['No Show']);
  assert.deepEqual(run.plan.rawVerdictFamilies, ['CANCELLED']);
});

await check('status', 'meeting search returns canonical No Show family but literal cancelled subset stays raw-exact', async () => {
  const meetings = [
    syntheticMeeting('C10', 'No Show'),
    syntheticMeeting('C11', 'Cancelled'),
    syntheticMeeting('C12', 'Canceled'),
    syntheticMeeting('C13', 'Show')
  ];
  const snapshot = { meetings, nonMeetingQbos: [], allRecords: meetings };
  const basePlan = {
    accounts: [], people: [], qboTypes: [], dates: [], dateBasis: 'execution', displayTimeZone: 'America/Chicago',
    period: { kind: 'month', label: 'September 2026', startDate: '2026-09-01', endDate: '2026-09-30' },
    timeWindow: { explicitStart: false, explicitEnd: false }, now: Date.UTC(2026, 8, 13, 12)
  };
  const family = runMeetingSearch(snapshot, { ...basePlan, question: 'Show No Show meetings this month', statuses: ['No Show'] });
  assert.deepEqual(family.recordIds.sort(), ['C10', 'C11', 'C12']);
  assert.equal((family.metadata?.byStatus || []).reduce((sum, row) => sum + row.count, 0), 3);
  assert.deepEqual((family.metadata?.byStatus || []).map(row => row.name), ['No Show']);

  const cancelled = runMeetingSearch(snapshot, { ...basePlan, question: 'Show only cancelled meetings this month', statuses: ['No Show'], rawVerdictFamilies: ['CANCELLED'] });
  assert.deepEqual(cancelled.recordIds.sort(), ['C11', 'C12']);
});

await check('status', 'historical reschedule and final Show remain independent status dimensions', async () => {
  const truth = deriveMeetingStatus(syntheticMeeting('C20', 'Show', 'Rescheduled'), { todayCt: '2026-09-13' });
  assert.equal(truth.finalOutcome, 'SHOW');
  assert.equal(truth.wasRescheduled, true);
});

await check('provenance', 'successful AnswerEnvelope carries explicit validation dimensions', async () => {
  const run = await run3925Command('This month QBOs', {}, setup);
  const envelope = prepareAnswerEnvelope({
    requestId: 'req-3925-validation',
    messageTs: '3925.100',
    channelId: 'D3925-PROV',
    userId: 'U3925',
    conversationKey: 'T3925:D3925-PROV:root:U3925',
    teamId: 'T3925'
  }, {
    plan: run.plan,
    result: run.result,
    response: '4 QBOs',
    validation: { ok: true, status: 'PASS', issues: [], blocking_issues: [], nonblocking_warnings: [] }
  });
  assert.ok(envelope?.validation);
  assert.equal(envelope.validation.status, 'PASS');
  assert.equal(envelope.validation.semanticContractPassed, true);
  assert.equal(envelope.validation.recordValidationPassed, true);
  assert.equal(envelope.validation.countValidationPassed, true);
  assert.deepEqual(envelope.validation.warnings, []);
});

await check('provenance', 'audit never reports PASS when AnswerEnvelope validation metadata is missing', async () => {
  const run = await run3925Command('This month QBOs', {}, setup);
  const envelope = prepareAnswerEnvelope({
    requestId: 'req-3925-missing-validation',
    messageTs: '3925.101',
    channelId: 'D3925-PROV',
    userId: 'U3925',
    conversationKey: 'T3925:D3925-PROV:root:U3925',
    teamId: 'T3925'
  }, {
    plan: run.plan,
    result: run.result,
    response: '4 QBOs'
  });
  const audit = buildEnvelopeAuditPayload(envelope);
  assert.ok(audit.validation, 'missing validation must become an explicit non-PASS validation object');
  assert.equal(audit.validation.status, 'FAIL');
  assert.equal(audit.invariant.ok, false);
  assert.match(audit.invariant.reason, /validation/i);
});

await check('provenance', 'audit distinguishes runtime release version from semantic contract schema version', async () => {
  const run = await run3925Command('This month QBOs', {}, setup);
  const envelope = prepareAnswerEnvelope({
    requestId: 'req-3925-version',
    messageTs: '3925.102',
    channelId: 'D3925-PROV',
    userId: 'U3925',
    conversationKey: 'T3925:D3925-PROV:root:U3925',
    teamId: 'T3925'
  }, {
    plan: run.plan,
    result: run.result,
    response: '4 QBOs',
    validation: { ok: true, status: 'PASS', issues: [], blocking_issues: [], nonblocking_warnings: [] }
  });
  const audit = buildEnvelopeAuditPayload(envelope);
  assert.equal(audit.runtime_version, CHUCK_VERSION);
  assert.ok(audit.semantic_contract_version);
  assert.notEqual(audit.semantic_contract_version, audit.runtime_version);
});

await check('provenance', 'nonzero analytical result retains nonzero record and evidence counts', async () => {
  const run = await run3925Command('This month QBOs', {}, setup);
  const envelope = prepareAnswerEnvelope({
    requestId: 'req-3925-counts',
    messageTs: '3925.103',
    channelId: 'D3925-PROV',
    userId: 'U3925',
    conversationKey: 'T3925:D3925-PROV:root:U3925',
    teamId: 'T3925'
  }, {
    plan: run.plan,
    result: run.result,
    response: '4 QBOs',
    validation: { ok: true, status: 'PASS', issues: [], blocking_issues: [], nonblocking_warnings: [] }
  });
  assert.ok(envelope.recordCounts.basePopulationCount > 0);
  assert.ok(envelope.recordCounts.eligibleRecordCount > 0);
  assert.ok(envelope.recordCounts.returnedRecordCount > 0);
  assert.ok(envelope.recordCounts.evidenceCount > 0);
  assert.equal(envelope.recordCounts.returnedRecordCount, envelope.evidenceResponseIds.length);
});

await check('provenance', 'Why and Audit stay bound to the exact displayed AnswerEnvelope', async () => {
  const h = makeLiveHarness3916();
  const channel = 'D3925-EXACT-PROV';
  await h.send('This month QBOs', { channel, messageTs: '3925.200' });
  const why = await h.send('Why?', { channel, messageTs: '3925.201' });
  const audit = await h.send('audit this answer', { channel, messageTs: '3925.202' });
  const whyText = joined3916(why);
  const auditText = joined3916(audit);
  const answerId = whyText.match(/Answer ID:\s*(ans_[a-z0-9]+)/i)?.[1];
  const planId = auditText.match(/Plan ID:\s*(plan_[a-z0-9]+)/i)?.[1];
  assert.ok(answerId, whyText);
  assert.ok(planId, auditText);
  assert.match(auditText, new RegExp(`Answer ID: ${answerId}`, 'i'));
  assert.match(auditText, /Intent:\s*qbo_summary/i);
  assert.match(auditText, /Invariant:\s*PASS/i);
  assert.match(auditText, new RegExp(`\"runtime_version\":\\s*\"${CHUCK_VERSION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\"`, 'i'));
  assert.match(auditText, /"semantic_contract_version":\s*"3\.9\.11"/i);
  assert.doesNotMatch(auditText, /eligibleRecordCount:\s*0\b/i);
});

function statusCheckFixture3925() {
  const make = (id, verdict, actualDate, event = '') => ({
    id: String(id), responseId: String(id), kind: 'Meeting', qboType: 'Meeting',
    account: id === 339 ? 'DPI Inc' : id === 347 ? 'Sri Maalathi' : 'Status Account',
    company: id === 339 ? 'RRD' : id === 347 ? 'Kinetic Pressure Control' : `Status ${id}`,
    actualDate, executionDate: actualDate, verdict, event,
    ownership: { atl: { name: 'Karan H', memberId: 'UATL3925' } }
  });
  return {
    meetings: [
      make(339, 'Reschedule Pending', '2026-09-10'),
      make(347, 'Rescheduled for Different Date', '2026-09-10', 'Rescheduled'),
      make(405, 'Show', '2026-09-10'),
      make(165, 'No Show', '2026-09-10'),
      make(384, 'Show', '2026-09-10'),
      make(408, 'Show', '2026-09-10')
    ]
  };
}

await check('ux', 'meeting-status check escalates exactly 339 and 347', async () => {
  const checked = runMeetingStatusCheck(statusCheckFixture3925(), {
    responseIds: ['339', '347', '405', '165', '384', '408'],
    todayCt: '2026-09-13',
    now: Date.UTC(2026, 8, 13, 12)
  });
  assert.deepEqual(checked.conflicts.map(item => String(item.row.responseId)).sort(), ['339', '347']);
});

await check('ux', 'DM escalation renders real compact Block Kit and click resolves server-side evidence', async () => {
  const checked = runMeetingStatusCheck(statusCheckFixture3925(), {
    responseIds: ['339', '347', '405', '165', '384', '408'],
    todayCt: '2026-09-13',
    now: Date.UTC(2026, 8, 13, 12)
  });
  const h = makeLiveHarness3916();
  const context = { env: h.env, userId: 'U0AVDCE4CNB', actorId: 'U0AVDCE4CNB' };
  const message = await buildDmConflictSummaryWithEscalations(checked.conflicts, context);
  const buttons = message.blocks.flatMap(block => block.elements || []).filter(item => item.action_id === MEETING_STATUS_ACTION_REQUEST_ATL_UPDATE);
  assert.equal(buttons.length, 2);
  assert.ok(buttons.every(button => button.text?.text === 'Ask ATL to update'));
  assert.ok(buttons.every(button => /^esc_[a-z0-9_]+$/i.test(button.value)));
  assert.ok(buttons.every(button => !/[{}]/.test(button.value)));
  const stored = await loadMeetingStatusEscalation(h.env, buttons[0].value);
  assert.ok(['339', '347'].includes(String(stored.responseId)));
  let sent = null;
  let ack = '';
  const handled = await handleMeetingStatusInteraction({
    actions: [{ action_id: MEETING_STATUS_ACTION_REQUEST_ATL_UPDATE, value: buttons[0].value }],
    user: { id: 'U0AVDCE4CNB' },
    channel: { id: 'D3925-STATUS' }
  }, h.env, {
    sendDirectMessage: async (_env, user, text) => { sent = { user, text }; return { ok: true }; },
    postSlackEphemeral: async (_token, _channel, _user, text) => { ack = text; return { ok: true }; }
  });
  assert.equal(handled, true);
  assert.equal(sent?.user, 'UATL3925');
  assert.match(sent?.text || '', /Response ID:\s*(339|347)/i);
  assert.match(sent?.text || '', /Chuck did not modify QFR/i);
  assert.match(ack, /Sent the meeting-status update request/i);
});

function steveSnapshot3925() {
  const snapshot = build3916Snapshot();
  snapshot.organization.roleMembers.APM = [...new Set([...(snapshot.organization.roleMembers.APM || []), 'Steve'])];
  snapshot.organization.roleAliases.APM = { ...(snapshot.organization.roleAliases.APM || {}), Steve: 'Steve' };
  snapshot.organization.actors = [...(snapshot.organization.actors || []), {
    memberId: 'USTEVE', name: 'Steve', roles: ['APM'], roleNames: { APM: ['Steve'] }, ownedAccounts: ['Zero Account']
  }];
  snapshot.organization.accountOwnership['zero account'] = {
    ...(snapshot.organization.accountOwnership['zero account'] || {}),
    apm: { account: 'Zero Account', owner: 'Steve', memberId: 'USTEVE' }
  };
  return snapshot;
}

await check('ux', 'Help1-Help10 render and every advertised example is acceptance-addressable', async () => {
  const examples = advertisedHelpExamples();
  assert.equal(examples.length > 0, true);
  const h = makeLiveHarness3916();
  for (let i = 1; i <= 10; i += 1) {
    const result = await h.send(`Help${i}`, { channel: `D3925-HELP-${i}` });
    assert.equal(result.posts.length > 0, true, `Help${i} produced no response`);
    assert.match(joined3916(result), /CHUCK HELP/i);
  }
  const commands = new Set(examples.map(item => item.command));
  assert.ok(commands.has("show Steve's accounts with zero QBOs this month"));
  assert.ok(commands.has('give me Equimin line card'));
  assert.ok(commands.has('Cleaner status'));
});

await check('ux', 'every Help-advertised exact phrase reaches a visible deterministic outcome', async () => {
  const examples = advertisedHelpExamples();
  for (let i = 0; i < examples.length; i += 1) {
    const { capabilityId, command } = examples[i];
    const h = makeLiveHarness3916(capabilityId === 'qbo' && /Steve's accounts/i.test(command) ? steveSnapshot3925() : build3916Snapshot());
    const run = await h.send(command, {
      channel: `D3925-HELP-EX-${i}`,
      eventId: `E3925-HELP-EX-${i}`,
      messageTs: `3925.4${String(i).padStart(2, '0')}`,
      sendFile: async () => ({ ok: true, fileId: `F3925-${i}` })
    });
    assert.equal(run.posts.length > 0 || run.results.length > 0 || run.plans.length > 0, true, `${capabilityId}: ${command}`);
  }
});

await check('ux', "Steve's zero-QBO population comes from ownership mapping", async () => {
  const result = await makeLiveHarness3916(steveSnapshot3925()).send("show Steve's accounts with zero QBOs this month", { channel: 'D3925-ZERO' });
  assert.equal(result.plans[0]?.intent, 'universal_analysis');
  assert.deepEqual(result.plans[0]?.analysis?.ownerFilters?.apm, ['Steve']);
  assert.equal(result.plans[0]?.analysis?.includeZero, true);
  assert.match(joined3916(result), /Zero Account/i);
  assert.match(joined3916(result), /0 QBOs/i);
});

await check('ux', 'single fuzzy candidate confirmation resumes original request', async () => {
  const h = makeLiveHarness3916();
  const channel = 'D3925-FUZZY';
  const first = await h.send('Ojxz QBOs this month', { channel, messageTs: '3925.300' });
  assert.match(joined3916(first), /possible match:\s*Ojas Singh/i);
  assert.doesNotMatch(joined3916(first), /multiple/i);
  const second = await h.send('Ojas Singh', { channel, messageTs: '3925.301' });
  assert.equal(second.plans[0]?.intent, 'qbo_summary');
  assert.deepEqual(second.plans[0]?.people, ['Ojas Singh']);
  assert.equal(second.plans[0]?.period?.startDate, '2026-09-01');
  assert.doesNotMatch(joined3916(second), /repeat your question/i);
});

await check('ux', 'Equimin RFQ timing stays analytical while line-card and upload-help stay document routes', async () => {
  const analytical = await run3925Command('When did Equimin last get an RFQ?', {}, setup);
  assert.equal(analytical.plan.intent, 'temporal_lookup');
  assert.equal(analytical.plan.temporal?.event, 'rfq');
  assert.equal(lineCardFeature.match({ text: "Give me Equimin's line card" }), true);
  assert.equal(lineCardFeature.match({ text: 'When did Equimin last get an RFQ?' }), false);
  assert.equal(lineCardAdminHelpFeature.match({ text: 'How do I upload a line card?' }), true);
});

await check('ux', 'Cleaner status and QBO Preview are read-only against test Truth snapshot', async () => {
  const snapshot = build3916Snapshot();
  const before = JSON.stringify(snapshot);
  const h = makeLiveHarness3916(snapshot);
  const cleaner = await h.send('Cleaner status', { channel: 'D3925-CLEANER' });
  const preview = await h.send('Preview QBO Update 9/4/26', { channel: 'D3925-PREVIEW' });
  assert.equal(cleaner.posts.length > 0, true);
  assert.equal(preview.posts.length > 0, true);
  assert.match(joined3916(preview), /preview/i);
  assert.equal(JSON.stringify(snapshot), before);
});

function lifecycleRows3925(namespace) {
  return [...namespace.inspect().entries()]
    .filter(([key, state]) => key.includes('request-lifecycle') && state?.value)
    .map(([, state]) => state.value);
}

await check('liveness', '10-request burst gives every distinct event a terminal outcome', async () => {
  const h = makeLiveHarness3916();
  const texts = [
    'Give me the total QBO achievement count for September 2026.',
    'Give me the total QBO achievement count for September 2026.',
    'Give me the total QBO achievement count for September 2026.',
    'Show me all SDRs with average TL Rating at least 3 in August 2026.',
    'Show me all SDRs with average TL Rating at least 3 in August 2026.',
    'accounts list', 'Who owns Lethbridge?', 'Show Response ID 417', 'Cleaner status', 'Ojas buying signals this month'
  ];
  const runs = await Promise.all(texts.map((text, index) => h.send(text, {
    channel: `D3925-B10-${index}`,
    eventId: `E3925-B10-${index}`,
    messageTs: `3925.5${String(index).padStart(2, '0')}`,
    clientMsgId: `M3925-B10-${index}`
  })));
  assert.equal(runs.length, 10);
  assert.equal(runs.filter(run => run.posts.length > 0).length, 10);
  const life = lifecycleRows3925(h.namespace).filter(row => /^E3925-B10-/.test(row.event_id));
  assert.equal(life.length, 10);
  assert.ok(life.every(row => ['COMPLETED', 'FAILED_WITH_USER_MESSAGE', 'IGNORED_BY_POLICY'].includes(row.terminal_state)));
});

await check('liveness', '25-request mixed burst has no silent accepted events', async () => {
  const h = makeLiveHarness3916();
  const corpus = [
    'This month QBOs', 'Ojas QBOs this month', 'Who owns Lethbridge?', 'Show Response ID 417', 'Cleaner status',
    'Ojas buying signals this month', 'Show me all SDRs with average TL Rating at least 3 in August 2026.',
    'show only cancelled meetings this week', 'meetings tomorrow', 'accounts list'
  ];
  const runs = await Promise.all(Array.from({ length: 25 }, (_, index) => h.send(corpus[index % corpus.length], {
    channel: `D3925-B25-${index}`,
    eventId: `E3925-B25-${index}`,
    messageTs: `3925.6${String(index).padStart(2, '0')}`,
    clientMsgId: `M3925-B25-${index}`
  })));
  const life = lifecycleRows3925(h.namespace).filter(row => /^E3925-B25-/.test(row.event_id));
  assert.equal(runs.length, 25);
  assert.equal(life.length, 25);
  assert.ok(life.every(row => Boolean(row.terminal_state)));
  assert.ok(life.every(row => row.terminal_state === 'COMPLETED'));
});

await check('liveness', 'concurrency 1/3/5/10 stays parallel-safe across independent conversations', async () => {
  for (const size of [1, 3, 5, 10]) {
    const h = makeLiveHarness3916();
    const runs = await Promise.all(Array.from({ length: size }, (_, index) => h.send('This month QBOs', {
      channel: `D3925-C${size}-${index}`,
      eventId: `E3925-C${size}-${index}`,
      messageTs: `3925.${7 + size}${String(index).padStart(2, '0')}`
    })));
    assert.equal(runs.filter(run => run.posts.length === 1).length, size);
    const life = lifecycleRows3925(h.namespace).filter(row => row.event_id.startsWith(`E3925-C${size}-`));
    assert.equal(life.length, size);
    assert.ok(life.every(row => row.terminal_state === 'COMPLETED'));
  }
});

await check('liveness', 'same text in distinct Slack events is independent while same event id deduplicates', async () => {
  const h = makeLiveHarness3916();
  const first = await h.send('This month QBOs', { channel: 'D3925-DEDUPE', eventId: 'E3925-ONE', messageTs: '3925.801', clientMsgId: 'M3925-ONE' });
  const second = await h.send('This month QBOs', { channel: 'D3925-DEDUPE2', eventId: 'E3925-TWO', messageTs: '3925.802', clientMsgId: 'M3925-TWO' });
  const duplicate = await h.send('This month QBOs', { channel: 'D3925-DEDUPE', eventId: 'E3925-ONE', messageTs: '3925.801', clientMsgId: 'M3925-ONE' });
  assert.equal(first.posts.length, 1);
  assert.equal(second.posts.length, 1);
  assert.equal(duplicate.posts.length, 0);
});

await check('liveness', 'Slack transient 429 and 5xx failures use bounded retry then complete', async () => {
  for (const status of [429, 503]) {
    const h = makeLiveHarness3916();
    let attempts = 0;
    const result = await h.send('This month QBOs', {
      channel: `D3925-RETRY-${status}`,
      eventId: `E3925-RETRY-${status}`,
      messageTs: `3925.${status}`,
      postBehavior: async () => {
        attempts += 1;
        if (attempts < 3) {
          const error = new Error(`transient ${status}`);
          error.status = status;
          error.retryAfterMs = 1;
          throw error;
        }
        return { ok: true, ts: `9961.retry.${status}` };
      }
    });
    assert.equal(attempts, 3);
    assert.equal(result.plans[0]?.intent, 'qbo_summary');
    const life = lifecycleRows3925(h.namespace).find(row => row.event_id === `E3925-RETRY-${status}`);
    assert.equal(life?.terminal_state, 'COMPLETED');
  }
});

await check('liveness', 'public human thread inherits exact parent and root remains isolated', async () => {
  const h = makeLiveHarness3916();
  const channel = 'C3925-THREAD';
  await h.send('<@UCHUCK> This month QBOs', { channel, channelType: 'channel', type: 'app_mention', messageTs: '3925.900' });
  const child = await h.send('last month', { channel, channelType: 'channel', type: 'message', threadTs: '3925.900', messageTs: '3925.901' });
  const rootAgain = await h.send('Again', { channel, channelType: 'channel', type: 'app_mention', messageTs: '3925.902' });
  assert.equal(child.plans[0]?.period?.startDate, '2026-08-01');
  assert.match(joined3916(rootAgain), /QBO/i);
  assert.doesNotMatch(joined3916(rootAgain), /August/i);
});

await check('liveness', 'cross-user and cross-channel state cannot leak into Again/Why context', async () => {
  const h = makeLiveHarness3916();
  const original = await h.send('Ojas QBOs this month', { channel: 'D3925-ISO-A', user: 'U0AVDCE4CNB', messageTs: '3925.910' });
  const otherUser = await h.send('Again', { channel: 'D3925-ISO-A', user: 'UOTHER3925', messageTs: '3925.911' });
  const otherChannel = await h.send('Again', { channel: 'D3925-ISO-B', user: 'U0AVDCE4CNB', messageTs: '3925.912' });
  assert.match(joined3916(original), /QBO/i);
  assert.notEqual(joined3916(otherUser), joined3916(original));
  assert.notEqual(joined3916(otherChannel), joined3916(original));
});

await check('liveness', 'older completion cannot overwrite a newer logical lastAnswer pointer', async () => {
  const namespace = fakeDurableNamespace3916();
  const context = {
    env: { CONVERSATION_STATE: namespace }, teamId: 'T3925', channelId: 'D3925-ORDER', userId: 'U1', actorId: 'U1',
    threadTs: '', messageTs: '200', conversationKey: 'D3925-ORDER:root:U1'
  };
  await commitConversationAnswerPointer(context, { answerId: 'ans_new', planId: 'plan_new', requestMessageTs: '200', intent: 'qbo_summary' });
  await commitConversationAnswerPointer({ ...context, messageTs: '100' }, { answerId: 'ans_old', planId: 'plan_old', requestMessageTs: '100', intent: 'account_list' });
  const current = [...namespace.inspect().values()].map(value => value.memory).find(memory => memory?.conversationKey === 'D3925-ORDER:root:U1');
  assert.equal(current?.lastAnswerId, 'ans_new');
  assert.equal(current?.activePlanId, 'plan_new');
});

await check('liveness', 'durable conversation survives harness re-instantiation within TTL', async () => {
  const namespace = fakeDurableNamespace3916();
  const firstHarness = makeLiveHarness3916(build3916Snapshot(), { CONVERSATION_STATE: namespace });
  const first = await firstHarness.send('Ojas QBOs this month', { channel: 'D3925-RESTART', messageTs: '3925.920' });
  const restartedHarness = makeLiveHarness3916(build3916Snapshot(), { CONVERSATION_STATE: namespace });
  const again = await restartedHarness.send('Again', { channel: 'D3925-RESTART', messageTs: '3925.921' });
  assert.equal(joined3916(again), joined3916(first));
});

await check('liveness', 'Chuck self-authored events are ignored while human app-sent wording remains human', async () => {
  const h = makeLiveHarness3916();
  const self = await h.send('This month QBOs', { channel: 'C3925-SELF', channelType: 'channel', user: 'UCHUCK', messageTs: '3925.930' });
  const human = await h.send('This month QBOs — Sent using ChatGPT', { channel: 'D3925-HUMAN-APP', user: 'U0AVDCE4CNB', messageTs: '3925.931' });
  assert.equal(self.posts.length, 0);
  assert.equal(human.posts.length > 0, true);
});

await check('learning', 'correction evidence persists without mutating business truth rules', async () => {
  const h = makeLiveHarness3916();
  const channel = 'D3925-LEARNING';
  await h.send('Ojas QBOs this month', { channel, messageTs: '3925.940' });
  await h.send('not QBOs, meetings', { channel, messageTs: '3925.941' });
  const registry = [...h.namespace.inspect().entries()].find(([key]) => key.includes('learning:global'))?.[1]?.learning;
  assert.ok((registry?.observations || []).length > 0);
  assert.ok((registry?.feedbackEvents || []).length > 0);
  const status = compileStatusIntent('Show only cancelled meetings this week');
  assert.deepEqual(status.filters.map(item => [item.field, item.value]), [['outcome', 'No Show'], ['raw_verdict_family', 'CANCELLED']]);
});


await check('packaging', 'current release fixture has no dependency on older test infrastructure', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('./fixture-3.9.25web.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /live-harness-3\.9\.1[0-5]\.mjs|build3915|makeLiveHarness3915|joined3915|fakeDurableNamespace3915/);
  assert.match(source, /live-harness-3\.9\.16\.mjs/);
});

await check('packaging', '3.9.16 fixture identifies itself as 3.9.16', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('./fixture-3.9.16.mjs', import.meta.url), 'utf8');
  assert.match(source, /version:\s*['"]3\.9\.16['"]/);
  assert.doesNotMatch(source, /version:\s*['"]3\.9\.1[0-5]['"]/);
});

const passed = checks.filter(x => x.pass).length;
const failed = checks.length - passed;
console.log(JSON.stringify({ release: '3.9.25web', focus: focus || 'all', passed, failed, total: checks.length, checks }, null, 2));
if (failed) process.exitCode = 1;
