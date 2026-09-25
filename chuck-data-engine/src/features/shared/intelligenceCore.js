// ======================================================
// CHUCK 3.9.6 - INTELLIGENCE CORE / AD_HOC_ANALYSIS
// ======================================================
// Novel analytical questions use the typed planner/executor path. Existing
// deterministic commands remain on their optimized handlers.
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { deliverFullRecord } from "../../actions/slack/logicalResponse.js";
import { loadD1DirectorySnapshot, loadD1AnalysisSnapshot, loadD1RecordsByIds } from "../qbo-d1/operationalReader.js";
import { buildCanonicalRequest } from "../../core/contracts.js";
import { isReservedStandaloneCommand } from "../../core/commandPriority.js";
import { runIntelligenceLoop } from "../../intelligence/agentLoop.js";
import { classifyAnalyticalIntent, shouldUseIntelligenceCore } from "../../intelligence/planner.js";
import { composeIntelligenceResponse, buildIntelligenceMachinePayload } from "../../intelligence/response.js";
import { AUDIENCE_MODES } from "../../presentation/audience.js";
import { loadConversationMemory, saveConversationMemory } from "../../memory/conversation.js";
import { getQfrConfig } from "../../config.js";
import { logInfo } from "../../core/logger.js";
import { recordBusinessProvenance } from "../../memory/provenance.js";
import { validateCanonicalResultInvariants, validateRenderedBusinessText } from "../../core/resultSafety.js";
import { classifyTurnType, TURN_TYPES } from "../../core/turnType.js";
import { bindResultContext, restoreCurrentIntelligenceResult, recordIdsForDrilldown, renderRecordEvidence } from "../../intelligence/resultContext.js";
import { writeRequestLifecycle } from "../../infrastructure/requestLifecycle.js";
import { isNaturalReadOnlyBusinessCandidate } from "../../conversation/naturalBusinessLanguage.js";

