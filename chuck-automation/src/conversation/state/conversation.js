// ======================================================
// CHUCK 3.3.0-alpha.2.5 - EXPLICIT CONVERSATION STATE
// ======================================================
// Ten concepts are intentionally separated:
// - ACTIVE_PLAN: the analytical scope currently being discussed.
// - LAST_RESULT: exact last completed deterministic result for drill-down.
// - PENDING_CLARIFICATION: an incomplete plan waiting for one answer.
// - LAST_RESPONSE: the most recent visible Chuck business/response-transform answer.
// - RESPONSE_BASE: the last full business answer underneath response transformations.
// - PENDING_DIALOGUE: one optional next-step question waiting for yes/no.
// - REFERENCE_FRAME: deterministic ordered entities/records from LAST_RESULT.
// - TOPIC_STACK: compact prior plans temporarily interrupted by side questions.
// - RECENT_TURNS: compact semantic history, never workbook rows/contact data.
// - SOCIAL_CONTEXT: isolated casual-dialogue state; never business truth.
//
// A SQLite-backed Durable Object remains the authoritative deployed state
// owner. KV is only an emergency/local fallback.
// ======================================================

import {
  interpretConversationTurn,
  isConversationalFollowUp
} from "../understanding/engine.js";

import {
  buildReferenceFrame
} from "../understanding/understanding.js";

import {
  compactDialogue
} from "../followups/dialogue.js";

const PREFIX = "chuck:v3.2:conversation:";
import { scopedStateKey } from "./scopedState.js";
import { recordBusinessProvenance, provenanceScopeKey } from "../context/provenance.js";
import { writeRequestLifecycle } from "../../infrastructure/requestLifecycle.js";
import {
  prepareAnswerEnvelope,
  resolveAnswerForMessage
} from "../presentation/answerEnvelope.js";

const MEMORY_SCHEMA = "conversation-engine-v6.0-answer-provenance";
const LEGACY_MEMORY_SCHEMAS = new Set([
  "conversation-engine-v5.0-canonical-state",
  "conversation-engine-v4.3-result-id",
  "conversation-engine-v4.2-intelligence-core",
  "conversation-engine-v4.1-core-stabilization",
  "conversation-engine-v4-social-response-dialogue",
  "conversation-engine-v3-response-dialogue",
  "conversation-engine-v2-understanding",
  "conversation-engine-v1"
]);
const LOCAL_MEMORY = new Map();
const MAX_RECENT_TURNS = 10;
const MAX_TOPIC_STACK = 4;
const MAX_LAST_RESPONSE = 12000;

export async function loadConversationMemory(context) {
  const key = memoryKey(context);
  const descriptor = conversationDescriptor(context);
  context.conversationKey = descriptor.conversationKey;

  // 3.9.97-ph1p0: interactive follow-up controls are bound to the immutable
  // AnswerEnvelope they were rendered from. This override is supplied only
  // after the Slack action token has passed requester/channel/workspace/expiry
  // validation. It prevents a button on an older answer from inheriting a
  // newer mutable root conversation state.
  if (context?.__answerBoundEnvelope?.answerId) {
    context.previousAnswerId = String(context.__answerBoundEnvelope.answerId);
    return memoryFromAnswerEnvelope(context.__answerBoundEnvelope, descriptor);
  }

  if (hasStrongConversationState(context.env)) {
    let strong = await readStrongMemory(context.env, key);

    // First reply inside a Slack thread inherits a CLONE of the state attached
    // to the exact parent ANSWER when available. 3.9.16 does not copy whatever
    // mutable root state happens to be current; the thread forks from the
    // immutable answer bound to its parent Slack timestamp.
    if (!isUsableMemory(strong) && descriptor.threadTs) {
      const parentAnswer = await resolveAnswerForMessage(context, descriptor.channelId, descriptor.threadTs, descriptor.requesterId).catch(() => null);
      if (parentAnswer) {
        strong = memoryFromAnswerEnvelope(parentAnswer, descriptor);
        context.previousAnswerId = parentAnswer.answerId;
        context.inheritedFromConversationKey = parentAnswer.conversationKey || "";
      }
      if (!isUsableMemory(strong)) strong = await readStrongMemory(context.env, parentSnapshotKey(context, descriptor.threadTs));
      if (!isUsableMemory(strong)) strong = await readStrongMemory(context.env, rootMemoryKey(context));
      if (isUsableMemory(strong)) {
        const seeded = stateForConversation(normalizeMemory(strong), descriptor, {
          updatedAt: Date.now(),
          turnId: ""
        });
        const written = await writeStrongMemory(context.env, key, seeded, 21600, 0).catch(() => null);
        strong = written?.memory || seeded;
      }
    }

    if (!isUsableMemory(strong)) strong = await readStrongMemory(context.env, legacyMemoryKey(context));
    const normalized = stateForConversation(normalizeMemory(strong), descriptor);
    context.stateVersionBefore = Number(normalized.version || 0);
    return normalized;
  }

  const now = Date.now();
  const localEntry = LOCAL_MEMORY.get(key);
  const local = localEntry && localEntry.expiresAt > now && isUsableMemory(localEntry.value)
    ? localEntry.value
    : null;
  if (localEntry && !local) LOCAL_MEMORY.delete(key);

  let kvValue = await readKvMemory(context.env, key);
  if (!isUsableMemory(kvValue) && descriptor.threadTs) {
    const parentAnswer = await resolveAnswerForMessage(context, descriptor.channelId, descriptor.threadTs, descriptor.requesterId).catch(() => null);
    if (parentAnswer) {
      kvValue = memoryFromAnswerEnvelope(parentAnswer, descriptor);
      context.previousAnswerId = parentAnswer.answerId;
      context.inheritedFromConversationKey = parentAnswer.conversationKey || "";
    }
    if (!isUsableMemory(kvValue)) kvValue = await readKvMemory(context.env, parentSnapshotKey(context, descriptor.threadTs));
    if (!isUsableMemory(kvValue)) kvValue = await readKvMemory(context.env, rootMemoryKey(context));
  }
  if (!isUsableMemory(kvValue)) kvValue = await readKvMemory(context.env, legacyMemoryKey(context));
  const newest = newestMemory(local, kvValue);
  const normalized = stateForConversation(normalizeMemory(newest), descriptor);
  context.stateVersionBefore = Number(normalized.version || 0);

  if (isUsableMemory(normalized)) {
    LOCAL_MEMORY.set(key, {
      value: normalized,
      expiresAt: now + 21600 * 1000
    });
  }

  return normalized;
}

