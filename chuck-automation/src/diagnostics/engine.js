import { runAuditedAI } from '../ai/usageAudit.js';
// ======================================================
// CHUCK 3.3.0-alpha.2.5.2 - READ-ONLY SELF-DIAGNOSTICS ENGINE
// ======================================================
// Three levels:
// - FAST: deployment/runtime critical path.
// - MEDIUM: live integrations + major deterministic features.
// - DETAILED: medium suite plus command plans, logic, expected/actual,
//             Response-ID lineage, AI binding and deep trace output.
//
// The diagnostics engine NEVER edits QFR, Drive files, mappings, meetings,
// SlackUpdate, Power Automate or business data. It may refresh Chuck's
// read-only Truth Layer/cache and read current conversation state.
// ======================================================

import {
  CHUCK_PHASE,
  CHUCK_VERSION,
  getQfrConfig
} from "../config.js";

import {
  getTruthSnapshot
} from "../brains/truth/reader.js";

import {
  testSharePointQfrConnection
} from "../integrations/sharepoint/graph.js";

import {
  searchGoogleDriveFiles
} from "../integrations/google-drive/client.js";

import {
  testSlackConnection
} from "../integrations/slack/client.js";

import {
  classifySlackEventRelevance
} from "../integrations/slack/relevance.js";

import {
  claimRuntimeKey,
  hasDurableRuntimeState
} from "../infrastructure/durableRuntimeState.js";

import {
  loadConversationMemory
} from "../memory/conversation.js";

import {
  planBusinessQuestion
} from "../ai/planner.js";

import {
  executeBusinessPlan
} from "../brains/analysis/index.js";

import { prepareAnswerEnvelope } from "../memory/answerEnvelope.js";
import { buildEnvelopeWhyText, buildEnvelopeAuditPayload } from "../features/whyThisAnswer.js";
import { applyLearnedAliases } from "../learning/registry.js";

import {
  resolveActorContext
} from "../identity/actorContext.js";

import {
  detectResponseTransformation,
  transformLastResponse
} from "../conversation/responseIntelligence.js";

import {
  buildNextDialogue,
  detectSubjectiveRankingClarification,
  resolveDialogueAnswer
} from "../conversation/dialogue.js";

import {
  classifySocialIntent,
  isHighConfidenceSocialTurn,
  SOCIAL_INTENTS
} from "../personality/socialIntents.js";

import {
  PERSONALITY_MODES,
  selectPersonalityMode
} from "../personality/socialEngine.js";

import { buildQualityResponse, buildZeroResultText } from "../presentation/responseQuality.js";
import { renderStoredBusinessExpansion } from "../intelligence/resultContext.js";
import { classifyTurnType, TURN_TYPES } from "../core/turnType.js";

import { todayKeyInZone } from "../core/dateTime.js";
import { loadD1DirectorySnapshot } from "../features/qbo-d1/operationalReader.js";
import { hasRequestPipeline } from "../infrastructure/requestPipeline.js";

import {
  getUserProfile
} from "../personality/userProfiles.js";

const LEVELS = Object.freeze({
  fast: 1,
  medium: 2,
  detailed: 3
});

// Phase-1 production diagnostics are intentionally bounded. `qfr refresh` is
// the explicit live re-download/sync command; self-diagnostics must not force
// a large workbook rebuild inside the diagnostic request itself.
export function diagnosticTruthReadOptions(_level = "fast") {
  return { forceRefresh: false };
}

const PHASE_1_CLOSURE_DIAGNOSTICS = Object.freeze([
  { id: "PH1C-STATUS-001", section: "Meeting Status", name: "Canonical No Show includes raw Cancelled", expected: "Canonical No Show population contains raw No Show plus raw Cancelled/Canceled without double counting." },
  { id: "PH1C-STATUS-002", section: "Meeting Status", name: "Literal Cancelled uses raw subset", expected: "Literal Cancelled request compiles canonical NO_SHOW plus raw Verdict family CANCELLED and returns only that raw subset." },
  { id: "PH1C-STATUS-003", section: "Meeting Status", name: "Compound No Show / Cancelled subset reconciles", expected: "Canonical No Show count equals raw No Show subset plus raw Cancelled subset; nested subset is not a global filter." },
  { id: "PH1C-THREAD-001", section: "Conversation Engine", name: "Thread detail AnswerEnvelope has validation", expected: "A validated detail result creates an AnswerEnvelope with PASS/PASS_WITH_WARNINGS validation metadata." },
  { id: "PH1C-THREAD-002", section: "Conversation Engine", name: "Thread Why binds exact AnswerEnvelope", expected: "Why text references the same validated Answer ID instead of regenerating mutable methodology." },
  { id: "PH1C-THREAD-003", section: "Conversation Engine", name: "Thread Audit invariant passes", expected: "Audit payload targets the same AnswerEnvelope and machine validation/invariant agree." }
]);

const P0_RESPONSE_DIAGNOSTICS = Object.freeze([
  { id: "P0-RESP-001", section: "P0 Response Quality", name: "Cancelled zero-result wording keeps raw subset semantics", expected: "A raw CANCELLED subset is described as Cancelled, not canonical No Show." },
  { id: "P0-RESP-002", section: "P0 Response Quality", name: "Call insight gets complete signal mix", expected: "Call insight reports High/Medium/Low plus positive/negative evidence mix with singular grammar." },
  { id: "P0-RESP-003", section: "P0 Response Quality", name: "Show-all preserves show-rate credibility", expected: "Expanded show-rate rows retain sample size and coverage context." },
  { id: "P0-RESP-004", section: "P0 Response Quality", name: "More detail resolves relative month", expected: "Detailed follow-up uses the resolved absolute month and normalized nouns." },
  { id: "P0-RESP-005", section: "P0 Response Quality", name: "Typed pagination is recognized", expected: "next 20 and previous 20 route as record drill-down controls." }
]);

export function phase1ClosureDiagnosticCoverage() {
  return PHASE_1_CLOSURE_DIAGNOSTICS.map(item => ({ ...item }));
}

export function phase1P0DiagnosticCoverage() {
  return P0_RESPONSE_DIAGNOSTICS.map(item => ({ ...item }));
}

export function detectDiagnosticsLevel(text) {
  const value = String(text || "").trim().toLowerCase();

  if (/^(?:chuck\s+)?(?:fast|quick)\s+(?:test|check|diagnostic|diagnostics|health\s*check)$/.test(value) ||
      /^(?:chuck\s+)?health\s*check$/.test(value)) {
    return "fast";
  }

  if (/^(?:chuck\s+)?(?:medium|feature|full)\s+(?:test|check|diagnostic|diagnostics)$/.test(value)) {
    return "medium";
  }

  if (/^(?:chuck\s+)?(?:detailed|deep)\s+(?:test|check|diagnostic|diagnostics)$/.test(value) ||
      /^(?:chuck\s+)?test\s+everything(?:\s+detailed)?$/.test(value)) {
    return "detailed";
  }

  return "";
}

export async function runOperationalDiagnostics(context, level = "fast") {
  const normalizedLevel = LEVELS[level] ? level : "fast";
  const startedAt = Date.now();
  const startedIso = new Date(startedAt).toISOString();
  const tests = [];

  const add = async (definition, fn) => {
    const started = Date.now();
    try {
      const payload = await fn();
      tests.push({
        id: definition.id,
        section: definition.section,
        name: definition.name,
        status: payload?.status || "PASS",
        critical: definition.critical !== false,
        component: definition.component || "Phase-1 Operational Runtime",
        expected: definition.expected || "",
        actual: payload?.actual || "",
        details: payload?.details || [],
        businessDataQuality: null,
        durationMs: Date.now() - started
      });
      return payload;
    } catch (error) {
      tests.push({
        id: definition.id,
        section: definition.section,
        name: definition.name,
        status: definition.critical === false ? "WARN" : "FAIL",
        critical: definition.critical !== false,
        component: definition.component || "Phase-1 Operational Runtime",
        expected: definition.expected || "",
        actual: error instanceof Error ? error.message : String(error || "unknown error"),
        details: [],
        businessDataQuality: null,
        durationMs: Date.now() - started
      });
      return null;
    }
  };

  await add({
    id: "OPS-CORE-001",
    section: "Operational Runtime",
    name: "Version and phase metadata",
    expected: "The running build exposes current Phase-1 version metadata."
  }, async () => {
    assert(Boolean(CHUCK_VERSION), "Chuck version metadata is blank.");
    assert(String(CHUCK_PHASE?.status || "").includes(CHUCK_VERSION), `Phase status is stale for ${CHUCK_VERSION}.`);
    return { actual: `Version ${CHUCK_VERSION}; ${CHUCK_PHASE.status}.` };
  });

  await add({
    id: "OPS-STATE-001",
    section: "Operational Runtime",
    name: "Durable conversation/runtime state",
    expected: "CONVERSATION_STATE Durable Object binding is available."
  }, async () => {
    assert(hasDurableRuntimeState(context?.env), "CONVERSATION_STATE Durable Object binding is unavailable.");
    return { actual: "Durable runtime state binding is available." };
  });

  await add({
    id: "OPS-QUEUE-001",
    section: "Operational Runtime",
    name: "Request pipeline binding",
    expected: "CHUCK_REQUEST_PIPELINE queue binding is available."
  }, async () => {
    assert(hasRequestPipeline(context?.env), "CHUCK_REQUEST_PIPELINE queue binding is unavailable.");
    return { actual: "Request pipeline binding is available." };
  });

  let snapshot = null;
  await add({
    id: "OPS-D1-001",
    section: "D1 Operational Truth",
    name: "D1 operational directory and record counts",
    expected: "Operational D1 directory loads and contains Response IDs."
  }, async () => {
    snapshot = await loadD1DirectorySnapshot(context?.env || {});
    const responseIds = Number(snapshot?.counts?.responseIds || 0);
    assert(responseIds > 0, "D1 operational truth contains no Response IDs.");
    return {
      actual: `${responseIds} Response IDs; ${Number(snapshot?.counts?.totalEligibleQbos || 0)} eligible QBOs; ${Number(snapshot?.counts?.meetingRows || 0)} meeting rows.`
    };
  });

  await add({
    id: "OPS-D1-002",
    section: "D1 Operational Truth",
    name: "Latest QFR-to-D1 refresh status",
    expected: "Latest recorded QFR refresh is not failed."
  }, async () => {
    if (!snapshot) throw new Error("D1 operational directory did not load.");
    const metadata = snapshot?.metadata || {};
    const legacy = metadata?.latestRefresh || {};
    const status = String(metadata.lastRefreshStatus || legacy.status || "").trim();
    const runId = String(metadata.lastRefreshRunId || legacy.run_id || "").trim();
    const completedAt = String(metadata.lastRefreshCompletedAt || legacy.completed_at || "").trim();
    if (!status) return { status: "WARN", actual: "No latest QFR refresh status is recorded in the operational directory." };
    assert(!/fail|error/i.test(status), `Latest QFR refresh status is ${status}${runId ? ` (${runId})` : ""}.`);
    return { actual: `Latest refresh ${runId || "(run id unavailable)"}: ${status}${completedAt ? ` at ${completedAt}` : ""}.` };
  });

  await add({
    id: "OPS-MAP-001",
    section: "D1 Operational Truth",
    name: "Organization mapping directory",
    expected: "Canonical account and SDR mapping directories are populated."
  }, async () => {
    if (!snapshot) throw new Error("D1 operational directory did not load.");
    const accounts = Array.isArray(snapshot?.accounts) ? snapshot.accounts.length : Number(snapshot?.counts?.canonicalAccounts || 0);
    const people = Array.isArray(snapshot?.people) ? snapshot.people.length : Number(snapshot?.counts?.canonicalSdrs || 0);
    assert(accounts > 0, "Canonical account directory is empty.");
    assert(people > 0, "Canonical SDR directory is empty.");
    return { actual: `${accounts} canonical account(s); ${people} canonical SDR(s).` };
  });

  const finishedAt = Date.now();
  const { pass, warn, fail, health, verdict } = summarizeDiagnosticHealth(tests);
  const businessDataQuality = { status: "NOT CHECKED", errors: 0, warnings: 0, issues: [] };
  const stamp = startedIso.replace(/[:.]/g, "-");
  const lines = [
    "============================================================================",
    "CHUCK PHASE-1 OPERATIONAL DIAGNOSTICS",
    "============================================================================",
    `Version: ${CHUCK_VERSION}`,
    `Level requested: ${normalizedLevel.toUpperCase()}`,
    `Started: ${startedIso}`,
    `Duration: ${finishedAt - startedAt} ms`,
    `PASS: ${pass}  WARN: ${warn}  FAIL: ${fail}`,
    `Health: ${health}%`,
    `Verdict: ${verdict}`,
    "Business data quality: NOT CHECKED (operational diagnostics only)",
    "",
    ...tests.flatMap(test => [
      `[${test.status}] ${test.id} — ${test.name}`,
      `Expected: ${test.expected}`,
      `Actual: ${test.actual}`,
      ""
    ])
  ];

  return {
    level: normalizedLevel,
    pass,
    warn,
    fail,
    health,
    verdict,
    businessDataQuality,
    durationMs: finishedAt - startedAt,
    tests,
    reportText: lines.join("\n"),
    fileName: `Chuck-${normalizedLevel}-operational-test-v${CHUCK_VERSION}-${stamp}.txt`,
    summary: `Chuck ${capitalize(normalizedLevel)} Operational Test — COMPLETE\nPASS: ${pass} · WARN: ${warn} · FAIL: ${fail} · Health: ${health}%`
  };
}

