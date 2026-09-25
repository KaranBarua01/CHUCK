// ======================================================
// CHUCK 3.9.16 - CANONICAL MEETING STATUS INTENT COMPILER
// ======================================================
// Natural-language status phrases compile into independent canonical status
// dimensions. Post-execution validation then proves returned records satisfy
// what the human actually asked for.
// ======================================================

import { deriveMeetingStatus } from "../brains/truth/status.js";

export const FINAL_OUTCOME = Object.freeze({
  SHOW: "Show",
  NO_SHOW: "No Show",
  DECLINED: "Declined",
  NOT_ACCEPTED: "Not Accepted"
});


export const RAW_VERDICT_FAMILY = Object.freeze({
  CANCELLED: "CANCELLED"
});

export const OPERATIONAL_STATUS = Object.freeze({
  RESCHEDULED: "Rescheduled",
  RESCHEDULE_PENDING: "Reschedule Pending",
  NEEDS_VERDICT_UPDATE: "Needs Verdict Update"
});

export function compileStatusIntent(text) {
  const value = String(text || "");
  const lower = value.toLowerCase();
  const filters = [];
  const add = (field, val) => {
    if (!filters.some(item => item.field === field && String(item.value) === String(val))) {
      filters.push({ field, operator: "eq", value: val, source: "status_intent_compiler", required: true });
    }
  };

  const hasNoShow = /\b(?:no\s+shows?|noshow|did\s+not\s+show|didn't\s+show)\b/i.test(value);
  const hasCancelled = /\b(?:cancelled|canceled)(?:\s+meetings?)?\b/i.test(value);
  const nestedCancelledBreakdown = hasNoShow && hasCancelled &&
    /\b(?:how\s+many|count|of\s+those|versus|vs\.?|breakdown|split|actual(?:ly)?)\b/i.test(value);

  if (hasNoShow) add("outcome", FINAL_OUTCOME.NO_SHOW);
  if (hasCancelled) {
    add("outcome", FINAL_OUTCOME.NO_SHOW);
    // A compound family+subset question is not an intersection filter. Keep
    // the canonical No Show family as the base population and describe the
    // raw Cancelled population as a nested metric instead.
    if (!nestedCancelledBreakdown) add("raw_verdict_family", RAW_VERDICT_FAMILY.CANCELLED);
  }
  if (/\bdeclined\b/i.test(value)) add("outcome", FINAL_OUTCOME.DECLINED);
  if (/\bnot\s+accepted\b/i.test(value)) add("outcome", FINAL_OUTCOME.NOT_ACCEPTED);

  // "Show" as the command verb is not a terminal outcome. Require outcome
  // grammar such as showed / ended as Show / eventually Showed.
  if (/\bshowed\b|\b(?:ended|end|eventually|finally)\s+(?:as\s+)?show(?:ed)?\b/i.test(value) && !/\bno\s+show/i.test(value)) {
    add("outcome", FINAL_OUTCOME.SHOW);
  }

  const historical = /\b(?:previously|historically|earlier|was|were|had\s+been)\s+rescheduled\b|\brescheduled\s+(?:earlier|before)\b/i.test(value) ||
    /\brescheduled\b.*\b(?:eventually|finally|later)\b.*\bshow(?:ed)?\b/i.test(value);
  const pending = /\b(?:reschedule\s+pending|waiting\s+for\s+(?:another|a\s+new)\s+date|waiting\s+for\s+a\s+new\s+reschedule\s+date)\b/i.test(value);
  const needsUpdate = /\b(?:needs?|need|status\s+needs?)\s+(?:a\s+)?(?:verdict|status)\s+update\b|\b(?:outdated\s+verdict|needs\s+verdict\s+update)\b/i.test(value);
  const mentionsRescheduled = /\brescheduled\b|\bmoved\s+to\s+(?:another|a\s+different)\s+date\b/i.test(value);

  if (historical) add("was_rescheduled", true);
  if (pending) add("operational_status", OPERATIONAL_STATUS.RESCHEDULE_PENDING);
  if (needsUpdate) add("needs_verdict_update", true);
  if (mentionsRescheduled && !historical && !pending && !needsUpdate) add("operational_status", OPERATIONAL_STATUS.RESCHEDULED);

  return {
    raw: value,
    filters,
    aggregation: nestedCancelledBreakdown
      ? {
          kind: "canonical_with_raw_subset",
          canonicalOutcome: FINAL_OUTCOME.NO_SHOW,
          rawVerdictFamily: RAW_VERDICT_FAMILY.CANCELLED
        }
      : null
  };
}

export function statusRequiredFilters(text) {
  return compileStatusIntent(text).filters;
}

export function validateStatusPlanAgainstRawQuery(text, plan = {}) {
  const expected = statusRequiredFilters(text);
  if (!expected.length) return { ok: true, expected, missing: [] };
  const executable = collectPlanFilters(plan);
  const missing = expected.filter(req => !executable.some(item => sameFilter(req, item)));
  return { ok: missing.length === 0, expected, missing, executed: executable };
}

export function validateStatusResultAgainstRawQuery(text, result = {}, snapshot = {}, plan = {}) {
  const expected = statusRequiredFilters(text);
  if (!expected.length) return { ok: true, checked_records: 0, violations: [], expected };
  const ids = [...new Set([
    ...(result?.recordIds || []),
    ...(result?.metadata?.canonicalResult?.lineage?.record_ids || []),
    ...(result?.canonicalResult?.lineage?.record_ids || [])
  ].map(String).filter(Boolean))];
  const source = snapshot?.allRecords || [...(snapshot?.meetings || []), ...(snapshot?.nonMeetingQbos || [])];
  const lookup = new Map(source.map(record => [String(record?.responseId || record?.id || ""), record]));
  const violations = [];
  let checked = 0;
  for (const id of ids) {
    const record = lookup.get(id);
    if (!record || !(record?.kind === "Meeting" || record?.qboType === "Meeting")) continue;
    checked += 1;
    const status = deriveMeetingStatus(record, Number.isFinite(Number(plan?.now)) ? { now: Number(plan.now) } : {});
    for (const req of expected) {
      const actual = req.field === "outcome" ? status.finalOutcomeLabel
        : req.field === "raw_verdict_family" ? status.rawVerdictFamily
          : req.field === "operational_status" ? status.operationalStatus
          : req.field === "was_rescheduled" ? status.wasRescheduled
            : req.field === "needs_verdict_update" ? status.needsVerdictUpdate
              : undefined;
      if (normalize(actual) !== normalize(req.value)) {
        violations.push({ response_id: id, field: req.field, expected: req.value, actual });
      }
    }
  }
  return { ok: violations.length === 0, checked_records: checked, violations, expected };
}

function collectPlanFilters(plan) {
  const out = [];
  for (const item of plan?.requiredFilters || plan?.requestContract?.filters || []) out.push(item);
  const qp = plan?.queryPlan || null;
  if (qp?.mode === "composite") for (const pipe of qp.pipelines || []) out.push(...(pipe?.scope?.filters || []));
  else if (qp) out.push(...(qp?.scope?.filters || []));
  return out;
}
function canonicalField(value) {
  const field = String(value || "").toLowerCase();
  if (["meeting_outcome", "canonical_outcome", "final_outcome"].includes(field)) return "outcome";
  if (["status", "operationalstatus"].includes(field)) return "operational_status";
  return field;
}
function sameFilter(a, b) {
  return canonicalField(a?.field) === canonicalField(b?.field) && normalize(a?.value) === normalize(b?.value);
}
function normalize(value) { return String(value ?? "").trim().toLowerCase().replace(/[ _-]+/g, " "); }