export default {
  id: "intelligence-core",
  label: "Intelligence Core",
  priority: 2150,
  agentAccess: "read",
  exposeErrors: true,

  async match(context) {
    if (isReservedStandaloneCommand(context.text)) return false;
    if (isNaturalReadOnlyBusinessCandidate(context.text)) return false;
    const turnType = classifyTurnType(context.text);
    if ([TURN_TYPES.RESULT_EXPANSION, TURN_TYPES.RECORD_DRILLDOWN].includes(turnType)) {
      const memory = await loadConversationMemory(context);
      if (memory?.activePlan?.intent === "ad_hoc_analysis" && memory?.lastResult) {
        context.__intelligenceMemory = memory;
        context.turnType = turnType;
        return true;
      }
    }
    const direct = classifyAnalyticalIntent(context.text);
    if (direct.route === "intelligence-core") {
      context.__analyticalIntent = direct.intent;
      context.__routeConfidence = direct.confidence;
      return true;
    }
    const memory = await loadConversationMemory(context);
    const contextual = classifyAnalyticalIntent(context.text, memory);
    if (contextual.route === "intelligence-core" || shouldUseIntelligenceCore(context.text, memory)) {
      context.__intelligenceMemory = memory;
      context.__analyticalIntent = contextual.intent;
      context.__routeConfidence = contextual.confidence;
      return true;
    }
    return false;
  },

  async run(context) {
    const config = getQfrConfig(context.env);
    const dataLoadStartedAt = Date.now();
    const memory = context.__intelligenceMemory
      ? context.__intelligenceMemory
      : await loadConversationMemory(context);

    const turnType = context.turnType || classifyTurnType(context.text, {
      hasActivePlan: Boolean(memory?.activePlan),
      hasLastResult: Boolean(memory?.lastResult),
      hasPending: Boolean(memory?.pendingClarification || memory?.pending)
    });
    context.turnType = turnType;

    if (turnType === TURN_TYPES.RESULT_EXPANSION) {
      const current = restoreCurrentIntelligenceResult(memory);
      if (!current) { await reply(context, "I don't have a current analytical result to expand yet."); return; }
      const previousMode = context.presentationMode;
      if (context.presentationMode !== AUDIENCE_MODES.AGENT_MACHINE) context.presentationMode = AUDIENCE_MODES.HUMAN_DETAILED;
      const expanded = await composeIntelligenceResponse(context, current.plan, current.result);
      context.presentationMode = previousMode;
      await writeRequestLifecycle(context, { turn_type: turnType, base_result_id: current.result_id, result_id: current.result_id, result_shape: current.result_shape, delivery_state: "RESULT_EXPANDED" });
      await reply(context, expanded);
      return;
    }

    if (turnType === TURN_TYPES.RECORD_DRILLDOWN) {
      const current = restoreCurrentIntelligenceResult(memory);
      if (!current) { await reply(context, "I don't have a current analytical result to drill into yet."); return; }
      const ids = recordIdsForDrilldown(context.text, memory);
      const snapshot = await loadD1RecordsByIds(context.env, ids);
      const evidence = renderRecordEvidence(snapshot, ids, { limit: 100 });
      await writeRequestLifecycle(context, { turn_type: turnType, base_result_id: current.result_id, result_id: current.result_id, result_shape: "RECORD_EVIDENCE", underlying_record_count: ids.length, delivery_state: "RECORD_DRILLDOWN" });
      await reply(context, evidence);
      return;
    }

    // p0.7: plan against the lightweight D1 directory, then load only the
    // D1 candidate rows selected by the validated analytical plan.
    const directorySnapshot = await loadD1DirectorySnapshot(context.env);
    const { plan: queryPlan, result, snapshot: loadedSnapshot } = await runIntelligenceLoop(
      context,
      directorySnapshot,
      memory,
      { loadExecutionSnapshot: plan => loadD1AnalysisSnapshot(context.env, plan) }
    );
    const snapshot = loadedSnapshot || directorySnapshot;
    const dataLoadMs = Date.now() - dataLoadStartedAt;
    result.metadata = {
      ...(result.metadata || {}),
      timing: { ...(result.metadata?.timing || {}), dataLoadMs },
      provenance: result.metadata?.provenance ? {
        ...result.metadata.provenance,
        timing_ms: { ...(result.metadata.provenance.timing_ms || {}), dataLoadMs }
      } : result.metadata?.provenance
    };
    const canonicalInvariantValidation = validateCanonicalResultInvariants(result, snapshot, { dependencies: queryPlan?.dependencies || {} });
    result.metadata = {
      ...(result.metadata || {}),
      validation: mergeValidation(result?.metadata?.validation, canonicalInvariantValidation),
      validation_result: mergeValidation(result?.metadata?.validation, canonicalInvariantValidation)
    };
    if (!canonicalInvariantValidation.ok) {
      result.kind = "ad-hoc-analysis-error";
      result.title = "Analysis reliability stop";
      result.rows = [];
      result.recordIds = [];
      result.summary = "The analytical result failed canonical-record validation, so Chuck did not display it as authoritative.";
      result.warnings = [...(result.warnings || []), ...canonicalInvariantValidation.issues.map(item => `${item.code}${item.response_id ? ` Response ID ${item.response_id}` : ""}`)];
      result.metadata = { ...(result.metadata || {}), validation_status: "FAIL", canonical_record_validation: canonicalInvariantValidation, result_withheld: true };
    } else {
      result.metadata = { ...(result.metadata || {}), validation_status: "PASS", canonical_record_validation: canonicalInvariantValidation };
    }

    bindResultContext(result, queryPlan, context);
    const wrapperPlan = buildMemoryPlan(context, queryPlan, result);
    result.metadata = {
      ...(result.metadata || {}),
      canonicalResult: buildIntelligenceCanonicalResult(wrapperPlan, queryPlan, result, snapshot)
    };

    let response = await composeIntelligenceResponse(context, queryPlan, result);
    const renderValidation = validateRenderedBusinessText(response);
    if (!renderValidation.ok) {
      result.kind = "ad-hoc-analysis-error";
      const renderedValidation = normalizeRenderValidation(renderValidation);
      result.metadata = { ...(result.metadata || {}), validation_status: "FAIL", render_validation: renderValidation, validation: mergeValidation(result?.metadata?.validation, renderedValidation), validation_result: mergeValidation(result?.metadata?.validation, renderedValidation), result_withheld: true };
      response = "I generated an unsafe/malformed display value, so I stopped before posting the analytical answer. Run diagnostics to inspect serialization.";
    } else {
      result.metadata = { ...(result.metadata || {}), render_validation: renderValidation };
    }

    logInfo("intelligence_analysis_complete", {
      request_id: wrapperPlan?.requestContract?.request_id || "",
      turn_type: turnType,
      task_id: wrapperPlan?.intelligenceMeta?.task_id || queryPlan?.base_result_id || queryPlan?.plan_id || "",
      result_id: result?.metadata?.result_id || "",
      base_result_id: queryPlan?.base_result_id || "",
      result_shape: result?.metadata?.result_shape || "",
      analysis_id: queryPlan?.plan_id || "",
      plan_id: queryPlan?.plan_id || "",
      route: "AD_HOC_ANALYSIS",
      specialists: queryPlan?.specialists || [],
      datasets: queryPlan?.mode === "composite" ? [...new Set((queryPlan.pipelines || []).flatMap(item => item.datasets || []))] : queryPlan?.datasets || [],
      operation_count: queryPlan?.mode === "composite" ? (queryPlan.pipelines || []).reduce((sum, item) => sum + (item.metrics?.length || 0) + (item.derived_fields?.length || 0), 0) : (queryPlan.metrics?.length || 0) + (queryPlan.derived_fields?.length || 0),
      result_row_count: queryPlan?.mode === "composite" ? (result.pipelines || []).reduce((sum, item) => sum + (item.rows?.length || 0), 0) : result.rows?.length || 0,
      returned_record_count: (result?.recordIds || []).length,
      canonical_record_ids: result?.recordIds || [],
      required_filters: result?.metadata?.required_filters || [],
      executed_filters: result?.metadata?.executed_filters || [],
      validation_status: result?.metadata?.validation_status || "",
      validation_issues: result?.metadata?.validation?.issues || [],
      blocking_issues: result?.metadata?.validation?.blocking_issues || [],
      nonblocking_warnings: result?.metadata?.validation?.nonblocking_warnings || [],
      dependencies: queryPlan?.dependencies || {},
      critical_fields: queryPlan?.dependencies?.critical_fields || [],
      actor_id: context.actorId || context.userId || "",
      actor_type: context.actorType || "HUMAN",
      trusted_agent: Boolean(context.trustedAgent || context.isTrustedBot),
      audience_mode: context.presentationMode || AUDIENCE_MODES.HUMAN_DEFAULT,
      human_renderer_mode: context.presentationMode || AUDIENCE_MODES.HUMAN_DEFAULT,
      rows_displayed_to_human: context.presentationMode === AUDIENCE_MODES.HUMAN_DETAILED ? Math.min(50, result.rows?.length || 0) : Math.min(8, result.rows?.length || 0),
      machine_rows_available: result.rows?.length || 0,
      replan_count: result?.metadata?.replan_count || 0,
      tool_calls: result?.metadata?.tool_calls || 0,
      timing_ms: result?.metadata?.timing || {}
    });

    await saveConversationMemory(context, {
      previousMemory: memory,
      activePlan: wrapperPlan,
      lastResult: result,
      lastResponse: response,
      responseBase: response,
      responseMode: "intelligence-analysis",
      pendingDialogue: null,
      pendingClarification: null,
      answerPlan: wrapperPlan,
      answerResult: result,
      answerResponse: response,
      deferProvenance: true
    }, config.conversationTtlSeconds);

    if (context.presentationMode === AUDIENCE_MODES.AGENT_MACHINE) {
      const machinePayload = buildIntelligenceMachinePayload(context, queryPlan, result);
      await deliverFullRecord(context, { humanText: response, machinePayload });
    } else {
      await reply(context, response);
    }
    await recordBusinessProvenance(context, { plan: wrapperPlan, result, response });
  }
};