export async function saveConversationMemory(context, memory, ttlSeconds = 21600) {
  const ttl = Math.max(300, Number(ttlSeconds || 21600));
  const key = memoryKey(context);
  const previous = normalizeMemory(memory?.previousMemory || {});

  const activePlan = memory?.activePlan ?? memory?.lastPlan ?? null;
  const lastResult = memory?.lastResult ?? null;
  const pendingClarification = memory?.pendingClarification ?? memory?.pending ?? null;
  const pendingDialogue = memory?.pendingDialogue ?? null;
  const socialContext = compactSocialContext(memory?.socialContext ?? previous.socialContext);
  const lastResponse = sanitizeResponse(memory?.lastResponse ?? previous.lastResponse ?? "");
  const responseBase = sanitizeResponse(memory?.responseBase ?? previous.responseBase ?? lastResponse);
  const topicStack = updateTopicStack(
    memory?.topicStack || previous.topicStack,
    previous.activePlan,
    activePlan
  );
  const referenceFrame = memory?.referenceFrame ||
    (lastResult && !isCompactMemoryResult(lastResult) ? buildReferenceFrame(lastResult) : null) ||
    previous.referenceFrame ||
    lastResult?.referenceFrame ||
    emptyReferenceFrame();
  const recentTurns = buildRecentTurns(
    memory?.recentTurns || previous.recentTurns,
    context,
    activePlan,
    lastResult,
    pendingClarification
  );

  const descriptor = conversationDescriptor(context);
  const answerPlan = memory?.answerPlan ?? activePlan;
  const answerResult = memory?.answerResult ?? lastResult;
  const answerResponse = memory?.answerResponse ?? memory?.lastResponse ?? previous.lastResponse ?? "";
  const preparedAnswer = prepareAnswerEnvelope(context, {
    plan: answerPlan,
    result: answerResult,
    response: answerResponse,
    previousAnswerId: previous.lastAnswerId || "",
    validation: memory?.answerValidation || null
  });
  if (preparedAnswer) context.__pendingAnswerEnvelope = preparedAnswer;
  const safe = withAliases({
    schema: MEMORY_SCHEMA,
    version: Number(previous.version || 0),
    conversationKey: descriptor.conversationKey,
    channelId: descriptor.channelId,
    threadTs: descriptor.threadTs,
    parentTs: descriptor.parentTs,
    requesterId: descriptor.requesterId,
    updatedAt: Date.now(),
    turnId: String(context?.messageTs || context?.timestamp || "").trim(),
    lastTurnKind: "business",
    activePlanId: String(activePlan?.queryPlan?.plan_id || activePlan?.intelligenceMeta?.plan_id || previous.activePlanId || ""),
    lastAnswerId: String(previous.lastAnswerId || ""),
    lastAnswerRequestTs: String(previous.lastAnswerRequestTs || ""),
    lastBusinessIntent: String(activePlan?.intent || previous.lastBusinessIntent || ""),
    lastEntityContext: compactEntityContext(activePlan, previous.lastEntityContext),
    lastPeriodContext: compactPeriodContext(activePlan?.period || previous.lastPeriodContext),
    activePlan: compactPlan(activePlan),
    lastResult: compactResult(lastResult, referenceFrame),
    lastResponse,
    responseBase,
    responseMode: String(memory?.responseMode ?? previous.responseMode ?? "").slice(0, 40),
    pendingDialogue: compactDialogue(pendingDialogue),
    socialContext,
    referenceFrame: compactReferenceFrame(referenceFrame),
    topicStack: topicStack.map(compactPlan).filter(Boolean).slice(-MAX_TOPIC_STACK),
    pendingClarification: pendingClarification ? compactPlan(pendingClarification) : null,
    recentTurns
  });

  if (hasStrongConversationState(context.env)) {
    const written = await writeStrongMemory(context.env, key, safe, ttl, Number(previous.version || 0));
    const persisted = written?.memory || { ...safe, version: Number(written?.version || safe.version || 0) };
    context.stateVersionAfter = Number(persisted.version || written?.version || 0);
    if (!descriptor.threadTs && context?.messageTs) {
      const parentSnapshotWrite = writeStrongMemory(
        context.env,
        parentSnapshotKey(context, context.messageTs),
        persisted,
        ttl,
        0
      ).catch(error => {
        console.warn("Chuck parent-state snapshot failed without blocking the answer:", error);
      });
      if (typeof context?.executionCtx?.waitUntil === "function") {
        context.executionCtx.waitUntil(parentSnapshotWrite);
      } else {
        await parentSnapshotWrite;
      }
    }
    if (!memory?.deferProvenance) await maybeRecordProvenance(context, persisted);
    return persisted;
  }

  LOCAL_MEMORY.set(key, {
    value: safe,
    expiresAt: Date.now() + ttl * 1000
  });
  await writeKvMemory(context.env, key, safe, ttl);
  if (!descriptor.threadTs && context?.messageTs) {
    const parentSnapshotWrite = writeKvMemory(
      context.env,
      parentSnapshotKey(context, context.messageTs),
      safe,
      ttl
    );
    if (typeof context?.executionCtx?.waitUntil === "function") {
      context.executionCtx.waitUntil(parentSnapshotWrite);
    } else {
      await parentSnapshotWrite;
    }
  }
  context.stateVersionAfter = Number(safe.version || 0);
  if (!memory?.deferProvenance) await maybeRecordProvenance(context, safe);
  return safe;
}

// 3.9.16: advance the conversational answer pointer only AFTER the visible
// Slack post succeeds. Optimistic state versioning + Slack message ordering
// prevent a slower, older request from overwriting a newer visible answer.
export async function commitConversationAnswerPointer(context, envelope, ttlSeconds = 21600) {
  if (!envelope?.answerId) return null;
  const ttl = Math.max(300, Number(ttlSeconds || 21600));
  const descriptor = conversationDescriptor(context);
  const key = memoryKey(context);
  const requestTs = String(envelope.requestMessageTs || context?.messageTs || "").trim();

  if (hasStrongConversationState(context.env)) {
    const current = normalizeMemory(await readStrongMemory(context.env, key));
    if (current?.lastAnswerRequestTs && compareTurnIds(requestTs, current.lastAnswerRequestTs) < 0) return current;
    if (current?.turnId && compareTurnIds(requestTs, current.turnId) < 0) return current;
    const next = withAliases({
      ...current,
      schema: MEMORY_SCHEMA,
      conversationKey: descriptor.conversationKey,
      channelId: descriptor.channelId,
      threadTs: descriptor.threadTs,
      parentTs: descriptor.parentTs,
      requesterId: descriptor.requesterId,
      updatedAt: Date.now(),
      turnId: requestTs || current.turnId,
      lastAnswerId: String(envelope.answerId),
      lastAnswerRequestTs: requestTs || current.lastAnswerRequestTs,
      activePlanId: String(envelope.planId || current.activePlanId || ""),
      lastBusinessIntent: String(envelope.intent || current.lastBusinessIntent || "")
    });
    const written = await writeStrongMemory(context.env, key, next, ttl, Number(current.version || 0));
    const persisted = written?.memory || next;
    context.stateVersionAfter = Number(persisted.version || written?.version || context.stateVersionAfter || 0);
    return persisted;
  }

  const current = normalizeMemory(LOCAL_MEMORY.get(key)?.value || await readKvMemory(context.env, key));
  if (current?.lastAnswerRequestTs && compareTurnIds(requestTs, current.lastAnswerRequestTs) < 0) return current;
  const next = withAliases({
    ...current,
    conversationKey: descriptor.conversationKey,
    channelId: descriptor.channelId,
    threadTs: descriptor.threadTs,
    parentTs: descriptor.parentTs,
    requesterId: descriptor.requesterId,
    updatedAt: Date.now(),
    turnId: requestTs || current.turnId,
    lastAnswerId: String(envelope.answerId),
    lastAnswerRequestTs: requestTs || current.lastAnswerRequestTs,
    activePlanId: String(envelope.planId || current.activePlanId || ""),
    lastBusinessIntent: String(envelope.intent || current.lastBusinessIntent || "")
  });
  LOCAL_MEMORY.set(key, { value: next, expiresAt: Date.now() + ttl * 1000 });
  await writeKvMemory(context.env, key, next, ttl);
  return next;
}

