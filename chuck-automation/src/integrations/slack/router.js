// ======================================================
// CHUCK 3.3.0-alpha.2.5 / PHASE 1 - SLACK ROUTER
// ======================================================
// - Same feature router for DMs and @mentions.
// - Replies inside the same Slack thread when thread_ts is present.
// - Trusted bots are processed only when they explicitly mention Chuck.
// - Claude keeps canonical app_mention routing. Viktor may use bot_message
//   events because that is what his Slack app emits in the current workflow.
// - Message fingerprint de-duplication protects against paired Slack events.
// ======================================================

import {
  createSlackContext
} from "../../core/context.js";

import {
  ensureRequestId
} from "../../core/contracts.js";

import {
  routeIntent
} from "../../core/intentRouter.js";
import { isReservedStandaloneCommand } from "../../core/commandPriority.js";
import { classifyTurnType, TURN_TYPES } from "../../core/turnType.js";
import { reply } from "../../actions/slack/reply.js";
import {handleCqiReviewThread} from "./cqiReviewRouter.js";

import {
  logInfo
} from "../../core/logger.js";

import {
  evaluateBotEvent,
  getTrustedAgentName,
  getTrustedBotConversationKey,
  getTrustedBotIdentityKey,
  getTrustedBotRateLimits,
  getTrustedBotTurnLimit,
  isBotEvent,
  isTrustedBotEvent
} from "./trustedBots.js";

import {
  claimRuntimeKey,
  completeRuntimeKeyClaim,
  consumeRuntimeCounter
} from "../../infrastructure/durableRuntimeState.js";

import {
  classifySlackEventRelevance
} from "./relevance.js";
import { hasAnswerForMessage } from "../../memory/answerEnvelope.js";
import { buildRequestContext } from "../../core/requestContext.js";

import {
  hasActiveCleanerSessionForEvent
} from "../../features/coe-cleaner/session.js";

import {
  hasActiveBridgeUpsertSessionForEvent
} from "../../features/coe-cleaner/bridgeUpsertSession.js";

import {
  hasActiveReuseSessionForEvent
} from "../../features/coe/reuse/session.js";

import {
  hasActiveOutreachSessionForEvent
} from "../../features/coe/outreach/session.js";

import {
  hasPendingCleanerControlForEvent
} from "../../features/coe-cleaner/control.js";

import {
  applyLearnedAliases
} from "../../learning/registry.js";

import {
  initializeRequestLifecycle,
  markRequestFailed,
  markRequestProcessing,
  markRequestReplied,
  requestIdentity,
  writeRequestLifecycle
} from "../../infrastructure/requestLifecycle.js";

const recentDedupClaims = new Map();
const fallbackTrustedBotBudgets = new Map();
const DEDUP_TTL_MS = 10 * 60 * 1000;

