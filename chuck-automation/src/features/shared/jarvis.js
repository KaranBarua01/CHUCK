// ======================================================
// CHUCK 3.3.0-alpha.2.5 - BUSINESS ANALYST + DIALOGUE MANAGER
// ======================================================

import {
  getQfrConfig
} from "../../config.js";

import {
  buildCanonicalResult
} from "../../core/contracts.js";

import {
  validateBusinessResult,
  validatePlanRequiredFilters
} from "../../core/filterSafety.js";

import {
  auditBusinessTurn
} from "../../learning/auditor.js";

import {
  recordLearningFeedback,
  recordLearningObservation
} from "../../learning/registry.js";

import {
  reply
} from "../../actions/slack/reply.js";

import {
  loadD1DirectorySnapshot,
  loadD1AnalysisSnapshot
} from "../qbo-d1/operationalReader.js";

import {
  executeBusinessPlan
} from "../../brains/analysis/index.js";

import {
  resolveAccountPhrase,
  resolvePersonPhrase
} from "../../brains/analysis/entities.js";

import {
  composeBusinessResponse
} from "../../ai/composer.js";

import {
  buildNextDialogue
} from "../../conversation/dialogue.js";

import {
  looksLikeBusinessQuestion,
  planBusinessQuestion
} from "../../ai/planner.js";

import {
  clearConversationMemory,
  isExplicitBusinessFollowUp,
  loadConversationMemory,
  saveConversationMemory
} from "../../memory/conversation.js";

import {
  hasExplicitMeetingOpsIntent,
  hasExplicitQboIntent,
  isReservedStandaloneCommand
} from "../../core/commandPriority.js";

import { PROVENANCE_STATUSES, recordBusinessProvenance } from "../../memory/provenance.js";
import { validateCanonicalResultInvariants, validateRenderedBusinessText } from "../../core/resultSafety.js";
import { classifyAnalyticalIntent } from "../../intelligence/planner.js";
import { bindResultContext } from "../../intelligence/resultContext.js";
import { isNaturalReadOnlyBusinessCandidate } from "../../conversation/naturalBusinessLanguage.js";
import { buildQualityResponse } from "../../presentation/responseQuality.js";
import { buildAnswerMessageBlocks } from "../../integrations/slack/responseActions.js";
import { enqueueBusinessPlan, hasRequestPipeline } from "../../infrastructure/requestPipeline.js";
import { isAdminMutationIntent } from "../../conversation/routing/adminMutationGate.js";

const JARVIS_READ_DEADLINE_MS = 45_000;