async function maybeRecordProvenance(context, safe) {
  if (!safe?.activePlan || !safe?.lastResult || safe?.lastResult?.kind === "clarification") return;
  try {
    await recordBusinessProvenance(context, {
      plan: safe.activePlan,
      result: safe.lastResult,
      response: safe.lastResponse
    });
    await writeRequestLifecycle(context, {
      plan_id: safe.activePlan?.queryPlan?.plan_id || safe.activePlan?.intelligenceMeta?.plan_id || "",
      analysis_id: safe.activePlan?.intelligenceMeta?.analysis_id || safe.activePlan?.queryPlan?.plan_id || "",
      execution_id: safe.lastResult?.provenance?.execution_id || context?.executionId || "",
      eligible_rows: Number(safe.lastResult?.metadata?.eligibleRowCount ?? safe.lastResult?.recordCount ?? safe.lastResult?.rows?.length ?? 0),
      result_rows: Array.isArray(safe.lastResult?.rows) ? safe.lastResult.rows.length : 0,
      validation_status: safe.lastResult?.metadata?.validation_status || safe.activePlan?.intelligenceMeta?.validation_status || "",
      provenance_ref: provenanceScopeKey(context),
      account_resolution: safe.activePlan?.requestContract?.entities?.accounts || safe.activePlan?.accounts || [],
      person_resolution: safe.activePlan?.requestContract?.entities?.people || safe.activePlan?.people || []
    });
  } catch (error) {
    console.warn("Chuck provenance capture failed without blocking the business answer:", error);
  }
}

export async function clearConversationMemory(context) {
  const key = memoryKey(context);
  LOCAL_MEMORY.delete(key);

  if (hasStrongConversationState(context.env)) {
    await deleteStrongMemory(context.env, key);
    return;
  }

  await deleteKvMemory(context.env, key);
}

export function isExplicitBusinessFollowUp(text, memory = null) {
  return isConversationalFollowUp(text, memory || { activePlan: { intent: "unknown" } });
}

// Compatibility export for older unit tests/extensions. New planner code calls
// the Conversation Engine directly.
export function applyFollowUpToPlan(text, memory, snapshot, rawText = "") {
  return interpretConversationTurn({
    text,
    rawText,
    snapshot,
    memory
  })?.partial || null;
}

export function getActivePlan(memory) {
  return memory?.activePlan || memory?.lastPlan || null;
}

export function getPendingClarification(memory) {
  return memory?.pendingClarification || memory?.pending || null;
}

export function getPendingDialogue(memory) {
  return memory?.pendingDialogue || null;
}

export function getSocialContext(memory) {
  return compactSocialContext(memory?.socialContext);
}

export async function saveSocialConversationMemory(
  context,
  socialContext,
  ttlSeconds = 21600,
  loadedMemory = null
) {
  const ttl = Math.max(300, Number(ttlSeconds || 21600));
  const key = memoryKey(context);
  const previous = normalizeMemory(loadedMemory || await loadConversationMemory(context));

  // Preserve every business-state concept exactly. A social interruption must
  // not append a business RECENT_TURN, clear a dialogue question, replace an
  // analytical plan, or rewrite LAST_RESPONSE/RESPONSE_BASE.
  const descriptor = conversationDescriptor(context);
  const safe = withAliases({
    schema: MEMORY_SCHEMA,
    version: Number(previous.version || 0),
    conversationKey: descriptor.conversationKey,
    channelId: descriptor.channelId,
    threadTs: descriptor.threadTs,
    parentTs: descriptor.parentTs,
    requesterId: descriptor.requesterId,
    updatedAt: Date.now(),
    turnId: String(context?.messageTs || context?.timestamp || "").trim(),
    lastTurnKind: "social",
    activePlanId: previous.activePlanId || "",
    lastAnswerId: previous.lastAnswerId || "",
    lastAnswerRequestTs: previous.lastAnswerRequestTs || "",
    lastBusinessIntent: previous.lastBusinessIntent || "",
    lastEntityContext: previous.lastEntityContext || null,
    lastPeriodContext: previous.lastPeriodContext || null,
    activePlan: previous.activePlan || null,
    lastResult: previous.lastResult || null,
    lastResponse: sanitizeResponse(previous.lastResponse || ""),
    responseBase: sanitizeResponse(previous.responseBase || ""),
    responseMode: String(previous.responseMode || "").slice(0, 40),
    pendingDialogue: compactDialogue(previous.pendingDialogue),
    socialContext: compactSocialContext(socialContext),
    referenceFrame: compactReferenceFrame(previous.referenceFrame),
    topicStack: Array.isArray(previous.topicStack)
      ? previous.topicStack.slice(-MAX_TOPIC_STACK)
      : [],
    pendingClarification: previous.pendingClarification || null,
    recentTurns: Array.isArray(previous.recentTurns)
      ? previous.recentTurns.slice(-MAX_RECENT_TURNS)
      : []
  });

  if (hasStrongConversationState(context.env)) {
    const written = await writeStrongMemory(context.env, key, safe, ttl, Number(previous.version || 0));
    const persisted = written?.memory || { ...safe, version: Number(written?.version || safe.version || 0) };
    context.stateVersionAfter = Number(persisted.version || written?.version || 0);
    if (!descriptor.threadTs && context?.messageTs) {
      await writeStrongMemory(context.env, parentSnapshotKey(context, context.messageTs), persisted, ttl, 0).catch(() => null);
    }
    return persisted;
  }

  LOCAL_MEMORY.set(key, {
    value: safe,
    expiresAt: Date.now() + ttl * 1000
  });
  await writeKvMemory(context.env, key, safe, ttl);
  return safe;
}