export async function handleSlackEvent(payload, env, testHooks = null, runtime = null) {
  const event = payload?.event;
  if (!event) return;

  const botEvent = isBotEvent(event);
  const botDecision = evaluateBotEvent(event, env);

  if (!botDecision.process) {
    logInfo("bot_event_ignored", {
      reason: botDecision.reason,
      ...eventLog(event)
    });
    return;
  }

  const relevance = classifySlackEventRelevance(event, env);

  // A COE_Cleaner session may start with an @mention in a channel and then
  // receive spreadsheet uploads as ordinary message events without another
  // mention. Only an already-active per-user/per-channel cleaner session gets
  // this narrow relevance bypass. It uses Durable Object state, never KV.
  let cleanerContinuation = false;
  let bridgeUpsertContinuation = false;
  let reuseContinuation = false;
  let outreachContinuation = false;
  let cleanerAdminContinuation = false;
  let threadAnswerContinuation = false;
  if (!relevance.process) {
    // These continuation probes are independent. Running them sequentially
    // made irrelevant channel traffic occupy request-pipeline consumers while
    // waiting on several Durable Object lookups one after another.
    const threadContinuationEligible = Boolean(
      !botEvent && event?.user && event?.thread_ts && event?.channel
    );
    const checks = await Promise.allSettled([
      hasActiveCleanerSessionForEvent(event, env),
      hasActiveBridgeUpsertSessionForEvent(event, env),
      hasActiveReuseSessionForEvent(event, env),
      hasActiveOutreachSessionForEvent(event, env),
      hasPendingCleanerControlForEvent(event, env),
      threadContinuationEligible
        ? hasAnswerForMessage({
            env,
            teamId: payload?.team_id || "",
            channelId: event.channel,
            userId: event.user,
            actorId: event.user
          }, event.channel, event.thread_ts)
        : Promise.resolve(false)
    ]);

    const value = index => checks[index]?.status === "fulfilled"
      ? Boolean(checks[index].value)
      : false;
    cleanerContinuation = value(0);
    bridgeUpsertContinuation = value(1);
    reuseContinuation = value(2);
    outreachContinuation = value(3);
    cleanerAdminContinuation = value(4);
    threadAnswerContinuation = value(5);

    const warnings = [
      "COE Cleaner continuation relevance check failed:",
      "Bridge_Upsert continuation relevance check failed:",
      "COE_Reuse continuation relevance check failed:",
      "Outreach_Update continuation relevance check failed:",
      "COE Cleaner admin-control relevance check failed:",
      "Chuck thread-answer relevance lookup failed:"
    ];
    checks.forEach((result, index) => {
      if (result?.status === "rejected") console.warn(warnings[index], result.reason);
    });
  }

  if (!relevance.process && !cleanerContinuation && !bridgeUpsertContinuation && !reuseContinuation && !outreachContinuation && !cleanerAdminContinuation && !threadAnswerContinuation) {
    logInfo("slack_event_irrelevant", {
      reason: relevance.reason,
      ...eventLog(event)
    });
    return;
  }

  if (!env.SLACK_BOT_TOKEN) {
    throw new Error("SLACK_BOT_TOKEN is not configured.");
  }

  const queueAttempt = Math.max(1, Number(runtime?.queueAttempt || 1));
  if (testHooks
    ? await isDuplicateEvent(payload, env, { retryAttempt: queueAttempt })
    : await isDuplicateEvent(payload, env, { requireDurable: true, retryAttempt: queueAttempt })) {
    logInfo("duplicate_slack_event_ignored", {
      eventId: payload.event_id || "",
      ...eventLog(event)
    });
    return;
  }

  if (botEvent) {
    const budget = await consumeTrustedBotBudget(event, env);
    if (!budget.allowed) {
      logInfo("trusted_bot_budget_reached", {
        reason: budget.reason,
        ...eventLog(event)
      });
      await completeSlackDedup(payload, env).catch(error => console.warn("Slack dedupe completion failed after trusted-bot budget terminal:", error));
      return;
    }
  }

  const context = createSlackContext(event, env, payload);
  context.__requestPipelineExecution = Boolean(runtime?.requestPipelineExecution);
  context.executionCtx = runtime?.executionCtx || null;
  // Test-only network boundary injection. Production never supplies testHooks;
  // this lets release tests traverse the real Slack router + feature registry
  // without posting into operational channels.
  if (typeof testHooks?.postSlackMessage === "function") {
    context.__testPostSlackMessage = testHooks.postSlackMessage;
  }
  if (typeof testHooks?.planObserver === "function") context.__testPlanObserver = testHooks.planObserver;
  if (typeof testHooks?.resultObserver === "function") context.__testResultObserver = testHooks.resultObserver;
  if (typeof testHooks?.runDiagnostics === "function") context.__testRunDiagnostics = testHooks.runDiagnostics;
  if (typeof testHooks?.sendFile === "function") context.__testSendFile = testHooks.sendFile;
  context.requestStartedAt = Date.now();
  context.executionStarted = context.requestStartedAt;
  context.teamId = String(payload?.team_id || context.teamId || "").trim();
  context.eventId = String(payload?.event_id || "").trim();
  context.requestId = context.eventId ? `slack-event:${context.eventId}` : "";
  context.executionIdentity = buildMessageFingerprint(event) || context.eventId || requestIdentity(context);
  ensureRequestId(context);
  Object.assign(context, pickLifecycleIdentity(initializeRequestLifecycle(context, payload)));
  await markRequestProcessing(context, { persist: !context.__requestPipelineExecution });
  context.isMention = relevance.isMention;
  context.threadAnswerContinuation = threadAnswerContinuation;
  context.isCleanerContinuation = cleanerContinuation;
  context.isTrustedBot = botEvent && isTrustedBotEvent(event, env);
  context.trustedAgentName = context.isTrustedBot ? getTrustedAgentName(event) : "";
  // 3.9.8 audience classification is derived from stable Slack actor metadata
  // created at ingress. Message text never upgrades a human into an agent.
  context.trustedAgent = Boolean(context.audience?.trusted_agent || context.isTrustedBot);

  if (context.isTrustedBot) {
    context.agentOriginalText = context.text;
  }

  // Active safe-language aliases improve Chuck for humans and trusted agents.
  // Entity/business candidates never reach this active list.
  context.originalTextBeforeLearning = context.text;
  try {
    const isLearningControl = /^(?:learn\s*:|teach\s+chuck\s*:|correction\s*:|suggest\s+rule\s*:|learning\s+suggestion\s*:|propose\s+rule\s*:|learning\s+status$|show\s+(?:learned\s+)?aliases$|learning\s+suggestions$|learning\s+observations$|show\s+learning\s+registry$|disable\s+learned\s+alias\b|rollback\s+learning\s+version\b|show\s+learned\s+alias\b|learning\s+audit\b)/i.test(context.text.trim());
    const isDeterministicControl = isLearningControl || isReservedStandaloneCommand(context.text);
    const learned = isDeterministicControl
      ? { text: context.text, applied: [] }
      : await applyLearnedAliases(env, context.text);
    context.text = learned.text;
    context.lowerText = learned.text.toLowerCase();
    context.learnedAliasesApplied = learned.applied;
  } catch (error) {
    console.warn("Chuck learned alias application failed:", error);
    context.learnedAliasesApplied = [];
  }

  // One canonical transport/request object is carried through the downstream
  // orchestration chain. Components should not re-guess Slack identity.
  context.conversationKey = context.threadTs
    ? `${context.channelId}:thread:${context.threadTs}:${context.userId || context.actorId || "unknown-actor"}`
    : `${context.channelId}:root:${context.userId || context.actorId || "unknown-actor"}`;
  context.requestContext = buildRequestContext(context, payload);

  logInfo("slack_request_received", {
    eventId: payload.event_id || "",
    slack_event_id: payload.event_id || "",
    requestId: context.requestId,
    request_id: context.requestId,
    execution_id: context.executionId || "",
    logical_response_id: context.logicalResponseId || "",
    dedupe_claim_status: "CLAIMED",
    raw_message_hash: context.rawTextHash || "",
    raw_message: String(context.rawText || "").slice(0, 1000),
    sanitized_message: String(context.text || "").slice(0, 1000),
    active_instruction: String(context.activeInstruction || context.text || "").slice(0, 1000),
    ignored_context_clauses: context.ignoredContextClauses || [],
    negated_action_clauses: context.negatedActionClauses || [],
    actor_id: context.actorId || context.userId || "",
    actor_type: context.actorType || "HUMAN",
    trusted_agent: Boolean(context.trustedAgent),
    audience_mode: context.presentationMode || "HUMAN_DEFAULT",
    type: event.type || "",
    channel: context.channelId,
    user: context.userId,
    botId: event.bot_id || "",
    trustedBot: context.isTrustedBot,
    isDM: context.isDM,
    isMention: context.isMention,
    cleanerContinuation: context.isCleanerContinuation,
    bridgeUpsertContinuation,
    reuseContinuation,
    outreachContinuation,
    cleanerAdminContinuation,
    threadAnswerContinuation,
    isThreadReply: context.isThreadReply,
    threadTs: context.threadTs,
    textLength: context.text.length
  });

  // Optional route hook exists solely so regression tests can exercise the real
  // Slack ingress/dedup pipeline without sending Slack messages or mutating any
  // production system. Production callers omit it and use routeIntent exactly
  // as before.
  const executeRoute = typeof testHooks?.routeIntent === "function"
    ? testHooks.routeIntent
    : routeIntent;
  try {
    // CQI's private review thread is a narrow, gated exception to the normal
    // operational routing; it still runs after signed Slack ingress and durable
    // event de-duplication. Until enabled, this changes nothing in CHUCK.
    const review=testHooks?.routeIntent ? {handled:false}
      : await handleCqiReviewThread(payload,env);
    if(review.handled){
      context.selectedRoute='CQI_SLACK_REVIEW';
      await reply(context,review.message,{responseType:'cqi-review'});
      await completeSlackDedup(payload,env);
      return;
    }
    const routed = await executeRoute(context);
    const deferred = Boolean(context.__responseDeferred);
    if (deferred && Number(context.__outwardDeliveryCount || context.__replyCount || 0) === 0) {
      await writeRequestLifecycle(context, {
        status: "PROCESSING",
        delivery_state: "DEFERRED_TO_REQUEST_PIPELINE",
        deferred_request_id: String(context.__deferredRequestId || context.requestId || ""),
        terminal_state: ""
      });
      logInfo("slack_request_deferred", {
        requestId: context.requestId || "",
        deferredRequestId: context.__deferredRequestId || context.requestId || "",
        route: context.selectedRoute || "MATCHED"
      });
      await completeSlackDedup(payload, env).catch(error => console.warn("Slack dedupe completion failed after deferred routing:", error));
      return;
    }
    if ((!testHooks?.routeIntent || testHooks?.enforceCompletion) && Number(context.__outwardDeliveryCount || context.__replyCount || 0) === 0) {
      if (!routed && isReservedStandaloneCommand(context.text)) {
        await writeRequestLifecycle(context, { route_selected: "NONE", delivery_state: "DETERMINISTIC_ROUTE_MISSING" });
        await reply(context, "I received that control command, but its deterministic route was unavailable. I did not substitute another business action.", { responseType: "control-route-failure" });
      } else if (routed) {
        // A matched production feature owns a response contract. If execution
        // completes without posting anything, make the failure visible rather
        // than leaving a valid Slack request apparently ignored.
        await writeRequestLifecycle(context, { route_selected: context.selectedRoute || "MATCHED", delivery_state: "ROUTE_COMPLETED_WITHOUT_REPLY" });
        await reply(context, "I received that request, but the selected Chuck route finished without a response. I did not substitute or broaden the request.", { responseType: "route-no-reply-failure" });
      } else if (looksLikeBusinessTurn(context.text)) {
        await writeRequestLifecycle(context, { route_selected: "NONE", delivery_state: "BUSINESS_ROUTE_NOT_FOUND" });
        await reply(context, "I received that business request, but I couldn't route it safely. I did not guess, broaden the scope, or run a different query.", { responseType: "business-route-failure" });
      }
    }
    context.executionCompleted = Date.now();
    if (Number(context.__outwardDeliveryCount || context.__replyCount || 0) > 0) {
      await markRequestReplied(context);
      await writeRequestLifecycle(context, {
        terminal_state: "COMPLETED",
        execution_completed_at: new Date(context.executionCompleted).toISOString(),
        duration_ms: Math.max(0, context.executionCompleted - Number(context.requestStartedAt || context.executionCompleted))
      });
      logTerminalRequest(context, "COMPLETED");
    } else {
      await writeRequestLifecycle(context, {
        status: "COMPLETED",
        terminal_state: "IGNORED_BY_POLICY",
        note: "route completed without an outward Slack reply",
        execution_completed_at: new Date(context.executionCompleted).toISOString(),
        duration_ms: Math.max(0, context.executionCompleted - Number(context.requestStartedAt || context.executionCompleted))
      });
      logTerminalRequest(context, "IGNORED_BY_POLICY");
    }
    await completeSlackDedup(payload, env).catch(error => console.warn("Slack dedupe completion failed after terminal routing:", error));
  } catch (error) {
    context.executionCompleted = Date.now();
    const stage = context.errorStage || (context.selectedRoute ? "route_execution" : "routing");
    await markRequestFailed(context, error, { stage });

    // If business execution failed before any Slack delivery and Slack itself
    // is still available, fail visibly rather than letting an accepted request
    // disappear. Slack-post failures cannot be healed by recursively posting.
    if (Number(context.__outwardDeliveryCount || context.__replyCount || 0) === 0 && stage !== "slack_post") {
      try {
        await reply(context, "I couldn't complete that request because Chuck hit an execution error. Nothing was changed. Please retry once; if it repeats, run `Chuck detailed test`.", { responseType: "execution-failure" });
        await writeRequestLifecycle(context, {
          status: "FAILED_WITH_USER_MESSAGE",
          terminal_state: "FAILED_WITH_USER_MESSAGE",
          error_stage: stage,
          execution_completed_at: new Date(context.executionCompleted).toISOString(),
          duration_ms: Math.max(0, context.executionCompleted - Number(context.requestStartedAt || context.executionCompleted))
        });
        logTerminalRequest(context, "FAILED_WITH_USER_MESSAGE", stage);
        await completeSlackDedup(payload, env).catch(dedupError => console.warn("Slack dedupe completion failed after visible failure:", dedupError));
        return;
      } catch (deliveryError) {
        context.errorStage = "slack_post";
        await markRequestFailed(context, deliveryError, { stage: "slack_post" });
        logTerminalRequest(context, "FAILED", "slack_post");
        throw deliveryError;
      }
    }

    logTerminalRequest(context, "FAILED", stage);
    if (Number(context.__outwardDeliveryCount || context.__replyCount || 0) > 0) {
      await completeSlackDedup(payload, env).catch(dedupError => console.warn("Slack dedupe completion failed after partial outward delivery:", dedupError));
    }
    throw error;
  }
}

