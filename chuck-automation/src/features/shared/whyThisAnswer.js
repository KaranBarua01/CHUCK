// ======================================================
// CHUCK 3.9.1 - WHY THIS ANSWER
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { deliverFullRecord } from "../../actions/slack/logicalResponse.js";
import { loadConversationMemory } from "../../memory/conversation.js";
import { loadPreviousBusinessProvenance } from "../../memory/provenance.js";
import { serializeStructuredValue } from "../../core/serialization.js";
import { AUDIENCE_MODES } from "../../presentation/audience.js";
import { resolveCurrentAnswerEnvelope } from "../../memory/answerEnvelope.js";
import { CHUCK_VERSION } from "../../config.js";
import { SEMANTIC_CONTRACT_VERSION } from "../../core/semanticContract.js";

export default {
  id: "why-this-answer",
  label: "why this answer",
  priority: 2970,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    return /^(?:why(?:\s+this\s+answer)?\??|explain\s+this\s+answer|how\s+did\s+you\s+calculate\s+that\??|method(?:ology)?|source|audit\s+this\s+answer|full\s+audit|show\s+the\s+audit|machine\s+payload|raw\s+json|agent\s+view|bot\s+view|debug\s+details?)$/i.test(String(context.text || "").trim());
  },

  async run(context) {
    const memory = await loadConversationMemory(context);
    const envelope = await resolveCurrentAnswerEnvelope(context, memory);
    const command = String(context.text || "").trim();
    const rawMachineRequested = /^(?:machine\s+payload|raw\s+json)$/i.test(command);
    const auditRequested = !rawMachineRequested && /^(?:audit\s+this\s+answer|full\s+audit|show\s+the\s+audit|agent\s+view|bot\s+view|debug\s+details?)$/i.test(command);
    const machineAudience = Boolean(context?.isTrustedBot || context?.trustedAgent || context?.audience?.trusted_agent);

    if (envelope) {
      if (rawMachineRequested) {
        if (!machineAudience) {
          await reply(context, "Machine payload is available only to trusted agent integrations. Use `audit this answer` for the human-readable audit.");
        } else {
          await reply(context, JSON.stringify(buildEnvelopeAuditPayload(envelope), null, 2), { responseType: "machine-payload" });
        }
      } else if (auditRequested) {
        if (machineAudience) {
          await deliverFullRecord(context, {
            humanText: buildEnvelopeAuditHumanText(envelope),
            machinePayload: buildEnvelopeAuditPayload(envelope)
          });
        } else {
          await reply(context, buildEnvelopeAuditHumanText(envelope));
        }
      } else {
        await reply(context, buildEnvelopeWhyText(envelope));
      }
      return;
    }

    // 3.9.15 migration fallback only. New 3.9.16 answers must use immutable
    // AnswerEnvelope provenance rather than mutable ACTIVE_PLAN/LAST_RESULT.
    const correlated = await loadPreviousBusinessProvenance(context);
    const plan = correlated?.plan || memory?.activePlan || memory?.lastPlan || null;
    const result = correlated?.result || memory?.lastResult || null;
    if (!plan || !result) {
      await reply(
        context,
        rawMachineRequested
          ? "No machine payload is available for the current answer."
          : "I don't have a prior business answer in this conversation to explain."
      );
      return;
    }

    if (rawMachineRequested) {
      if (!machineAudience) {
        await reply(context, "Machine payload is available only to trusted agent integrations. Use `audit this answer` for the human-readable audit.");
      } else {
        await reply(context, JSON.stringify(buildAuditPayload(plan, result, correlated), null, 2), { responseType: "machine-payload" });
      }
    } else if (auditRequested) {
      if (machineAudience) {
        await deliverFullRecord(context, { humanText: buildAuditHumanText(plan, result, correlated), machinePayload: buildAuditPayload(plan, result, correlated) });
      } else {
        await reply(context, buildAuditHumanText(plan, result, correlated));
      }
    } else {
      await reply(context, buildWhyThisAnswerText(plan, result, correlated));
    }
  }
};