function buildRecentTurns(existing, context, activePlan, lastResult, pending) {
  const turns = Array.isArray(existing) ? existing.slice(-MAX_RECENT_TURNS + 1) : [];
  const question = sanitizeQuestion(context?.text || "");
  if (!question) return turns;

  turns.push({
    question,
    intent: activePlan?.intent || "",
    account: activePlan?.accounts?.[0] || "",
    person: activePlan?.people?.[0] || "",
    period: activePlan?.period?.label || "",
    groupBy: activePlan?.analysis?.groupBy || "",
    actorScope: activePlan?.actorScope?.kind || "",
    resultKind: lastResult?.kind || "",
    questionFunction: activePlan?.questionFunction || "",
    conversationOperation: activePlan?.conversationMeta?.operation || "",
    pendingField: pending?.pendingField || ""
  });
  return turns.slice(-MAX_RECENT_TURNS);
}

function sanitizeQuestion(value) {
  return String(value || "")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, redactPhoneLike)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

function compactPlan(plan) {
  if (!plan || typeof plan !== "object") return null;
  const allowed = [
    "intent", "detail", "dateBasis", "period", "comparisonPeriod", "comparisonDimension", "left", "right",
    "dates", "accounts", "people", "statuses", "rawVerdictFamilies", "statusAggregation", "qboTypes", "callSignalKeys",
    "excludeCallSignalKeys", "signalMatchMode", "timeWindow", "displayTimeZone",
    "question", "originalIntent", "clarification", "pendingField", "ratingType",
    "requirePositiveAndNegative", "annotateRescheduleHistory", "followUpFilterText",
    "followUpAnalysisText", "restrictToLastResult", "analysis", "actorContext", "actorScope",
    "questionFunction", "conversationMeta", "selectedRecordIds", "temporal",
    "requestContract", "semanticContract", "unresolvedConstraints", "assumptions",
    "queryPlan", "intelligenceMeta"
  ];

  const out = {};
  for (const key of allowed) {
    if (plan[key] === undefined) continue;
    out[key] = compactPlanValue(key, plan[key]);
  }
  return out;
}

function compactPlanValue(key, value) {
  if (["question", "followUpFilterText", "followUpAnalysisText"].includes(key)) {
    return String(value || "").slice(0, 1600);
  }
  if (key === "selectedRecordIds") {
    return Array.isArray(value) ? [...new Set(value.map(String).filter(Boolean))].slice(0, 250) : [];
  }
  if (["accounts", "people", "statuses", "rawVerdictFamilies", "qboTypes", "callSignalKeys", "excludeCallSignalKeys", "dates"].includes(key)) {
    return Array.isArray(value) ? value.slice(0, 60).map(item => compactStructuredValue(item, { maxDepth: 3, maxString: 240, maxArray: 20, maxKeys: 30 })) : [];
  }
  if (["requestContract", "semanticContract"].includes(key)) {
    return compactStructuredValue(value, { maxDepth: 7, maxString: 1200, maxArray: 30, maxKeys: 70 });
  }
  if (key === "queryPlan") {
    return compactStructuredValue(value, { maxDepth: 8, maxString: 1200, maxArray: 50, maxKeys: 80 });
  }
  if (key === "intelligenceMeta") {
    return compactStructuredValue(value, { maxDepth: 6, maxString: 800, maxArray: 30, maxKeys: 60 });
  }
  return compactStructuredValue(value, { maxDepth: 6, maxString: 1200, maxArray: 50, maxKeys: 70 });
}

function compactStructuredValue(value, options = {}, depth = 0) {
  const maxDepth = Number(options.maxDepth ?? 6);
  const maxString = Number(options.maxString ?? 1200);
  const maxArray = Number(options.maxArray ?? 40);
  const maxKeys = Number(options.maxKeys ?? 60);

  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "string") return value.slice(0, maxString);
  if (["number", "boolean"].includes(typeof value)) return value;
  if (typeof value !== "object") return String(value).slice(0, maxString);
  if (depth >= maxDepth) return Array.isArray(value) ? [] : {};

  if (Array.isArray(value)) {
    return value.slice(0, maxArray).map(item => compactStructuredValue(item, options, depth + 1));
  }

  const out = {};
  for (const [key, item] of Object.entries(value).slice(0, maxKeys)) {
    if (item === undefined) continue;
    out[String(key).slice(0, 120)] = compactStructuredValue(item, options, depth + 1);
  }
  return out;
}

function compactEntityContext(value, fallback = null) {
  const plan = value && typeof value === "object" ? value : fallback;
  if (!plan || typeof plan !== "object") return null;
  if (Array.isArray(plan.accounts) || Array.isArray(plan.people)) {
    return {
      accounts: [...new Set((plan.accounts || []).filter(Boolean))].slice(0, 50),
      people: [...new Set((plan.people || []).filter(Boolean))].slice(0, 50)
    };
  }
  if (Array.isArray(plan?.lastEntityContext?.accounts) || Array.isArray(plan?.lastEntityContext?.people)) return plan.lastEntityContext;
  return null;
}

function compactPeriodContext(value) {
  if (!value || typeof value !== "object") return null;
  return {
    kind: String(value.kind || ""),
    label: String(value.label || ""),
    startDate: String(value.startDate || value.start || ""),
    endDate: String(value.endDate || value.end || "")
  };
}

