// ======================================================
// CHUCK 3.9.6 - INSIDEJOB SEMANTIC LAYER
// ======================================================
// Converts the frozen Truth Layer into canonical analytical rows. The LLM
// never sees workbook column positions; planners work only with these concepts.
// ======================================================

import { normalizeName } from "../brains/truth/mapping.js";
import { canonicalOutcomeLabel, canonicalOutcomeOf } from "../brains/truth/canonicalRecord.js";
import { resolveCanonicalAccountOwnership } from "../identity/ownership.js";
import { zonedDateTimeToEpoch } from "../core/dateTime.js";

export const SEMANTIC_FIELDS = Object.freeze({
  response_id: field("string", ["qfr_meetings", "qfr_qbos"], { identity: true }),
  qbo_type: field("category", ["qfr_qbos"]),
  account: field("category", ["qfr_meetings", "qfr_qbos", "organization"]),
  prospect_company: field("string", ["qfr_meetings", "qfr_qbos"]),
  prospect_domain: field("string", ["qfr_meetings", "qfr_qbos"]),

  sdr: field("category", ["qfr_meetings", "qfr_qbos", "organization"]),
  sdr_slack_id: field("string", ["qfr_meetings", "qfr_qbos", "organization"]),
  coe: field("category", ["qfr_meetings", "qfr_qbos", "organization"]),
  coe_slack_id: field("string", ["qfr_meetings", "qfr_qbos", "organization"]),
  atl: field("category", ["qfr_meetings", "organization"]),
  atl_slack_id: field("string", ["qfr_meetings", "organization"]),
  tl: field("category", ["qfr_meetings", "organization"]),
  tl_slack_id: field("string", ["qfr_meetings", "organization"]),
  apm: field("category", ["qfr_meetings", "qfr_qbos", "organization"]),
  apm_slack_id: field("string", ["qfr_meetings", "qfr_qbos", "organization"]),

  booked_date: field("date", ["qfr_meetings", "qfr_qbos"], { businessMeaning: "QBO achievement / booking intake date" }),
  actual_date: field("date", ["qfr_meetings", "qfr_qbos"], { businessMeaning: "Meeting execution date; NDA/RFQ canonical actual date equals booked date" }),
  meeting_time_minutes: field("number", ["qfr_meetings"]),
  meeting_datetime_epoch: field("number", ["qfr_meetings"], { businessMeaning: "Actual Date + meeting wall-clock time normalized to UTC using the source timezone" }),
  timezone: field("string", ["qfr_meetings"]),

  sdr_rating: field("number", ["qfr_meetings"]),
  tl_rating: field("number", ["qfr_meetings"]),
  call_summary: field("string", ["qfr_meetings"]),
  commodity: field("string", ["qfr_meetings"]),
  material: field("string", ["qfr_meetings"]),
  manufacturing_process: field("string", ["qfr_meetings"]),
  part_requirement: field("string", ["qfr_meetings"]),
  volume: field("string", ["qfr_meetings"]),
  urgency: field("string", ["qfr_meetings"]),
  approved: field("boolean", ["qfr_meetings", "qfr_qbos"]),
  event_status: field("category", ["qfr_meetings"]),
  verdict: field("category", ["qfr_meetings"]),
  raw_verdict: field("category", ["qfr_meetings"]),
  meeting_outcome: field("category", ["qfr_meetings"], { businessMeaning: "Canonical outcome derived from Verdict only" }),
  canonical_outcome: field("category", ["qfr_meetings"]),
  operational_status: field("category", ["qfr_meetings"]),
  was_rescheduled: field("boolean", ["qfr_meetings"]),
  via: field("category", ["qfr_meetings", "qfr_qbos"]),
  signal_level: field("category", ["qfr_meetings"]),
  positive_signals: field("array", ["qfr_meetings"]),
  negative_signals: field("array", ["qfr_meetings"]),
  tags: field("array", ["qfr_meetings"]),

  person: field("category", ["organization"]),
  slack_id: field("string", ["organization"]),
  roles: field("array", ["organization"])
});

export const BUSINESS_SEMANTICS = Object.freeze({
  qbo: Object.freeze({
    definition: "Meeting + NDA + RFQ",
    meetingEligibility: "Approved = Yes and canonical meeting QBO eligibility",
    achievementDateField: "booked_date",
    week: "Sunday through Saturday"
  }),
  meeting: Object.freeze({
    scheduleDateField: "actual_date",
    identity: "response_id"
  }),
  ratings: Object.freeze({
    fields: ["sdr_rating", "tl_rating"],
    source: "qfr_meetings"
  }),
  showRate: Object.freeze({
    outcomeField: "meeting_outcome",
    recordedOutcomes: ["Show", "No Show"],
    numerator: "Show",
    denominator: "Show + No Show"
  })
});

export function buildSemanticDataset(snapshot, datasetId) {
  switch (datasetId) {
    case "qfr_meetings":
      return (snapshot?.meetings || []).map(toMeetingRow);
    case "qfr_qbos":
      return (snapshot?.qbos || []).filter(record => record?.qboEligible !== false).map(toQboRow);
    case "organization":
      return organizationRows(snapshot);
    default:
      return [];
  }
}

export function semanticFieldExists(fieldName) {
  return Boolean(SEMANTIC_FIELDS[String(fieldName || "")]);
}

export function semanticFieldDefinition(fieldName) {
  return SEMANTIC_FIELDS[String(fieldName || "")] || null;
}

export function semanticSchemaSummary() {
  return Object.fromEntries(
    Object.entries(SEMANTIC_FIELDS).map(([name, definition]) => [name, {
      type: definition.type,
      sources: definition.sources,
      businessMeaning: definition.businessMeaning || ""
    }])
  );
}