export async function runDiagnostics(context, level = "fast") {
  const normalizedLevel = LEVELS[level] ? level : "fast";
  const verbosity = LEVELS[normalizedLevel];
  const startedAt = Date.now();
  const startedIso = new Date(startedAt).toISOString();
  const config = getQfrConfig(context.env);
  const tests = [];
  let snapshot = null;

  const add = async (definition, fn) => {
    const started = Date.now();
    try {
      const payload = await fn();
      tests.push({
        id: definition.id,
        section: definition.section,
        name: definition.name,
        status: payload?.status || "PASS",
        critical: definition.critical !== false,
        component: definition.component || componentForSection(definition.section),
        command: definition.command || "",
        logic: definition.logic || "",
        expected: definition.expected || "",
        actual: payload?.actual || definition.actual || "",
        details: payload?.details || [],
        businessDataQuality: payload?.businessDataQuality || null,
        durationMs: Date.now() - started
      });
      return payload;
    } catch (error) {
      tests.push({
        id: definition.id,
        section: definition.section,
        name: definition.name,
        status: definition.critical === false ? "WARN" : "FAIL",
        critical: definition.critical !== false,
        component: definition.component || componentForSection(definition.section),
        command: definition.command || "",
        logic: definition.logic || "",
        expected: definition.expected || "",
        actual: error instanceof Error ? error.message : String(error),
        details: [],
        businessDataQuality: null,
        durationMs: Date.now() - started
      });
      return null;
    }
  };

  await add({
    id: "CORE-001",
    section: "Core Runtime",
    name: "Version and phase metadata",
    expected: "Runtime version and phase metadata match the current deployed build configuration."
  }, async () => {
    assert(Boolean(CHUCK_VERSION), "Chuck version metadata is blank.");
    assert(CHUCK_PHASE?.status && String(CHUCK_PHASE.status).includes(CHUCK_VERSION), `Phase status is stale for ${CHUCK_VERSION}.`);
    return {
      actual: `Version ${CHUCK_VERSION}; Phase ${CHUCK_PHASE.number} — ${CHUCK_PHASE.name}; ${CHUCK_PHASE.status}.`
    };
  });

  await add({
    id: "CORE-002",
    section: "Core Runtime",
    name: "Diagnostic sanitizer preserves ISO dates",
    expected: "ISO business dates remain visible while real phone-like values are redacted."
  }, async () => {
    const periodText = sanitize("period=2026-08-01 to 2026-08-31");
    const phoneText = sanitize("call 707-284-7136");
    assert(periodText.includes("2026-08-01") && periodText.includes("2026-08-31") && !periodText.includes("[phone]"), `ISO date was redacted: ${periodText}.`);
    assert(phoneText.includes("[phone]"), "Phone-like diagnostic value was not redacted.");
    return { actual: `${periodText}; phone redaction=PASS.` };
  });

  await add({
    id: "SLACK-001",
    section: "Slack",
    name: "Inbound Slack context",
    expected: "Diagnostic command has channel and actor identity."
  }, async () => {
    assert(context.channelId, "Slack channel ID is missing from request context.");
    assert(context.actorId || context.userId || context.botId, "Slack actor identity is missing.");
    return {
      actual: `Inbound route is active; channel=${maskId(context.channelId)}; actor=${maskId(context.actorId || context.userId || context.botId)}; thread=${context.threadTs ? "yes" : "no"}.`
    };
  });

  await add({
    id: "SLACK-002",
    section: "Slack",
    name: "Slack bot authentication",
    expected: "Slack auth.test succeeds."
  }, async () => {
    const info = await testSlackConnection(context.env.SLACK_BOT_TOKEN);
    return {
      actual: `Authenticated as ${info.user || "Chuck"} in ${info.team || "workspace"}; userId=${maskId(info.userId)}.`
    };
  });

  await add({
    id: "INFRA-KV-001",
    section: "Infrastructure / KV",
    name: "Durable Slack de-duplication path",
    expected: "The existing SQLite-backed CONVERSATION_STATE Durable Object accepts an atomic claim twice; first is new, second is duplicate. Slack de-duplication uses zero Workers KV writes."
  }, async () => {
    assert(hasDurableRuntimeState(context.env), "CONVERSATION_STATE Durable Object binding is unavailable; alpha.2.5 requires it for strong Slack de-duplication.");
    const key = `diagnostic:${context.channelId || "channel"}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const first = await claimRuntimeKey(context.env, key, 60);
    const second = await claimRuntimeKey(context.env, key, 60);
    assert(first && first.duplicate === false, "First Durable Object de-dup claim was not accepted as new.");
    assert(second && second.duplicate === true, "Second Durable Object de-dup claim was not detected as duplicate.");
    return {
      actual: "Durable claim path PASS; ordinary Slack de-dup KV writes=0; TTL=60s diagnostic claim."
    };
  });

  await add({
    id: "INFRA-KV-002",
    section: "Infrastructure / KV",
    name: "Slack relevance filter precedes de-duplication",
    expected: "Ordinary channel chatter is rejected before de-duplication; DMs and explicit mentions are eligible."
  }, async () => {
    const irrelevant = classifySlackEventRelevance({
      type: "message",
      channel: "C-DIAGNOSTIC",
      channel_type: "channel",
      user: "U-DIAGNOSTIC",
      ts: "1.000001",
      text: "ordinary channel chatter"
    }, context.env);
    const dm = classifySlackEventRelevance({
      type: "message",
      channel: "D-DIAGNOSTIC",
      channel_type: "im",
      user: "U-DIAGNOSTIC",
      ts: "1.000002",
      text: "hello Chuck"
    }, context.env);
    assert(irrelevant.process === false, "Ordinary channel chatter reached the de-dup path.");
    assert(dm.process === true, "DM was incorrectly rejected by the relevance filter.");
    return {
      actual: `Irrelevant=${irrelevant.reason}; DM=${dm.reason}; irrelevant events consume no de-dup persistence.`
    };
  });

  const truthPayload = await add({
    id: "QFR-001",
    section: "SharePoint / QFR",
    name: verbosity >= LEVELS.medium ? "Operational Truth Layer read" : "Truth Layer snapshot",
    expected: "QFR workbook is readable and parses into the Truth Layer.",
    logic: verbosity >= LEVELS.medium
      ? "Uses the current bounded Truth Layer/cache; explicit `qfr refresh` remains the only live workbook refresh command."
      : "Uses current Truth Layer/cache when valid."
  }, async () => {
    snapshot = await getTruthSnapshot(context.env, diagnosticTruthReadOptions(normalizedLevel));
    return {
      actual: `Loaded ${snapshot.counts.meetingRows} meetings; ${snapshot.counts.totalEligibleQbos} eligible QBOs; ${snapshot.counts.callSummaries} call summaries; source=${snapshot.cacheSource}.`,
      details: verbosity >= LEVELS.detailed
        ? [`Workbook=${snapshot.metadata?.name || "QBO Form Results.xlsx"}`, `eTag=${sanitize(snapshot.eTag || "")}`, `TruthVersion=${snapshot.truthVersion}`, `CacheSchema=${snapshot.cacheSchema}`]
        : []
    };
  });

  if (!snapshot && truthPayload === null) {
    return finalizeReport({ context, level: normalizedLevel, tests, startedAt, startedIso, snapshot, config });
  }

  await add({
    id: "RID-001",
    section: "Response ID Lineage",
    name: "Response ID is the primary record identity",
    expected: "Every meeting/NDA/RFQ has a unique Response ID; id=responseId; no row-number source identity.",
    logic: "Chuck 3.3.0-alpha.2.5.2 preserves Microsoft Forms Response ID for recordIds, drill-downs, evidence and diagnostics."
  }, async () => {
    const all = snapshot.allRecords || [];
    const ids = all.map(row => String(row.responseId || "").trim());
    assert(all.length > 0, "Truth Layer has no records.");
    assert(ids.every(Boolean), "At least one record has no Response ID.");
    assert(new Set(ids).size === ids.length, "Duplicate Response IDs exist in the Truth Layer.");
    assert(all.every(row => String(row.id || "") === String(row.responseId || "")), "At least one record ID does not equal its Response ID.");
    assert(all.every(row => /Response ID/i.test(String(row.sourceRef || ""))), "At least one source reference is not Response-ID based.");
    assert(all.every(row => !/[A-Za-z_ ]+!\d+/.test(String(row.sourceRef || ""))), "A row-number worksheet reference is still being used as record identity.");
    return {
      actual: `${ids.length} unique Response IDs validated across QBO Form and Non_meeting_QBO.`,
      details: verbosity >= LEVELS.detailed
        ? [`Sample Response IDs: ${ids.slice(0, 12).join(", ")}`, `Source reference example: ${snapshot.allRecords?.[0]?.sourceRef || "n/a"}`]
        : []
    };
  });

  await add({
    id: "QBO-001",
    section: "Business Contract",
    name: "QBO count invariant",
    expected: "Total eligible QBOs = Approved Meeting QBOs + NDA + RFQ."
  }, async () => {
    const expected = Number(snapshot.counts.approvedMeetingQbos || 0) + Number(snapshot.counts.ndaQbos || 0) + Number(snapshot.counts.rfqQbos || 0);
    assert(expected === Number(snapshot.counts.totalEligibleQbos || 0), `Expected ${expected}, got ${snapshot.counts.totalEligibleQbos}.`);
    return {
      actual: `${snapshot.counts.approvedMeetingQbos} Meeting + ${snapshot.counts.ndaQbos} NDA + ${snapshot.counts.rfqQbos} RFQ = ${snapshot.counts.totalEligibleQbos}.`
    };
  });

  await add({
    id: "ORG-001",
    section: "Actor / Organization",
    name: "Organization graph integrity",
    expected: "Slack Member IDs map deterministically to SDR/COE/APM/TL/ATL roles and account ownership."
  }, async () => {
    const org = snapshot.organization || {};
    const actors = org.actors || [];
    const ids = actors.map(actor => actor.memberId).filter(Boolean);
    assert(actors.length > 0, "Organization graph has no mapped actors.");
    assert(ids.length === new Set(ids).size, "Duplicate Slack Member IDs exist in organization graph.");
    const owned = Object.values(org.accountOwnership || {});
    assert(owned.length > 0, "Organization graph has no account ownership mappings.");
    const mappedSdrs = (snapshot.people || []).filter(person => person.memberId);
    const missingSdrActors = mappedSdrs.filter(person => !org.byMemberId?.[person.memberId]?.roles?.includes("SDR"));
    assert(!missingSdrActors.length, `Mapped SDR actors missing from organization graph: ${missingSdrActors.slice(0, 5).map(item => item.sdrName).join(", ")}.`);
    return {
      actual: `${actors.length} actors; SDR=${org.roleMembers?.SDR?.length || 0}; COE=${org.roleMembers?.COE?.length || 0}; APM=${org.roleMembers?.APM?.length || 0}; TL=${org.roleMembers?.TL?.length || 0}; ATL=${org.roleMembers?.ATL?.length || 0}; owned accounts=${owned.length}.`
    };
  });

  await add({
    id: "CFG-001",
    section: "Bindings / Configuration",
    name: "Core bindings and integrations configured",
    expected: "SQLite-backed CONVERSATION_STATE Durable Object, AI, SharePoint, Slack and Drive settings are present."
  }, async () => {
    const missing = [];
    if (!context.env.CONVERSATION_STATE) missing.push("CONVERSATION_STATE Durable Object");
    if (!context.env.MS_TENANT_ID || !context.env.MS_CLIENT_ID || !context.env.MS_CLIENT_SECRET) missing.push("SharePoint auth");
    if (!context.env.SLACK_BOT_TOKEN) missing.push("Slack token");
    if (!context.env.GOOGLE_DRIVE_FOLDER_ID || !context.env.GOOGLE_CLIENT_EMAIL || !context.env.GOOGLE_PRIVATE_KEY) missing.push("Google Drive");
    if (config.aiEnabled && !context.env.AI) missing.push("Workers AI binding");
    assert(!missing.length, `Missing: ${missing.join(", ")}.`);
    return {
      actual: `Conversation=Durable Object; Runtime dedup=Durable Object; AI=${config.aiEnabled && context.env.AI ? "enabled" : "disabled"}; SharePoint=configured; Drive=configured.`
    };
  });

  if (verbosity >= LEVELS.medium) {
    await runMediumSuite({ add, context, snapshot, config, verbosity });
  }

  if (verbosity >= LEVELS.detailed) {
    await runDetailedSuite({ add, context, snapshot, config });
  }

  return finalizeReport({ context, level: normalizedLevel, tests, startedAt, startedIso, snapshot, config });
}

async function runMediumSuite({ add, context, snapshot, config, verbosity }) {
  await add({
    id: "SP-001",
    section: "SharePoint / QFR",
    name: "SharePoint site and workbook metadata",
    expected: "Microsoft Graph can read the configured site and workbook."
  }, async () => {
    const info = await testSharePointQfrConnection(context.env);
    assert(info.success, "SharePoint diagnostic did not report success.");
    return {
      actual: `Site=${info.site?.name || "unknown"}; workbook=${info.workbook?.name || "unknown"}; size=${info.workbook?.size || 0}.`
    };
  });

  await add({
    id: "STATE-001",
    section: "Conversation Engine",
    name: "Conversation state read",
    expected: "Current conversation state can be read without mutation."
  }, async () => {
    const memory = await loadConversationMemory(context);
    return {
      actual: `State read succeeded; activePlan=${memory.activePlan?.intent || "none"}; lastResult=${memory.lastResult?.kind || "none"}; pendingClarification=${memory.pendingClarification ? "yes" : "no"}; pendingDialogue=${memory.pendingDialogue ? "yes" : "no"}; responseMode=${memory.responseMode || "none"}; socialIntent=${memory.socialContext?.lastIntent || "none"}.`
    };
  });

  await add({
    id: "SOCIAL-001",
    section: "Social / Personality",
    name: "Social intent and personality boundary",
    expected: "Clear social turns classify deterministically; business requests stay out of social mode; flirty mode is whitelist-only and frustration remains supportive."
  }, async () => {
    const insult = classifySocialIntent("fuck you Chuck");
    const joke = classifySocialIntent("tell me a joke");
    const frustration = classifySocialIntent("work is killing me today");
    assert(insult.intent === SOCIAL_INTENTS.PLAYFUL_INSULT, `Expected playful_insult, got ${insult.intent}.`);
    assert(joke.intent === SOCIAL_INTENTS.TELL_JOKE, `Expected tell_joke, got ${joke.intent}.`);
    assert(frustration.intent === SOCIAL_INTENTS.WORK_FRUSTRATION, `Expected work_frustration, got ${frustration.intent}.`);
    assert(!isHighConfidenceSocialTurn("How many QBOs do we have this month?"), "A QBO request was incorrectly classified as a high-confidence social turn.");

    const flirtyProfile = getUserProfile("U0BH6H9DLSY");
    const ordinaryProfile = getUserProfile("U0000000000");
    assert(flirtyProfile.flirtyAllowed === true, "Explicit flirty whitelist user is not enabled.");
    assert(ordinaryProfile.flirtyAllowed === false, "Unlisted user incorrectly has flirty access.");
    assert(selectPersonalityMode(SOCIAL_INTENTS.GREETING, flirtyProfile) === PERSONALITY_MODES.FLIRTY, "Whitelisted greeting did not select flirty mode.");
    assert(selectPersonalityMode(SOCIAL_INTENTS.WORK_FRUSTRATION, flirtyProfile) === PERSONALITY_MODES.SUPPORTIVE, "Frustration must override flirty mode with supportive mode.");

    return {
      actual: "Social intents passed; analytical QBO request excluded; U0BH6H9DLSY=flirty social mode; non-whitelisted=non-flirty; frustration=supportive."
    };
  });

  await add({
    id: "ACTOR-001",
    section: "Actor / Organization",
    name: "Requesting Slack actor context",
    expected: "If the requester is present in Mapping, Chuck resolves their canonical roles and relative scope without AI.",
    critical: false
  }, async () => {
    const actor = resolveActorContext(snapshot, context.actorId || context.userId || "");
    if (!actor.known) {
      return { status: "WARN", actual: `Requester ${maskId(context.actorId || context.userId)} is not present in the current organization mapping; role-relative “my” queries would ask for mapping.` };
    }
    return {
      actual: `Requester resolved as ${sanitize(actor.name || actor.memberId)}; roles=${actor.roles.join("+") || "none"}; ownedAccounts=${actor.ownedAccounts.length}; teamSDRs=${actor.teamSdrs.length}.`
    };
  });

  await add({
    id: "SOCIAL-002",
    section: "Social / Personality",
    name: "Social continuation requires immediate social context",
    expected: "'Again' can continue a joke only when social context is supplied for the immediately previous social turn; without it, the classifier must not resurrect an old joke."
  }, async () => {
    const stale = classifySocialIntent("Again.", null);
    const immediate = classifySocialIntent("Again.", { lastIntent: SOCIAL_INTENTS.TELL_JOKE });
    assert(stale.intent === SOCIAL_INTENTS.UNKNOWN, `Without immediate social context, Again became ${stale.intent}.`);
    assert(immediate.intent === SOCIAL_INTENTS.TELL_JOKE, `Immediate joke continuation became ${immediate.intent}.`);
    return { actual: `No immediate social context -> ${stale.intent}; immediate joke context -> ${immediate.intent}.` };
  });

  await add({
    id: "DRIVE-001",
    section: "Google Drive",
    name: "Line-card search",
    expected: "Equimin line-card search returns a confident file or close suggestions."
  }, async () => {
    const result = await searchGoogleDriveFiles("Equimin line card", context.env, { preferLineCards: true });
    assert(result.file || result.suggestions?.length, "No line-card result or suggestions were returned.");
    return {
      actual: result.file
        ? `Selected ${sanitize(result.file.name)} (${result.reason}).`
        : `No single selection; ${result.suggestions.length} suggestion(s) returned (${result.reason}).`
    };
  });

  const cases = buildCommandCases(snapshot, context);
  let simulatedMemory = {};

  for (const item of cases) {
    await add({
      id: item.id,
      section: item.section,
      name: item.name,
      command: item.command,
      logic: item.logic,
      expected: item.expected
    }, async () => {
      const planned = await runPlannedCommand(item.command, context, snapshot, simulatedMemory, config);
      if (item.assertPlan) item.assertPlan(planned.plan, planned.result, simulatedMemory);
      if (item.assertResult) item.assertResult(planned.result, planned.plan, simulatedMemory);

      if (item.memoryMode === "replace") {
        simulatedMemory = memoryFrom(planned.plan, planned.result);
      } else if (item.memoryMode === "pending") {
        simulatedMemory = pendingMemoryFrom(planned.plan, planned.result);
      } else if (item.memoryMode === "keep") {
        simulatedMemory = {
          ...simulatedMemory,
          activePlan: planned.plan,
          lastPlan: planned.plan,
          lastResult: planned.result.kind === "clarification" ? simulatedMemory.lastResult || null : planned.result,
          pendingClarification: planned.result.kind === "clarification"
            ? { ...planned.plan, pendingField: planned.result.pendingField || "" }
            : null,
          pending: planned.result.kind === "clarification"
            ? { ...planned.plan, pendingField: planned.result.pendingField || "" }
            : null
        };
      }

      return {
        actual: conciseActual(planned.plan, planned.result),
        details: verbosity >= LEVELS.detailed ? traceDetails(planned.plan, planned.result) : []
      };
    });
  }
}

async function runDetailedSuite({ add, context, snapshot, config }) {
  for (const definition of PHASE_1_CLOSURE_DIAGNOSTICS) {
    await add(definition, async () => runPhase1ClosureDiagnostic(definition.id, context));
  }
  for (const definition of P0_RESPONSE_DIAGNOSTICS) {
    await add(definition, async () => runP0ResponseDiagnostic(definition.id));
  }

  await add({
    id: "RID-002",
    section: "Response ID Lineage",
    name: "Drill-down Response ID resolvability",
    expected: "Every eligible QBO recordId resolves exactly once by Response ID."
  }, async () => {
    const map = new Map((snapshot.allRecords || []).map(row => [String(row.responseId), row]));
    const qboIds = (snapshot.qbos || []).map(row => String(row.id));
    const unresolved = qboIds.filter(id => !map.has(id));
    assert(unresolved.length === 0, `Unresolved QBO Response IDs: ${unresolved.slice(0, 10).join(", ")}.`);
    return {
      actual: `${qboIds.length} eligible QBO Response IDs resolve to exactly one source record.`,
      details: qboIds.slice(0, 25).map(id => `${id} -> ${map.get(id)?.sourceRef || "missing"}`)
    };
  });

  const understandAccountA = canonicalAccount(snapshot, "Equimin") || snapshot.accounts?.[0] || "";
  const understandAccountB = canonicalAccount(snapshot, "Phillips Precision") || snapshot.accounts?.find(value => value !== understandAccountA) || understandAccountA;
  const understandPersonA = canonicalPerson(snapshot, "Sunil") || canonicalPerson(snapshot, "Somnath") || "";
  const understandPersonB = canonicalPerson(snapshot, "Somnath") || (snapshot.people || []).map(item => item.sdrName).find(value => value && value !== understandPersonA) || understandPersonA;

  await add({
    id: "CONV-201",
    section: "Conversation Understanding",
    name: "Self-contained WHY vs previous-result WHY",
    expected: "A complete WHY starts fresh QBO analysis; bare 'Why?' explains LAST_RESULT instead of inheriting stale entity scope."
  }, async () => {
    assert(understandAccountA, "No account is available for conversation-understanding diagnostic.");
    const old = await runPlannedCommand(`How is ${understandAccountA} doing in July 2026?`, context, snapshot, {}, config);
    const memory = memoryFrom(old.plan, old.result);
    const fresh = await runPlannedCommand("Why did QBOs fall in August 2026?", context, snapshot, memory, config);
    assert(fresh.plan.intent === "qbo_compare", `Expected qbo_compare, got ${fresh.plan.intent}.`);
    assert(!(fresh.plan.accounts || []).length, `Fresh WHY inherited stale account(s): ${(fresh.plan.accounts || []).join(", ")}.`);
    assert(fresh.plan.questionFunction === "cause", `Expected cause questionFunction, got ${fresh.plan.questionFunction}.`);
    const explain = await runPlannedCommand("Why?", context, snapshot, memory, config);
    assert(explain.plan.intent === "explain_last", `Expected explain_last for bare Why?, got ${explain.plan.intent}.`);
    return {
      actual: `Fresh WHY -> ${fresh.plan.intent} with no stale account; bare Why? -> ${explain.plan.intent}.`,
      details: [safeJson(compactPlan(fresh.plan)), safeJson(compactPlan(explain.plan))]
    };
  });

  await add({
    id: "CONV-202",
    section: "Conversation Understanding",
    name: "Natural corrections preserve untouched scope",
    expected: "Period/person/metric/status/QBO-type/rating corrections edit only the intended portion of ACTIVE_PLAN."
  }, async () => {
    assert(understandAccountA, "No account is available for correction diagnostic.");
    const initial = await runPlannedCommand(`How many QBOs did ${understandAccountA} achieve in August 2026?`, context, snapshot, {}, config);
    const month = await runPlannedCommand("No, I meant September 2026.", context, snapshot, memoryFrom(initial.plan, initial.result), config);
    assert(month.plan.period?.startDate === "2026-09-01", `Expected September, got ${month.plan.period?.startDate}.`);
    assert(equalSets(month.plan.accounts || [], [understandAccountA]), `Correction lost account ${understandAccountA}.`);
    assert(month.plan.actorScope?.kind === "none", `Correction incorrectly activated actor scope ${month.plan.actorScope?.kind || "unknown"}.`);
    assert(month.plan.clarification == null, `Correction incorrectly created clarification: ${month.plan.clarification?.message || month.plan.clarification}.`);

    const meetings = await runPlannedCommand("Not QBOs, meetings.", context, snapshot, memoryFrom(initial.plan, initial.result), config);
    assert(meetings.plan.intent === "meeting_search", `Expected meeting_search after metric correction, got ${meetings.plan.intent}.`);
    assert(equalSets(meetings.plan.accounts || [], [understandAccountA]), "Metric correction lost account scope.");
    assert(meetings.plan.period?.startDate === "2026-08-01", "Metric correction lost August period.");

    const show = await runPlannedCommand("Only Show meetings.", context, snapshot, memoryFrom(meetings.plan, meetings.result), config);
    assert(show.plan.intent === "meeting_search" && equalSets(show.plan.statuses || [], ["Show"]), "Show-only correction failed.");
    assert(equalSets(show.plan.accounts || [], [understandAccountA]), "Show correction lost account scope.");

    const noShow = await runPlannedCommand("Not Show, No Show.", context, snapshot, memoryFrom(show.plan, show.result), config);
    assert(equalSets(noShow.plan.statuses || [], ["No Show"]), "No Show replacement correction failed.");
    assert(equalSets(noShow.plan.accounts || [], [understandAccountA]), "No Show correction lost account scope.");

    const typesInitial = await runPlannedCommand(`Show NDA and RFQ QBOs for ${understandAccountA} in August 2026.`, context, snapshot, {}, config);
    const types = await runPlannedCommand("Not NDA, RFQ.", context, snapshot, memoryFrom(typesInitial.plan, typesInitial.result), config);
    assert(equalSets(types.plan.qboTypes || [], ["RFQ"]), `Expected RFQ only; got ${(types.plan.qboTypes || []).join(", ")}.`);
    assert(equalSets(types.plan.accounts || [], [understandAccountA]), "QBO-type correction lost account scope.");
    assert((types.plan.callSignalKeys || []).length === 0, `QBO type correction leaked Call Summary signals: ${(types.plan.callSignalKeys || []).join(", ")}.`);

    let personDetail = "Person/rating replacement skipped: fewer than two canonical SDRs available.";
    if (understandPersonA && understandPersonB && understandPersonA !== understandPersonB) {
      const personInitial = await runPlannedCommand(`How many QBOs did ${understandPersonA} achieve in August 2026?`, context, snapshot, {}, config);
      const person = await runPlannedCommand(`Not ${understandPersonA}, ${understandPersonB}.`, context, snapshot, memoryFrom(personInitial.plan, personInitial.result), config);
      assert(equalSets(person.plan.people || [], [understandPersonB]), `Expected only ${understandPersonB}; got ${(person.plan.people || []).join(", ")}.`);

      const ratingInitial = await runPlannedCommand(`Show ${understandPersonA}'s TL Rating in August 2026.`, context, snapshot, {}, config);
      const rating = await runPlannedCommand("Not TL, SDR.", context, snapshot, memoryFrom(ratingInitial.plan, ratingInitial.result), config);
      assert(rating.plan.intent === "rating_insight" && rating.plan.ratingType === "sdr", `Expected SDR rating; got ${rating.plan.intent}/${rating.plan.ratingType}.`);
      assert(equalSets(rating.plan.people || [], [understandPersonA]), "Rating correction lost person scope.");
      assert(rating.plan.period?.startDate === "2026-08-01", "Rating correction lost period.");
      personDetail = `${understandPersonA} -> ${understandPersonB}; TL -> SDR retained ${understandPersonA}`;
    }
    return {
      actual: `Period/metric/status/type corrections retained ${understandAccountA}; ${personDetail}.`,
      details: [safeJson(compactPlan(month.plan)), safeJson(compactPlan(meetings.plan)), safeJson(compactPlan(noShow.plan)), safeJson(compactPlan(types.plan))]
    };
  });

  await add({
    id: "CONV-203",
    section: "Conversation Understanding",
    name: "WHO / WHEN deterministic business semantics",
    expected: "Ownership uses Mapping/Organization Graph; last RFQ uses Booked Date over all available history when no period is stated."
  }, async () => {
    assert(understandAccountA, "No account is available for WHO/WHEN diagnostic.");
    const who = await runPlannedCommand(`Who owns ${understandAccountA}?`, context, snapshot, {}, config);
    assert(who.plan.intent === "organization_lookup", `Expected organization_lookup, got ${who.plan.intent}.`);
    assert(who.result.kind === "organization-lookup", `Expected organization-lookup result, got ${who.result.kind}.`);

    const when = await runPlannedCommand(`When did ${understandAccountA} last get an RFQ?`, context, snapshot, {}, config);
    assert(when.plan.intent === "temporal_lookup", `Expected temporal_lookup, got ${when.plan.intent}.`);
    assert(when.plan.period?.kind === "all-history", `Bare last RFQ should use all history, got ${when.plan.period?.kind}.`);
    assert(when.plan.temporal?.event === "rfq" && when.plan.temporal?.direction === "last", "Last RFQ temporal spec is wrong.");
    return {
      actual: `WHO -> ${who.result.summary}; WHEN -> ${when.result.summary}`,
      details: [safeJson(compactPlan(who.plan)), safeJson(compactPlan(when.plan))]
    };
  });

  await add({
    id: "CONV-204",
    section: "Conversation Understanding",
    name: "Ordinal result reference",
    expected: "'the second one' resolves from the deterministic ordered reference frame and changes only the selected entity."
  }, async () => {
    assert(understandAccountA && understandAccountB, "Not enough accounts for ordinal diagnostic.");
    const active = await runPlannedCommand("Rank accounts by QBOs in August 2026.", context, snapshot, {}, config);
    const frame = {
      items: [
        { type: "account", value: understandAccountA, label: understandAccountA, position: 1 },
        { type: "account", value: understandAccountB, label: understandAccountB, position: 2 }
      ],
      accounts: [understandAccountA, understandAccountB],
      people: [],
      responseIds: []
    };
    const memory = {
      ...memoryFrom(active.plan, active.result),
      referenceFrame: frame,
      lastResult: { ...active.result, referenceFrame: frame }
    };
    const second = await runPlannedCommand("Why is the second one doing well?", context, snapshot, memory, config);
    assert(second.plan.intent === "account_insight", `Expected account_insight, got ${second.plan.intent}.`);
    assert(equalSets(second.plan.accounts || [], [understandAccountB]), `Expected second account ${understandAccountB}; got ${(second.plan.accounts || []).join(", ")}.`);
    return {
      actual: `Second visible account resolved to ${understandAccountB}.`,
      details: [safeJson(compactPlan(second.plan))]
    };
  });

  await add({
    id: "CONV-205",
    section: "Conversation Understanding",
    name: "Side question and topic return semantics",
    expected: "A side question is marked pushTopic; an explicit 'Anyway' restores and pops the previous topic."
  }, async () => {
    assert(understandAccountA && understandAccountB, "Not enough accounts for topic-stack diagnostic.");
    const main = await runPlannedCommand(`How is ${understandAccountA} doing in August 2026?`, context, snapshot, {}, config);
    const mainMemory = memoryFrom(main.plan, main.result);
    const side = await runPlannedCommand(`Wait, what meetings does ${understandAccountB} have in September 2026?`, context, snapshot, mainMemory, config);
    assert(side.plan.conversationMeta?.operation === "side_query" && side.plan.conversationMeta?.pushTopic === true, "Side question did not request a topic push.");
    const returnMemory = {
      ...memoryFrom(side.plan, side.result),
      topicStack: [main.plan]
    };
    const back = await runPlannedCommand("Anyway, where were we?", context, snapshot, returnMemory, config);
    assert(back.plan.conversationMeta?.operation === "return_topic" && back.plan.conversationMeta?.popTopic === true, "Topic return did not request a pop.");
    assert(equalSets(back.plan.accounts || [], [understandAccountA]), `Expected restored account ${understandAccountA}; got ${(back.plan.accounts || []).join(", ")}.`);
    return {
      actual: `Side topic=${understandAccountB}; restored topic=${understandAccountA}.`,
      details: [safeJson(compactPlan(side.plan)), safeJson(compactPlan(back.plan))]
    };
  });

  await add({
    id: "CONV-206",
    section: "Conversation Understanding",
    name: "Business methodology follow-up stays analytical",
    expected: "A follow-up asking for filters/date basis becomes explain_last and never falls to social conversation."
  }, async () => {
    assert(understandAccountA, "No account is available for methodology diagnostic.");
    const base = await runPlannedCommand(`Compare ${understandAccountA}'s Meeting, NDA and RFQ QBOs in August 2026 with July 2026.`, context, snapshot, {}, config);
    assert((base.plan.callSignalKeys || []).length === 0, `QBO comparison leaked call signals: ${(base.plan.callSignalKeys || []).join(", ")}.`);
    const follow = await runPlannedCommand("Tell me exactly what filters and date basis you used.", context, snapshot, memoryFrom(base.plan, base.result), config);
    assert(follow.plan.intent === "explain_last", `Expected explain_last, got ${follow.plan.intent}.`);
    assert(follow.plan.questionFunction === "methodology", `Expected methodology questionFunction, got ${follow.plan.questionFunction}.`);
    assert(follow.result.kind === "explain-last", `Expected explain-last result, got ${follow.result.kind}.`);
    assert((follow.result.facts || []).some(value => /Booked Date/.test(value)), "Methodology answer did not expose Booked Date basis.");
    assert((follow.result.facts || []).some(value => String(value).toLowerCase().includes(String(understandAccountA).toLowerCase())), "Methodology answer did not expose retained account filter.");
    return {
      actual: `QBO comparison signals=none; follow-up -> ${follow.plan.intent}; date basis exposed.`,
      details: [safeJson(compactPlan(base.plan)), safeJson(compactPlan(follow.plan)), safeJson(follow.result.facts)]
    };
  });

  await add({
    id: "RESP-231",
    section: "Response Intelligence",
    name: "LAST_RESPONSE transformation without business recalculation",
    expected: "A short response request transforms the retained answer; LAST_RESULT remains the deterministic business object."
  }, async () => {
    const memory = {
      lastResponse: "*Example*\n• QBOs: 9\n• Meetings: 12\n• Risk: pending meetings remain",
      responseBase: "*Example*\n• QBOs: 9\n• Meetings: 12\n• Risk: pending meetings remain",
      lastResult: { kind: "account-insight", summary: "9 QBOs" }
    };
    const request = detectResponseTransformation("just numbers", memory);
    assert(request?.mode === "numbers_only", `Expected numbers_only, got ${request?.mode || "none"}.`);
    const transformed = await transformLastResponse({ request, memory, env: {} });
    assert(/QBOs: 9/.test(transformed) && /Meetings: 12/.test(transformed), "Numeric transform lost supported figures.");
    assert(!/Risk: pending/.test(transformed), "Numbers-only transform retained non-numeric narrative unexpectedly.");
    return {
      actual: `Mode=${request.mode}; result=${sanitize(transformed)}`,
      details: ["No QFR tool or arithmetic was invoked for this response-only transformation."]
    };
  });

  await add({
    id: "RESP-232",
    section: "Response Intelligence",
    name: "Management version respects requested line count",
    expected: "'management version in 2 lines' selects management mode, returns useful grounded content, and does not degrade to title + section header."
  }, async () => {
    const source = [
      `**${understandAccountA || "Example"} — account intelligence (August 2026)**`,
      "**Facts**",
      "• QBOs achieved: 9 (Meeting 6 · RFQ 2 · NDA 1)",
      "• Meetings happening: 6",
      "• High-signal call summaries: 2",
      "**Recommended action**",
      "• Prioritize follow-up on the highest-signal call summaries."
    ].join("\n");
    const memory = { lastResponse: source, responseBase: source, lastResult: { kind: "account-insight", summary: "grounded" } };
    const request = detectResponseTransformation("Give me the management version in 2 lines.", memory);
    assert(request?.mode === "management" && request?.limit === 2, `Expected management/2, got ${safeJson(request)}.`);
    const transformed = await transformLastResponse({ request, memory, env: {} });
    const outputLines = transformed.split(/\r?\n/).filter(Boolean);
    assert(outputLines.length <= 2, `Expected <=2 lines, got ${outputLines.length}.`);
    assert(outputLines.some(line => /QBO|meeting|signal/i.test(line)), `Management output lacked useful business content: ${sanitize(transformed)}.`);
    assert(!(/account intelligence/i.test(outputLines[0] || "") && /facts/i.test(outputLines[1] || "")), "Management output collapsed to title + Facts header.");
    return { actual: sanitize(transformed), details: [`Mode=${request.mode}; limit=${request.limit}`] };
  });

  await add({
    id: "DLG-231",
    section: "Dialogue Manager",
    name: "Subjective best/worst requires a metric",
    expected: "'Best SDR' without a metric asks for QBO volume, TL Rating, SDR Rating, Show Rate, or High-signal meetings instead of inventing an overall score."
  }, async () => {
    const clarification = detectSubjectiveRankingClarification("Who is the best SDR this month?");
    assert(clarification?.field === "rankingMetric", `Expected rankingMetric clarification, got ${clarification?.field || "none"}.`);
    const explicit = detectSubjectiveRankingClarification("Who has the highest TL Rating this month?");
    assert(!explicit, "An explicit TL Rating ranking should not ask the subjective-ranking clarification.");
    return {
      actual: clarification.message
    };
  });

  await add({
    id: "DLG-232",
    section: "Dialogue Manager",
    name: "Optional next-step yes/no preserves analytical scope",
    expected: "A QBO result may offer one comparison; 'yes' applies the stored plan patch while retaining the current account/person scope."
  }, async () => {
    const account = understandAccountA || snapshot.accounts?.[0] || "";
    const plan = {
      intent: "qbo_summary",
      accounts: account ? [account] : [],
      people: [],
      period: { kind: "month", label: "August 2026", startDate: "2026-08-01", endDate: "2026-08-31" },
      displayTimeZone: config.timezone
    };
    const dialogue = buildNextDialogue({ kind: "qbo-summary", recordIds: ["1"] }, plan, config);
    assert(dialogue?.action?.type === "plan_patch", "QBO next step did not create a plan-patch dialogue.");
    const yes = resolveDialogueAnswer("yes", dialogue, plan);
    assert(yes?.accepted && yes.actionType === "plan_patch", "Yes did not accept the plan-patch dialogue.");
    assert(yes.partial.intent === "qbo_compare", `Expected qbo_compare, got ${yes.partial.intent}.`);
    if (account) assert(equalSets(yes.partial.accounts || [], [account]), "Dialogue follow-up lost the current account scope.");
    const no = resolveDialogueAnswer("not now", dialogue, plan);
    assert(no?.dismiss === true, "No/not now did not dismiss the optional dialogue.");
    return {
      actual: `Prompt=${dialogue.question}; yes->${yes.partial.intent}; no->dismissed.`
    };
  });

  await add({
    id: "DLG-233",
    section: "Dialogue Manager",
    name: "Universal result can offer management-summary transformation",
    expected: "A sufficiently long grouped result offers a response transformation, not a fresh QFR calculation."
  }, async () => {
    const dialogue = buildNextDialogue(
      { kind: "universal-analysis", rows: [{}, {}, {}, {}], recordIds: [] },
      { intent: "universal_analysis" },
      config
    );
    assert(dialogue?.action?.type === "response_transform", `Expected response_transform, got ${dialogue?.action?.type || "none"}.`);
    assert(dialogue.action.request?.mode === "management", `Expected management transform, got ${dialogue.action.request?.mode || "none"}.`);
    return { actual: `${dialogue.question} -> ${dialogue.action.request.mode}` };
  });

  await add({
    id: "AI-001",
    section: "Workers AI",
    name: "Workers AI binding ping",
    expected: "Configured Workers AI model returns a response.",
    critical: false
  }, async () => {
    if (!config.aiEnabled) {
      return { status: "WARN", actual: "CHUCK_AI_ENABLED is false; AI semantic fallback is intentionally disabled." };
    }
    assert(context.env.AI, "Workers AI binding is unavailable.");
    const response = await runAuditedAI(context.env,config.aiModel, {
      messages: [
        { role: "system", content: "This is a diagnostic. Reply with only OK." },
        { role: "user", content: "health" }
      ],
      temperature: 0,
      max_tokens: 8
    }, 'diagnostics');
    assert(response, "Workers AI returned an empty response object.");
    return {
      actual: `Workers AI responded using ${config.aiModel}.`,
      details: [`Response shape keys: ${Object.keys(response || {}).slice(0, 12).join(", ") || "none"}`]
    };
  });

  await add({
    id: "DATA-001",
    section: "Data Quality",
    name: "Truth Layer data-quality audit executes",
    expected: "Audit engine executes using Response ID lineage and deterministic status/capacity rules; business-data findings are reported separately from software health."
  }, async () => {
    const plan = {
      intent: "data_quality",
      period: { kind: "month", label: "current", startDate: "0000-01-01", endDate: "9999-12-31" },
      accounts: [], people: [], statuses: [], qboTypes: [], callSignalKeys: [],
      dateBasis: "achievement", displayTimeZone: config.timezone, timeWindow: {}
    };
    const result = executeBusinessPlan(snapshot, plan, config, context.env, {});
    assert(result.kind === "data-quality", `Unexpected audit result ${result.kind}.`);
    const errors = result.metadata?.errors?.length || 0;
    const warnings = result.metadata?.warnings?.length || 0;
    const issues = result.metadata?.issues || [];
    return {
      status: "PASS",
      actual: `Audit engine executed successfully. Business data contains ${errors} error(s) and ${warnings} warning(s); these are data findings, not Chuck software failures.`,
      businessDataQuality: {
        errors,
        warnings,
        issues
      },
      details: issues.slice(0, 20).map(issue => {
        const ids = (issue.recordIds || [issue.recordId]).filter(Boolean);
        const suffix = ids.length && !/Response IDs?/i.test(String(issue.message || ""))
          ? ` [Response IDs: ${ids.join(", ")}]`
          : "";
        return `${issue.severity.toUpperCase()} ${issue.type}: ${sanitize(issue.message)}${suffix}`;
      })
    };
  });
}