export function buildEnvelopeWhyText(envelope) {
  const plan = envelope?.planSnapshot || envelope?.queryPlanSnapshot || {};
  const validation = envelope?.validation || {};
  const filters = plan?.requiredFilters || plan?.queryPlan?.scope?.filters || envelope?.queryPlanSnapshot?.scope?.filters || [];
  return [
    "*Why this answer*",
    `Answer ID: ${envelope?.answerId || "NA"}.`,
    `Intent: ${humanize(envelope?.intent || "business result")}.`,
    `Source: ${Array.isArray(envelope?.source) ? envelope.source.join(" + ") : envelope?.source || "Approved operational source"}.`,
    `Date basis: ${humanize(envelope?.dateBasis || plan?.dateBasis || "canonical request basis")}.`,
    `Scope: ${scopeText(plan)}.`,
    `Filters: ${filters.length ? formatValue(filters) : "none beyond the stated scope/period"}.`,
    validation?.ok === false ? "Validation: BLOCKED." : `Validation: ${validation?.status || "PASS"}.`,
    `Evidence: ${(envelope?.evidenceResponseIds || []).length} retained Response ID${(envelope?.evidenceResponseIds || []).length === 1 ? "" : "s"}.`,
    "This explanation is bound to the immutable plan/result that produced the Slack answer; it does not regenerate a different query."
  ].join("\n");
}

export function buildEnvelopeAuditHumanText(envelope) {
  const plan = envelope?.planSnapshot || envelope?.queryPlanSnapshot || {};
  const counts = envelope?.recordCounts || {};
  const ids = envelope?.evidenceResponseIds || [];
  const invariant = auditEnvelopeInvariant(envelope);
  return [
    "*Audit — current answer*",
    `Answer ID: ${envelope?.answerId || "NA"}`,
    `Request ID: ${envelope?.requestId || "NA"}`,
    `Plan ID: ${envelope?.planId || "NA"}`,
    `Intent: ${envelope?.intent || "business result"}`,
    `Source: ${Array.isArray(envelope?.source) ? envelope.source.join(" + ") : envelope?.source || "Approved operational source"}.`,
    `Date basis: ${humanize(envelope?.dateBasis || "canonical request basis")}.`,
    `Scope: ${scopeText(plan)}.`,
    `Invariant: ${invariant.ok ? "PASS" : `FAIL — ${invariant.reason}`}.`,
    "*Record-count model*",
    `basePopulationCount: ${Number(counts.basePopulationCount || 0)}`,
    `eligibleRecordCount: ${Number(counts.eligibleRecordCount || 0)}`,
    `returnedRecordCount: ${Number(counts.returnedRecordCount || 0)}`,
    `displayedRecordCount: ${Number(counts.displayedRecordCount || 0)}`,
    `evidenceCount: ${Number(counts.evidenceCount || ids.length || 0)}`,
    `Response IDs: ${ids.length ? `${ids.slice(0, 30).join(", ")}${ids.length > 30 ? ` … +${ids.length - 30} more` : ""}` : "none retained"}.`,
    `Validation: ${envelope?.validation?.ok === false ? "BLOCKED" : envelope?.validation?.status || "PASS"}.`
  ].join("\n");
}

export function buildEnvelopeAuditPayload(envelope) {
  const invariant = auditEnvelopeInvariant(envelope);
  return {
    schema_version: "chuck-answer-audit-v2",
    runtime_version: CHUCK_VERSION,
    semantic_contract_version: String(
      envelope?.planSnapshot?.semanticContract?.version ||
      envelope?.planSnapshot?.requestContract?.semantic_contract?.version ||
      envelope?.queryPlanSnapshot?.semanticContract?.version ||
      SEMANTIC_CONTRACT_VERSION
    ),
    answer_id: envelope?.answerId || "",
    request_id: envelope?.requestId || "",
    plan_id: envelope?.planId || "",
    intent: envelope?.intent || "",
    rendered_message_ts: envelope?.renderedMessageTs || "",
    conversation_key: envelope?.conversationKey || "",
    source: envelope?.source || "Approved operational source",
    date_basis: envelope?.dateBasis || "",
    query_plan: envelope?.queryPlanSnapshot || null,
    record_counts: envelope?.recordCounts || {},
    record_ids: envelope?.evidenceResponseIds || [],
    validation: envelope?.validation || null,
    warnings: envelope?.warnings || [],
    provenance: envelope?.provenance || {},
    invariant,
    result: envelope?.resultSnapshot || null
  };
}

