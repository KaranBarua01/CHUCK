// ======================================================
// CHUCK 3.9.14 / PHASE 1 - CANONICAL MEETING STATUS TRUTH
// ======================================================
// Verdict is authoritative for terminal outcomes. Event is operational/history
// context and becomes a fallback only while Verdict is blank. Reschedule-family
// Verdicts are scheduling states and must be interpreted against TODAY_CT.
// ======================================================

import {
  canonicalText,
  dataQualityIssue,
  DATA_QUALITY_CATEGORY,
  DATA_QUALITY_SEVERITY
} from "../normalization/normalization.js";

import { todayKeyInZone } from "../../../core/dateTime.js";

const CT_ZONE = "America/Chicago";

const STATUS_ALIASES = Object.freeze({
  show: "Show",
  showed: "Show",
  happened: "Show",
  "no show": "No Show",
  noshow: "No Show",
  accepted: "Accepted",
  "not accepted": "Not Accepted",
  cancelled: "Cancelled",
  canceled: "Cancelled",
  declined: "Declined",
  rescheduled: "Rescheduled",
  reschedule: "Rescheduled",
  "reschedule pending": "Reschedule Pending",
  "rescheduled pending": "Reschedule Pending",
  "rescheduled for different date": "Rescheduled",
  "rescheduled to different date": "Rescheduled",
  "rescheduled for another date": "Rescheduled",
  "rescheduled to another date": "Rescheduled",
  confirmed: "Confirmed",
  yes: "Confirmed",
  "confirmed on call": "Confirmed on Call",
  pending: "Pending",
  unresolved: "Pending"
});

export const MEETING_DATA_QUALITY_REASONS = Object.freeze({
  PAST_MEETING_WITHOUT_VERDICT: "PAST_MEETING_WITHOUT_VERDICT",
  PAST_RESCHEDULED_MEETING_WITHOUT_VERDICT: "PAST_RESCHEDULED_MEETING_WITHOUT_VERDICT",
  RESCHEDULED_DATE_NOT_IN_FUTURE: "RESCHEDULED_DATE_NOT_IN_FUTURE",
  RESCHEDULE_PENDING_WITH_STALE_ACTUAL_DATE: "RESCHEDULE_PENDING_WITH_STALE_ACTUAL_DATE",
  PAST_MEETING_STATUS_MISSING: "PAST_MEETING_STATUS_MISSING"
});

export const CAPACITY_FREE_STATUSES = Object.freeze([
  "Show",
  "No Show",
  "Declined",
  "Not Accepted",
  "Reschedule Pending",
  "Needs Verdict Update"
]);