function buildCommandCases(snapshot, context = {}) {
  const somnath = canonicalPerson(snapshot, "Somnath") || canonicalPerson(snapshot, "Sunil") || "";
  const sunil = canonicalPerson(snapshot, "Sunil") || somnath;
  const phillips = canonicalAccount(snapshot, "Phillips Precision") || snapshot.accounts?.[0] || "";
  const equimin = canonicalAccount(snapshot, "Equimin") || snapshot.accounts?.[1] || phillips;

  const cases = [
    {
      id: "CMD-001",
      section: "QBO Analytics",
      name: "Natural QBO breakdown",
      command: `How many QBOs did ${somnath || "Somnath"} bring in during August 2026? Break it down for me.`,
      logic: "QBO achievement = Meeting + NDA + RFQ; period uses Booked Date.",
      expected: "qbo_summary; dateBasis=achievement; person resolved; type totals add to total.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "qbo_summary", `Expected qbo_summary, got ${plan.intent}.`);
        assert(plan.dateBasis === "achievement", `Expected achievement date basis, got ${plan.dateBasis}.`);
        if (somnath) assert(equalSets(plan.people, [somnath]), `Expected only ${somnath}; got ${plan.people.join(", ") || "none"}.`);
      },
      assertResult(result) {
        assert(result.kind === "qbo-summary", `Expected qbo-summary, got ${result.kind}.`);
        const m = Number(result.metadata?.meeting || 0), n = Number(result.metadata?.nda || 0), r = Number(result.metadata?.rfq || 0), total = Number(result.metadata?.total || result.recordIds?.length || 0);
        assert(m + n + r === total, `Type total ${m+n+r} does not equal ${total}.`);
      }
    },
    {
      id: "CMD-002",
      section: "Meeting Analytics",
      name: "Natural meeting schedule",
      command: `What meetings does ${sunil || "Sunil"} have lined up in September 2026? Show me the companies and current status.`,
      logic: "Aligned/scheduled meetings use Actual Date.",
      expected: "meeting_search; dateBasis=execution; person resolved.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "meeting_search", `Expected meeting_search, got ${plan.intent}.`);
        assert(plan.dateBasis === "execution", `Expected execution date basis, got ${plan.dateBasis}.`);
        if (sunil) assert(equalSets(plan.people, [sunil]), `Expected only ${sunil}; got ${plan.people.join(", ") || "none"}.`);
      },
      assertResult(result) {
        assert(result.kind === "meeting-search", `Expected meeting-search, got ${result.kind}.`);
      }
    },
    {
      id: "CMD-003A",
      section: "Ratings",
      name: "Rating clarification created",
      command: `How were ${sunil || "Sunil"}'s call ratings in August 2026?`,
      logic: "Rating period uses Booked Date; Approved=Yes Meeting QBOs only. Missing rating type should request SDR/TL/both.",
      expected: "rating_insight with pending ratingType clarification.",
      memoryMode: "pending",
      assertPlan(plan) {
        assert(plan.intent === "rating_insight", `Expected rating_insight, got ${plan.intent}.`);
        if (sunil) assert(equalSets(plan.people, [sunil]), `Expected only ${sunil}; got ${plan.people.join(", ") || "none"}.`);
        assert(plan.ratingType === "unknown" || !plan.ratingType, `Expected unresolved rating type, got ${plan.ratingType}.`);
      },
      assertResult(result) {
        assert(result.kind === "clarification", `Expected clarification, got ${result.kind}.`);
        assert(result.pendingField === "ratingType", `Expected ratingType pending field, got ${result.pendingField}.`);
      }
    },
    {
      id: "CMD-003B",
      section: "Ratings",
      name: "Short clarification reply merges into pending plan",
      command: "Both",
      logic: "The reply fills ratingType only; person, period and rating intent are retained from PENDING_CLARIFICATION.",
      expected: `rating_insight; ratingType=both; August 2026; ${sunil || "same SDR"}.`,
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "rating_insight", `Expected rating_insight, got ${plan.intent}.`);
        assert(plan.ratingType === "both", `Expected both, got ${plan.ratingType}.`);
        if (sunil) assert(equalSets(plan.people, [sunil]), `Expected only retained person ${sunil}; got ${plan.people.join(", ") || "none"}.`);
        assert(plan.period?.startDate === "2026-08-01" && plan.period?.endDate === "2026-08-31", `Expected August 2026, got ${plan.period?.startDate}..${plan.period?.endDate}.`);
      },
      assertResult(result) {
        assert(result.kind === "rating-insight", `Expected rating-insight, got ${result.kind}.`);
      }
    },
    {
      id: "CMD-004",
      section: "Account Intelligence",
      name: "Broad account question",
      command: `Chuck, what's been going on with ${phillips} in August 2026?`,
      logic: "Broad account language means overall account intelligence; no QBO/meeting clarification.",
      expected: `account_insight; account=${phillips}; August 2026; no clarification.`,
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "account_insight", `Expected account_insight, got ${plan.intent}.`);
        assert(!plan.clarification, "Broad account request unexpectedly asks for clarification.");
        assert(plan.accounts.includes(phillips), `Expected account ${phillips}.`);
      },
      assertResult(result) {
        assert(result.kind === "account-insight", `Expected account-insight, got ${result.kind}.`);
      }
    },
    {
      id: "CMD-005",
      section: "Conversation Engine",
      name: "Account pivot",
      command: `What about ${equimin}?`,
      logic: "Transform ACTIVE_PLAN account only; retain account_intelligence and August.",
      expected: `account=${equimin}; intent and August retained.`,
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "account_insight", `Expected retained account_insight, got ${plan.intent}.`);
        assert(plan.accounts.includes(equimin), `Expected account ${equimin}.`);
        assert(plan.period?.startDate === "2026-08-01", `Expected retained August period, got ${plan.period?.startDate}.`);
      }
    },
    {
      id: "CMD-006",
      section: "Conversation Engine",
      name: "Pronoun period pivot",
      command: "And how were they doing in July?",
      logic: "Pronoun refers to ACTIVE_PLAN account; change period only.",
      expected: `account=${equimin}; July; account_intelligence retained.`,
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "account_insight", `Expected account_insight, got ${plan.intent}.`);
        assert(plan.accounts.includes(equimin), `Expected retained account ${equimin}.`);
        assert(plan.period?.startDate.endsWith("-07-01"), `Expected July, got ${plan.period?.startDate}.`);
      }
    },
    {
      id: "CMD-007A",
      section: "Drill-down",
      name: "Create QBO result for drill-down",
      command: `How many QBOs did ${equimin} achieve in August 2026?`,
      logic: "Build deterministic QBO result and retain exact Response IDs in LAST_RESULT.recordIds.",
      expected: `qbo_summary for ${equimin}, August 2026.`,
      memoryMode: "replace",
      assertResult(result) {
        assert(result.kind === "qbo-summary", `Expected qbo-summary, got ${result.kind}.`);
        assert(result.recordIds.every(Boolean), "QBO result contains blank record IDs.");
      }
    },
    {
      id: "CMD-007B",
      section: "Drill-down",
      name: "Exact records behind previous number",
      command: "Which exact records made up that number?",
      logic: "Do NOT rebuild the query. Read unique LAST_RESULT.recordIds and resolve them by Response ID.",
      expected: "drilldown_last; returned Response IDs equal previous result's unique recordIds.",
      memoryMode: "keep",
      assertPlan(plan) {
        assert(plan.intent === "drilldown_last", `Expected drilldown_last, got ${plan.intent}.`);
      },
      assertResult(result, plan, memory) {
        const expected = [...new Set((memory.lastResult?.recordIds || []).filter(Boolean))];
        assert(result.kind === "record-drilldown", `Expected record-drilldown, got ${result.kind}.`);
        assert(equalArrays(result.recordIds, expected), `Expected Response IDs ${expected.join(",")}; got ${result.recordIds.join(",")}.`);
        assert(result.rows.every(row => /Response ID/i.test(row.sourceRef || "")), "Drill-down output contains row-number source references.");
      }
    },
    {
      id: "CMD-008",
      section: "Meeting Status",
      name: "Final Show with historical reschedule annotation",
      command: "Show me the meetings in August 2026 that finally ended as Show, and tell me which of them had been rescheduled earlier.",
      logic: "Filter current/final outcome with Verdict=Show; Event=Rescheduled is annotation only.",
      expected: "meeting_search; statuses=[Show]; annotateRescheduleHistory=true.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "meeting_search", `Expected meeting_search, got ${plan.intent}.`);
        assert(plan.statuses.includes("Show"), `Expected Show filter, got ${plan.statuses.join(",")}.`);
        assert(!plan.statuses.includes("Rescheduled"), "Historical Rescheduled was incorrectly added as a required status filter.");
        assert(plan.annotateRescheduleHistory === true, "Expected reschedule-history annotation.");
      },
      assertResult(result) {
        assert(result.kind === "meeting-search", `Expected meeting-search, got ${result.kind}.`);
        assert((result.metadata?.meetings || []).every(row => row.currentStatus === "Show"), "A non-Show meeting passed the final outcome filter.");
      }
    },
    {
      id: "CMD-009",
      section: "Signal Intelligence",
      name: "Signal-based meeting search",
      command: "Which September 2026 meetings look commercially interesting because they mention pricing, quotations, drawings, specifications or volume? Rank them by signal strength and show me the evidence.",
      logic: "Meeting scope uses Actual Date; evidence comes from Call Summary; requested signals are OR; rank High/Medium/Low.",
      expected: "meeting_signal_search with requested signal keys and Call Summary evidence.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "meeting_signal_search", `Expected meeting_signal_search, got ${plan.intent}.`);
        assert(plan.dateBasis === "execution", `Expected execution date basis, got ${plan.dateBasis}.`);
        assert((plan.callSignalKeys || []).length > 0, "No requested Call Summary signal keys were parsed.");
      },
      assertResult(result) {
        assert(result.kind === "meeting-signal-search", `Expected meeting-signal-search, got ${result.kind}.`);
      }
    },
    {
      id: "CMD-010",
      section: "Signal Intelligence",
      name: "Signal subset follow-up",
      command: "Now show me the ones that look positive but also say they're not looking for suppliers, not onboarding, have no current requirement, or aren't changing suppliers.",
      logic: "Operate on previous signal-meeting Response IDs and add positive+negative signal requirement.",
      expected: "meeting_signal_search restricted to LAST_RESULT with requirePositiveAndNegative=true.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "meeting_signal_search", `Expected meeting_signal_search, got ${plan.intent}.`);
        assert(plan.restrictToLastResult === true, "Expected restriction to previous result.");
        assert(plan.requirePositiveAndNegative === true, "Expected positive+negative signal requirement.");
      },
      assertResult(result, plan, memory) {
        const prior = new Set(memory.lastResult?.recordIds || []);
        assert((result.recordIds || []).every(id => prior.has(id)), "Signal follow-up returned a Response ID outside the previous result set.");
      }
    },
    {
      id: "CMD-011",
      section: "Comparisons",
      name: "Explicit date-range comparison",
      command: `Compare ${equimin} September 1-2 2026 with August 1-2 2026 for QBO achievement. Tell me the exact date ranges, Meeting/NDA/RFQ totals, and QBO pace for each period.`,
      logic: "Explicit comparison ranges must be preserved exactly; do not substitute a previous comparable period.",
      expected: "2026-09-01..02 vs 2026-08-01..02.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "qbo_compare", `Expected qbo_compare, got ${plan.intent}.`);
        assert(plan.period?.startDate === "2026-09-01" && plan.period?.endDate === "2026-09-02", `Wrong selected range ${plan.period?.startDate}..${plan.period?.endDate}.`);
        assert(plan.comparisonPeriod?.startDate === "2026-08-01" && plan.comparisonPeriod?.endDate === "2026-08-02", `Wrong comparison range ${plan.comparisonPeriod?.startDate}..${plan.comparisonPeriod?.endDate}.`);
      }
    },
    {
      id: "CMD-012",
      section: "Availability",
      name: "Mixed-timezone slot search",
      command: "Give me all available slots after 10 AM ET but before 1 PM CT on September 15 2026.",
      logic: "30-minute deterministic slots; max 3 meetings per slot; mixed-zone boundaries converted before capacity check.",
      expected: "slot_search for Sep 15 with deterministic availability.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "slot_search", `Expected slot_search, got ${plan.intent}.`);
      },
      assertResult(result) {
        assert(result.kind === "slot-search", `Expected slot-search, got ${result.kind}.`);
      }
    }
  ];

  cases.push(
    {
      id: "UQ-001",
      section: "Universal Analysis",
      name: "SDR TL-rating threshold",
      command: "Show me all SDRs with average TL Rating at least 3 in August 2026.",
      logic: "Group by SDR; ratings use Booked Date + Approved=Yes Meeting QBOs; apply average TL Rating >= 3.",
      expected: "universal_analysis; groupBy=sdr; avg_tl_rating >= 3; requester is not inferred from 'show me'.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "universal_analysis", `Expected universal_analysis, got ${plan.intent}.`);
        assert(plan.analysis?.groupBy === "sdr", `Expected SDR grouping, got ${plan.analysis?.groupBy}.`);
        assert(plan.analysis?.metrics?.includes("avg_tl_rating"), "Expected avg_tl_rating metric.");
        assert(plan.analysis?.threshold?.operator === ">=" && plan.analysis?.threshold?.value === 3, "Expected TL rating >= 3 threshold.");
        assert(!(plan.people || []).length, "Request grammar 'show me' incorrectly became actor/person scope.");
      },
      assertResult(result) {
        assert(result.kind === "universal-analysis", `Expected universal-analysis, got ${result.kind}.`);
        assert(result.rows.length === result.metadata?.totalMatchedGroups, `ALL SDRs matched ${result.metadata?.totalMatchedGroups} but only ${result.rows.length} were returned.`);
      }
    },
    {
      id: "UQ-002",
      section: "Universal Analysis",
      name: "Account-wise TL rating",
      command: "Which accounts have an average TL Rating below 3 in August 2026?",
      logic: "Same rating rule, but group by Account and filter average below 3.",
      expected: "universal_analysis; groupBy=account; avg_tl_rating < 3.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "universal_analysis", `Expected universal_analysis, got ${plan.intent}.`);
        assert(plan.analysis?.groupBy === "account", `Expected Account grouping, got ${plan.analysis?.groupBy}.`);
        assert(plan.analysis?.threshold?.operator === "<" && plan.analysis?.threshold?.value === 3, "Expected TL rating < 3 threshold.");
      },
      assertResult(result) {
        assert(result.kind === "universal-analysis", `Expected universal-analysis, got ${result.kind}.`);
      }
    },
    {
      id: "UQ-006",
      section: "Universal Analysis",
      name: "Compound TL-rating threshold + sample size",
      command: "Which accounts had an average TL Rating below 3 and at least 5 rated calls in August 2026?",
      logic: "Bind below 3 to Avg TL Rating and at least 5 to the rated-call sample; never let the second operator overwrite the first.",
      expected: "groupBy=account; avg_tl_rating < 3; minimumSampleSize=5; August retained.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "universal_analysis", `Expected universal_analysis, got ${plan.intent}.`);
        assert(plan.analysis?.groupBy === "account", `Expected Account grouping, got ${plan.analysis?.groupBy}.`);
        assert(plan.analysis?.threshold?.operator === "<" && plan.analysis?.threshold?.value === 3, `Expected TL < 3, got ${safeJson(plan.analysis?.threshold)}.`);
        assert(plan.analysis?.minimumSampleSize === 5, `Expected n>=5, got n=${plan.analysis?.minimumSampleSize || 0}.`);
        assert(plan.period?.startDate === "2026-08-01" && plan.period?.endDate === "2026-08-31", `Expected August, got ${plan.period?.startDate}..${plan.period?.endDate}.`);
      },
      assertResult(result) {
        assert(result.kind === "universal-analysis", `Expected universal-analysis, got ${result.kind}.`);
      }
    },
    {
      id: "UQ-007",
      section: "Universal Analysis",
      name: "ALL SDRs + ascending order",
      command: "Show me all SDRs and their average TL Rating for August 2026, lowest to highest.",
      logic: "ALL removes default top-10; lowest-to-highest means ascending Avg TL Rating.",
      expected: "limit>=matched groups when <=50; sortDirection=asc; no silent truncation.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.analysis?.limit === 50, `Expected complete-list limit 50, got ${plan.analysis?.limit}.`);
        assert(plan.analysis?.sortDirection === "asc", `Expected ascending sort, got ${plan.analysis?.sortDirection}.`);
        assert(!(plan.analysis?.metrics || []).includes("show_count"), "Imperative Show incorrectly added show_count metric.");
      },
      assertResult(result) {
        assert(result.rows.length === result.metadata?.totalMatchedGroups, `ALL SDRs matched ${result.metadata?.totalMatchedGroups} but returned ${result.rows.length}.`);
        const values = result.rows.map(row => row.metrics?.avg_tl_rating?.value).filter(Number.isFinite);
        for (let i = 1; i < values.length; i += 1) assert(values[i - 1] <= values[i], `Ascending sort failed at ${values[i - 1]} > ${values[i]}.`);
      }
    },
    {
      id: "UQ-008",
      section: "Universal Analysis",
      name: "Complete QBO account ranking without Show leakage",
      command: "Rank every account by QBOs achieved in August 2026 and show the complete list.",
      logic: "Every/complete list disables top-10. The verb show is display grammar, not the Show outcome metric.",
      expected: "Fresh self-contained query; groupBy=account; qbo_total sort DESC; ratingType cleared; current question owns original text; limit=50; no show_count; complete current account set when <=50.",
      memoryMode: "replace",
      assertPlan(plan) {
        const expectedQuestion = "Rank every account by QBOs achieved in August 2026 and show the complete list.";
        assert(plan.analysis?.groupBy === "account", `Expected Account grouping, got ${plan.analysis?.groupBy}.`);
        assert(plan.analysis?.sortMetric === "qbo_total", `Expected qbo_total sort, got ${plan.analysis?.sortMetric}.`);
        assert(plan.analysis?.sortDirection === "desc", `Expected fresh QBO ranking to default DESC, got ${plan.analysis?.sortDirection}.`);
        assert(plan.analysis?.limit === 50, `Expected complete-list limit 50, got ${plan.analysis?.limit}.`);
        assert(plan.ratingType === "", `Stale ratingType leaked into QBO ranking: ${plan.ratingType}.`);
        assert(plan.analysis?.originalQuestion === expectedQuestion, `Stale analysis originalQuestion leaked: ${plan.analysis?.originalQuestion}.`);
        assert(plan.timeWindow?.original === expectedQuestion, `Stale timeWindow.original leaked: ${plan.timeWindow?.original}.`);
        assert(!(plan.analysis?.metrics || []).includes("show_count"), "Display verb show leaked into show_count metric.");
      },
      assertResult(result) {
        if ((result.metadata?.totalMatchedGroups || 0) <= 50) {
          assert(result.rows.length === result.metadata?.totalMatchedGroups, `Complete list matched ${result.metadata?.totalMatchedGroups} but returned ${result.rows.length}.`);
        }
        const values = result.rows.map(row => row.metrics?.qbo_total?.value).filter(Number.isFinite);
        for (let i = 1; i < values.length; i += 1) {
          assert(values[i - 1] >= values[i], `QBO ranking should be descending but ${values[i - 1]} < ${values[i]}.`);
        }
      }
    },
    {
      id: "UQ-009A",
      section: "Universal Analysis",
      name: "Continuation metric-isolation seed",
      command: "Show me all SDRs and their average TL Rating for August 2026, lowest to highest.",
      logic: "Seed a real ascending TL-rating plan so the next contextual ranking can prove metric-specific sort isolation.",
      expected: "groupBy=sdr; sortMetric=avg_tl_rating; sortDirection=asc; complete SDR set.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "universal_analysis", `Expected universal_analysis, got ${plan.intent}.`);
        assert(plan.analysis?.groupBy === "sdr", `Expected SDR grouping, got ${plan.analysis?.groupBy}.`);
        assert(plan.analysis?.sortMetric === "avg_tl_rating", `Expected avg_tl_rating sort, got ${plan.analysis?.sortMetric}.`);
        assert(plan.analysis?.sortDirection === "asc", `Expected ascending seed sort, got ${plan.analysis?.sortDirection}.`);
      },
      assertResult(result) {
        assert(result.kind === "universal-analysis", `Expected universal-analysis, got ${result.kind}.`);
      }
    },
    {
      id: "UQ-009",
      section: "Universal Analysis",
      name: "Contextual metric change resets inherited sort direction",
      command: "Now rank them by QBOs.",
      logic: "'Them' preserves the prior SDR/August scope, but changing the ranking metric from TL Rating to QBOs expires the old ascending sort unless the user explicitly repeats an order.",
      expected: "transform_active; groupBy=sdr; August retained; sortMetric=qbo_total; sortDirection=desc; QBO values descend.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.conversationMeta?.operation === "transform_active", `Expected transform_active, got ${plan.conversationMeta?.operation}.`);
        assert(plan.analysis?.groupBy === "sdr", `Expected SDR grouping retained, got ${plan.analysis?.groupBy}.`);
        assert(plan.period?.startDate === "2026-08-01" && plan.period?.endDate === "2026-08-31", `Expected August retained, got ${plan.period?.startDate}..${plan.period?.endDate}.`);
        assert(plan.analysis?.sortMetric === "qbo_total", `Expected qbo_total sort, got ${plan.analysis?.sortMetric}.`);
        assert(plan.analysis?.sortDirection === "desc", `Old TL ascending sort leaked into QBO ranking: ${plan.analysis?.sortDirection}.`);
        assert((plan.analysis?.metrics || []).includes("qbo_total"), "Expected QBO metric after contextual metric change.");
        assert(!(plan.analysis?.metrics || []).includes("show_count"), "Unexpected show_count metric in contextual QBO ranking.");
      },
      assertResult(result) {
        assert(result.kind === "universal-analysis", `Expected universal-analysis, got ${result.kind}.`);
        const values = result.rows.map(row => row.metrics?.qbo_total?.value).filter(Number.isFinite);
        for (let i = 1; i < values.length; i += 1) {
          assert(values[i - 1] >= values[i], `Contextual QBO ranking should be descending but ${values[i - 1]} < ${values[i]}.`);
        }
      }
    },
    {
      id: "UQ-003",
      section: "Universal Analysis",
      name: "COE-owner QBO rollup",
      command: "How many QBOs did each COE owner generate in August 2026?",
      logic: "QBO achievement uses Booked Date; group Meeting+NDA+RFQ by account's COE owner.",
      expected: "universal_analysis; groupBy=coe_owner; qbo_total + type breakdown.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "universal_analysis", `Expected universal_analysis, got ${plan.intent}.`);
        assert(plan.analysis?.groupBy === "coe_owner", `Expected COE Owner grouping, got ${plan.analysis?.groupBy}.`);
        assert(plan.analysis?.metrics?.includes("qbo_total"), "Expected qbo_total metric.");
      },
      assertResult(result) {
        assert(result.kind === "universal-analysis", `Expected universal-analysis, got ${result.kind}.`);
      }
    },
    {
      id: "UQ-004",
      section: "Universal Analysis",
      name: "Analytical drill-across",
      command: "Break that down by account",
      logic: "Transform ACTIVE_PLAN grouping only; retain QBO metric, August period and analytical scope.",
      expected: "universal_analysis; groupBy=account; prior metric/period retained.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "universal_analysis", `Expected universal_analysis, got ${plan.intent}.`);
        assert(plan.analysis?.groupBy === "account", `Expected Account grouping, got ${plan.analysis?.groupBy}.`);
        assert(plan.analysis?.metrics?.includes("qbo_total"), "Expected retained qbo_total metric.");
        assert(plan.period?.startDate === "2026-08-01", `Expected retained August period, got ${plan.period?.startDate}.`);
      }
    },
    {
      id: "UQ-005",
      section: "Universal Analysis",
      name: "APM meeting ranking",
      command: "Which APM has the most meetings happening in September 2026?",
      logic: "Meeting activity uses Actual Date and groups each account's meetings by APM owner.",
      expected: "universal_analysis; groupBy=apm_owner; meetings_aligned.",
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "universal_analysis", `Expected universal_analysis, got ${plan.intent}.`);
        assert(plan.analysis?.groupBy === "apm_owner", `Expected APM Owner grouping, got ${plan.analysis?.groupBy}.`);
        assert(plan.analysis?.metrics?.includes("meetings_aligned"), "Expected meetings_aligned metric.");
      }
    }
  );

  const diagnosticActor = resolveActorContext(snapshot, context.actorId || context.userId || "");
  if (diagnosticActor.known && (diagnosticActor.ownedAccounts?.length || diagnosticActor.sdrName || diagnosticActor.teamSdrs?.length)) {
    cases.push({
      id: "ACTOR-002",
      section: "Actor / Organization",
      name: "Role-relative 'my' analytics",
      command: diagnosticActor.ownedAccounts?.length ? "How are my accounts doing this month?" : "How am I doing this month?",
      logic: "Resolve my/me from Slack actor identity before deterministic analytics; never ask the AI who the user is.",
      expected: `actor=${diagnosticActor.name || diagnosticActor.memberId}; role-relative scope applied.`,
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.actorContext?.known === true, "Expected mapped actor context.");
        assert(plan.actorScope?.kind && plan.actorScope.kind !== "none", "Expected role-relative actor scope.");
        if (diagnosticActor.ownedAccounts?.length) assert((plan.accounts || []).length > 0, "Expected actor-owned account scope.");
        if (!diagnosticActor.ownedAccounts?.length && diagnosticActor.sdrName) assert((plan.people || []).includes(diagnosticActor.sdrName), "Expected actor SDR scope.");
      }
    });
  }

  const collision = findNameShadowCollision(snapshot);
  if (collision) {
    cases.push({
      id: "IDENTITY-001",
      section: "Identity Resolution",
      name: "Canonical full name outranks embedded alias",
      command: `What meetings does ${collision.container} have lined up in September 2026?`,
      logic: `Exact canonical full-name match must outrank the embedded alias ${collision.alias}; no second SDR may leak into the people scope.`,
      expected: `people=[${collision.container}] only; must not also resolve ${collision.shadowCanonical}.`,
      memoryMode: "replace",
      assertPlan(plan) {
        assert(plan.intent === "meeting_search", `Expected meeting_search, got ${plan.intent}.`);
        assert(equalSets(plan.people, [collision.container]), `Expected only ${collision.container}; got ${plan.people.join(", ") || "none"}.`);
        assert(!plan.people.includes(collision.shadowCanonical), `Embedded alias ${collision.alias} incorrectly resolved ${collision.shadowCanonical}.`);
      },
      assertResult(result) {
        assert(result.kind === "meeting-search", `Expected meeting-search, got ${result.kind}.`);
      }
    });
  }

  return cases;
}