function auditEnvelopeInvariant(envelope) {
  if (!envelope?.answerId) return { ok: false, reason: "missing answerId" };
  const snapshotPlanId = String(envelope?.queryPlanSnapshot?.plan_id || envelope?.planSnapshot?.queryPlan?.plan_id || envelope?.planSnapshot?.intelligenceMeta?.plan_id || envelope?.planId || "");
  if (envelope?.planId && snapshotPlanId && String(envelope.planId) !== snapshotPlanId) return { ok: false, reason: "planId mismatch" };
  const snapshotIntent = String(envelope?.planSnapshot?.intent || envelope?.queryPlanSnapshot?.intent || envelope?.intent || "");
  if (envelope?.intent && snapshotIntent && String(envelope.intent) !== snapshotIntent) return { ok: false, reason: "intent mismatch" };
  const validation = envelope?.validation;
  if (!validation || !["PASS", "PASS_WITH_WARNINGS"].includes(String(validation.status || "").toUpperCase())) {
    return { ok: false, reason: "validation did not pass" };
  }
  if (validation.semanticContractPassed !== true) return { ok: false, reason: "semantic validation did not pass" };
  if (validation.recordValidationPassed !== true) return { ok: false, reason: "record validation did not pass" };
  if (validation.countValidationPassed !== true) return { ok: false, reason: "record-count validation did not pass" };
  return { ok: true, reason: "" };
}

export function buildWhyThisAnswerText(plan, result, correlated = null) {
  if (correlated && isFailureStatus(correlated.status)) return buildFailureWhyText(plan, result, correlated);

  const queryPlan = plan?.queryPlan || null;
  const validation = result?.metadata?.validation || result?.metadata?.validation_result || correlated?.validation_result || null;
  const source = queryPlan
    ? (result?.metadata?.provenance?.sources || []).join(" + ") || "Approved operational source"
    : result?.metadata?.canonicalResult?.lineage?.source || result?.canonicalResult?.lineage?.source || "Approved operational source";
  const dateBasis = queryPlan?.scope?.period?.date_field || plan?.dateBasis || "the request's canonical date basis";
  const filters = correlated?.required_filters || result?.metadata?.required_filters || plan?.requiredFilters || [];
  const ids = retainedIds(result, correlated);
  const scope = scopeText(plan);
  return [
    "*Why this answer*",
    `Source: ${source}.`,
    `Date basis: ${humanize(dateBasis)}.`,
    `Scope: ${scope}.`,
    `Filters: ${filters.length ? formatValue(filters) : "none beyond the stated scope/period"}.`,
    `Business rule: ${queryPlan ? "the typed plan was executed deterministically against its approved source; rendering did not recalculate the result" : "the deterministic Phase-1 business handler used canonical Truth Layer data"}.`,
    validation?.ok === false
      ? "Validation: BLOCKED."
      : `Validation passed: ${validation?.status || "PASS"}${validation?.nonblocking_warnings?.length ? ` with ${validation.nonblocking_warnings.length} non-blocking warning(s)` : ""}.`,
    `Evidence: ${ids.length} canonical Response ID${ids.length === 1 ? "" : "s"} retained.`,
    "Ask `audit this answer` for the full plan, filters, record-count model, Response IDs and provenance."
  ].join("\n");
}

export function buildAuditHumanText(plan, result, correlated = null) {
  const validation = result?.metadata?.validation || result?.metadata?.validation_result || correlated?.validation_result || null;
  const ids = retainedIds(result, correlated);
  const filters = correlated?.required_filters || result?.metadata?.required_filters || plan?.requiredFilters || [];
  const source = result?.metadata?.provenance?.sources || result?.metadata?.canonicalResult?.lineage?.source || result?.canonicalResult?.lineage?.source || "Approved operational source";
  const counts = buildRecordCounts(result, ids);
  return [
    "*Audit — current answer*",
    `Intent: ${plan?.queryPlan?.objective || plan?.intent || "business result"}`,
    `Source: ${Array.isArray(source) ? source.join(" + ") : source}.`,
    `Date basis: ${humanize(plan?.queryPlan?.scope?.period?.date_field || plan?.dateBasis || "canonical request basis")}.`,
    `Scope: ${scopeText(plan)}.`,
    `Required filters: ${filters.length ? formatValue(filters) : "none"}.`,
    `Validation: ${validation?.ok === false ? "BLOCKED" : validation?.status || "PASS"}.`,
    "*Record-count model*",
    `basePopulationCount: ${counts.basePopulationCount}`,
    `eligibleRecordCount: ${counts.eligibleRecordCount}`,
    `returnedRecordCount: ${counts.returnedRecordCount}`,
    `displayedRecordCount: ${counts.displayedRecordCount}`,
    `retainedEvidenceCount: ${counts.retainedEvidenceCount}`,
    `Response IDs: ${ids.length ? `${ids.slice(0, 30).join(", ")}${ids.length > 30 ? ` … +${ids.length - 30} more` : ""}` : "none retained"}.`,
    "The machine payload contains the typed plan, executed filters, full retained Response-ID list, validation, warnings and provenance."
  ].join("\n");
}