function logTerminalRequest(context, terminalState, errorStage = "") {
  const ended = Number(context?.executionCompleted || Date.now());
  const started = Number(context?.executionStarted || context?.requestStartedAt || ended);
  logInfo("slack_request_terminal", {
    requestId: context?.requestId || "",
    slackEventId: context?.eventId || "",
    channelId: context?.channelId || "",
    threadTs: context?.threadTs || "",
    senderId: context?.actorId || context?.userId || "",
    conversationKey: context?.conversationKey || "",
    route: context?.selectedRoute || "",
    intent: context?.selectedIntent || "",
    transformationType: context?.transformationType || "",
    planVersion: context?.planVersion || "",
    stateVersionBefore: Number(context?.stateVersionBefore || 0),
    stateVersionAfter: Number(context?.stateVersionAfter || 0),
    executionStarted: started,
    executionCompleted: ended,
    slackPostStarted: Number(context?.slackPostStarted || 0),
    slackPostCompleted: Number(context?.slackPostCompleted || 0),
    terminalState,
    latencyMs: Math.max(0, ended - started),
    errorStage: errorStage || context?.errorStage || ""
  });
}

export function looksLikeBusinessTurn(text) {
  const turnType = classifyTurnType(text);
  if ([
    TURN_TYPES.NEW_QUERY,
    TURN_TYPES.FOLLOWUP_PLAN_EDIT,
    TURN_TYPES.RESULT_EXPANSION,
    TURN_TYPES.RECORD_DRILLDOWN,
    TURN_TYPES.EXPLANATION_REQUEST,
    TURN_TYPES.AUDIT_REQUEST,
    TURN_TYPES.CLARIFICATION_RESPONSE
  ].includes(turnType)) return true;

  const value = String(text || "").trim().toLowerCase();
  return /\b(?:qbos?|meetings?|ratings?|show\s*rate|no\s*shows?|rfqs?|ndas?|accounts?|clients?|sdrs?|coe|apm|atl|team\s+leads?|tls?|slots?|availability|buying\s+signals?|call\s+summaries?|response\s*id|line\s*cards?|cleaner|bridge)\b/.test(value) ||
    /^(?:last|this|next)\s+(?:week|month|year)\??$/.test(value);
}