async function runPlannedCommand(command, context, snapshot, memory, config) {
  const simulatedContext = {
    ...context,
    text: command,
    lowerText: command.toLowerCase(),
    rawText: command,
    // Diagnostic simulations are deterministic. The dedicated AI ping tests
    // the live AI binding separately without letting AI change test meaning.
    env: {
      ...context.env,
      CHUCK_AI_ENABLED: "false"
    }
  };

  const plan = await planBusinessQuestion(simulatedContext, snapshot, memory || {});
  const result = executeBusinessPlan(snapshot, plan, config, context.env, memory || {});
  return { plan, result };
}

function memoryFrom(plan, result) {
  return {
    activePlan: plan,
    lastPlan: plan,
    lastResult: result.kind === "clarification" ? null : result,
    pendingClarification: result.kind === "clarification" ? { ...plan, pendingField: result.pendingField || "" } : null,
    pending: result.kind === "clarification" ? { ...plan, pendingField: result.pendingField || "" } : null,
    recentTurns: []
  };
}

function pendingMemoryFrom(plan, result) {
  return {
    activePlan: plan,
    lastPlan: plan,
    lastResult: null,
    pendingClarification: { ...plan, pendingField: result.pendingField || "" },
    pending: { ...plan, pendingField: result.pendingField || "" },
    recentTurns: []
  };
}