export function resolveCanonicalOperationalStatus(record = {}, options = {}) {
  const todayCt = String(options.todayCt || todayKeyInZone(CT_ZONE, finiteNow(options.now))).trim();
  const verdictRaw = sourceValue(record, "verdict", "raw_verdict");
  const verdictKey = normalize(verdictRaw);
  const verdictFamily = rawVerdictFamily(verdictRaw);
  const eventRaw = sourceValue(record, "event", "event_status");
  const event = canonicalStatus(eventRaw) || canonicalText(eventRaw);
  const inviteAccepted = normalizeYesNo(record.inviteAccepted);
  const actualDate = canonicalText(record.actualDate || record.executionDate || record?.meeting?.actual_date);
  const relation = dateRelation(actualDate, todayCt);
  const historyText = canonicalText(record.eventHistory || record.statusHistory || record?.meeting?.status_history);
  const eventIsRescheduled = /reschedul/i.test(eventRaw) || event === "Rescheduled" || event === "Reschedule Pending";
  const wasRescheduled = Boolean(
    eventIsRescheduled ||
    /reschedul/i.test(historyText) ||
    isReschedulePendingVerdict(verdictKey) ||
    isRescheduledForDifferentDateVerdict(verdictKey) ||
    isGenericRescheduleVerdict(verdictKey)
  );
  const issues = detectStatusConflicts({ verdict: canonicalStatus(verdictRaw), verdictRaw, eventRaw, inviteAccepted });

  const base = {
    rawVerdict: verdictRaw,
    rawVerdictFamily: verdictFamily,
    finalOutcome: "UNRESOLVED",
    finalOutcomeLabel: "Unresolved",
    operationalStatus: "Pending",
    currentStatus: "Pending",
    source: "Derived",
    wasRescheduled,
    rescheduleState: "",
    needsVerdictUpdate: false,
    dataQualityReason: "",
    todayCt,
    actualDate,
    dateRelation: relation,
    isFresh: !eventRaw,
    eventHistory: eventIsRescheduled ? "Rescheduled" : "",
    issues
  };

  // Terminal Verdicts always outrank Event. Cancelled/Canceled intentionally
  // belongs to the canonical NO_SHOW business family while its raw verdict
  // remains separately available for literal subset queries and audit.
  const terminal = terminalVerdict(verdictKey, verdictRaw);
  if (terminal) {
    return finalizeStatus(base, {
      finalOutcome: terminal.code,
      finalOutcomeLabel: terminal.label,
      operationalStatus: terminal.label,
      currentStatus: terminal.label,
      source: "Verdict"
    });
  }

  // Reschedule Pending means a new replacement date is not confirmed. The
  // stored Actual Date is context/history, never proof of the new slot.
  if (isReschedulePendingVerdict(verdictKey)) {
    const stale = relation === "past" || relation === "today";
    return finalizeStatus(base, {
      operationalStatus: "Reschedule Pending",
      currentStatus: "Reschedule Pending",
      source: "Verdict",
      wasRescheduled: true,
      rescheduleState: "Reschedule Pending",
      needsVerdictUpdate: stale,
      dataQualityReason: stale ? MEETING_DATA_QUALITY_REASONS.RESCHEDULE_PENDING_WITH_STALE_ACTUAL_DATE : ""
    });
  }

  // A reschedule-to-different-date state is valid only when Actual Date is
  // genuinely in the future in America/Chicago.
  if (isRescheduledForDifferentDateVerdict(verdictKey) || isGenericRescheduleVerdict(verdictKey)) {
    const validFuture = relation === "future";
    return finalizeStatus(base, {
      operationalStatus: validFuture ? "Rescheduled" : "Needs Verdict Update",
      currentStatus: validFuture ? "Rescheduled" : "Needs Verdict Update",
      source: "Verdict",
      wasRescheduled: true,
      rescheduleState: isRescheduledForDifferentDateVerdict(verdictKey) ? "Rescheduled For Different Date" : "Rescheduled",
      needsVerdictUpdate: !validFuture,
      dataQualityReason: validFuture ? "" : MEETING_DATA_QUALITY_REASONS.RESCHEDULED_DATE_NOT_IN_FUTURE
    });
  }

  // A meaningful non-terminal Verdict that is not part of the known reschedule
  // family still outranks Event. Preserve it instead of translating it to an
  // unrelated outcome.
  if (verdictKey) {
    const label = canonicalStatus(verdictRaw) || canonicalText(verdictRaw);
    return finalizeStatus(base, {
      finalOutcome: outcomeCodeFromLabel(label),
      finalOutcomeLabel: label,
      operationalStatus: label,
      currentStatus: label,
      source: "Verdict"
    });
  }

  // Verdict blank: Event is allowed to describe current scheduling context.
  if (eventIsRescheduled) {
    if (relation === "future") {
      return finalizeStatus(base, {
        operationalStatus: "Rescheduled",
        currentStatus: "Rescheduled",
        source: "Event",
        wasRescheduled: true,
        rescheduleState: "Rescheduled"
      });
    }
    if (relation === "today") {
      return finalizeStatus(base, {
        operationalStatus: "Scheduled Today",
        currentStatus: "Scheduled Today",
        source: "Event",
        wasRescheduled: true,
        rescheduleState: "Previously Rescheduled"
      });
    }
    if (relation === "past") {
      return finalizeStatus(base, {
        operationalStatus: "Needs Verdict Update",
        currentStatus: "Needs Verdict Update",
        source: "Event",
        wasRescheduled: true,
        rescheduleState: "Previously Rescheduled",
        needsVerdictUpdate: true,
        dataQualityReason: MEETING_DATA_QUALITY_REASONS.PAST_RESCHEDULED_MEETING_WITHOUT_VERDICT
      });
    }
  }

  const eventConfirmed = /^(?:yes|confirmed|accepted|confirmed on call)$/i.test(normalize(eventRaw)) || ["Confirmed", "Confirmed on Call", "Accepted"].includes(event);
  if (eventConfirmed) {
    if (relation === "past") {
      return finalizeStatus(base, {
        operationalStatus: "Needs Verdict Update",
        currentStatus: "Needs Verdict Update",
        source: "Event",
        needsVerdictUpdate: true,
        dataQualityReason: MEETING_DATA_QUALITY_REASONS.PAST_MEETING_WITHOUT_VERDICT
      });
    }
    return finalizeStatus(base, {
      operationalStatus: event === "Accepted" ? "Accepted" : "Confirmed",
      currentStatus: event === "Accepted" ? "Accepted" : "Confirmed",
      source: "Event"
    });
  }

  // If neither Verdict nor Event says what happened and the scheduled day has
  // passed, this is source-data work for a human, not a fact Chuck may infer.
  if (relation === "past") {
    return finalizeStatus(base, {
      operationalStatus: "Needs Verdict Update",
      currentStatus: "Needs Verdict Update",
      source: "Derived",
      needsVerdictUpdate: true,
      dataQualityReason: MEETING_DATA_QUALITY_REASONS.PAST_MEETING_STATUS_MISSING
    });
  }

  if (inviteAccepted === true) {
    return finalizeStatus(base, { operationalStatus: "Accepted", currentStatus: "Accepted", source: "Invite Accepted", isFresh: !eventRaw });
  }
  if (inviteAccepted === false) {
    return finalizeStatus(base, { operationalStatus: "Not Accepted", currentStatus: "Not Accepted", source: "Invite Accepted", isFresh: !eventRaw });
  }

  return base;
}