export async function isDuplicateEvent(payload, env, { requireDurable = false, retryAttempt = 1 } = {}) {
  const eventId = String(payload?.event_id || "").trim();
  const dedupKeys = buildSlackDedupKeys(payload);
  if (!dedupKeys.length) return false;

  const now = Date.now();
  pruneRecentDedupClaims(now);

  // Production relies on the Durable Object lifecycle below. Isolate memory is
  // only a fallback for tests/non-production paths so it can never block a
  // legitimate Queue retry after a platform termination.
  if (!requireDurable) {
    for (const key of dedupKeys) {
      const local = recentDedupClaims.get(key);
      if (local && now - local < DEDUP_TTL_MS && Number(retryAttempt || 1) <= 1) return true;
    }
    for (const key of dedupKeys) recentDedupClaims.set(key, now);
  }

  // Ephemeral Slack idempotency MUST NOT write to Workers KV. The existing
  // SQLite-backed CONVERSATION_STATE Durable Object namespace serializes
  // cross-isolate claims. If any identity is already claimed, this delivery is
  // a duplicate and must not execute.
  try {
    const claims = await Promise.all(dedupKeys.map(key =>
      claimRuntimeKey(env, `slack:${key}`, DEDUP_TTL_MS / 1000, {
        requestId: eventId ? `slack-event:${eventId}` : key,
        claimOwner: eventId || buildMessageFingerprint(payload?.event || {}) || key,
        retryAttempt: Math.max(1, Number(retryAttempt || 1)),
        leaseSeconds: 30
      })
    ));
    if (requireDurable && claims.some(result => !result)) {
      const failure = new Error("CONVERSATION_STATE is required for cross-isolate Slack idempotency.");
      failure.code = "SLACK_DEDUP_UNAVAILABLE";
      throw failure;
    }
    return claims.some(result => Boolean(result?.duplicate));
  } catch (error) {
    if (!requireDurable) {
      console.warn("Slack durable de-duplication unavailable in non-production/test path; using isolate memory:", error);
      return false;
    }
    console.error("Slack durable de-duplication unavailable; refusing execution to prevent duplicate logical replies:", error);
    const failure = new Error("Slack idempotency service is unavailable; request was not executed.");
    failure.code = "SLACK_DEDUP_UNAVAILABLE";
    throw failure;
  }
}