function conciseActual(plan, result) {
  const scope = [
    plan.accounts?.length ? `account=${plan.accounts.join("|")}` : "",
    plan.people?.length ? `person=${plan.people.join("|")}` : "",
    plan.period?.startDate ? `period=${plan.period.startDate}..${plan.period.endDate}` : "",
    plan.dateBasis ? `basis=${plan.dateBasis}` : "",
    plan.ratingType ? `rating=${plan.ratingType}` : "",
    plan.statuses?.length ? `statuses=${plan.statuses.join("|")}` : "",
    plan.callSignalKeys?.length ? `signals=${plan.callSignalKeys.join("|")}` : "",
    plan.analysis?.groupBy ? `groupBy=${plan.analysis.groupBy}` : "",
    plan.actorScope?.kind && plan.actorScope.kind !== "none" ? `actorScope=${plan.actorScope.kind}` : ""
  ].filter(Boolean).join("; ");
  return `Plan=${plan.intent}${scope ? `; ${scope}` : ""}. Result=${result.kind}; records=${result.recordIds?.length || 0}; summary=${sanitize(result.summary || result.memorySummary || "")}`;
}

function traceDetails(plan, result) {
  return [
    `Structured plan: ${safeJson(compactPlan(plan))}`,
    `Business result: ${safeJson(compactResult(result))}`,
    `Response IDs: ${(result.recordIds || []).slice(0, 40).join(", ") || "none"}`
  ];
}