function compactResult(result, referenceFrame = null) {
  if (!result || typeof result !== "object") return null;
  // normalizeMemory() may compact an already compact LAST_RESULT again. Read
  // from either raw result.metadata or the existing businessMetadata so a
  // second load cannot erase the breakdowns needed by deterministic follow-up
  // rendering.
  const sourceMetadata = result?.metadata && typeof result.metadata === "object"
    ? result.metadata
    : result?.businessMetadata && typeof result.businessMetadata === "object"
      ? result.businessMetadata
      : {};
  const ids = Array.isArray(result.recordIds)
    ? [...new Set(result.recordIds.filter(Boolean))].slice(0, 250)
    : [];
  const returnedRecordCount = finiteCount(sourceMetadata.returnedRecordCount, ids.length);
  const retainedEvidenceCount = finiteCount(sourceMetadata.retainedEvidenceCount, ids.length);
  const displayedRecordCount = finiteCount(sourceMetadata.displayedRecordCount, Array.isArray(result.rows) ? result.rows.length : 0);
  const eligibleRecordCount = finiteCount(sourceMetadata.eligibleRecordCount, sourceMetadata.total, ids.length);
  const basePopulationCount = finiteCount(sourceMetadata.basePopulationCount, eligibleRecordCount);
  return {
    kind: result.kind || "",
    title: result.title || "",
    summary: String(result.memorySummary || result.summary || "").slice(0, 2200),
    basis: result.basis || null,
    resultId: String(sourceMetadata.result_id || result?.resultId || "").slice(0, 220),
    resultShape: String(sourceMetadata.result_shape || result?.resultShape || "").slice(0, 80),
    businessMetadata: {
      groupBy: String(sourceMetadata.groupBy || '').slice(0, 80),
      metrics: Array.isArray(sourceMetadata.metrics) ? sourceMetadata.metrics.slice(0, 20) : [],
      totalMatchedGroups: Number(sourceMetadata.totalMatchedGroups || 0),
      metricTotals: sourceMetadata.metricTotals && typeof sourceMetadata.metricTotals === 'object' ? sourceMetadata.metricTotals : {},
      comparisonDimension: String(sourceMetadata.comparisonDimension || '').slice(0, 40),
      left: compactComparisonSide(sourceMetadata.left),
      right: compactComparisonSide(sourceMetadata.right),
      total: finiteCount(sourceMetadata.total),
      meeting: finiteCount(sourceMetadata.meeting),
      nda: finiteCount(sourceMetadata.nda),
      rfq: finiteCount(sourceMetadata.rfq),
      byType: compactCountBreakdown(sourceMetadata.byType),
      byAccount: compactCountBreakdown(sourceMetadata.byAccount),
      bySdr: compactCountBreakdown(sourceMetadata.bySdr),
      basePopulationCount,
      eligibleRecordCount,
      returnedRecordCount,
      displayedRecordCount,
      retainedEvidenceCount,
      validation: compactValidation(sourceMetadata.validation || sourceMetadata.validation_result),
      canonical_record_validation: compactValidation(sourceMetadata.canonical_record_validation)
    },
    recordIds: ids,
    scope: compactResultScope(result),
    canonicalResult: compactCanonicalResult(result?.metadata?.canonicalResult || result?.canonicalResult),
    analysisRows: Array.isArray(result.analysisRows) ? compactStoredResultRows(result.analysisRows, 30) : compactAnalysisRows(result),
    fullResultRows: Array.isArray(result.fullResultRows) && result.fullResultRows.length > 0
      ? compactStoredResultRows(result.fullResultRows, 250)
      : compactFullResultRows(result),
    analysisPipelines: Array.isArray(result.analysisPipelines) ? compactStoredPipelines(result.analysisPipelines, 8, 30) : compactAnalysisPipelines(result),
    fullResultPipelines: Array.isArray(result.fullResultPipelines) ? compactStoredPipelines(result.fullResultPipelines, 8, 250) : compactFullResultPipelines(result),
    provenance: compactProvenance(result?.provenance || result?.metadata?.provenance),
    warnings: Array.isArray(result.warnings) ? result.warnings.slice(0, 20).map(value => String(value).slice(0, 300)) : [],
    referenceFrame: compactReferenceFrame(referenceFrame || result.referenceFrame || emptyReferenceFrame())
  };
}

function compactValidation(value) {
  if (!value || typeof value !== "object") return null;
  return {
    ...value,
    warnings: Array.isArray(value.warnings) ? value.warnings.slice(0, 30).map(item => String(item).slice(0, 300)) : [],
    nonblocking_warnings: Array.isArray(value.nonblocking_warnings) ? value.nonblocking_warnings.slice(0, 30) : [],
    blocking_issues: Array.isArray(value.blocking_issues) ? value.blocking_issues.slice(0, 30) : [],
    issues: Array.isArray(value.issues) ? value.issues.slice(0, 30) : []
  };
}

function compactCountBreakdown(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 50).map(item => ({
    name: String(item?.name || item?.label || "").slice(0, 180),
    count: Number(item?.count || 0)
  }));
}

function finiteCount(...values) {
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number) && number >= 0) return number;
  }
  return 0;
}

function compactComparisonSide(value) {
  if (!value || typeof value !== "object") return null;
  return {
    label: String(value.label || "").slice(0, 180),
    accounts: Array.isArray(value.accounts) ? value.accounts.slice(0, 40).map(item => String(item).slice(0, 180)) : [],
    people: Array.isArray(value.people) ? value.people.slice(0, 40).map(item => String(item).slice(0, 180)) : [],
    total: Number(value.total || 0),
    meeting: Number(value.meeting || 0),
    nda: Number(value.nda || 0),
    rfq: Number(value.rfq || 0),
    pace: Number(value.pace || 0),
    recordIds: Array.isArray(value.recordIds) ? value.recordIds.slice(0, 250).map(String) : []
  };
}

function compactStoredResultRows(rows, limit) {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, limit).map(row => ({
    group: compactStructuredValue(row?.group || {}, { maxDepth: 4, maxString: 240, maxArray: 20, maxKeys: 30 }),
    group_label: String(row?.group_label || row?.group || "").slice(0, 300),
    metrics: compactStructuredValue(row?.metrics || {}, { maxDepth: 4, maxString: 240, maxArray: 20, maxKeys: 40 }),
    record_count: Number(row?.record_count || row?.recordCount || 0),
    response_ids: Array.isArray(row?.response_ids)
      ? [...new Set(row.response_ids.map(String).filter(Boolean))].slice(0, 250)
      : Array.isArray(row?.recordIds)
        ? [...new Set(row.recordIds.map(String).filter(Boolean))].slice(0, 250)
        : [],
    response_id: String(row?.response_id || "").slice(0, 120)
  }));
}

function compactStoredPipelines(pipelines, limit, rowLimit) {
  if (!Array.isArray(pipelines)) return [];
  return pipelines.slice(0, limit).map(pipeline => ({
    pipeline_id: String(pipeline?.pipeline_id || "").slice(0, 80),
    label: String(pipeline?.label || "").slice(0, 160),
    eligibleRowCount: Number(pipeline?.eligibleRowCount || 0),
    rows: compactStoredResultRows(pipeline?.rows || [], rowLimit)
  }));
}

function compactFullResultRows(result) {
  if (!Array.isArray(result?.rows)) return [];
  if (result?.kind === "universal-analysis") {
    const groupBy = String(result?.metadata?.groupBy || 'group');
    return result.rows.slice(0, 250).map(row => ({
      group: { [groupBy]: row?.group || 'Overall' },
      group_label: String(row?.group || 'Overall').slice(0, 300),
      metrics: row?.metrics || {},
      record_count: Array.isArray(row?.recordIds) ? row.recordIds.length : 0,
      response_ids: Array.isArray(row?.recordIds) ? row.recordIds.slice(0, 250) : [],
      response_id: '',
      record: undefined
    }));
  }
  if (result?.kind !== "ad-hoc-analysis") return [];
  return result.rows.slice(0, 250).map(row => ({
    group: row?.group || {},
    group_label: String(row?.group_label || "").slice(0, 300),
    metrics: row?.metrics || {},
    record_count: Number(row?.record_count || 0),
    response_ids: Array.isArray(row?.response_ids) ? row.response_ids.slice(0, 250) : [],
    response_id: String(row?.response_id || "").slice(0, 120)
  }));
}

