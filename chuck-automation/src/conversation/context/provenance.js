// ======================================================
// CHUCK 3.9.7.5 - SOURCE-ORDERED BUSINESS PROVENANCE
// ======================================================
// Every USER-VISIBLE business response is provenance, including a blocked,
// unresolved or legitimate zero result. Selection is source-turn ordered and
// scoped by team/channel/thread/user so `why this answer` never skips backward
// to an older successful request simply because the newest request failed.
// ======================================================

import {
  appendRuntimeTimeline,
  hasDurableRuntimeState,
  readRuntimeTimelineBefore
} from "../../infrastructure/durableRuntimeState.js";
import { scopedStateKey } from "../state/scopedState.js";

const LOCAL = new Map();
const TTL_MS = 6 * 60 * 60 * 1000;

export const PROVENANCE_STATUSES = Object.freeze({
  SUCCESS: "SUCCESS",
  ZERO_RESULT: "ZERO_RESULT",
  VALIDATION_BLOCKED: "VALIDATION_BLOCKED",
  ENTITY_UNRESOLVED: "ENTITY_UNRESOLVED",
  PLAN_REJECTED: "PLAN_REJECTED",
  SOURCE_UNAVAILABLE: "SOURCE_UNAVAILABLE",
  PAYLOAD_DELIVERY_FAILED: "PAYLOAD_DELIVERY_FAILED"
});

export async function recordBusinessProvenance(context, { plan = null, result = null, response = "" } = {}) {
  if (!context || !plan || !result) return false;
  if (plan?.intent === "social") return false;
  const key = provenanceScopeKey(context);
  const sourceTs = clean(context.messageTs || context.timestamp);
  if (!key || !sourceTs) return false;

  const status = deriveProvenanceStatus(result);
  const failureReason = deriveFailureReason(result, status);
  const recordIds = unique((result?.canonicalResult?.lineage?.record_ids || result?.metadata?.canonicalResult?.lineage?.record_ids || result?.recordIds || [])
    .map(clean)
    .filter(Boolean));

  const entry = {
    source_ts: sourceTs,
    event_id: clean(context.eventId),
    request_id: clean(context.requestId),
    analysis_id: clean(plan?.intelligenceMeta?.analysis_id || plan?.queryPlan?.plan_id || result?.metadata?.analysis_id),
    plan_id: clean(plan?.intelligenceMeta?.plan_id || plan?.queryPlan?.plan_id || result?.provenance?.plan_id),
    logical_response_id: clean(context.logicalResponseId),
    team_id: clean(context.teamId),
    channel_id: clean(context.channelId),
    thread_ts: clean(context.threadTs),
    thread_root_ts: clean(context.threadRootTs || context.threadTs || context.messageTs),
    user_id: clean(context.userId),
    original_message: clean(context.rawText || context.sanitizedRawText || context.text).slice(0, 4000),
    canonical_message: clean(context.canonicalHumanText || context.text || context.activeInstruction).slice(0, 4000),
    canonical_human_text: clean(context.text || context.activeInstruction || context.canonicalHumanText).slice(0, 1000),
    route: clean(context.selectedRoute || plan?.intent),
    canonical_intent: clean(plan?.requestContract?.intent?.canonical_intent || plan?.intent),
    route_confidence: finiteOrNull(context.__routeConfidence ?? plan?.confidence ?? plan?.queryPlan?.planner?.confidence),
    person_resolution: plan?.personResolution || null,
    required_filters: plan?.requiredFilters || plan?.requestContract?.filters?.filter(item => item?.required) || result?.metadata?.required_filters || [],
    executed_filters: result?.metadata?.executed_filters || plan?.executedFilters || [],
    canonical_record_ids: recordIds,
    retained_response_ids: recordIds,
    owner_resolution_source: result?.metadata?.owner_resolution_source || result?.canonicalResult?.data_quality?.owner_resolution_source || "",
    outcome_resolution: result?.metadata?.outcome_resolution || [],
    status,
    validation_status: canonicalValidationStatus(result, plan),
    validation_result: canonicalValidationResult(result),
    failure_reason: failureReason,
    chunk_count: Number(context?.__expectedChunkCount || context?.__replyCount || 0),
    human_message_ts: clean(context?.__humanMessageTs),
    machine_payload_ts: clean(context?.__machinePayloadTs),
    machine_payload_thread_ts: clean(context?.__machinePayloadThreadTs),
    delivery_status: clean(context?.__deliveryStatus) || (Number(context?.__replyCount || 0) > 0 ? "DELIVERED" : "NOT_DELIVERED"),
    created_at: new Date().toISOString(),
    plan,
    result,
    response: clean(response).slice(0, 4000)
  };

  if (hasDurableRuntimeState(context.env)) {
    try {
      await appendRuntimeTimeline(context.env, key, entry, TTL_MS / 1000);
      return true;
    } catch (error) {
      console.warn("Business provenance durable append failed; preserving local fallback:", error);
    }
  }

  appendLocal(key, entry);
  return true;
}

