// ======================================================
// CHUCK 3.9.11 - ONE CANONICAL QFR RECORD
// ======================================================
// Verdict decides final meeting outcome. Operational scheduling status remains
// separate and is still produced by deriveMeetingStatus()/capacity rules.
// ======================================================

import { deriveMeetingStatus } from "../status/status.js";
import { resolveCanonicalAccountOwnership } from "../../../identity/ownership.js";
import { canonicalDisplayName } from "../../../identity/personSemantics.js";

export const CANONICAL_RECORD_SCHEMA = "qfr-canonical-record-v1";
export const CANONICAL_MEETING_OUTCOMES = Object.freeze(["SHOW", "NO_SHOW", "DECLINED", "NOT_ACCEPTED", "UNRESOLVED"]);

export function resolveCanonicalMeetingOutcome(record = {}, options = {}) {
  const rawVerdict = raw(sourceVerdict(record));
  const normalizedVerdict = normalizeVerdict(rawVerdict);
  const operational = deriveMeetingStatus(record, options);
  const wasRescheduled = Boolean(operational?.wasRescheduled);
  return outcome(
    operational?.finalOutcome || "UNRESOLVED",
    rawVerdict,
    normalizedVerdict,
    operational?.dataQualityReason || statusOutcomeReason(operational, normalizedVerdict),
    wasRescheduled,
    operational,
    operational?.finalOutcomeLabel || canonicalOutcomeLabel(operational?.finalOutcome || "UNRESOLVED")
  );
}