function buildMemoryPlan(context, queryPlan, result) {
  const singlePeriod = queryPlan?.mode === "single" ? queryPlan?.scope?.period : null;
  const groupBy = queryPlan?.mode === "single" ? queryPlan?.group_by || [] : [];
  const metrics = queryPlan?.mode === "single" ? queryPlan?.metrics || [] : [];
  const wrapper = {
    intent: "ad_hoc_analysis",
    question: String(context.text || "").trim(),
    dateBasis: singlePeriod?.date_field || "",
    period: singlePeriod ? {
      kind: singlePeriod.kind,
      label: singlePeriod.label,
      startDate: singlePeriod.start,
      endDate: singlePeriod.end
    } : null,
    accounts: [],
    people: [],
    analysis: {
      groupBy: groupBy[0] || "",
      metrics: metrics.map(metric => metric.id)
    },
    queryPlan,
    intelligenceMeta: {
      plan_id: queryPlan?.plan_id || "",
      execution_id: result?.metadata?.execution_id || "",
      validation_status: result?.metadata?.validation_status || "",
      validation_issues: result?.metadata?.validation?.issues || [],
      blocking_issues: result?.metadata?.validation?.blocking_issues || [],
      nonblocking_warnings: result?.metadata?.validation?.nonblocking_warnings || [],
      dependencies: queryPlan?.dependencies || {},
      critical_fields: queryPlan?.dependencies?.critical_fields || [],
      actor_id: context.actorId || context.userId || "",
      actor_type: context.actorType || "HUMAN",
      trusted_agent: Boolean(context.trustedAgent || context.isTrustedBot),
      audience_mode: context.presentationMode || AUDIENCE_MODES.HUMAN_DEFAULT,
      human_renderer_mode: context.presentationMode || AUDIENCE_MODES.HUMAN_DEFAULT,
      rows_displayed_to_human: context.presentationMode === AUDIENCE_MODES.HUMAN_DETAILED ? Math.min(50, result.rows?.length || 0) : Math.min(8, result.rows?.length || 0),
      machine_rows_available: result.rows?.length || 0,
      replan_count: result?.metadata?.replan_count || 0
    },
    unresolvedConstraints: queryPlan?.unresolved || [],
    assumptions: queryPlan?.assumptions || [],
    requiredFilters: result?.metadata?.required_filters || [],
    executedFilters: result?.metadata?.executed_filters || []
  };
  wrapper.requestContract = buildCanonicalRequest(context, wrapper);
  return wrapper;
}