function compactFullResultPipelines(result) {
  if (result?.kind !== "ad-hoc-analysis" || !Array.isArray(result.pipelines)) return [];
  return result.pipelines.slice(0, 8).map(pipeline => ({
    pipeline_id: String(pipeline?.pipeline_id || "").slice(0, 80),
    label: String(pipeline?.label || "").slice(0, 160),
    eligibleRowCount: Number(pipeline?.eligibleRowCount || 0),
    rows: Array.isArray(pipeline?.rows) ? pipeline.rows.slice(0, 250).map(row => ({
      group: row?.group || {}, group_label: String(row?.group_label || "").slice(0, 240), metrics: row?.metrics || {}, record_count: Number(row?.record_count || 0), response_ids: Array.isArray(row?.response_ids) ? row.response_ids.slice(0, 250) : []
    })) : []
  }));
}

function compactAnalysisRows(result) {
  if (result?.kind !== "ad-hoc-analysis" || !Array.isArray(result.rows)) return [];
  return result.rows.slice(0, 30).map(row => ({
    group: row?.group || {},
    group_label: String(row?.group_label || "").slice(0, 300),
    metrics: row?.metrics || {},
    record_count: Number(row?.record_count || 0),
    response_ids: Array.isArray(row?.response_ids) ? row.response_ids.slice(0, 60) : []
  }));
}

function compactAnalysisPipelines(result) {
  if (result?.kind !== "ad-hoc-analysis" || !Array.isArray(result.pipelines)) return [];
  return result.pipelines.slice(0, 8).map(pipeline => ({
    pipeline_id: String(pipeline?.pipeline_id || "").slice(0, 80),
    label: String(pipeline?.label || "").slice(0, 160),
    eligibleRowCount: Number(pipeline?.eligibleRowCount || 0),
    rows: Array.isArray(pipeline?.rows) ? pipeline.rows.slice(0, 12).map(row => ({
      group: row?.group || {},
      group_label: String(row?.group_label || "").slice(0, 240),
      metrics: row?.metrics || {},
      record_count: Number(row?.record_count || 0)
    })) : []
  }));
}

function compactProvenance(value) {
  if (!value || typeof value !== "object") return null;
  return {
    sources: Array.isArray(value.sources) ? value.sources.slice(0, 8) : [],
    source_version: value.source_version || "",
    source_etag: String(value.source_etag || "").slice(0, 160),
    source_loaded_at: value.source_loaded_at || "",
    source_row_count: Number(value.source_row_count || 0),
    eligible_row_count: Number(value.eligible_row_count || 0),
    dedupe_count: Number(value.dedupe_count || 0),
    filters: compactStructuredValue(value.filters || [], { maxDepth: 5, maxString: 500, maxArray: 40, maxKeys: 40 }),
    date_basis: String(value.date_basis || "").slice(0, 120),
    grouping: compactStructuredValue(value.grouping || [], { maxDepth: 4, maxString: 240, maxArray: 40, maxKeys: 30 }),
    metrics: compactStructuredValue(value.metrics || [], { maxDepth: 5, maxString: 500, maxArray: 40, maxKeys: 40 }),
    generated_at: value.generated_at || "",
    plan_id: value.plan_id || "",
    execution_id: value.execution_id || "",
    replan_count: Number(value.replan_count || 0),
    timing_ms: value.timing_ms || {}
  };
}

function compactCanonicalResult(value) {
  if (!value || typeof value !== "object") return null;
  return {
    request_id: String(value.request_id || "").slice(0, 220),
    interpretation: compactStructuredValue(value.interpretation || null, { maxDepth: 6, maxString: 800, maxArray: 30, maxKeys: 60 }),
    warnings: Array.isArray(value.warnings) ? value.warnings.slice(0, 20).map(item => String(item).slice(0, 300)) : [],
    data_quality: compactStructuredValue(value.data_quality || {}, { maxDepth: 5, maxString: 500, maxArray: 30, maxKeys: 50 }),
    lineage: {
      source: String(value?.lineage?.source || "").slice(0, 160),
      cache_timestamp: String(value?.lineage?.cache_timestamp || "").slice(0, 80),
      record_ids: Array.isArray(value?.lineage?.record_ids) ? value.lineage.record_ids.slice(0, 120) : []
    }
  };
}

function compactResultScope(result) {
  const metadata = result?.metadata || {};
  return {
    account: metadata.account || "",
    person: metadata.person || "",
    total: Number.isFinite(metadata.total) ? metadata.total : null,
    meeting: Number.isFinite(metadata.meeting) ? metadata.meeting : null,
    nda: Number.isFinite(metadata.nda) ? metadata.nda : null,
    rfq: Number.isFinite(metadata.rfq) ? metadata.rfq : null,
    groupBy: metadata.groupBy || "",
    metrics: Array.isArray(metadata.metrics) ? metadata.metrics.slice(0, 12) : [],
    actorScope: metadata.actorScope?.kind || ""
  };
}

function updateTopicStack(existing, previousActivePlan, nextActivePlan) {
  const stack = Array.isArray(existing) ? existing.map(compactPlan).filter(Boolean).slice(-MAX_TOPIC_STACK) : [];
  const meta = nextActivePlan?.conversationMeta || {};

  if (meta.pushTopic && previousActivePlan) {
    const previous = compactPlan(previousActivePlan);
    const previousKey = planKey(previous);
    if (previous && (!stack.length || planKey(stack.at(-1)) !== previousKey)) stack.push(previous);
  }

  if (meta.popTopic && stack.length) stack.pop();
  return stack.slice(-MAX_TOPIC_STACK);
}

function planKey(plan) {
  if (!plan) return "";
  return JSON.stringify({
    intent: plan.intent || "",
    accounts: plan.accounts || [],
    people: plan.people || [],
    period: plan.period || null,
    analysis: plan.analysis || null,
    queryPlan: plan.queryPlan || null
  });
}

function compactReferenceFrame(frame) {
  const value = frame && typeof frame === "object" ? frame : emptyReferenceFrame();
  return {
    items: Array.isArray(value.items)
      ? value.items.slice(0, 50).map(item => ({
          type: String(item?.type || ""),
          value: String(item?.value || "").slice(0, 180),
          label: String(item?.label || item?.value || "").slice(0, 220),
          position: Number(item?.position || 0),
          responseId: String(item?.responseId || ""),
          responseIds: Array.isArray(item?.responseIds) ? [...new Set(item.responseIds.filter(Boolean))].slice(0, 40) : []
        })).filter(item => item.value)
      : [],
    accounts: Array.isArray(value.accounts) ? [...new Set(value.accounts.filter(Boolean))].slice(0, 30) : [],
    people: Array.isArray(value.people) ? [...new Set(value.people.filter(Boolean))].slice(0, 30) : [],
    responseIds: Array.isArray(value.responseIds) ? [...new Set(value.responseIds.filter(Boolean))].slice(0, 120) : []
  };
}