export function buildCanonicalRecord(record = {}, snapshot = null) {
  const ownership = resolveCanonicalAccountOwnership(record, snapshot);
  const outcomeInfo = record?.kind === "Meeting" || record?.qboType === "Meeting"
    ? resolveCanonicalMeetingOutcome(record)
    : outcome("UNRESOLVED", raw(record?.verdict), normalizeVerdict(record?.verdict), "not_a_meeting", Boolean(record?.wasRescheduled), deriveMeetingStatus(record));
  const operational = outcomeInfo.operational_state;

  const sdr = person(canonicalDisplayName(snapshot || {}, { name: record?.sdrName, memberId: record?.memberId }, "SDR") || record?.sdrName, record?.memberId, "SDR", record?.identityConflict);
  const coe = person(canonicalDisplayName(snapshot || {}, { name: ownership?.coe?.owner, memberId: ownership?.coe?.memberId }, "COE") || ownership?.coe?.owner, ownership?.coe?.memberId, "COE");
  const apm = person(canonicalDisplayName(snapshot || {}, { name: ownership?.apm?.owner, memberId: ownership?.apm?.memberId }, "APM") || ownership?.apm?.owner, ownership?.apm?.memberId, "APM");
  const atl = person(canonicalDisplayName(snapshot || {}, { name: record?.atl, memberId: record?.atlSlackId }, "ATL") || record?.atl, record?.atlSlackId, "ATL");
  const currentTl = person(canonicalDisplayName(snapshot || {}, { name: record?.currentTeamLead || record?.teamLead, memberId: record?.currentTlSlackId || record?.tlSlackId }, "TL") || record?.currentTeamLead || record?.teamLead, record?.currentTlSlackId || record?.tlSlackId, "TL");
  const recordedTl = person(record?.recordedHistoricalTeamLead || record?.recordedTeamLead || "", record?.recordedTlSlackId || "", "TL");
  const responseId = clean(record?.responseId || record?.recordId || record?.id);

  const canonical = {
    schema_version: CANONICAL_RECORD_SCHEMA,
    identity: {
      response_id: responseId,
      source_sheet: clean(record?.sourceSheet),
      source_ref: clean(record?.sourceRef),
      qbo_type: clean(record?.qboType || record?.kind),
      identity_conflict: Boolean(record?.identityConflict),
      identity_conflict_detail: record?.identityConflictDetail || null
    },
    account: {
      client_account: clean(record?.account),
      prospect_company: clean(record?.company),
      prospect_website: clean(record?.prospectWebsite)
    },
    ownership: {
      sdr,
      coe,
      atl,
      tl: currentTl,
      current_tl: currentTl,
      recorded_tl: recordedTl,
      apm,
      resolution_source: ownership?.source || { coe: "unmapped", apm: "unmapped" }
    },
    meeting: {
      booked_date: clean(record?.bookedDate || record?.achievementDate),
      actual_date: clean(record?.actualDate || record?.executionDate),
      time_minutes: Number.isFinite(record?.meetingMinutes) ? Number(record.meetingMinutes) : null,
      timezone: clean(record?.sourceTimeZone),
      raw_verdict: outcomeInfo.raw_verdict,
      raw_verdict_family: operational?.rawVerdictFamily || "BLANK",
      normalized_verdict: outcomeInfo.normalized_verdict,
      canonical_outcome: outcomeInfo.canonical_outcome,
      final_outcome: outcomeInfo.canonical_outcome,
      final_outcome_label: outcomeInfo.final_outcome_label,
      outcome_reason: outcomeInfo.outcome_reason,
      resolution_rule: outcomeInfo.resolution_rule,
      event_status: clean(record?.event),
      status_history: clean(record?.eventHistory || record?.statusHistory),
      was_rescheduled: outcomeInfo.was_rescheduled,
      reschedule_state: clean(operational?.rescheduleState),
      operational_status: operational?.operationalStatus || operational?.currentStatus || clean(record?.currentStatus || record?.status),
      operational_status_source: operational?.source || clean(record?.statusSource),
      needs_verdict_update: Boolean(operational?.needsVerdictUpdate),
      data_quality_reason: clean(operational?.dataQualityReason),
      today_ct_evaluated: clean(operational?.todayCt),
      blocks_capacity: record?.blocksCapacity === undefined ? null : Boolean(record.blocksCapacity)
    },
    qualification: {
      manufacturing_process: clean(record?.manufacturingProcess || record?.commodity),
      commodity: clean(record?.commodity),
      material: clean(record?.material),
      part_requirement: clean(record?.specificPart),
      volume: clean(record?.volume),
      urgency: clean(record?.urgency),
      qt_msop: clean(record?.qtMsop),
      sdr_rating: finite(record?.sdrRating),
      tl_rating: finite(record?.tlRating),
      tags: record?.tags ?? ""
    },
    evidence: {
      call_summary: cleanMultiline(record?.callSummary),
      call_recording: clean(record?.callRecording),
      positive_signals: Array.isArray(record?.callSignals?.positiveSignals) ? record.callSignals.positiveSignals : [],
      negative_signals: Array.isArray(record?.callSignals?.negativeSignals) ? record.callSignals.negativeSignals : []
    },
    lineage: {
      response_id: responseId,
      qbo_eligible: record?.qboEligible === undefined ? null : Boolean(record.qboEligible),
      qbo_achievement_date: clean(record?.qboAchievementDate || record?.qboDate || record?.bookedDate),
      qbo_execution_date: clean(record?.qboExecutionDate || record?.actualDate),
      source_ref: clean(record?.sourceRef),
      source_row: Number.isFinite(Number(record?.sourceRowNumber)) ? Number(record.sourceRowNumber) : null,
      slack_update: clean(record?.slackUpdate),
      raw_team_lead: clean(record?.recordedTeamLead || record?.recordedHistoricalTeamLead),
      recorded_historical_tl: clean(record?.recordedHistoricalTeamLead || record?.recordedTeamLead),
      current_canonical_tl: clean(record?.currentTeamLead || record?.teamLead),
      data_quality_issues: Array.isArray(record?.dataQualityIssues) ? record.dataQualityIssues : []
    }
  };

  return {
    ...record,
    canonicalRecordVersion: CANONICAL_RECORD_SCHEMA,
    canonical,
    ownership: canonical.ownership,
    meeting: canonical.meeting,
    accountOwnership: {
      coe: ownership?.coe ? { account: clean(record?.account), owner: ownership.coe.owner, memberId: ownership.coe.memberId } : null,
      apm: ownership?.apm ? { account: clean(record?.account), owner: ownership.apm.owner, memberId: ownership.apm.memberId } : null
    },
    canonicalOutcome: canonical.meeting.canonical_outcome,
    canonicalOutcomeLabel: canonicalOutcomeLabel(canonical.meeting.canonical_outcome),
    rawVerdict: canonical.meeting.raw_verdict,
    rawVerdictFamily: canonical.meeting.raw_verdict_family,
    normalizedVerdict: canonical.meeting.normalized_verdict,
    outcomeReason: canonical.meeting.outcome_reason,
    finalOutcome: canonical.meeting.final_outcome,
    finalOutcomeLabel: canonical.meeting.final_outcome_label,
    wasRescheduled: canonical.meeting.was_rescheduled,
    rescheduleState: canonical.meeting.reschedule_state,
    needsVerdictUpdate: canonical.meeting.needs_verdict_update,
    dataQualityReason: canonical.meeting.data_quality_reason,
    currentStatus: operational?.operationalStatus || operational?.currentStatus || record?.currentStatus || record?.status || "Pending",
    status: operational?.operationalStatus || operational?.currentStatus || record?.status || record?.currentStatus || "Pending",
    statusSource: operational?.source || record?.statusSource || "Derived",
    eventHistory: operational?.eventHistory || record?.eventHistory || ""
  };
}