function toMeetingRow(record) {
  const ownership = resolveCanonicalAccountOwnership(record);
  const coe = ownership.coe || null;
  const apm = ownership.apm || null;
  const outcome = canonicalOutcomeOf(record);
  const actualDate = clean(record?.actualDate);
  const meetingMinutes = finiteOrNull(record?.meetingMinutes);
  const sourceTimeZone = clean(record?.sourceTimeZone);
  const meetingDatetimeEpoch = actualDate
    ? zonedDateTimeToEpoch(actualDate, meetingMinutes === null ? 0 : meetingMinutes, sourceTimeZone || "America/Chicago")
    : null;
  return {
    __dataset: "qfr_meetings",
    __source_ref: record?.sourceRef || "",
    response_id: clean(record?.responseId || record?.id),
    account: clean(record?.account),
    prospect_company: clean(record?.company),
    prospect_domain: clean(record?.prospectWebsite),
    sdr: clean(record?.sdrName),
    sdr_slack_id: clean(record?.memberId),
    coe: clean(coe?.owner),
    coe_slack_id: clean(coe?.memberId),
    atl: clean(record?.atl),
    atl_slack_id: clean(record?.atlSlackId),
    tl: clean(record?.teamLead),
    tl_slack_id: clean(record?.tlSlackId),
    apm: clean(apm?.owner),
    apm_slack_id: clean(apm?.memberId),
    booked_date: clean(record?.bookedDate),
    actual_date: actualDate,
    meeting_time_minutes: meetingMinutes,
    meeting_datetime_epoch: Number.isFinite(meetingDatetimeEpoch) ? meetingDatetimeEpoch : null,
    timezone: sourceTimeZone,
    sdr_rating: finiteOrNull(record?.sdrRating),
    tl_rating: finiteOrNull(record?.tlRating),
    call_summary: clean(record?.callSummary),
    commodity: clean(record?.commodity),
    material: clean(record?.material),
    manufacturing_process: clean(record?.manufacturingProcess || record?.commodity),
    part_requirement: clean(record?.specificPart),
    volume: clean(record?.volume),
    urgency: clean(record?.urgency),
    approved: Boolean(record?.approvedBoolean),
    event_status: clean(record?.event),
    verdict: clean(record?.meeting?.raw_verdict ?? record?.verdict),
    raw_verdict: clean(record?.meeting?.raw_verdict ?? record?.verdict),
    meeting_outcome: canonicalOutcomeLabel(outcome),
    canonical_outcome: outcome,
    operational_status: clean(record?.meeting?.operational_status || record?.currentStatus || record?.status),
    was_rescheduled: Boolean(record?.meeting?.was_rescheduled ?? record?.wasRescheduled),
    via: clean(record?.source),
    signal_level: clean(record?.callSignals?.level),
    positive_signals: unique(record?.callSignals?.positiveSignals || []),
    negative_signals: unique(record?.callSignals?.negativeSignals || []),
    tags: parseTags(record?.tags)
  };
}

function toQboRow(record) {
  const ownership = resolveCanonicalAccountOwnership(record);
  const coe = ownership.coe || null;
  const apm = ownership.apm || null;
  return {
    __dataset: "qfr_qbos",
    __source_ref: record?.sourceRef || "",
    response_id: clean(record?.responseId || record?.id),
    qbo_type: clean(record?.qboType || record?.kind),
    account: clean(record?.account),
    prospect_company: clean(record?.company),
    prospect_domain: clean(record?.prospectWebsite),
    sdr: clean(record?.sdrName),
    sdr_slack_id: clean(record?.memberId),
    coe: clean(coe?.owner),
    coe_slack_id: clean(coe?.memberId),
    apm: clean(apm?.owner),
    apm_slack_id: clean(apm?.memberId),
    booked_date: clean(record?.qboAchievementDate || record?.achievementDate || record?.bookedDate),
    actual_date: clean(record?.qboExecutionDate || record?.actualDate),
    via: clean(record?.source),
    approved: record?.kind === "Meeting" ? Boolean(record?.approvedBoolean) : true
  };
}

function organizationRows(snapshot) {
  const rows = [];
  const seen = new Set();
  for (const person of snapshot?.people || []) {
    const key = `${normalizeName(person?.sdrName || person?.name)}|${clean(person?.memberId || person?.slackId)}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    rows.push({
      __dataset: "organization",
      person: clean(person?.sdrName || person?.name),
      slack_id: clean(person?.memberId || person?.slackId),
      roles: unique([
        ...(Array.isArray(person?.roles) ? person.roles : []),
        person?.role,
        person?.primaryRole
      ].filter(Boolean)),
      account: "",
      coe: "",
      apm: "",
      atl: clean(person?.atl),
      tl: clean(person?.teamLead),
      sdr: clean(person?.sdrName || person?.name)
    });
  }

  for (const account of snapshot?.accounts || []) {
    const ownership = snapshot?.organization?.accountOwnership?.[normalizeName(account)] || {};
    rows.push({
      __dataset: "organization",
      person: "",
      slack_id: "",
      roles: [],
      account: clean(account),
      coe: clean(ownership?.coe?.owner),
      apm: clean(ownership?.apm?.owner),
      atl: "",
      tl: "",
      sdr: ""
    });
  }
  return rows;
}

function field(type, sources, extra = {}) {
  return Object.freeze({ type, sources: Object.freeze([...sources]), ...extra });
}


function parseTags(value) {
  if (Array.isArray(value)) return unique(value.map(clean).filter(Boolean));
  return unique(String(value || "").split(/[,;|]+/).map(clean).filter(Boolean));
}

function unique(values) {
  return [...new Set((values || []).map(value => clean(value)).filter(Boolean))];
}

function finiteOrNull(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function clean(value) {
  return String(value ?? "").trim();
}