export function deriveMeetingStatus(record = {}, options = {}) {
  return resolveCanonicalOperationalStatus(record, options);
}

export function blocksMeetingCapacity(record = {}, options = {}) {
  const derived = resolveCanonicalOperationalStatus(record, options);
  const status = derived.operationalStatus || derived.currentStatus;
  const relation = derived.dateRelation;

  if (derived.needsVerdictUpdate) return false;
  if (CAPACITY_FREE_STATUSES.includes(status)) return false;
  if (["SHOW", "NO_SHOW", "DECLINED", "NOT_ACCEPTED"].includes(derived.finalOutcome)) return false;

  // Reschedule Pending explicitly has no confirmed replacement slot.
  if (derived.rescheduleState === "Reschedule Pending") return false;

  // A current reschedule blocks only its confirmed future Actual Date/time.
  if (status === "Rescheduled") {
    if (relation !== "future") return false;
    return hasFiniteInterval(record);
  }

  // Past unresolved source rows never occupy future capacity.
  if (relation === "past") return false;
  return hasFiniteInterval(record) || relation === "today" || relation === "future";
}

export function meetingStatusBucket(record = {}, options = {}) {
  const status = resolveCanonicalOperationalStatus(record, options);
  if (status.needsVerdictUpdate) return "Needs Verdict Update";
  if (["SHOW", "NO_SHOW", "DECLINED", "NOT_ACCEPTED"].includes(status.finalOutcome)) return status.finalOutcomeLabel;
  if (status.rescheduleState === "Reschedule Pending") return "Reschedule Pending";
  if (status.operationalStatus === "Rescheduled") return "Rescheduled";
  if (["Confirmed", "Accepted", "Scheduled Today", "Pending"].includes(status.operationalStatus)) return "Confirmed/Pending";
  return status.operationalStatus || status.finalOutcomeLabel || "Pending";
}

export function isApproved(value) {
  return ["yes", "approved", "true", "1", "y"].includes(normalize(value));
}

export function normalizeYesNo(value) {
  const normalized = normalize(value);
  if (["yes", "true", "1", "y", "accepted"].includes(normalized)) return true;
  if (["no", "false", "0", "n", "not accepted"].includes(normalized)) return false;
  return null;
}

export function canonicalStatus(value) {
  const normalized = normalize(value);
  if (STATUS_ALIASES[normalized]) return STATUS_ALIASES[normalized];
  if (/^reschedul(?:e|ed)(?:\s+(?:for|to)\s+(?:(?:a|the)\s+)?(?:different|another)\s+date)?$/.test(normalized)) return "Rescheduled";
  return "";
}

export function normalizeStatusFilter(value) {
  const direct = canonicalStatus(value);
  if (direct) return direct;
  const normalized = normalize(value);
  if (/\bneeds?\s+(?:a\s+)?verdict\s+update\b|\bstatus\s+(?:needs?|requires?)\s+(?:an?\s+)?update\b/.test(normalized)) return "Needs Verdict Update";
  if (/\b(?:waiting|waits?)\s+for\s+(?:a\s+)?(?:new\s+)?reschedul(?:e|ed)\s+date\b|\bwaiting\s+for\s+(?:a\s+)?new\s+date\b/.test(normalized)) return "Reschedule Pending";
  if (/\bshowed?\b/.test(normalized) && !/no/.test(normalized)) return "Show";
  if (/\bno\s*show\b/.test(normalized)) return "No Show";
  if (/\bnot\s*accept/.test(normalized)) return "Not Accepted";
  if (/\baccept/.test(normalized)) return "Accepted";
  if (/\bcancell?ed\b/.test(normalized)) return "Cancelled";
  if (/\bdeclin/.test(normalized)) return "Declined";
  if (/\breschedul(?:e|ed)\s+pending\b/.test(normalized)) return "Reschedule Pending";
  if (/\breschedul/.test(normalized)) return "Rescheduled";
  if (/\bconfirm(?:ed)?\s+on\s+call\b/.test(normalized)) return "Confirmed on Call";
  if (/\bpending\b|\bunresolved\b/.test(normalized)) return "Pending";
  return "";
}