export function canonicalOutcomeOf(record = {}) {
  return record?.meeting?.canonical_outcome || record?.canonical?.meeting?.canonical_outcome || record?.canonicalOutcome || resolveCanonicalMeetingOutcome(record).canonical_outcome;
}

export function canonicalOutcomeLabel(value) {
  if (value === "SHOW") return "Show";
  if (value === "NO_SHOW") return "No Show";
  if (value === "CANCELLED") return "Cancelled";
  if (value === "DECLINED") return "Declined";
  if (value === "NOT_ACCEPTED") return "Not Accepted";
  if (value === "ACCEPTED") return "Accepted";
  if (value === "RESCHEDULED") return "Rescheduled";
  if (!value || value === "UNRESOLVED") return "Unresolved";
  return String(value).toLowerCase().replace(/_/g, " ").replace(/\b\w/g, char => char.toUpperCase());
}

export function isRecordedAttendanceOutcome(record) {
  return ["SHOW", "NO_SHOW"].includes(canonicalOutcomeOf(record));
}

export function normalizeVerdict(value) {
  const normalized = raw(value)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‐‑‒–—―_-]+/g, " ")
    .replace(/[.,;:!?()[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return ["", "na", "n a", "n/a", "not available"].includes(normalized) ? "" : normalized;
}

export function isRescheduleVerdict(value) {
  const normalized = normalizeVerdict(value);
  if (!normalized) return false;
  return /^(?:meeting\s+)?reschedul(?:e|ed)(?:\s+pending|\s+(?:for|to)\s+(?:(?:a|the)\s+)?(?:different|another)\s+date)?$/.test(normalized);
}

function sourceVerdict(record = {}) {
  if (record?.meeting && Object.prototype.hasOwnProperty.call(record.meeting, "raw_verdict")) {
    return record.meeting.raw_verdict;
  }
  if (Object.prototype.hasOwnProperty.call(record, "verdict")) {
    return record.verdict;
  }
  // Backward compatibility for pre-canonical in-memory/test meeting objects.
  // Production parser records always carry an explicit Verdict property, even
  // when blank, so a genuinely blank source Verdict still resolves UNRESOLVED.
  // Only historical values that could themselves have been Verdict values are
  // accepted here; operational states such as Pending/Confirmed are NOT final
  // outcomes and therefore remain UNRESOLVED.
  const legacy = raw(record?.currentStatus ?? record?.status ?? "");
  const normalized = normalizeVerdict(legacy);
  if (normalized === "show" || normalized === "no show" || normalized === "cancelled" || normalized === "declined" || normalized === "not accepted" || isRescheduleVerdict(normalized)) {
    return legacy;
  }
  return "";
}

function outcome(canonicalOutcome, rawVerdict, normalizedVerdict, reason, wasRescheduled, operational, finalOutcomeLabel = "") {
  return {
    raw_verdict: rawVerdict,
    normalized_verdict: normalizedVerdict,
    canonical_outcome: canonicalOutcome,
    final_outcome_label: finalOutcomeLabel || canonicalOutcomeLabel(canonicalOutcome),
    outcome_reason: reason,
    resolution_rule: reason,
    was_rescheduled: Boolean(wasRescheduled),
    operational_state: operational || null
  };
}

function statusOutcomeReason(operational, normalizedVerdict) {
  if (operational?.needsVerdictUpdate) return operational.dataQualityReason || "meeting_status_needs_human_update";
  if (operational?.finalOutcome && operational.finalOutcome !== "UNRESOLVED") return `verdict_${String(operational.finalOutcome).toLowerCase()}`;
  if (normalizedVerdict && /reschedul/.test(normalizedVerdict)) return "verdict_reschedule_state";
  return normalizedVerdict ? "verdict_meaningful" : "verdict_blank";
}

function person(name, memberId, role, identityConflict = false) {
  return { name: clean(name), memberId: clean(memberId), slack_id: clean(memberId), role, identity_conflict: Boolean(identityConflict) };
}
function finite(value) { const n = Number(value); return value === null || value === undefined || String(value).trim() === "" || !Number.isFinite(n) ? null : n; }
function raw(value) { return value === null || value === undefined ? "" : String(value).trim(); }
function clean(value) { return String(value ?? "").replace(/\s+/g, " ").trim(); }
function cleanMultiline(value) { return String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim(); }