async function completeSlackDedup(payload, env) {
  const eventId = String(payload?.event_id || "").trim();
  const keys = buildSlackDedupKeys(payload);
  if (!keys.length) return false;
  const owner = eventId || buildMessageFingerprint(payload?.event || {}) || keys[0];
  const requestId = eventId ? `slack-event:${eventId}` : keys[0];
  await Promise.all(keys.map(key =>
    completeRuntimeKeyClaim(env, `slack:${key}`, DEDUP_TTL_MS / 1000, { claimOwner: owner, requestId })
  ));
  return true;
}

export function buildSlackDedupKeys(payload) {
  const event = payload?.event || {};
  const eventId = String(payload?.event_id || "").trim();
  const fingerprint = buildMessageFingerprint(event);
  const keys = [];

  // Slack event_id is the primary immutable delivery identity. A stable
  // message identity is also correlated when available so Slack's distinct
  // message/app_mention envelopes for the SAME underlying message cannot both
  // execute. This is not text de-duplication: a separate human message has a
  // different client_msg_id or channel+ts+actor+thread fingerprint even when
  // its sentence is identical.
  if (eventId) keys.push(`event:${eventId}`);
  if (fingerprint) keys.push(`message:${fingerprint}`);
  return [...new Set(keys)];
}

export function buildSlackDedupKey(payload) {
  return buildSlackDedupKeys(payload)[0] || "";
}