function buildIntelligenceCanonicalResult(wrapperPlan, queryPlan, result, snapshot) {
  return {
    request_id: wrapperPlan?.requestContract?.request_id || "",
    interpretation: {
      intent: "ad_hoc_analysis",
      objective: queryPlan?.objective || "",
      query_plan: queryPlan,
      source: "Chuck Intelligence Core approved source registry"
    },
    records: [],
    aggregates: queryPlan?.mode === "composite" ? result?.pipelines || [] : result?.rows || [],
    warnings: result?.warnings || [],
    data_quality: {
      validation: result?.metadata?.validation || null,
      validation_status: result?.metadata?.validation?.status || result?.metadata?.validation_status || "",
      source_row_count: result?.metadata?.sourceRowCount || 0,
      eligible_row_count: result?.metadata?.eligibleRowCount || 0,
      dedupe_count: result?.metadata?.dedupeCount || 0,
      filter_validation_status: result?.metadata?.filter_validation_status || "",
      required_filters: result?.metadata?.required_filters || [],
      executed_filters: result?.metadata?.executed_filters || []
    },
    lineage: {
      source: "Chuck Intelligence Core approved source registry",
      cache_timestamp: snapshot?.loadedAt ? new Date(snapshot.loadedAt).toISOString() : "",
      record_ids: result?.recordIds || [],
      plan_id: queryPlan?.plan_id || "",
      execution_id: result?.metadata?.execution_id || ""
    }
  };
}


function mergeValidation(base = null, next = null) {
  const left = base && typeof base === "object" ? base : { ok: true, status: "PASS", issues: [], blocking_issues: [], nonblocking_warnings: [] };
  const right = next && typeof next === "object" ? next : { ok: true, status: "PASS", issues: [], blocking_issues: [], nonblocking_warnings: [] };
  const blocking = [...(left.blocking_issues || []), ...(right.blocking_issues || [])];
  const nonblocking = [...(left.nonblocking_warnings || []), ...(right.nonblocking_warnings || [])];
  const issues = [...(left.issues || []), ...(right.issues || [])];
  const ok = left.ok !== false && right.ok !== false && blocking.length === 0;
  return {
    ok,
    status: ok ? (nonblocking.length ? "PASS_WITH_WARNINGS" : "PASS") : "BLOCKED",
    stage: right.stage || left.stage || "result_validation",
    issues,
    blocking_issues: blocking,
    nonblocking_warnings: nonblocking,
    stages: { ...(left.stages || {}), ...(right.stage ? { [right.stage]: right } : {}) }
  };
}

function normalizeRenderValidation(value = {}) {
  const issues = (value.issues || []).map(item => ({ ...item, issue_type: item.issue_type || item.code || "RENDER_VALIDATION", affected_fields: ["presentation"], severity: "BLOCKING", blocks_plan: true }));
  return { ok: value.ok !== false, status: value.ok === false ? "BLOCKED" : "PASS", stage: "delivery_validation", issues, blocking_issues: value.ok === false ? issues : [], nonblocking_warnings: [] };
}