function compactPlan(plan) {
  return {
    intent: plan.intent,
    dateBasis: plan.dateBasis,
    period: plan.period,
    comparisonPeriod: plan.comparisonPeriod,
    accounts: plan.accounts || [],
    people: plan.people || [],
    statuses: plan.statuses || [],
    qboTypes: plan.qboTypes || [],
    ratingType: plan.ratingType || "",
    callSignalKeys: plan.callSignalKeys || [],
    excludeCallSignalKeys: plan.excludeCallSignalKeys || [],
    signalMatchMode: plan.signalMatchMode || "",
    requirePositiveAndNegative: Boolean(plan.requirePositiveAndNegative),
    annotateRescheduleHistory: Boolean(plan.annotateRescheduleHistory),
    restrictToLastResult: Boolean(plan.restrictToLastResult),
    timeWindow: plan.timeWindow || null,
    actorContext: plan.actorContext || null,
    actorScope: plan.actorScope || null,
    analysis: plan.analysis || null,
    clarification: plan.clarification || null
  };
}

function compactResult(result) {
  return {
    kind: result.kind,
    title: result.title,
    basis: result.basis,
    facts: (result.facts || []).slice(0, 12),
    calculations: (result.calculations || []).slice(0, 12),
    patterns: (result.patterns || []).slice(0, 8),
    recordCount: result.recordIds?.length || 0,
    summary: result.summary || result.memorySummary || ""
  };
}