export async function loadPreviousBusinessProvenance(context) {
  const key = provenanceScopeKey(context);
  const before = clean(context?.messageTs || context?.timestamp);
  if (!key) return null;

  if (hasDurableRuntimeState(context?.env)) {
    try {
      const entry = await readRuntimeTimelineBefore(context.env, key, before);
      if (entry) return entry;
    } catch (error) {
      console.warn("Business provenance durable read failed; checking local fallback:", error);
    }
  }

  const current = LOCAL.get(key);
  if (!current || current.expiresAt <= Date.now()) {
    LOCAL.delete(key);
    return null;
  }
  const eligible = before
    ? current.entries.filter(item => compareSlackTs(item.source_ts, before) < 0)
    : current.entries;
  return [...eligible].sort((a, b) => compareSlackTs(a.source_ts, b.source_ts)).at(-1) || null;
}

export function provenanceScopeKey(context) {
  return scopedStateKey(context, "business-provenance", "provenance");
}

export function deriveProvenanceStatus(result = {}) {
  const explicit = clean(result?.metadata?.provenance_status || result?.provenance_status).toUpperCase();
  if (Object.values(PROVENANCE_STATUSES).includes(explicit)) return explicit;

  if (result?.metadata?.source_unavailable === true || /source[_ -]?unavailable/i.test(clean(result?.kind))) {
    return PROVENANCE_STATUSES.SOURCE_UNAVAILABLE;
  }
  if (result?.metadata?.payload_delivery_failed === true) return PROVENANCE_STATUSES.PAYLOAD_DELIVERY_FAILED;
  if (result?.kind === "clarification" || (result?.unresolvedConstraints || result?.unresolved_constraints || []).length) {
    return PROVENANCE_STATUSES.ENTITY_UNRESOLVED;
  }
  const validation = clean(canonicalValidationStatus(result)).toUpperCase();
  if (["FAIL", "FAILED", "BLOCKED", "VALIDATION_BLOCKED"].includes(validation) || result?.metadata?.result_withheld === true) {
    return PROVENANCE_STATUSES.VALIDATION_BLOCKED;
  }
  if (result?.kind === "ad-hoc-analysis-error" || result?.metadata?.plan_rejected === true) {
    return PROVENANCE_STATUSES.PLAN_REJECTED;
  }
  if (isZeroResult(result)) return PROVENANCE_STATUSES.ZERO_RESULT;
  return PROVENANCE_STATUSES.SUCCESS;
}

function canonicalValidationResult(result = {}) {
  return result?.metadata?.validation || result?.metadata?.validation_result || result?.metadata?.filter_validation || result?.metadata?.canonical_record_validation || null;
}

function canonicalValidationStatus(result = {}, plan = {}) {
  const validation = canonicalValidationResult(result);
  if (validation && typeof validation === "object") {
    if (validation.ok === false) return "BLOCKED";
    if (validation.ok === true) return clean(validation.status || "PASS");
  }
  return clean(result?.metadata?.validation_status || result?.metadata?.filter_validation_status || plan?.intelligenceMeta?.validation_status || "");
}

function deriveFailureReason(result, status) {
  const explicit = clean(result?.metadata?.failure_reason || result?.failure_reason || result?.error || result?.summary);
  if (![PROVENANCE_STATUSES.SUCCESS, PROVENANCE_STATUSES.ZERO_RESULT].includes(status)) return explicit || status.toLowerCase();
  return "";
}

function isZeroResult(result = {}) {
  if (result?.metadata?.zero_result === true) return true;
  if (result?.metadata?.zero_result === false) return false;
  if (Array.isArray(result?.recordIds) && result.recordIds.length > 0) return false;
  if (Array.isArray(result?.rows) && result.rows.length > 0) return false;
  if (Array.isArray(result?.analysisRows) && result.analysisRows.length > 0) return false;
  const countValues = [result?.count, result?.total, result?.metadata?.count, result?.metadata?.total]
    .filter(value => value !== undefined && value !== null && value !== "")
    .map(Number)
    .filter(Number.isFinite);
  return countValues.length > 0 && countValues.every(value => value === 0);
}

function appendLocal(key, entry) {
  const current = LOCAL.get(key);
  const entries = current && current.expiresAt > Date.now() ? [...current.entries] : [];
  const identity = clean(entry.logical_response_id || entry.request_id || entry.event_id || entry.source_ts);
  const filtered = entries.filter(item => clean(item.logical_response_id || item.request_id || item.event_id || item.source_ts) !== identity);
  filtered.push(entry);
  filtered.sort((a, b) => compareSlackTs(a.source_ts, b.source_ts));
  LOCAL.set(key, { entries: filtered.slice(-50), expiresAt: Date.now() + TTL_MS });
}

function compareSlackTs(left, right) {
  const a = clean(left);
  const b = clean(right);
  if (a === b) return 0;
  const [ai = "0", af = ""] = a.split(".");
  const [bi = "0", bf = ""] = b.split(".");
  try {
    const av = BigInt(ai || "0");
    const bv = BigInt(bi || "0");
    if (av !== bv) return av > bv ? 1 : -1;
  } catch {
    return a > b ? 1 : -1;
  }
  const width = Math.max(af.length, bf.length, 1);
  const ap = af.padEnd(width, "0");
  const bp = bf.padEnd(width, "0");
  return ap === bp ? 0 : ap > bp ? 1 : -1;
}

function finiteOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
function unique(values) { return [...new Set(values)]; }
function clean(value) { return String(value ?? "").trim(); }