export default {
  id: "jarvis-business-analyst",
  label: "business intelligence",
  priority: 2100,
  agentAccess: "read",
  exposeErrors: true,

  async match(context) {
    // Organization/mapping mutations are never analytical reads. Reserve them
    // for Mapping Admin even when natural-language grammar needs clarification.
    if (isAdminMutationIntent(context.text)) return false;

    // Explicit system/Help/Cleaner/Learning/record commands own their turns.
    // In particular, a stale pending clarification must not make Jarvis claim
    // `Help 7`, `Chuck detailed test`, `full record 384`, etc.
    if (isReservedStandaloneCommand(context.text)) return false;

    // A genuine confirmation/status request has its own deterministic Meeting
    // Ops handler. Explicit QBO wording always remains business analytics.
    if (hasExplicitMeetingOpsIntent(context.text) && !hasExplicitQboIntent(context.text)) return false;

    // 3.9.94ph1: high-confidence read-only natural language is normalized by
    // the existing business planner, so it keeps Jarvis ownership rather than
    // being preempted by the broader ad-hoc Intelligence Core classifier.
    if (isNaturalReadOnlyBusinessCandidate(context.text) && looksLikeBusinessQuestion(context.text)) return true;

    // 3.9.7.5 route-contract gate: novel/special analytical objectives belong
    // to the Intelligence Core. Jarvis may claim only when its deterministic
    // business contract actually matches.
    const analyticalRoute = classifyAnalyticalIntent(context.text);
    if (analyticalRoute.route === "intelligence-core") return false;

    if (looksLikeBusinessQuestion(context.text)) return true;

    // Generic opinion wording is social by default, but when the subject is a
    // real QFR account/person it remains a business-intelligence question.
    if (/\b(?:what do you think about|what(?:'s| is) your take on|tell me about)\b/i.test(context.text)) {
      const snapshot = await loadD1DirectorySnapshot(context.env);
      if (resolveAccountPhrase(context.text, snapshot) || resolvePersonPhrase(context.text || context.sanitizedRawText, snapshot)) {
        return true;
      }
    }

    const memory = await loadConversationMemory(context);

    // A pending clarification may be answered with a short entity/date.
    if (memory.pending && context.text.split(/\s+/).length <= 6) {
      return true;
    }

    // Do not route every short casual reply through the business planner.
    // Only explicit follow-ups inherit business context.
    return Boolean((memory.activePlan || memory.lastPlan) && isExplicitBusinessFollowUp(context.text, memory));
  },

  async run(context) {
    const reset = /^(?:start over|new question|clear context|forget that|reset context|reset conversation)$/i.test(String(context?.text || "").trim());
    if (!reset && !context?.__requestPipelineExecution && hasRequestPipeline(context?.env)) {
      const queued = await enqueueBusinessPlan(context);
      if (queued?.queued) {
        context.__responseDeferred = true;
        context.__deferredRequestId = String(queued.requestId || context.requestId || "");
        return { deferred: true, requestId: queued.requestId };
      }
    }
    return runJarvisBusinessTurn(context, { stage: "FULL" });
  }
};

export async function runJarvisPipelineStage(stage, context, payload = {}) {
  return runJarvisBusinessTurn(context, {
    stage: String(stage || "FULL").toUpperCase(),
    plan: payload?.plan || null,
    result: payload?.result || null
  });
}

async function runJarvisBusinessTurn(context, options = {}) {
    const config = getQfrConfig(context.env);
    const readDeadline = createReadDeadline(context);
    const withinDeadline = (promise, stageName) => awaitReadStage(context, promise, readDeadline, stageName);
    const stage = String(options?.stage || "FULL").toUpperCase();

    if (stage === "FULL" && /^(?:start over|new question|clear context|forget that|reset context|reset conversation)$/i.test(context.text.trim())) {
      await clearConversationMemory(context);
      await reply(context, "Conversation context cleared. What do you want to look at next?");
      return { status: "completed" };
    }

    let snapshot = null;
    let memory = null;
    let plan = options?.plan || null;
    let result = options?.result || null;

    if (stage === "PRESENT") {
      memory = await withinDeadline(loadConversationMemory(context), "conversation-state");
      if (!plan || !result) throw new Error("Chuck BUSINESS_PRESENT requires staged plan and result.");
    } else if (!plan) {
      // p0.7: planning needs only the lightweight D1 account/person directory.
      // QBO rows are not loaded until a validated plan defines the candidate scope.
      [snapshot, memory] = await withinDeadline(Promise.all([
        loadD1DirectorySnapshot(context.env),
        loadConversationMemory(context)
      ]), "d1-directory-and-conversation-state");

      plan = await withinDeadline(planBusinessQuestion(
        context,
        snapshot,
        memory
      ), "planning");
    } else {
      memory = await withinDeadline(loadConversationMemory(context), "conversation-state");
    }

    context.selectedIntent = String(plan?.intent || "");
    context.transformationType = String(plan?.conversationMeta?.source || plan?.conversationMeta?.operation || "");
    context.planVersion = String(plan?.semanticContract?.version || plan?.requestContract?.version || "");

    if ((stage === "FULL" || stage === "PLAN") && typeof context?.__testPlanObserver === "function") {
      await context.__testPlanObserver(structuredCloneSafe(plan));
    }

    if (stage === "PRESENT") {
      // Result was validated in BUSINESS_ANALYZE. Continue at composition/state/post.
    } else {
    // 3.9.8.5 fail-closed entity gate. An explicit unresolved entity is not
    // equivalent to "no filter" and never reaches business execution.
    const unresolvedRequired = (plan?.requiredConstraints || []).filter(item => item?.required && !["MATCHED", "SENTINEL"].includes(String(item?.resolution_status || "").toUpperCase()));
    if (unresolvedRequired.length) {
      const clarificationMessage = plan?.clarification?.message || `I couldn't resolve '${unresolvedRequired[0]?.raw_text || "that entity"}' safely. Which person or account did you mean? I did not run a broader query.`;

      // 3.9.9: fail-closed does not mean conversational dead-end. Persist the
      // incomplete typed plan before the clarification is visible so a quick
      // `yes`, `no`, or corrected entity can resume the exact original request
      // without losing period/metric/grouping/date-basis context.
      if (plan?.clarification) {
        await saveConversationMemory(
          context,
          {
            previousMemory: memory,
            activePlan: memory.activePlan || memory.lastPlan || null,
            lastResult: memory.lastResult || null,
            lastResponse: clarificationMessage,
            responseBase: clarificationMessage,
            responseMode: "clarification",
            pendingDialogue: null,
            pendingClarification: {
              ...plan,
              pendingField: plan.clarification.field || "entity"
            },
            deferProvenance: true
          },
          config.conversationTtlSeconds
        );
      }

      await replyAndRecordFailure(context, plan, {
        status: PROVENANCE_STATUSES.ENTITY_UNRESOLVED,
        message: clarificationMessage,
        failureReason: "A required explicit entity could not be resolved, so execution was blocked before any broader query.",
        validation: { ok: false, status: "BLOCKED", stage: "plan_validation", issues: unresolvedRequired, blocking_issues: unresolvedRequired, nonblocking_warnings: [] }
      });
      return { status: "terminal" };
    }

    // Every explicit material filter must survive compilation. Do not run a
    // broader query merely because a parser failed to preserve one.
    const preValidation = validatePlanRequiredFilters(plan);
    if (!preValidation.ok) {
      console.error("Chuck blocked business execution because required filters were dropped", {
        requestId: context.requestId || "",
        missing: preValidation.missing
      });
      await replyAndRecordFailure(context, plan, {
        status: PROVENANCE_STATUSES.VALIDATION_BLOCKED,
        message: "I couldn't safely preserve every explicit filter in that request, so I did not run a broader query. Please rephrase the filter and I’ll retry.",
        failureReason: "Required explicit filters were not compiled into executable filters.",
        validation: preValidation
      });
      return { status: "terminal" };
    }

    if (stage === "PLAN") return { status: "planned", plan: structuredCloneSafe(plan) };

    // p0.7 operational truth: execute only against D1 rows selected by the
    // validated date/account/person/QBO scope. No QFR workbook/Truth snapshot.
    snapshot = await withinDeadline(
      loadD1AnalysisSnapshot(context.env, plan),
      "d1-operational-analysis"
    );

    result = await withinDeadline(executeBusinessPlan(
      snapshot,
      plan,
      config,
      context.env,
      memory
    ), "deterministic-analysis");

    const validation = result?.kind === "clarification"
      ? { ok: true, status: "CLARIFICATION", plan: preValidation, result: { ok: true, checked_records: 0, violations: [], unresolved_record_ids: [] } }
      : validateBusinessResult(plan, result, snapshot);
    result.metadata = {
      ...(result.metadata || {}),
      validation_status: validation.status || (validation.ok ? "PASS" : "FAIL"),
      filter_validation: validation,
      validation: normalizeBusinessValidation(validation, "result_validation")
    };
    if (!validation.ok) {
      console.error("Chuck blocked a plausible-looking result that violated the canonical request", {
        requestId: context.requestId || "",
        planId: plan?.queryPlan?.plan_id || plan?.intelligenceMeta?.plan_id || "",
        validation
      });
      await replyAndRecordFailure(context, plan, {
        status: PROVENANCE_STATUSES.VALIDATION_BLOCKED,
        message: "I found a consistency problem between your requested filters and the records returned, so I’m not showing a potentially misleading result. Run `why this answer` or diagnostics after the issue is corrected.",
        failureReason: "Returned record population failed required-filter validation.",
        validation,
        result
      });
      return { status: "terminal" };
    }

    const canonicalInvariantValidation = validateCanonicalResultInvariants(result, snapshot, {
      dependencies: plan?.queryPlan?.dependencies || plan?.dependencies || null
    });
    if (!canonicalInvariantValidation.ok) {
      console.error("Chuck blocked a result that violated canonical-record invariants", {
        requestId: context.requestId || "",
        issues: canonicalInvariantValidation.issues
      });
      await replyAndRecordFailure(context, plan, {
        status: PROVENANCE_STATUSES.VALIDATION_BLOCKED,
        message: "I found a canonical Truth Layer consistency problem in the returned records, so I’m not displaying a potentially misleading result. Run diagnostics to inspect the affected Response IDs.",
        failureReason: "Returned records failed canonical Truth Layer invariant validation.",
        validation: canonicalInvariantValidation,
        result
      });
      return { status: "terminal" };
    }
    result.metadata = {
      ...(result.metadata || {}),
      canonical_record_validation: canonicalInvariantValidation,
      validation: mergeBusinessValidation(result?.metadata?.validation, canonicalInvariantValidation)
    };

    // Attach one canonical result contract to the deterministic engine result.
    // Renderers and machine consumers can inspect this metadata; they do not
    // independently recalculate business logic.
    result.metadata = {
      ...(result.metadata || {}),
      canonicalResult: buildCanonicalResult(plan, result, snapshot)
    };

    // Bind deterministic/Jarvis outputs to the same result-ID contract used by
    // Intelligence Core so progressive disclosure never depends on rendered prose.
    bindResultContext(result, plan, context);

    console.log(JSON.stringify({
      event: "business_result_validated",
      request_id: context.requestId || "",
      logical_response_id: context.logicalResponseId || "",
      route: context.selectedRoute || "jarvis-business-analyst",
      intent: plan.intent || "",
      required_filters: validation?.plan?.required || [],
      executed_filters: validation?.plan?.executed || [],
      returned_record_count: (result?.recordIds || []).length,
      canonical_record_ids: result?.metadata?.canonicalResult?.lineage?.record_ids || result?.recordIds || [],
      validation_status: "PASS"
    }));

    if (typeof context?.__testResultObserver === "function") {
      await context.__testResultObserver(structuredCloneSafe(result));
    }

    const anomalies = auditBusinessTurn(plan, result);
    if (anomalies.length) {
      result.warnings = [...(result.warnings || []), ...anomalies.map(item => item.message)];
      for (const item of anomalies) {
        recordLearningObservation(context.env, {
          type: item.code,
          message: item.message,
          requestId: context.requestId || plan?.requestContract?.request_id || ""
        }).catch(error => console.warn("Chuck self-audit observation persistence failed:", error));
      }
    }

    if (stage === "ANALYZE") return { status: "analyzed", plan: structuredCloneSafe(plan), result: structuredCloneSafe(result) };
    }

    const presentTimingStarted = Date.now();
    const composeStarted = Date.now();
    const baseResponse = await withinDeadline(composeBusinessResponse(
      result,
      plan,
      context.env,
      context
    ), "response-composition");
    const composeMs = Date.now() - composeStarted;

    const quality = buildQualityResponse({ baseText: baseResponse, result, plan });
    const nextDialogue = buildNextDialogue(result, plan, config);
    const response = nextDialogue?.question
      ? `${quality.text}

_${nextDialogue.question}_`
      : quality.text;
    const renderValidation = validateRenderedBusinessText(response);
    if (!renderValidation.ok) {
      console.error("Chuck blocked malformed human serialization", { requestId: context.requestId || "", issues: renderValidation.issues });
      await replyAndRecordFailure(context, plan, {
        status: PROVENANCE_STATUSES.VALIDATION_BLOCKED,
        message: "I generated an unsafe/malformed display value, so I stopped before posting the business answer. Run diagnostics to inspect serialization.",
        failureReason: "Rendered business output failed serialization/display safety validation.",
        validation: renderValidation,
        result
      });
      return { status: "terminal" };
    }
    result.metadata = { ...(result.metadata || {}), render_validation: renderValidation };

    // Explanation and immediate-record drill-down are views of the previous
    // calculation, not new business scopes. Preserve the underlying plan/result
    // so later pivots still transform the actual analytical request.
    const preserveUnderlying = ["explain_last", "drilldown_last"].includes(plan.intent);
    const activeBefore = memory.activePlan || memory.lastPlan;
    const planForMemory = preserveUnderlying && activeBefore
      ? activeBefore
      : plan;
    const resultForMemory = (preserveUnderlying || result.kind === "clarification") && memory.lastResult
      ? memory.lastResult
      : result;

    // Commit the conversation state before posting the Slack response. This
    // removes the race where a user can answer a visible Chuck message before
    // the prior turn has finished saving its context.
    const stateCommitStarted = Date.now();
    await withinDeadline(saveConversationMemory(
      context,
      {
        previousMemory: memory,
        activePlan: planForMemory,
        lastResult: resultForMemory,
        lastResponse: response,
        responseBase: quality.text,
        responseMode: "business-answer",
        pendingDialogue: result.kind === "clarification" ? null : nextDialogue,
        pendingClarification:
          result.kind === "clarification"
            ? {
                ...plan,
                pendingField: result.pendingField || ""
              }
            : null,
        answerPlan: plan,
        answerResult: result,
        answerResponse: response,
        deferProvenance: true
      },
      config.conversationTtlSeconds
    ), "conversation-state-commit");
    const stateCommitMs = Date.now() - stateCommitStarted;

    const blocksStarted = Date.now();
    const messageBlocks = context?.__pendingAnswerEnvelope && quality.actionDescriptors.length
      ? await buildAnswerMessageBlocks(context, context.__pendingAnswerEnvelope, response, quality.actionDescriptors).catch(error => {
          console.warn("Chuck P0 message blocks failed open without blocking the business answer:", error);
          return [];
        })
      : [];
    const blocksMs = Date.now() - blocksStarted;
    const slackPostStarted = Date.now();
    await reply(context, response, messageBlocks.length ? { blocks: messageBlocks } : {});
    const slackPostMs = Date.now() - slackPostStarted;
    console.log(JSON.stringify({
      event: "business_present_timing",
      request_id: context.requestId || "",
      intent: plan?.intent || "",
      compose_ms: composeMs,
      state_commit_ms: stateCommitMs,
      blocks_ms: blocksMs,
      slack_reply_ms: slackPostMs,
      total_present_ms: Date.now() - presentTimingStarted
    }));
    const postReplyBookkeeping = Promise.allSettled([
      recordBusinessProvenance(context, { plan, result, response }),
      recordAutomaticLearningEvidence(context, memory, plan, result).catch(error => {
        console.warn("Chuck automatic learning evidence capture failed without blocking the answer:", error);
      })
    ]);
    if (typeof context?.executionCtx?.waitUntil === "function") {
      context.executionCtx.waitUntil(postReplyBookkeeping);
    } else {
      await postReplyBookkeeping;
    }
    return { status: "completed" };
}

function createReadDeadline(context) {
  const configured = Number(context?.env?.JARVIS_READ_DEADLINE_MS || JARVIS_READ_DEADLINE_MS);
  const timeoutMs = Math.max(10, Number.isFinite(configured) ? configured : JARVIS_READ_DEADLINE_MS);
  return { expiresAt: Date.now() + timeoutMs, timeoutMs };
}

function awaitReadStage(context, promise, deadline, stage) {
  const remaining = Math.max(1, Number(deadline?.expiresAt || Date.now()) - Date.now());
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      context.errorStage = `jarvis_read_deadline:${stage}`;
      reject(new Error(`Chuck read-only business route timed out during ${stage}. Nothing was changed.`));
    }, remaining);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

async function recordAutomaticLearningEvidence(context, memory, plan, result) {
  if (!plan || !result || result.kind === "clarification") return;
  const phrase = safeLearningPhrase(context?.text || "");
  if (!phrase) return;
  const evidenceIds = [...new Set((result?.recordIds || []).map(String).filter(Boolean))].slice(0, 25);
  const requesterRole = Array.isArray(plan?.actorContext?.roles)
    ? plan.actorContext.roles.join(",")
    : String(plan?.actorContext?.role || "");

  await recordLearningObservation(context.env, {
    type: "successful_route",
    message: `${phrase} -> ${plan.intent || result.kind || "business"}`,
    requestId: context?.requestId || "",
    phrase,
    canonicalIntent: plan.intent || "",
    confidence: Number(plan?.confidence ?? 1),
    result: result.kind || "business-result",
    evidence: { responseIds: evidenceIds },
    sourceType: "business_interaction",
    requesterRole
  });

  const operation = String(plan?.conversationMeta?.operation || "");
  if (operation === "correction" || /^(?:no[, ]|not\b|actually\b|sorry\b|i\s+meant\b)/i.test(String(context?.text || "").trim())) {
    const previousPlan = memory?.activePlan || memory?.lastPlan || null;
    await recordLearningFeedback(context.env, {
      requestId: context?.requestId || "",
      originalInput: String(previousPlan?.question || "").slice(0, 500),
      originalInterpretation: String(previousPlan?.intent || ""),
      feedback: phrase,
      userId: context?.userId || context?.actorId || "",
      classification: "correction",
      previousIntent: previousPlan?.intent || "",
      correctedIntent: plan.intent || "",
      previousPlan: compactLearningPlan(previousPlan),
      correctedPlan: compactLearningPlan(plan),
      phrase,
      evidence: { responseIds: evidenceIds }
    });
  }
}

function compactLearningPlan(plan) {
  if (!plan || typeof plan !== "object") return null;
  return {
    intent: String(plan.intent || ""),
    people: Array.isArray(plan.people) ? plan.people.slice(0, 10) : [],
    accounts: Array.isArray(plan.accounts) ? plan.accounts.slice(0, 10) : [],
    period: plan.period || null,
    dateBasis: String(plan.dateBasis || ""),
    grouping: String(plan?.analysis?.groupBy || ""),
    metrics: Array.isArray(plan?.analysis?.metrics) ? plan.analysis.metrics.slice(0, 10) : []
  };
}

function safeLearningPhrase(value) {
  return String(value || "")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[number]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

async function replyAndRecordFailure(context, plan, { status, message, failureReason, validation = null, result = null } = {}) {
  const failureResult = result && typeof result === "object" ? result : { kind: "business-request-blocked", rows: [], recordIds: [], warnings: [] };
  failureResult.metadata = {
    ...(failureResult.metadata || {}),
    provenance_status: status || PROVENANCE_STATUSES.VALIDATION_BLOCKED,
    validation_status: "BLOCKED",
    validation_result: normalizeBusinessValidation(validation || { ok: false }, "result_validation"),
    validation: normalizeBusinessValidation(validation || { ok: false }, "result_validation"),
    failure_reason: failureReason || "Business request blocked by a safety/validation gate.",
    result_withheld: true,
    required_filters: plan?.requiredFilters || [],
    executed_filters: failureResult?.metadata?.executed_filters || []
  };
  await reply(context, message);
  await recordBusinessProvenance(context, { plan, result: failureResult, response: message });
}

function normalizeBusinessValidation(value = {}, stage = "result_validation") {
  const source = value && typeof value === "object" ? value : {};
  const directIssues = source.issues || source.violations || source?.result?.violations || source.missing || [];
  const issues = (Array.isArray(directIssues) ? directIssues : []).map(item => ({
    ...item,
    issue_type: item?.issue_type || item?.code || "BUSINESS_VALIDATION",
    affected_fields: item?.affected_fields || [],
    severity: item?.severity || "BLOCKING",
    blocks_plan: item?.blocks_plan !== false
  }));
  const blocking = source.blocking_issues || issues.filter(item => item.blocks_plan !== false);
  const nonblocking = source.nonblocking_warnings || source?.result?.nonblocking_warnings || issues.filter(item => item.blocks_plan === false);
  const ok = source.ok !== false && blocking.length === 0;
  return {
    ok,
    status: ok ? (nonblocking.length ? "PASS_WITH_WARNINGS" : "PASS") : "BLOCKED",
    stage: source.stage || stage,
    issues,
    blocking_issues: blocking,
    nonblocking_warnings: nonblocking
  };
}

function mergeBusinessValidation(base, next) {
  const left = normalizeBusinessValidation(base || { ok: true }, base?.stage || "result_validation");
  const right = normalizeBusinessValidation(next || { ok: true }, next?.stage || "canonical_result_validation");
  const issues = [...left.issues, ...right.issues];
  const blocking = [...left.blocking_issues, ...right.blocking_issues];
  const nonblocking = [...left.nonblocking_warnings, ...right.nonblocking_warnings];
  const ok = left.ok && right.ok && blocking.length === 0;
  return {
    ok,
    status: ok ? (nonblocking.length ? "PASS_WITH_WARNINGS" : "PASS") : "BLOCKED",
    stage: "result_validation",
    issues,
    blocking_issues: blocking,
    nonblocking_warnings: nonblocking,
    stages: {
      [left.stage]: left,
      [right.stage]: right
    }
  };
}

function structuredCloneSafe(value) {
  try { return structuredClone(value); }
  catch { try { return JSON.parse(JSON.stringify(value)); } catch { return value; } }
}