function closureMeeting(id, verdict, fixtureDate, fixtureEpoch) {
  return {
    id: String(id), responseId: String(id), kind: "Meeting", qboType: "Meeting",
    account: "PH1C Diagnostic", company: `PH1C ${id}`, sdrName: "PH1C Diagnostic SDR",
    bookedDate: fixtureDate, achievementDate: fixtureDate, actualDate: fixtureDate, executionDate: fixtureDate,
    verdict, event: "", startEpoch: fixtureEpoch, endEpoch: fixtureEpoch + 30 * 60 * 1000, blocksCapacity: false
  };
}

function closureStatusFixture() {
  // The closure commands intentionally say `this week`, so the synthetic
  // records must move with the diagnostic run instead of expiring on a fixed
  // historical date. This changes only test-fixture time, never business data.
  const fixtureDate = todayKeyInZone("America/Chicago");
  const fixtureEpoch = Date.now() - 60 * 60 * 1000;
  const meetings = [
    closureMeeting("PH1C-NS-1", "No Show", fixtureDate, fixtureEpoch), closureMeeting("PH1C-NS-2", "No Show", fixtureDate, fixtureEpoch),
    closureMeeting("PH1C-CA-1", "Cancelled", fixtureDate, fixtureEpoch), closureMeeting("PH1C-CA-2", "Canceled", fixtureDate, fixtureEpoch),
    closureMeeting("PH1C-SH-1", "Show", fixtureDate, fixtureEpoch)
  ];
  return {
    meetings, nonMeetingQbos: [], allRecords: meetings, qbos: [], ratings: [],
    accounts: ["PH1C Diagnostic"], accountAliases: { "ph1c diagnostic": "PH1C Diagnostic" },
    people: [], organization: { actors: [], byMemberId: {} }
  };
}

async function runClosureStatusThroughProductionPath(question, fixture, context = {}) {
  const env = {
    ...(context?.env || {}),
    CHUCK_AI_ENABLED: "false",
    CHUCK_DEFAULT_TIMEZONE: "America/Chicago"
  };
  const learned = await applyLearnedAliases(env, question, { recordUsage: false });
  const actorId = context?.actorId || context?.userId || "U-PH1C-DIAG";
  const simulatedContext = {
    env,
    text: learned.text,
    rawText: question,
    canonicalHumanText: question,
    activeInstruction: question,
    actorId,
    userId: actorId,
    requestId: `ph1c-diagnostic:${simpleDiagnosticHash(question)}`
  };
  const plan = await planBusinessQuestion(simulatedContext, fixture, null);
  const result = executeBusinessPlan(fixture, plan, getQfrConfig(env), env, null);
  return { learned, plan, result };
}