export function buildAuditPayload(plan, result, correlated = null) {
  const validation = result?.metadata?.validation || result?.metadata?.validation_result || correlated?.validation_result || null;
  const ids = retainedIds(result, correlated);
  return {
    schema_version: "chuck-answer-audit-v1",
    request_id: correlated?.request_id || plan?.requestContract?.request_id || "",
    logical_response_id: correlated?.logical_response_id || "",
    route: correlated?.route || plan?.intent || "",
    status: correlated?.status || "SUCCESS",
    plan: plan?.queryPlan || plan || null,
    required_filters: correlated?.required_filters || result?.metadata?.required_filters || plan?.requiredFilters || [],
    executed_filters: correlated?.executed_filters || result?.metadata?.executed_filters || [],
    record_counts: buildRecordCounts(result, ids),
    record_ids: ids,
    source: result?.metadata?.provenance?.sources || result?.metadata?.canonicalResult?.lineage?.source || result?.canonicalResult?.lineage?.source || "Approved operational source",
    validation,
    warnings: result?.warnings || [],
    timings: result?.metadata?.timing || result?.metadata?.provenance?.timing_ms || {},
    result
  };
}

function buildIntelligenceWhyText(plan, result, correlated = null) {
  const queryPlan = plan.queryPlan || {};
  const provenance = result?.provenance || result?.canonicalResult?.lineage || {};
  const lines = [
    "*Why this answer*",
    `Request ID: ${correlated?.request_id || plan?.requestContract?.request_id || "NA"}`,
    `Logical response ID: ${correlated?.logical_response_id || "NA"}`,
    `Route: ${correlated?.route || "intelligence-core"}`,
    `Status: ${correlated?.status || "SUCCESS"}`,
    `Plan ID: ${queryPlan.plan_id || provenance.plan_id || "NA"}`,
    `Objective: ${queryPlan.objective || plan.question || "NA"}`,
    `Planner: ${queryPlan?.planner?.source || "NA"}`,
    `Specialists: ${(queryPlan?.specialists || []).join(" | ") || "none"}`,
    `Validation: ${plan?.intelligenceMeta?.validation_status || "NA"}`,
    `Replans: ${plan?.intelligenceMeta?.replan_count ?? queryPlan?.planner?.replan_count ?? 0}`,
    "",
    "*Typed analysis plan*"
  ];

  const pipelines = queryPlan.mode === "composite" ? queryPlan.pipelines || [] : [queryPlan];
  for (const pipeline of pipelines) {
    const label = pipeline.label || pipeline.pipeline_id || "Analysis";
    lines.push(
      `• ${label}`,
      `  Sources: ${(pipeline.datasets || []).join(" + ") || "NA"}`,
      `  Date basis: ${pipeline.scope?.period?.date_field || "none / all available"}`,
      `  Period: ${pipeline.scope?.period ? `${pipeline.scope.period.start} to ${pipeline.scope.period.end}` : "all available"}`,
      `  Dedupe: ${(pipeline.dedupe || []).map(item => item.key).join(" | ") || "none"}`,
      `  Group by: ${(pipeline.group_by || []).join(" | ") || "overall"}`,
      `  Metrics: ${(pipeline.metrics || []).map(item => `${item.id}:${item.operation}`).join(" | ") || "none"}`
    );
  }

  if (queryPlan.assumptions?.length) {
    lines.push("", "*Assumptions*", ...queryPlan.assumptions.map(value => `• ${value}`));
  }
  if (queryPlan.unresolved?.length) {
    lines.push("", "*Unavailable / unresolved*", ...queryPlan.unresolved.map(value => `• ${formatValue(value)}`));
  }
  lines.push(
    "",
    "*Execution provenance*",
    `Sources: ${(provenance.sources || []).join(" | ") || provenance.source || "NA"}`,
    `Source version: ${provenance.source_version || "NA"}`,
    `Source rows: ${provenance.source_row_count ?? "NA"}`,
    `Eligible rows: ${provenance.eligible_row_count ?? "NA"}`,
    `Dedupe removed: ${provenance.dedupe_count ?? "NA"}`,
    `Execution ID: ${provenance.execution_id || plan?.intelligenceMeta?.execution_id || "NA"}`,
    `Required filters: ${formatValue(correlated?.required_filters || provenance.required_filters || result?.metadata?.required_filters || [])}`,
    `Executed filters: ${formatValue(correlated?.executed_filters || provenance.executed_filters || result?.metadata?.executed_filters || [])}`,
    `Logical chunks: ${correlated?.chunk_count ?? "NA"}`,
    `Delivery: ${correlated?.delivery_status || "NA"}`,
    `Tool calls: ${provenance.tool_calls ?? "NA"}`,
    `Timing: ${provenance.timing_ms ? JSON.stringify(provenance.timing_ms) : "NA"}`
  );
  return lines.join("\n");
}

