// ======================================================
// CHUCK 3.3.0-alpha.2.5 - TEMPORAL LOOKUP
// ======================================================
// Answers deterministic WHEN questions such as:
// - When did Equimin last get an RFQ?
// - When was Sunil's first QBO in August?
// - When is Equimin's next meeting?
// No AI arithmetic or date selection is used here.
// ======================================================

import {
  todayKeyInZone
} from "../time/dateTime.js";

import {
  matchesEntities,
  withinPeriod
} from "./helpers.js";
import { canonicalOutcomeOf, normalizeVerdict } from "../../brains/truth/canonicalRecord.js";

export function parseTemporalSpec(text) {
  const lower = normalize(text);
  const direction = /\b(?:first|earliest)\b/.test(lower)
    ? "first"
    : /\b(?:next|upcoming)\b/.test(lower)
      ? "next"
      : "last";

  let event = "qbo";
  if (/\brfqs?\b|\brequest(?:s)?\s+for\s+quotation\b/.test(lower)) event = "rfq";
  else if (/\bndas?\b/.test(lower)) event = "nda";
  else if (/\bmeeting\s+qbos?\b/.test(lower)) event = "meeting_qbo";
  else if (/\bno\s*shows?\b|\bnoshow\b/.test(lower)) event = "no_show";
  else if (/\bshows?\b/.test(lower) && !/\bshow\s+me\b/.test(lower)) event = "show";
  else if (/\bcancel(?:led|ed)?\b/.test(lower)) event = "cancelled";
  else if (/\bmeetings?\b|\bcalendar\b/.test(lower)) event = "meeting";

  return { event, direction };
}

export function runTemporalLookup(snapshot, plan) {
  const spec = plan.temporal || parseTemporalSpec(plan.question || "");
  const today = todayKeyInZone(plan.displayTimeZone || "America/Chicago");
  const source = temporalRecords(snapshot, plan, spec, today);
  const sorted = [...source].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.record.id).localeCompare(String(b.record.id)));
  const selected = spec.direction === "first"
    ? sorted[0]
    : spec.direction === "next"
      ? sorted.find(item => item.date >= today)
      : sorted.at(-1);

  const label = eventLabel(spec.event);
  const directionLabel = spec.direction === "first" ? "first" : spec.direction === "next" ? "next" : "most recent";
  const scope = scopeLabel(plan);

  if (!selected) {
    const message = `I couldn't find a ${label} matching ${scope}${spec.direction === "next" ? " from today onward" : ""}.`;
    return {
      kind: "temporal-lookup",
      title: `When — ${label}`,
      basis: temporalBasis(spec.event, plan),
      facts: [message],
      calculations: [],
      patterns: [],
      inferences: [],
      recommendations: [],
      rows: [],
      recordIds: [],
      summary: message,
      memorySummary: message,
      metadata: { event: spec.event, direction: spec.direction, date: "", scope }
    };
  }

  const message = `${scope}: ${directionLabel} ${label} was/is ${selected.date}.`;
  return {
    kind: "temporal-lookup",
    title: `When — ${label}`,
    basis: temporalBasis(spec.event, plan),
    facts: [message, `Response ID: ${selected.record.responseId || selected.record.id}`],
    calculations: [dateRuleText(spec.event)],
    patterns: [],
    inferences: [],
    recommendations: [],
    rows: [selected.record],
    recordIds: [selected.record.responseId || selected.record.id].filter(Boolean),
    summary: message,
    memorySummary: `${scope}; ${directionLabel} ${label}=${selected.date}; Response ID ${selected.record.responseId || selected.record.id}`,
    metadata: {
      event: spec.event,
      direction: spec.direction,
      date: selected.date,
      scope,
      responseId: selected.record.responseId || selected.record.id
    }
  };
}

function temporalRecords(snapshot, plan, spec, today) {
  if (["qbo", "rfq", "nda", "meeting_qbo"].includes(spec.event)) {
    return (snapshot.qbos || [])
      .filter(row => row.qboEligible && matchesEntities(row, plan))
      .filter(row => {
        if (spec.event === "rfq") return row.qboType === "RFQ";
        if (spec.event === "nda") return row.qboType === "NDA";
        if (spec.event === "meeting_qbo") return row.qboType === "Meeting";
        return true;
      })
      .map(record => ({ record, date: record.qboAchievementDate || record.bookedDate || record.achievementDate || "" }))
      .filter(item => item.date && periodAllows(item.date, plan, spec));
  }

  return (snapshot.meetings || [])
    .filter(row => matchesEntities(row, plan))
    .filter(row => {
      if (spec.event === "show") return canonicalOutcomeOf(row) === "SHOW";
      if (spec.event === "no_show") return canonicalOutcomeOf(row) === "NO_SHOW";
      if (spec.event === "cancelled") return normalizeVerdict(row?.meeting?.raw_verdict ?? row?.verdict) === "cancelled";
      return true;
    })
    .map(record => ({ record, date: record.actualDate || record.executionDate || "" }))
    .filter(item => item.date && periodAllows(item.date, plan, spec))
    .filter(item => spec.direction !== "next" || item.date >= today);
}

function periodAllows(date, plan, spec) {
  if (!plan?.period?.startDate || !plan?.period?.endDate || plan.period.kind === "all-history") return true;
  // "next" without an explicit user period is all future history. The planner
  // marks the period all-history in that case.
  return withinPeriod(date, plan.period);
}

function temporalBasis(event, plan) {
  const qbo = ["qbo", "rfq", "nda", "meeting_qbo"].includes(event);
  return {
    period: plan.period,
    dateBasis: qbo ? "achievement / Booked Date" : "execution / Actual Date",
    event
  };
}

function dateRuleText(event) {
  return ["qbo", "rfq", "nda", "meeting_qbo"].includes(event)
    ? "QBO/RFQ/NDA timing uses QBO achievement / Booked Date."
    : "Meeting/outcome timing uses Meeting Actual Date.";
}

function eventLabel(event) {
  const labels = {
    qbo: "QBO",
    rfq: "RFQ",
    nda: "NDA",
    meeting_qbo: "Meeting QBO",
    meeting: "meeting",
    show: "Show meeting",
    no_show: "No Show meeting",
    cancelled: "Cancelled meeting"
  };
  return labels[event] || event;
}

function scopeLabel(plan) {
  if (plan.accounts?.length === 1 && !plan.people?.length) return plan.accounts[0];
  if (plan.people?.length === 1 && !plan.accounts?.length) return plan.people[0];
  if (plan.accounts?.length) return plan.accounts.join(", ");
  if (plan.people?.length) return plan.people.join(", ");
  return "Selected scope";
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