function simpleDiagnosticHash(value) {
  let hash = 0x811c9dc5;
  for (const char of String(value || "")) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function closureValidatedEnvelope(context = {}) {
  const plan = {
    intent: "qbo_summary", dateBasis: "achievement", people: ["Ojas Singh"], accounts: [],
    period: { kind: "month", label: "last month", startDate: "2026-08-01", endDate: "2026-08-31" },
    semanticContract: { version: "3.9.11", ok: true },
    queryPlan: { plan_id: "plan_ph1c_thread_probe", intent: "qbo_summary" }
  };
  const validation = {
    ok: true, status: "PASS", semanticContractPassed: true, recordValidationPassed: true,
    countValidationPassed: true, warnings: [], validationSource: "parent_answer_reuse"
  };
  const result = {
    kind: "qbo-summary", summary: "1 QBO", recordIds: ["PH1C-R1"],
    metadata: {
      validation, canonical_record_validation: { ok: true, status: "PASS" },
      basePopulationCount: 1, eligibleRecordCount: 1, returnedRecordCount: 1, displayedRecordCount: 1, evidenceCount: 1,
      canonicalResult: { lineage: { source: "QFR Truth Layer", record_ids: ["PH1C-R1"] } }
    }
  };
  return prepareAnswerEnvelope({
    requestId: "ph1c-thread-detail-probe", messageTs: "3950.500", channelId: context?.channelId || "D-PH1C-DIAG",
    actorId: context?.actorId || context?.userId || "U-PH1C-DIAG", userId: context?.userId || context?.actorId || "U-PH1C-DIAG",
    conversationKey: "PH1C:thread:diagnostic"
  }, { plan, result, response: "Expanded detail", validation });
}

async function runPhase1ClosureDiagnostic(id, context = {}) {
  const fixture = closureStatusFixture();
  if (id === "PH1C-STATUS-001") {
    const question = "Show No Show meetings this week";
    const { plan, result } = await runClosureStatusThroughProductionPath(question, fixture, context);
    assert(plan.intent === "meeting_search", `Canonical No Show routed to ${plan.intent}.`);
    assert(equalSets(plan.statuses || [], ["No Show"]), `Canonical No Show plan statuses=${(plan.statuses || []).join(",")}.`);
    assert(!(plan.rawVerdictFamilies || []).length, "Canonical No Show query was incorrectly narrowed to a raw Verdict family.");
    assert(equalSets(result.recordIds, ["PH1C-NS-1", "PH1C-NS-2", "PH1C-CA-1", "PH1C-CA-2"]), `Canonical No Show family returned ${result.recordIds.join(",")}.`);
    return { actual: `Production planner -> canonical No Show family=${result.recordIds.length}; raw No Show=2; raw Cancelled=2; no double count.` };
  }
  if (id === "PH1C-STATUS-002") {
    const question = "Show only cancelled meetings this week";
    const { learned, plan, result } = await runClosureStatusThroughProductionPath(question, fixture, context);
    assert(/cancelled/i.test(learned.text), `Learning ingress rewrote literal Cancelled semantics to: ${learned.text}`);
    assert(plan.intent === "meeting_search", `Literal Cancelled routed to ${plan.intent}.`);
    assert(equalSets(plan.statuses || [], ["No Show"]), `Literal Cancelled canonical statuses=${(plan.statuses || []).join(",")}.`);
    assert(equalSets(plan.rawVerdictFamilies || [], ["CANCELLED"]), `Literal Cancelled raw verdict filter=${(plan.rawVerdictFamilies || []).join(",") || "missing"}.`);
    assert(equalSets(result.recordIds, ["PH1C-CA-1", "PH1C-CA-2"]), `Literal Cancelled subset returned ${result.recordIds.join(",")}.`);
    return { actual: `Natural-language ingress -> planner raw CANCELLED -> executor subset=${result.recordIds.length}; every record is raw Cancelled/Canceled.` };
  }
  if (id === "PH1C-STATUS-003") {
    const question = "How many No Shows were there this week, and how many of those were Cancelled?";
    const { learned, plan, result } = await runClosureStatusThroughProductionPath(question, fixture, context);
    assert(/cancelled/i.test(learned.text), `Learning ingress rewrote compound Cancelled semantics to: ${learned.text}`);
    assert(plan.intent === "meeting_search", `Compound No Show/Cancelled routed to ${plan.intent}.`);
    assert(plan.statusAggregation?.kind === "canonical_with_raw_subset", "Compound status request was not compiled as nested subset aggregation by the production planner.");
    assert(!(plan.rawVerdictFamilies || []).length, "Nested Cancelled subset leaked into the global raw Verdict filter.");
    const stats = result.metadata?.statusAggregation || {};
    assert(Number(stats.canonicalCount) === 4, `Expected canonical No Show count 4, got ${stats.canonicalCount}.`);
    assert(Number(stats.subsetCount) === 2 && Number(stats.rawNoShowCount) === 2, `Expected 2 Cancelled + 2 raw No Show, got ${stats.subsetCount} + ${stats.rawNoShowCount}.`);
    assert(Number(stats.canonicalCount) === Number(stats.subsetCount) + Number(stats.rawNoShowCount), "Compound status counts do not reconcile.");
    return { actual: `Natural-language ingress -> nested subset: canonical No Show=${stats.canonicalCount}; Cancelled=${stats.subsetCount}; raw No Show=${stats.rawNoShowCount}; reconciled=PASS.` };
  }
  const envelope = closureValidatedEnvelope(context);
  assert(envelope, "Thread diagnostic could not create AnswerEnvelope.");
  if (id === "PH1C-THREAD-001") {
    assert(envelope.validation?.ok === true, "Detail AnswerEnvelope validation.ok is not true.");
    assert(["PASS", "PASS_WITH_WARNINGS"].includes(String(envelope.validation?.status || "")), `Unexpected detail validation status ${envelope.validation?.status}.`);
    assert(envelope.validation?.validationSource === "parent_answer_reuse", "Detail validation source was not retained.");
    return { actual: `Detail AnswerEnvelope validation=${envelope.validation.status}; source=${envelope.validation.validationSource}.` };
  }
  if (id === "PH1C-THREAD-002") {
    const why = buildEnvelopeWhyText(envelope);
    assert(why.includes(`Answer ID: ${envelope.answerId}.`), "Why did not bind to the exact AnswerEnvelope ID.");
    assert(/Validation: PASS(?:_WITH_WARNINGS)?\./.test(why), `Why reported non-passing validation: ${why}.`);
    return { actual: `Why bound to ${envelope.answerId}; validation=${envelope.validation.status}.` };
  }
  if (id === "PH1C-THREAD-003") {
    const audit = buildEnvelopeAuditPayload(envelope);
    assert(audit.answer_id === envelope.answerId, "Audit targeted a different AnswerEnvelope.");
    assert(audit.validation?.ok === true, "Audit machine validation is not true.");
    assert(audit.invariant?.ok === true, `Audit invariant failed: ${audit.invariant?.reason || "unknown"}.`);
    return { actual: `Audit answer=${audit.answer_id}; validation=${audit.validation.status}; invariant=PASS.` };
  }
  throw new Error(`Unknown Phase-1 closure diagnostic ${id}.`);
}

async function runP0ResponseDiagnostic(id) {
  if (id === "P0-RESP-001") {
    const text = buildZeroResultText(
      { kind: "meeting-search", recordIds: [], rows: [], summary: "0 meetings" },
      { intent: "meeting_search", statuses: ["No Show"], rawVerdictFamilies: ["CANCELLED"], period: { label: "this week", startDate: "2026-09-13", endDate: "2026-09-19" } }
    );
    assert(text === "No Cancelled meetings found this week.", `Unexpected Cancelled zero-result text: ${text}`);
    return { actual: text };
  }
  if (id === "P0-RESP-002") {
    const rows = [
      { callSignals: { level: "Medium", positiveSignals: [{ key: "a" }, { key: "b" }], negativeSignals: [] } },
      { callSignals: { level: "Medium", positiveSignals: [{ key: "c" }], negativeSignals: [{ key: "n1" }] } },
      { callSignals: { level: "Low", positiveSignals: [], negativeSignals: [{ key: "n2" }] } }
    ];
    const text = buildQualityResponse({
      baseText: "Call-summary intelligence — September 2026\nInformation requested appeared in 1 call summaries.",
      result: { kind: "call-insight", recordIds: ["1", "2", "3"], rows, metadata: { high: [], medium: rows.slice(0, 2) } },
      plan: { intent: "call_insight" }
    }).text;
    assert(/Signal mix:\s*0 High · 2 Medium · 1 Low/i.test(text), `Signal mix missing: ${text}`);
    assert(/Evidence mix:\s*3 positive signal tags? · 2 negative signal tags?/i.test(text), `Evidence mix missing: ${text}`);
    assert(/1 call summary\b/i.test(text) && !/1 call summaries/i.test(text), `Singular call-summary grammar failed: ${text}`);
    return { actual: "Call insight includes 0 High · 2 Medium · 1 Low; evidence mix 3 positive · 2 negative; singular grammar PASS." };
  }
  if (id === "P0-RESP-003") {
    const text = renderStoredBusinessExpansion({ lastResult: { title: "Slot analysis", fullResultRows: [{ group: { slot: "9:00 AM CT" }, group_label: "9:00 AM CT", metrics: { show_rate: { value: 0.75, sample: 4, eligiblePopulation: 18 } } }] } });
    assert(/Show Rate:\s*75%/i.test(text), `Show-rate formatting missing: ${text}`);
    assert(/n=4/i.test(text) && /coverage=22\.2% of 18 eligible/i.test(text), `Show-rate credibility context missing: ${text}`);
    return { actual: "Show all retains 75% with n=4 and coverage=22.2% of 18 eligible." };
  }
  if (id === "P0-RESP-004") {
    const source = "Ojas Singh had *6 QBOs* in August 2026.\n5 Meetings · 1 NDA · 0 RFQs";
    const text = await transformLastResponse({
      request: { mode: "deeper" },
      memory: {
        responseBase: source, lastResponse: source,
        activePlan: { intent: "qbo_summary", people: ["Ojas Singh"], period: { kind: "month", label: "last month", startDate: "2026-08-01", endDate: "2026-08-31" }, dateBasis: "achievement" },
        lastResult: { kind: "qbo-summary", recordIds: ["1"], basis: { period: { kind: "month", label: "last month", startDate: "2026-08-01", endDate: "2026-08-31" }, dateBasis: "achievement" }, scope: { people: ["Ojas Singh"] }, businessMetadata: { total: 6, meeting: 5, nda: 1, rfq: 0, byType: [{ name: "Meeting", count: 5 }, { name: "NDA", count: 1 }] } }
      },
      env: {}, snapshot: null
    });
    assert(/Period:\s*August 2026/i.test(text), `Resolved month missing from detail: ${text}`);
    assert(!/Period:\s*last month/i.test(text) && !/1 NDAs/i.test(text), `Raw period/plural leaked into detail: ${text}`);
    return { actual: "More detail resolves last month -> August 2026 and preserves 1 NDA." };
  }
  if (id === "P0-RESP-005") {
    assert(classifyTurnType("next 20") === TURN_TYPES.RECORD_DRILLDOWN, "next 20 is not a record drill-down.");
    assert(classifyTurnType("previous 20") === TURN_TYPES.RECORD_DRILLDOWN, "previous 20 is not a record drill-down.");
    return { actual: "Typed next 20 / previous 20 both classify as RECORD_DRILLDOWN." };
  }
  throw new Error(`Unknown P0 response diagnostic ${id}.`);
}

export function summarizeDiagnosticHealth(tests = []) {
  const pass = tests.filter(test => test.status === "PASS").length;
  const warn = tests.filter(test => test.status === "WARN").length;
  const fail = tests.filter(test => test.status === "FAIL").length;
  const criticalFail = tests.some(test => test.status === "FAIL" && test.critical);
  const verdict = criticalFail
    ? "NOT READY FOR PRODUCTION"
    : warn || fail
      ? "READY WITH WARNINGS"
      : "READY FOR PRODUCTION";
  const health = tests.length ? Math.round((pass / tests.length) * 100) : 0;

  const qualityPayloads = tests
    .map(test => test.businessDataQuality)
    .filter(Boolean);
  const dataQualityChecked = qualityPayloads.length > 0;
  const businessDataQuality = dataQualityChecked
    ? qualityPayloads[qualityPayloads.length - 1]
    : { errors: 0, warnings: 0, issues: [] };
  const dataStatus = !dataQualityChecked
    ? "NOT CHECKED"
    : businessDataQuality.errors > 0
      ? "ACTION REQUIRED"
      : businessDataQuality.warnings > 0
        ? "REVIEW WARNINGS"
        : "CLEAN";

  return {
    pass,
    warn,
    fail,
    health,
    verdict,
    businessDataQuality: {
      ...businessDataQuality,
      status: dataStatus
    }
  };
}

function finalizeReport({ context, level, tests, startedAt, startedIso, snapshot, config }) {
  const finishedAt = Date.now();
  const summaryHealth = summarizeDiagnosticHealth(tests);
  const {
    pass,
    warn,
    fail,
    health,
    verdict,
    businessDataQuality
  } = summaryHealth;

  const report = renderReport({
    context,
    level,
    tests,
    pass,
    warn,
    fail,
    health,
    verdict,
    businessDataQuality,
    startedIso,
    durationMs: finishedAt - startedAt,
    snapshot,
    config
  });

  const stamp = startedIso.replace(/[:.]/g, "-");
  return {
    level,
    pass,
    warn,
    fail,
    health,
    verdict,
    businessDataQuality,
    durationMs: finishedAt - startedAt,
    tests,
    reportText: report,
    fileName: `Chuck-${level}-test-v${CHUCK_VERSION}-${stamp}.txt`,
    summary: `Chuck ${capitalize(level)} Test — ${verdict}\nPASS: ${pass} · WARN: ${warn} · FAIL: ${fail} · Health: ${health}%\nBusiness data: ${businessDataQuality.status} (${businessDataQuality.errors || 0} error(s), ${businessDataQuality.warnings || 0} warning(s))`
  };
}

function renderReport({ level, tests, pass, warn, fail, health, verdict, businessDataQuality, startedIso, durationMs, snapshot, config }) {
  const lines = [];
  const width = 76;
  const bar = "=".repeat(width);
  lines.push(bar);
  lines.push("CHUCK AUTOMATED SYSTEM TEST");
  lines.push(bar);
  lines.push(`Version: ${CHUCK_VERSION}`);
  lines.push(`Test level: ${level.toUpperCase()}`);
  lines.push(`Phase: ${CHUCK_PHASE.number} — ${CHUCK_PHASE.name}`);
  lines.push(`Phase status: ${CHUCK_PHASE.status}`);
  lines.push(`Started: ${startedIso}`);
  lines.push(`Duration: ${durationMs} ms`);
  lines.push(`Release verdict: ${verdict}`);
  lines.push(`System health score: ${health}%`);
  lines.push(`SYSTEM TESTS — PASS: ${pass}  WARN: ${warn}  FAIL: ${fail}`);
  lines.push(`Business data quality: ${businessDataQuality?.status || "NOT CHECKED"} — ${businessDataQuality?.errors || 0} error(s), ${businessDataQuality?.warnings || 0} warning(s)`);
  lines.push(`Safety: READ-ONLY business-data diagnostics. No QFR/Drive/meeting mutation.`);
  lines.push(`Record identity: Microsoft Forms Response ID. Row numbers are not used as record identity.`);

  if (snapshot) {
    lines.push("");
    lines.push("LIVE QFR SNAPSHOT");
    lines.push("-".repeat(width));
    lines.push(`Workbook: ${snapshot.metadata?.name || "QBO Form Results.xlsx"}`);
    lines.push(`Meeting rows: ${snapshot.counts?.meetingRows ?? "n/a"}`);
    lines.push(`Approved Meeting QBOs: ${snapshot.counts?.approvedMeetingQbos ?? "n/a"}`);
    lines.push(`NDA QBOs: ${snapshot.counts?.ndaQbos ?? "n/a"}`);
    lines.push(`RFQ QBOs: ${snapshot.counts?.rfqQbos ?? "n/a"}`);
    lines.push(`Total eligible QBOs: ${snapshot.counts?.totalEligibleQbos ?? "n/a"}`);
    lines.push(`Response IDs tracked: ${snapshot.counts?.responseIds ?? snapshot.allRecords?.length ?? "n/a"}`);
    lines.push(`Call summaries: ${snapshot.counts?.callSummaries ?? "n/a"}`);
    lines.push(`Truth version: ${snapshot.truthVersion ?? "n/a"}`);
    lines.push(`Cache schema: ${snapshot.cacheSchema || "n/a"}`);
  }

  const sections = [...new Set(tests.map(test => test.section))];
  for (const section of sections) {
    lines.push("");
    lines.push(bar);
    lines.push(section.toUpperCase());
    lines.push(bar);
    for (const test of tests.filter(item => item.section === section)) {
      lines.push(`${test.status.padEnd(4)}  ${test.id} — ${test.name} (${test.durationMs} ms)`);
      if (level !== "fast") {
        if (test.command) lines.push(`Command: ${test.command}`);
        if (test.logic) lines.push(`Logic: ${test.logic}`);
        if (test.expected) lines.push(`Expected: ${test.expected}`);
        if (test.actual) lines.push(`Actual: ${sanitize(test.actual)}`);
      } else if (test.status !== "PASS" && test.actual) {
        lines.push(`Actual: ${sanitize(test.actual)}`);
      }
      if (level === "detailed") {
        if (test.component) lines.push(`Likely component: ${test.component}`);
        for (const detail of test.details || []) lines.push(`Detail: ${sanitize(detail)}`);
      }
      lines.push("");
    }
  }


  if (businessDataQuality && ((businessDataQuality.errors || 0) > 0 || (businessDataQuality.warnings || 0) > 0)) {
    lines.push("");
    lines.push(bar);
    lines.push("BUSINESS DATA QUALITY — NON-SOFTWARE FINDINGS");
    lines.push(bar);
    lines.push(`Status: ${businessDataQuality.status}`);
    lines.push(`Errors: ${businessDataQuality.errors || 0}`);
    lines.push(`Warnings: ${businessDataQuality.warnings || 0}`);
    lines.push("These findings come from the live QFR workbook and do not reduce Chuck's software-health score.");
    lines.push("Affected records are identified by Microsoft Forms Response ID.");
    for (const item of (businessDataQuality.issues || []).slice(0, 30)) {
      const ids = (item.recordIds || [item.recordId]).filter(Boolean);
      const suffix = ids.length && !/Response IDs?/i.test(String(item.message || ""))
        ? ` [Response IDs: ${ids.join(", ")}]`
        : "";
      lines.push(`• [${String(item.severity || "info").toUpperCase()}] ${item.type}: ${sanitize(item.message)}${suffix}`);
    }
  }

  lines.push(bar);
  lines.push("BUSINESS LANGUAGE CONTRACT CHECKED BY THIS BUILD");
  lines.push(bar);
  lines.push("QBO = Qualified Business Opportunity = Meeting + NDA + RFQ.");
  lines.push("QBO achievement period = Booked Date.");
  lines.push("Meetings aligned/scheduled/happening = Actual Date unless explicitly 'booked'.");
  lines.push("Call-summary signal period = Actual Date.");
  lines.push("Ratings = Booked Date + Approved=Yes Meeting QBOs only; blank/non-numeric ignored.");
  lines.push("Historical Rescheduled = Event history; final Show/No Show/Cancelled = Verdict.");
  lines.push("Conversation state separates ACTIVE_PLAN, LAST_RESULT and PENDING_CLARIFICATION.");
  lines.push("Drill-down resolves LAST_RESULT.recordIds by Response ID only.");
  lines.push(`Slot rules = ${config.slotMinutes} minutes; max ${config.maxMeetingsPerSlot} active meetings per slot; max 1 active meeting per account per slot.`);
  lines.push("");
  lines.push(bar);
  lines.push("FINAL");
  lines.push(bar);
  lines.push(`Release verdict: ${verdict}`);
  lines.push(`SYSTEM PASS: ${pass}`);
  lines.push(`SYSTEM WARN: ${warn}`);
  lines.push(`SYSTEM FAIL: ${fail}`);
  lines.push(`System health score: ${health}%`);
  lines.push(`Business data quality: ${businessDataQuality?.status || "NOT CHECKED"} — ${businessDataQuality?.errors || 0} error(s), ${businessDataQuality?.warnings || 0} warning(s)`);
  lines.push(bar);
  return lines.join("\n");
}

function componentForSection(section) {
  const map = {
    "Core Runtime": "src/config.js + src/app.js",
    "Slack": "src/integrations/slack/* + src/features/*",
    "Infrastructure / KV": "src/infrastructure/durableRuntimeState.js + src/integrations/slack/router.js + src/memory/conversationStateDO.js + src/brains/truth/cache.js",
    "SharePoint / QFR": "src/integrations/sharepoint/graph.js + src/brains/truth/*",
    "Response ID Lineage": "src/brains/truth/parser.js + workbook.js + cache.js",
    "Business Contract": "src/brains/analysis/* + docs/TRUTH-RULES.md",
    "Bindings / Configuration": "wrangler.jsonc + src/config.js",
    "Conversation Engine": "src/conversation/engine.js + src/ai/planner.js + src/memory/conversation.js",
    "Conversation Understanding": "src/conversation/understanding.js + src/conversation/engine.js + src/ai/planner.js + src/memory/conversation.js",
    "Identity Resolution": "src/brains/analysis/entities.js + src/brains/truth/workbook.js",
    "Actor / Organization": "src/identity/actorContext.js + src/brains/truth/mapping.js + src/brains/truth/workbook.js",
    "Universal Analysis": "src/brains/analysis/universalQuery.js + src/brains/analysis/universal.js + src/ai/planner.js",
    "Google Drive": "src/integrations/google-drive/client.js",
    "QBO Analytics": "src/brains/analysis/qbo.js + src/ai/planner.js",
    "Meeting Analytics": "src/brains/analysis/meetings.js + src/ai/planner.js",
    "Ratings": "src/brains/analysis/ratings.js + src/ai/planner.js",
    "Account Intelligence": "src/brains/analysis/insights.js + src/ai/planner.js",
    "Drill-down": "src/brains/analysis/insights.js + src/memory/conversation.js",
    "Meeting Status": "src/brains/truth/status.js + src/brains/analysis/meetings.js + src/ai/planner.js",
    "Signal Intelligence": "src/brains/truth/signals.js + src/brains/analysis/meetingSignals.js + src/ai/planner.js",
    "Comparisons": "src/brains/analysis/qbo.js + src/ai/planner.js",
    "Availability": "src/brains/analysis/slots.js + src/core/dateTime.js",
    "Workers AI": "src/ai/planner.js + src/ai/composer.js",
    "Data Quality": "src/brains/analysis/insights.js + src/brains/truth/*"
  };
  return map[String(section || "")] || "See test section / feature registry";
}

function canonicalPerson(snapshot, fragment) {
  const key = normalizeDiagnosticName(fragment);
  if (!key) return "";

  const alias = snapshot.personAliases?.[key];
  if (alias) return alias;

  const names = (snapshot.people || []).map(item => item.sdrName).filter(Boolean);
  const exact = names.find(name => normalizeDiagnosticName(name) === key);
  if (exact) return exact;

  const firstTokenMatches = names.filter(name => normalizeDiagnosticName(name).split(" ")[0] === key);
  if (firstTokenMatches.length === 1) return firstTokenMatches[0];

  return names.find(name => normalizeDiagnosticName(name).includes(key)) || "";
}

function findNameShadowCollision(snapshot) {
  const names = (snapshot.people || []).map(item => item.sdrName).filter(Boolean);
  const aliases = snapshot.personAliases || {};

  for (const container of names) {
    const tokens = normalizeDiagnosticName(container).split(" ").filter(Boolean);
    if (tokens.length < 2) continue;

    for (const alias of tokens.slice(1)) {
      const shadowCanonical = aliases[alias];
      if (shadowCanonical && shadowCanonical !== container) {
        return { container, alias, shadowCanonical };
      }
    }
  }

  return null;
}

function normalizeDiagnosticName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function canonicalAccount(snapshot, fragment) {
  const lower = String(fragment || "").toLowerCase();
  return (snapshot.accounts || []).find(name => String(name || "").toLowerCase().includes(lower)) || "";
}

function assert(condition, message) {
  if (!condition) throw new Error(message || "Diagnostic assertion failed.");
}

function equalArrays(a, b) {
  if (a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

function equalSets(a = [], b = []) {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

function sanitize(value) {
  return String(value ?? "")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, match => {
      if (/\b\d{4}-\d{2}-\d{2}\b/.test(match)) return match;
      return match.replace(/\D/g, "").length >= 10 ? "[phone]" : match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeDiagnosticText(value) {
  return sanitize(value);
}

function safeJson(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return "[unserializable]";
  }
}

function maskId(value) {
  const text = String(value || "");
  if (text.length <= 6) return text || "unknown";
  return `${text.slice(0, 3)}…${text.slice(-3)}`;
}

function capitalize(value) {
  const text = String(value || "");
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}
