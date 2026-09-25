// ======================================================
// CHUCK 3.9.6 - BOUNDED ANALYTICAL AGENT LOOP
// ======================================================
// PLAN -> VALIDATE -> EXECUTE -> VALIDATE RESULT -> optional REPLAN
// The loop is bounded and read-only. No hidden chain-of-thought is stored;
// only plans, validation artifacts, timing and provenance.
// ======================================================

import { getQfrConfig } from "../config.js";
import { generateAdHocPlan, repairAdHocPlan } from "./planner.js";
import { validateQueryPlan } from "./validator.js";
import { executeQueryPlan } from "./executor.js";
import { validateAnalysisResult } from "./resultValidator.js";
import { intelligenceToolCallCount } from "./budget.js";
import {
  captureRequiredFilters,
  captureRequiredConstraints,
  validateExplicitConstraintResolution,
  validatePlanRequiredFilters,
  validateResultPopulation
} from "../core/filterSafety.js";

export async function runIntelligenceLoop(context, snapshot, memory = null, options = {}) {
  const config = getQfrConfig(context.env);
  const maxReplans = clamp(Number(config.intelligenceMaxReplans || 1), 0, 3);
  const maxDataRows = clamp(Number(config.intelligenceMaxDataRows || 10000), 100, 50000);
  const maxPipelines = clamp(Number(config.intelligenceMaxPipelines || 8), 1, 8);
  const timing = { startedAt: Date.now(), planningMs: 0, validationMs: 0, executionMs: 0, resultValidationMs: 0 };
  const trace = [];

  let planStart = Date.now();
  let plan = await generateAdHocPlan(context, snapshot, memory, { maxDataRows });
  timing.planningMs += Date.now() - planStart;
  let replanCount = 0;

  while (true) {
    const validationStart = Date.now();
    const planValidation = validateQueryPlan(plan, { maxDataRows, maxPipelines, snapshot });
    timing.validationMs += Date.now() - validationStart;
    trace.push({ step: "plan_validation", plan_id: plan?.plan_id || "", status: planValidation.status, errors: planValidation.errors });

    if (!planValidation.valid) {
      if (replanCount >= maxReplans) {
        return failureResult(plan, {
          code: "PLAN_VALIDATION_FAILED",
          message: "I understand the analysis, but I could not construct a valid read-only query plan without inventing fields or scope.",
          errors: planValidation.errors,
          warnings: planValidation.warnings,
          timing,
          trace,
          replanCount
        });
      }
      const repairStart = Date.now();
      const repaired = await repairAdHocPlan(context, snapshot, plan, planValidation.errors, memory);
      timing.planningMs += Date.now() - repairStart;
      if (!repaired) {
        return failureResult(plan, {
          code: "PLAN_REPAIR_UNAVAILABLE",
          message: "I couldn't safely repair the analytical plan.",
          errors: planValidation.errors,
          warnings: planValidation.warnings,
          timing,
          trace,
          replanCount
        });
      }
      plan = repaired;
      replanCount += 1;
      continue;
    }

    const constraintResolution = validateExplicitConstraintResolution(context, snapshot, { queryPlan: plan });
    if (!constraintResolution.ok) {
      return failureResult(plan, {
        code: "UNRESOLVED_EXPLICIT_CONSTRAINT",
        message: "I could not safely resolve an explicit account or owner constraint, so I did not execute a broader analysis.",
        errors: constraintResolution.issues.map(item => `${item.type}${item.role ? ` ${item.role}` : ""} '${item.value || ""}' = ${item.status}`),
        warnings: planValidation.warnings,
        timing,
        trace: [...trace, { step: "explicit_constraint_resolution", plan_id: plan?.plan_id || "", status: "invalid", issues: constraintResolution.issues }],
        replanCount
      });
    }

    const requiredFilters = captureRequiredFilters(context, { queryPlan: plan }, snapshot);
    const requiredConstraints = captureRequiredConstraints(context, { queryPlan: plan }, snapshot);
    const filterSafetyPlan = { queryPlan: plan, requiredFilters, requiredConstraints };
    const requiredFilterValidation = validatePlanRequiredFilters(filterSafetyPlan);
    trace.push({
      step: "required_filter_validation",
      plan_id: plan?.plan_id || "",
      status: requiredFilterValidation.ok ? "valid" : "invalid",
      required: requiredFilterValidation.required,
      executed: requiredFilterValidation.executed,
      missing: requiredFilterValidation.missing,
      required_constraints: requiredConstraints
    });
    if (!requiredFilterValidation.ok) {
      return failureResult(plan, {
        code: "REQUIRED_FILTER_DROPPED",
        message: "I could not prove that every explicit filter survived the analytical plan, so I did not execute a broader query.",
        errors: requiredFilterValidation.missing.map(item => `Required filter not compiled: ${item.field}=${item.value}`),
        warnings: planValidation.warnings,
        timing,
        trace,
        replanCount
      });
    }

    let executionSnapshot = snapshot;
    if (typeof options?.loadExecutionSnapshot === "function") {
      const sourceLoadStart = Date.now();
      try {
        executionSnapshot = await options.loadExecutionSnapshot(plan);
        timing.dataLoadMs = Number(timing.dataLoadMs || 0) + (Date.now() - sourceLoadStart);
        trace.push({
          step: "operational_source_load",
          plan_id: plan?.plan_id || "",
          status: "success",
          source: executionSnapshot?.cacheSource || executionSnapshot?.metadata?.sourceAuthority || "D1 operational truth",
          rows: executionSnapshot?.allRecords?.length ?? null,
          sql_scope: executionSnapshot?.metadata?.sqlScope || null
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        trace.push({ step: "operational_source_load", plan_id: plan?.plan_id || "", status: "error", error: message });
        return failureResult(plan, {
          code: "D1_OPERATIONAL_DATA_LOAD_FAILED",
          message: `D1 operational analytics could not load the scoped record set: ${message}`,
          errors: [message],
          warnings: planValidation.warnings,
          timing,
          trace,
          replanCount
        });
      }
    }

    let result;
    const executionStart = Date.now();
    try {
      result = executeQueryPlan(executionSnapshot, plan, { maxDataRows });
    } catch (error) {
      timing.executionMs += Date.now() - executionStart;
      const message = error instanceof Error ? error.message : String(error);
      trace.push({ step: "execution", plan_id: plan.plan_id, status: "error", error: message });
      if (replanCount < maxReplans) {
        const repairStart = Date.now();
        const repaired = await repairAdHocPlan(context, snapshot, plan, [`Execution error: ${message}`], memory);
        timing.planningMs += Date.now() - repairStart;
        if (repaired) {
          plan = repaired;
          replanCount += 1;
          continue;
        }
      }
      return failureResult(plan, {
        code: "EXECUTION_FAILED",
        message: "The plan was valid, but deterministic execution failed. I did not substitute another report.",
        errors: [message],
        warnings: planValidation.warnings,
        timing,
        trace,
        replanCount
      });
    }
    timing.executionMs += Date.now() - executionStart;
    trace.push({ step: "execution", plan_id: plan.plan_id, status: "success", rows: result?.metadata?.eligibleRowCount ?? null });

    const populationValidation = validateResultPopulation(filterSafetyPlan, result, executionSnapshot);
    trace.push({
      step: "result_filter_validation",
      plan_id: plan.plan_id,
      status: populationValidation.ok ? "valid" : "invalid",
      checked_records: populationValidation.checked_records,
      violations: populationValidation.violations,
      nonblocking_warnings: populationValidation.nonblocking_warnings || [],
      unresolved_record_ids: populationValidation.unresolved_record_ids
    });
    if (!populationValidation.ok) {
      return failureResult(plan, {
        code: "RESULT_FILTER_VIOLATION",
        message: "The calculated record population did not satisfy every required filter, so I am not presenting a plausible-looking but broader result.",
        errors: populationValidation.violations.map(item => `${item.code || "filter violation"} on Response ID ${item.response_id || "NA"}`),
        warnings: planValidation.warnings,
        timing,
        trace,
        replanCount
      });
    }

    result.metadata = {
      ...(result.metadata || {}),
      required_filters: requiredFilters,
      required_constraints: requiredConstraints,
      executed_filters: requiredFilterValidation.executed,
      filter_validation_status: "PASS"
    };

    const resultValidationStart = Date.now();
    const resultValidation = validateAnalysisResult(plan, result);
    timing.resultValidationMs += Date.now() - resultValidationStart;
    trace.push({ step: "result_validation", plan_id: plan.plan_id, status: resultValidation.status, errors: resultValidation.errors });

    if (!resultValidation.valid) {
      if (replanCount < maxReplans) {
        const repairStart = Date.now();
        const repaired = await repairAdHocPlan(context, snapshot, plan, resultValidation.errors, memory);
        timing.planningMs += Date.now() - repairStart;
        if (repaired) {
          plan = repaired;
          replanCount += 1;
          continue;
        }
      }
      return failureResult(plan, {
        code: "RESULT_VALIDATION_FAILED",
        message: "The calculation did not pass Chuck's reconciliation checks, so I am not presenting it as authoritative.",
        errors: resultValidation.errors,
        warnings: resultValidation.warnings,
        timing,
        trace,
        replanCount
      });
    }

    timing.totalMs = Date.now() - timing.startedAt;
    result.queryPlan = plan;
    const dependencyWarnings = (populationValidation.nonblocking_warnings || []).map(item => `${item.code}${item.response_id ? ` Response ID ${item.response_id}` : ""} does not affect this plan's critical fields.`);
    result.warnings = [...(result.warnings || []), ...(planValidation.warnings || []), ...(resultValidation.warnings || []), ...dependencyWarnings];
    const canonicalValidation = {
      ok: true,
      status: dependencyWarnings.length ? "PASS_WITH_WARNINGS" : "PASS",
      stage: "result_validation",
      issues: populationValidation.nonblocking_warnings || [],
      blocking_issues: [],
      nonblocking_warnings: populationValidation.nonblocking_warnings || [],
      stages: {
        plan_validation: planValidation,
        required_filter_validation: requiredFilterValidation,
        result_filter_validation: populationValidation,
        analytical_result_validation: resultValidation
      }
    };
    result.metadata = {
      ...(result.metadata || {}),
      intelligenceCore: true,
      plan_id: plan.plan_id,
      replan_count: replanCount,
      // Keep the pre-3.9.8 internal compatibility token used by direct
      // Intelligence Loop callers. The authoritative validation truth is the
      // structured metadata.validation object below; outer render/provenance
      // layers derive PASS/BLOCKED from that same object.
      validation_status: canonicalValidation.ok ? "valid" : "invalid",
      validation: canonicalValidation,
      validation_result: canonicalValidation,
      timing,
      trace,
      tool_calls: intelligenceToolCallCount(context),
      provenance: buildProvenance(executionSnapshot, plan, result, timing, replanCount, intelligenceToolCallCount(context))
    };
    return { plan, result, trace, timing, replanCount, snapshot: executionSnapshot };
  }
}

function buildProvenance(snapshot, plan, result, timing, replanCount, toolCalls = 0) {
  return {
    sources: result?.metadata?.sources || [],
    source_version: snapshot?.truthVersion || "",
    source_etag: snapshot?.eTag || "",
    source_loaded_at: snapshot?.loadedAt || "",
    source_row_count: Number(result?.metadata?.sourceRowCount || 0),
    eligible_row_count: Number(result?.metadata?.eligibleRowCount || 0),
    dedupe_count: Number(result?.metadata?.dedupeCount || 0),
    required_filters: result?.metadata?.required_filters || [],
    executed_filters: result?.metadata?.executed_filters || [],
    filters: plan.mode === "composite"
      ? (plan.pipelines || []).map(item => ({ pipeline: item.pipeline_id, filters: item.scope?.filters || [], period: item.scope?.period || null }))
      : plan.scope?.filters || [],
    date_basis: plan.mode === "composite"
      ? (plan.pipelines || []).map(item => ({ pipeline: item.pipeline_id, date_field: item.scope?.period?.date_field || "none" }))
      : plan.scope?.period?.date_field || "none",
    grouping: plan.mode === "composite" ? (plan.pipelines || []).map(item => ({ pipeline: item.pipeline_id, group_by: item.group_by })) : plan.group_by || [],
    metrics: plan.mode === "composite" ? (plan.pipelines || []).map(item => ({ pipeline: item.pipeline_id, metrics: item.metrics })) : plan.metrics || [],
    generated_at: new Date().toISOString(),
    plan_id: plan.plan_id,
    execution_id: result?.metadata?.execution_id || "",
    replan_count: replanCount,
    tool_calls: Number(toolCalls || 0),
    timing_ms: timing
  };
}

function failureResult(plan, details) {
  details.timing.totalMs = Date.now() - details.timing.startedAt;
  return {
    plan,
    trace: details.trace,
    timing: details.timing,
    replanCount: details.replanCount,
    result: {
      kind: "ad-hoc-analysis-error",
      title: "Analysis reliability stop",
      rows: [],
      recordIds: [],
      facts: [details.message],
      calculations: [],
      patterns: [],
      inferences: [],
      recommendations: [],
      warnings: [...(details.warnings || []), ...(details.errors || [])],
      summary: details.message,
      memorySummary: details.message,
      queryPlan: plan,
      metadata: {
        intelligenceCore: true,
        error_code: details.code,
        plan_id: plan?.plan_id || "",
        replan_count: details.replanCount,
        validation_status: "FAIL",
        validation: {
          ok: false,
          status: "BLOCKED",
          stage: validationStageForCode(details.code),
          issues: (details.errors || []).map(message => ({ issue_type: details.code, message, severity: "BLOCKING", blocks_plan: true })),
          blocking_issues: (details.errors || []).map(message => ({ issue_type: details.code, message, severity: "BLOCKING", blocks_plan: true })),
          nonblocking_warnings: (details.warnings || []).map(message => ({ issue_type: "WARNING", message, severity: "WARNING", blocks_plan: false }))
        },
        validation_result: {
          ok: false, status: "BLOCKED", stage: validationStageForCode(details.code),
          issues: (details.errors || []).map(message => ({ issue_type: details.code, message, severity: "BLOCKING", blocks_plan: true })),
          blocking_issues: (details.errors || []).map(message => ({ issue_type: details.code, message, severity: "BLOCKING", blocks_plan: true })),
          nonblocking_warnings: (details.warnings || []).map(message => ({ issue_type: "WARNING", message, severity: "WARNING", blocks_plan: false }))
        },
        timing: details.timing,
        trace: details.trace
      }
    }
  };
}

function validationStageForCode(code) {
  const value = String(code || "");
  if (/PLAN|CONSTRAINT|FILTER_DROPPED/.test(value)) return "plan_validation";
  if (/RESULT_FILTER|RESULT_VALIDATION/.test(value)) return "result_validation";
  if (/EXECUTION/.test(value)) return "execution";
  return "validation";
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
}