function emptyReferenceFrame() {
  return { items: [], accounts: [], people: [], responseIds: [] };
}

function compactSocialContext(value) {
  const item = value && typeof value === "object" ? value : {};
  return {
    lastIntent: String(item.lastIntent || "").slice(0, 40),
    lastMode: String(item.lastMode || "").slice(0, 40),
    lastReply: sanitizeResponse(item.lastReply || "").slice(0, 900),
    turnCount: Math.max(0, Math.min(9999, Number(item.turnCount || 0) || 0)),
    updatedAt: Number(item.updatedAt || 0) || 0
  };
}

function redactPhoneLike(match) {
  const value = String(match || "");
  // ISO/range dates are business context, not phone numbers.
  if (/\b\d{4}-\d{2}-\d{2}\b/.test(value)) return value;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 10 ? "[phone]" : value;
}

function sanitizeResponse(value) {
  return String(value || "")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, match => match.replace(/\D/g, "").length >= 10 ? "[phone]" : match)
    .trim()
    .slice(0, MAX_LAST_RESPONSE);
}

function isCompactMemoryResult(result) {
  return Boolean(result && result.scope && !Array.isArray(result.rows));
}

function memoryKey(context) {
  const descriptor = conversationDescriptor(context);
  const team = String(context?.teamId || context?.team_id || "default-team").trim() || "default-team";
  return `${PREFIX}${team}:${descriptor.conversationKey}`;
}

function rootMemoryKey(context) {
  const descriptor = conversationDescriptor({ ...context, threadTs: "" });
  const team = String(context?.teamId || context?.team_id || "default-team").trim() || "default-team";
  return `${PREFIX}${team}:${descriptor.conversationKey}`;
}

function parentSnapshotKey(context, parentTs) {
  const channelId = String(context?.channelId || "unknown-channel").trim() || "unknown-channel";
  const requesterId = String(context?.userId || context?.actorId || context?.botId || "unknown-actor").trim() || "unknown-actor";
  const team = String(context?.teamId || context?.team_id || "default-team").trim() || "default-team";
  return `${PREFIX}${team}:${channelId}:parent:${String(parentTs || "").trim()}:${requesterId}`;
}

function conversationDescriptor(context = {}) {
  const channelId = String(context?.channelId || "unknown-channel").trim() || "unknown-channel";
  const requesterId = String(context?.userId || context?.actorId || context?.botId || "unknown-actor").trim() || "unknown-actor";
  const threadTs = String(context?.threadTs || "").trim();
  const conversationKey = threadTs
    ? `${channelId}:thread:${threadTs}:${requesterId}`
    : `${channelId}:root:${requesterId}`;
  return { conversationKey, channelId, threadTs, parentTs: threadTs, requesterId };
}

function stateForConversation(memory, descriptor, patch = {}) {
  const value = memory && typeof memory === "object" ? memory : emptyMemory();
  return withAliases({
    ...value,
    ...patch,
    schema: MEMORY_SCHEMA,
    conversationKey: descriptor.conversationKey,
    channelId: descriptor.channelId,
    threadTs: descriptor.threadTs,
    parentTs: descriptor.parentTs,
    requesterId: descriptor.requesterId
  });
}

function memoryFromAnswerEnvelope(envelope, descriptor) {
  const plan = envelope?.planSnapshot || envelope?.queryPlanSnapshot || null;
  const result = envelope?.resultSnapshot || null;
  const referenceFrame = result ? buildReferenceFrame(result) : emptyReferenceFrame();
  return withAliases({
    schema: MEMORY_SCHEMA,
    version: 0,
    conversationKey: descriptor.conversationKey,
    channelId: descriptor.channelId,
    threadTs: descriptor.threadTs,
    parentTs: descriptor.parentTs,
    requesterId: descriptor.requesterId,
    updatedAt: Date.now(),
    turnId: "",
    lastTurnKind: "business",
    activePlanId: String(envelope?.planId || ""),
    lastAnswerId: String(envelope?.answerId || ""),
    lastAnswerRequestTs: String(envelope?.requestMessageTs || ""),
    lastBusinessIntent: String(envelope?.intent || plan?.intent || ""),
    lastEntityContext: compactEntityContext(plan, null),
    lastPeriodContext: compactPeriodContext(plan?.period || null),
    activePlan: compactPlan(plan),
    lastResult: compactResult(result, referenceFrame),
    lastResponse: sanitizeResponse(envelope?.summary || ""),
    responseBase: sanitizeResponse(envelope?.summary || ""),
    responseMode: "inherited-answer",
    pendingDialogue: null,
    socialContext: compactSocialContext(null),
    referenceFrame: compactReferenceFrame(referenceFrame),
    topicStack: [],
    pendingClarification: null,
    recentTurns: []
  });
}

function legacyMemoryKey(context) {
  const threadScope = context?.threadTs ? `:thread:${context.threadTs}` : "";
  const actor = context?.userId || context?.botId || "unknown-actor";
  return `${PREFIX}${context?.channelId || ""}:${actor}${threadScope}`;
}

function normalizeMemory(value) {
  if (!isUsableMemory(value)) return emptyMemory();

  const activePlan = value.activePlan || value.lastPlan || null;
  const pendingClarification = value.pendingClarification || value.pending || null;

  const referenceFrame = compactReferenceFrame(value.referenceFrame || value.lastResult?.referenceFrame || emptyReferenceFrame());
  return withAliases({
    schema: MEMORY_SCHEMA,
    version: Math.max(0, Number(value.version || 0) || 0),
    conversationKey: String(value.conversationKey || ""),
    channelId: String(value.channelId || ""),
    threadTs: String(value.threadTs || ""),
    parentTs: String(value.parentTs || ""),
    requesterId: String(value.requesterId || ""),
    updatedAt: Number(value.updatedAt || 0),
    turnId: String(value.turnId || ""),
    lastTurnKind: value.lastTurnKind === "social" ? "social" : value.lastTurnKind === "business" ? "business" : "",
    activePlanId: String(value.activePlanId || activePlan?.queryPlan?.plan_id || activePlan?.intelligenceMeta?.plan_id || ""),
    lastAnswerId: String(value.lastAnswerId || ""),
    lastAnswerRequestTs: String(value.lastAnswerRequestTs || ""),
    lastBusinessIntent: String(value.lastBusinessIntent || activePlan?.intent || ""),
    lastEntityContext: compactEntityContext(value.lastEntityContext || activePlan, null),
    lastPeriodContext: compactPeriodContext(value.lastPeriodContext || activePlan?.period || null),
    activePlan: compactPlan(activePlan),
    lastResult: compactResult(value.lastResult, referenceFrame),
    lastResponse: sanitizeResponse(value.lastResponse || ""),
    responseBase: sanitizeResponse(value.responseBase || value.lastResponse || ""),
    responseMode: String(value.responseMode || "").slice(0, 40),
    pendingDialogue: compactDialogue(value.pendingDialogue),
    socialContext: compactSocialContext(value.socialContext),
    referenceFrame,
    topicStack: Array.isArray(value.topicStack) ? value.topicStack.map(compactPlan).filter(Boolean).slice(-MAX_TOPIC_STACK) : [],
    pendingClarification: pendingClarification ? compactPlan(pendingClarification) : null,
    recentTurns: Array.isArray(value.recentTurns) ? value.recentTurns.slice(-MAX_RECENT_TURNS) : []
  });
}