function buildFailureWhyText(plan, result, correlated) {
  const validation = result?.metadata?.validation || result?.metadata?.validation_result || correlated?.validation_result || {};
  const blocking = validation?.blocking_issues || [];
  const allIssues = [
    ...blocking,
    ...(validation?.issues || []),
    ...(validation?.violations || []),
    ...(validation?.result?.violations || [])
  ];
  const ids = [...new Set([
    ...(correlated?.retained_response_ids || []),
    ...allIssues.map(item => item?.response_id || item?.responseId).filter(Boolean)
  ])];
  const reason = correlated?.failure_reason || result?.metadata?.failure_reason || result?.summary || "validation could not prove the result safely";
  const lines = [
    "*Why this answer*",
    `I blocked that result because ${lowerFirst(reason)}`
  ];
  if (ids.length) lines.push(`Affected Response IDs: ${ids.join(", ")}.`);
  const nonblocking = validation?.nonblocking_warnings || [];
  if (nonblocking.length) lines.push(`${nonblocking.length} additional issue(s) were non-blocking.`);
  lines.push("Source: approved operational source.", "Ask `audit this answer` for the full plan and validation payload.");
  return lines.join("\n");
}

function retainedIds(result, correlated) {
  const correlatedIds = Array.isArray(correlated?.retained_response_ids) ? correlated.retained_response_ids.filter(Boolean) : [];
  const resultIds = Array.isArray(result?.recordIds) ? result.recordIds.filter(Boolean) : [];
  return [...new Set((correlatedIds.length ? correlatedIds : resultIds).map(String))];
}

function buildRecordCounts(result, ids = []) {
  const metadata = result?.metadata && typeof result.metadata === "object"
    ? result.metadata
    : result?.businessMetadata && typeof result.businessMetadata === "object"
      ? result.businessMetadata
      : {};
  const returned = countValue(metadata.returnedRecordCount, ids.length);
  const eligible = countValue(metadata.eligibleRecordCount, metadata.total, returned);
  const base = countValue(metadata.basePopulationCount, eligible);
  const displayed = countValue(metadata.displayedRecordCount, Array.isArray(result?.rows) ? result.rows.length : 0);
  return {
    basePopulationCount: base,
    eligibleRecordCount: eligible,
    returnedRecordCount: returned,
    displayedRecordCount: displayed,
    retainedEvidenceCount: countValue(metadata.retainedEvidenceCount, ids.length)
  };
}

function countValue(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === "") continue;
    const number = Number(value);
    if (Number.isFinite(number) && number >= 0) return number;
  }
  return 0;
}

function scopeText(plan) {
  const parts = [];
  if (plan?.accounts?.length) parts.push(`accounts=${plan.accounts.join(", ")}`);
  if (plan?.people?.length) parts.push(`people=${plan.people.join(", ")}`);
  if (plan?.period?.label) parts.push(`period=${plan.period.label}`);
  else if (plan?.period?.startDate && plan?.period?.endDate) parts.push(`period=${plan.period.startDate} to ${plan.period.endDate}`);
  if (plan?.analysis?.groupBy) parts.push(`groupBy=${plan.analysis.groupBy}`);
  return parts.join("; ") || "organization-wide / request-defined";
}

function isFailureStatus(status) {
  const value = String(status || "").toUpperCase();
  return ["VALIDATION_BLOCKED", "ENTITY_UNRESOLVED", "PLAN_REJECTED", "SOURCE_UNAVAILABLE", "PAYLOAD_DELIVERY_FAILED"].includes(value);
}

function humanize(value) { return String(value || "").replaceAll("_", " ").replace(/\b\w/g, char => char.toUpperCase()); }
function lowerFirst(value) { const text=String(value || "").trim(); return text ? text.charAt(0).toLowerCase()+text.slice(1) : text; }

function formatValue(value) {
  const rendered = serializeStructuredValue(value);
  return rendered || "NA";
}