export function rawVerdictFamily(value) {
  const normalized = normalize(value);
  if (!normalized) return "BLANK";
  if (normalized === "show" || normalized === "showed") return "SHOW";
  if (normalized === "no show" || normalized === "noshow") return "NO_SHOW";
  if (normalized === "cancelled" || normalized === "canceled") return "CANCELLED";
  if (normalized === "declined") return "DECLINED";
  if (normalized === "not accepted") return "NOT_ACCEPTED";
  if (isReschedulePendingVerdict(normalized)) return "RESCHEDULE_PENDING";
  if (isRescheduledForDifferentDateVerdict(normalized) || isGenericRescheduleVerdict(normalized)) return "RESCHEDULED_DIFFERENT_DATE";
  return "OTHER";
}

function terminalVerdict(verdictKey, rawVerdict) {
  if (!verdictKey) return null;
  if (verdictKey === "show" || verdictKey === "showed") return { code: "SHOW", label: "Show" };
  if (verdictKey === "no show" || verdictKey === "noshow") return { code: "NO_SHOW", label: "No Show" };
  if (verdictKey === "cancelled" || verdictKey === "canceled") return { code: "NO_SHOW", label: "No Show" };
  if (verdictKey === "declined") return { code: "DECLINED", label: "Declined" };
  if (verdictKey === "not accepted") return { code: "NOT_ACCEPTED", label: "Not Accepted" };
  return null;
}

function isReschedulePendingVerdict(value) {
  return /^(?:meeting\s+)?reschedul(?:e|ed)\s+pending$/.test(value);
}

function isRescheduledForDifferentDateVerdict(value) {
  return /^(?:meeting\s+)?reschedul(?:e|ed)\s+(?:for|to)\s+(?:(?:a|the)\s+)?(?:different|another)\s+date$/.test(value);
}

function isGenericRescheduleVerdict(value) {
  return /^(?:meeting\s+)?reschedul(?:e|ed)$/.test(value);
}

function outcomeCodeFromLabel(label) {
  return canonicalText(label).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "UNRESOLVED";
}

function dateRelation(actualDate, todayCt) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(actualDate) || !/^\d{4}-\d{2}-\d{2}$/.test(todayCt)) return "unknown";
  if (actualDate < todayCt) return "past";
  if (actualDate > todayCt) return "future";
  return "today";
}

function hasFiniteInterval(record) {
  return record.startEpoch !== null && record.startEpoch !== undefined &&
    record.endEpoch !== null && record.endEpoch !== undefined &&
    Number.isFinite(Number(record.startEpoch)) && Number.isFinite(Number(record.endEpoch));
}

function finalizeStatus(base, patch) {
  const out = { ...base, ...patch };
  out.currentStatus = out.operationalStatus || out.currentStatus || "Pending";
  return out;
}

function sourceValue(record, directField, canonicalField) {
  if (record?.meeting && Object.prototype.hasOwnProperty.call(record.meeting, canonicalField)) return canonicalText(record.meeting[canonicalField]);
  return canonicalText(record?.[directField]);
}

function finiteNow(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : Date.now();
}

function detectStatusConflicts({ verdict, verdictRaw, eventRaw, inviteAccepted }) {
  const issues = [];
  if (inviteAccepted === true && ["Not Accepted", "Cancelled", "Declined"].includes(verdict)) {
    issues.push(statusConflict("Invite Accepted is Yes while Verdict indicates the meeting is not active/accepted.", { verdict: verdictRaw, event: eventRaw }));
  }
  if (inviteAccepted === false && ["Accepted", "Show"].includes(verdict)) {
    issues.push(statusConflict("Invite Accepted is No while Verdict indicates acceptance/show.", { verdict: verdictRaw, event: eventRaw }));
  }
  return issues;
}

function statusConflict(message, detail) {
  return dataQualityIssue({
    severity: DATA_QUALITY_SEVERITY.WARN,
    category: DATA_QUALITY_CATEGORY.STATUS_CONFLICT,
    code: "STATUS_SOURCE_CONFLICT",
    message,
    ...detail
  });
}

function normalize(value) {
  const normalized = canonicalText(value)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‐‑‒–—―_-]+/g, " ")
    .replace(/[.,;:!?()[\]{}]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return ["na", "n a", "n/a", "not available"].includes(normalized) ? "" : normalized;
}