function withAliases(memory) {
  const value = { ...memory };
  // Compatibility aliases remain readable at runtime, but they are deliberately
  // non-enumerable so Durable Object/KV JSON persistence does not serialize a
  // second copy of ACTIVE_PLAN/PENDING state on every turn. normalizeMemory()
  // recreates these aliases after loading older or canonical-only snapshots.
  Object.defineProperties(value, {
    lastPlan: { value: memory.activePlan || null, enumerable: false, configurable: true },
    pending: { value: memory.pendingClarification || null, enumerable: false, configurable: true },
    lastQuestion: { value: memory.recentTurns?.at(-1)?.question || "", enumerable: false, configurable: true }
  });
  return value;
}

function emptyMemory() {
  return withAliases({
    schema: MEMORY_SCHEMA,
    version: 0,
    conversationKey: "",
    channelId: "",
    threadTs: "",
    parentTs: "",
    requesterId: "",
    updatedAt: 0,
    turnId: "",
    lastTurnKind: "",
    activePlanId: "",
    lastAnswerId: "",
    lastAnswerRequestTs: "",
    lastBusinessIntent: "",
    lastEntityContext: null,
    lastPeriodContext: null,
    activePlan: null,
    lastResult: null,
    lastResponse: "",
    responseBase: "",
    responseMode: "",
    pendingDialogue: null,
    socialContext: compactSocialContext(null),
    referenceFrame: emptyReferenceFrame(),
    topicStack: [],
    pendingClarification: null,
    recentTurns: []
  });
}

function isUsableMemory(value) {
  return Boolean(
    value &&
    typeof value === "object" &&
    (value.schema === MEMORY_SCHEMA || LEGACY_MEMORY_SCHEMAS.has(value.schema)) &&
    Number.isFinite(Number(value.updatedAt || 0))
  );
}

function newestMemory(...values) {
  return values
    .filter(isUsableMemory)
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))[0] || null;
}

function hasStrongConversationState(env) {
  return Boolean(env?.CONVERSATION_STATE);
}

function getStrongStub(env, key) {
  const namespace = env?.CONVERSATION_STATE;
  if (!namespace) return null;
  if (typeof namespace.getByName === "function") return namespace.getByName(key);
  if (typeof namespace.idFromName === "function" && typeof namespace.get === "function") {
    return namespace.get(namespace.idFromName(key));
  }
  return null;
}

async function readStrongMemory(env, key) {
  const stub = getStrongStub(env, key);
  if (!stub) return null;
  const response = await stub.fetch("https://conversation-state.local/state", { method: "GET" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Conversation state read failed (${response.status}).`);
  return response.json();
}

async function writeStrongMemory(env, key, value, ttl, expectedVersion = null) {
  const stub = getStrongStub(env, key);
  if (!stub) throw new Error("CONVERSATION_STATE binding is invalid.");

  const attempt = async expected => stub.fetch("https://conversation-state.local/state", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ memory: value, ttlSeconds: ttl, expectedVersion: expected })
  });

  let expected = expectedVersion;
  for (let tries = 0; tries < 6; tries += 1) {
    const response = await attempt(expected);
    if (response.ok) return response.json().catch(() => ({}));
    if (response.status !== 409) throw new Error(`Conversation state write failed (${response.status}).`);

    const conflict = await response.json().catch(() => ({}));
    const current = conflict?.memory || await readStrongMemory(env, key);
    if (current && compareTurnIds(value?.turnId, current?.turnId) <= 0) {
      return { ok: true, ignoredOlderTurn: true, version: Number(current.version || conflict.currentVersion || 0), memory: current };
    }
    expected = Number(conflict?.currentVersion || current?.version || 0);
  }

  // The analytical work must not be dropped because another event repeatedly
  // won the tiny state-write race. One final DO-serialized save relies on the
  // existing Slack turn-order guard to accept only a genuinely newer turn.
  const finalResponse = await attempt(null);
  if (!finalResponse.ok) throw new Error(`Conversation state write failed (${finalResponse.status}).`);
  return finalResponse.json().catch(() => ({}));
}

function compareTurnIds(left, right) {
  const a = Number.parseFloat(String(left || ""));
  const b = Number.parseFloat(String(right || ""));
  if (Number.isFinite(a) && Number.isFinite(b)) return a === b ? 0 : a < b ? -1 : 1;
  return String(left || "").localeCompare(String(right || ""));
}

async function deleteStrongMemory(env, key) {
  const stub = getStrongStub(env, key);
  if (!stub) return;
  const response = await stub.fetch("https://conversation-state.local/state", { method: "DELETE" });
  if (!response.ok && response.status !== 404) {
    throw new Error(`Conversation state clear failed (${response.status}).`);
  }
}

async function readKvMemory(env, key) {
  const kv = getKv(env);
  if (!kv) return null;
  try {
    return await kv.get(key, { type: "json" });
  } catch (error) {
    console.warn("Chuck 3.3.0-alpha.2.5 conversation KV read failed:", error);
    return null;
  }
}

async function writeKvMemory(env, key, value, ttl) {
  const kv = getKv(env);
  if (!kv) return;
  try {
    await kv.put(key, JSON.stringify(value), { expirationTtl: ttl });
  } catch (error) {
    console.warn("Chuck 3.3.0-alpha.2.5 conversation KV write failed:", error);
  }
}

async function deleteKvMemory(env, key) {
  const kv = getKv(env);
  if (!kv) return;
  try {
    await kv.delete(key);
  } catch (error) {
    console.warn("Chuck 3.3.0-alpha.2.5 conversation KV delete failed:", error);
  }
}

function getKv(env) {
  return env?.CHUCK_CACHE || env?.MICROSOFT_AUTH || null;
}