export function buildMessageFingerprint(event) {
  const channel = String(event?.channel || "").trim();
  const ts = String(event?.ts || event?.event_ts || "").trim();
  const actor = String(event?.user || event?.bot_id || "").trim();
  const thread = String(event?.thread_ts || "top").trim();
  const clientMsgId = String(event?.client_msg_id || "").trim();

  // A Slack message is identified by stable envelope/message identity, not by
  // its text. This collapses app_mention/message redeliveries even when one
  // envelope contains extra transport decoration. Separate events with the
  // same sentence and different timestamps remain legitimate requests.
  if (channel && clientMsgId && ts && actor) return `${channel}:client:${clientMsgId}:ts:${ts}:actor:${actor}:thread:${thread}`;
  if (!channel || !ts || !actor) return "";
  return `${channel}:${ts}:${actor}:${thread}`;
}

function fnv1a(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function pruneRecentDedupClaims(now) {
  for (const [key, timestamp] of recentDedupClaims.entries()) {
    if (now - timestamp > DEDUP_TTL_MS) recentDedupClaims.delete(key);
  }
}

export async function consumeTrustedBotBudget(event, env) {
  const now = Date.now();
  const identityKey = getTrustedBotIdentityKey(event);
  const limits = getTrustedBotRateLimits(env);
  const maxTurns = getTrustedBotTurnLimit(env);

  const checks = [
    {
      key: `trusted-agent-minute:${identityKey}:${Math.floor(now / 60000)}`,
      limit: limits.perMinute,
      ttlSeconds: 120,
      reason: "per-minute-rate-limit"
    },
    {
      key: `trusted-agent-hour:${identityKey}:${Math.floor(now / 3600000)}`,
      limit: limits.perHour,
      ttlSeconds: 7200,
      reason: "per-hour-rate-limit"
    }
  ];

  if (maxTurns > 0) {
    checks.push({
      key: `trusted-agent-thread:${getTrustedBotConversationKey(event)}`,
      limit: maxTurns,
      ttlSeconds: 60 * 60,
      reason: "per-thread-turn-limit"
    });
  }

  for (const check of checks) {
    try {
      const result = await consumeRuntimeCounter(env, check.key, check.limit, check.ttlSeconds);
      if (result && !result.allowed) {
        return { allowed: false, reason: check.reason, count: result.count, limit: check.limit };
      }
      if (result) continue;
    } catch (error) {
      console.warn("Trusted-agent Durable Object budget unavailable; using isolate memory:", error);
    }

    if (!consumeFallbackBudget(check.key, check.limit, check.ttlSeconds, now)) {
      return { allowed: false, reason: check.reason, limit: check.limit };
    }
  }

  return { allowed: true, reason: "within-budget" };
}

// Backward-compatible export for older tests/importers. In 3.10 this method
// now applies the complete trusted-agent budget rather than only a thread cap.
export async function consumeTrustedBotTurn(event, env) {
  const result = await consumeTrustedBotBudget(event, env);
  return result.allowed;
}

function consumeFallbackBudget(key, limit, ttlSeconds, now) {
  const ttlMs = Math.max(60, Number(ttlSeconds || 60)) * 1000;
  const existing = fallbackTrustedBotBudgets.get(key);
  const current = existing && now - existing.updatedAt < ttlMs
    ? existing.count
    : 0;

  if (current >= limit) return false;

  fallbackTrustedBotBudgets.set(key, {
    count: current + 1,
    updatedAt: now
  });

  if (fallbackTrustedBotBudgets.size > 2000) {
    for (const [storedKey, value] of fallbackTrustedBotBudgets.entries()) {
      if (now - Number(value?.updatedAt || 0) > 2 * 60 * 60 * 1000) {
        fallbackTrustedBotBudgets.delete(storedKey);
      }
    }
  }

  return true;
}

function pickLifecycleIdentity(value = {}) {
  return {
    requestId: value.request_id,
    executionId: value.execution_id,
    logicalResponseId: value.logical_response_id
  };
}

function eventLog(event) {
  return {
    botId: event?.bot_id || "",
    user: event?.user || "",
    channel: event?.channel || "",
    thread: event?.thread_ts || event?.ts || "",
    type: event?.type || ""
  };
}
