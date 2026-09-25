// ======================================================
// CHUCK 3.9.11 - CANONICAL QFR RECORD RENDERER
// ======================================================
// This module DOES NOT derive business truth. It renders the one canonical
// Truth Layer record built by src/brains/truth/canonicalRecord.js.
// ======================================================

import { formatMinutes } from "../../../core/dateTime.js";
import {
  buildCanonicalRecord,
  canonicalOutcomeLabel
} from "../../../brains/truth/canonicalRecord.js";
import {
  safeJsonStringify,
  serializeStructuredValue
} from "../../../core/serialization.js";

export const FULL_RECORD_SCHEMA = "chuck-agent-record-v2";

export function findQfrRecordMatches(snapshot, responseId) {
  const wanted = String(responseId || "").trim().toLowerCase();
  if (!wanted) return [];
  return (snapshot?.allRecords || []).filter(record =>
    String(record?.responseId || record?.id || "").trim().toLowerCase() === wanted
  );
}

export function findQfrRecord(snapshot, responseId) {
  const matches = findQfrRecordMatches(snapshot, responseId);
  // Response ID is canonical identity. Duplicate canonical identities are a
  // data-integrity conflict and must fail closed instead of picking a row.
  return matches.length === 1 ? matches[0] : null;
}

export function buildCanonicalQfrRecord(record = {}, snapshot = null) {
  const source = record?.canonical?.schema_version
    ? record
    : buildCanonicalRecord(record, snapshot);
  const canonical = source.canonical || buildCanonicalRecord(source, snapshot).canonical;
  const cIdentity = canonical.identity || {};
  const cAccount = canonical.account || {};
  const cOwnership = canonical.ownership || {};
  const cMeeting = canonical.meeting || {};
  const cQualification = canonical.qualification || {};
  const cEvidence = canonical.evidence || {};
  const cLineage = canonical.lineage || {};
  const signals = source?.callSignals || {};

  return {
    schema_version: FULL_RECORD_SCHEMA,
    canonical_record_schema: canonical.schema_version || source?.canonicalRecordVersion || "NA",
    identity: {
      response_id: na(cIdentity.response_id || source.responseId || source.id),
      type: na(cIdentity.qbo_type || source.qboType || source.kind),
      source: na(cIdentity.source_sheet || source.sourceSheet),
      source_ref: na(cIdentity.source_ref || source.sourceRef),
      identity_conflict: Boolean(cIdentity.identity_conflict || source.identityConflict),
      identity_conflict_detail: cIdentity.identity_conflict_detail || source.identityConflictDetail || null
    },
    account: {
      client_account: na(cAccount.client_account || source.account),
      prospect_company: na(cAccount.prospect_company || source.company),
      prospect_website: na(cAccount.prospect_website || source.prospectWebsite),
      company_domain: na(cAccount.prospect_website || source.prospectWebsite)
    },
    contact: {
      name: na(source.prospectName),
      title: na(source.jobTitle),
      email: na(source.prospectEmail),
      phone: na(source.phoneNumber)
    },
    ownership: {
      sdr: canonicalPerson(cOwnership.sdr, source.sdrName, source.memberId),
      coe: canonicalPerson(cOwnership.coe),
      atl: canonicalPerson(cOwnership.atl, source.atl, source.atlSlackId),
      tl: canonicalPerson(cOwnership.current_tl || cOwnership.tl, source.currentTeamLead || source.teamLead, source.currentTlSlackId || source.tlSlackId),
      current_tl: canonicalPerson(cOwnership.current_tl || cOwnership.tl, source.currentTeamLead || source.teamLead, source.currentTlSlackId || source.tlSlackId),
      recorded_tl: canonicalPerson(cOwnership.recorded_tl, source.recordedHistoricalTeamLead || source.recordedTeamLead, source.recordedTlSlackId),
      apm: canonicalPerson(cOwnership.apm),
      resolution_source: cOwnership.resolution_source || {},
      approved: na(source.approved),
      approved_by: na(source.approvedBy),
      approved_timestamp: na(source.approvedAt)
    },
    meeting: {
      via: na(source.source),
      booked_date: na(cMeeting.booked_date || source.bookedDate),
      actual_date: na(cMeeting.actual_date || source.actualDate),
      time: Number.isFinite(cMeeting.time_minutes)
        ? formatMinutes(cMeeting.time_minutes)
        : Number.isFinite(source.meetingMinutes) ? formatMinutes(source.meetingMinutes) : "NA",
      timezone: na(cMeeting.timezone || source.sourceTimeZone),
      raw_verdict: na(cMeeting.raw_verdict),
      normalized_verdict: na(cMeeting.normalized_verdict),
      canonical_outcome: canonicalOutcomeLabel(cMeeting.canonical_outcome),
      canonical_outcome_code: na(cMeeting.canonical_outcome),
      outcome_reason: na(cMeeting.outcome_reason),
      resolution_rule: na(cMeeting.resolution_rule),
      operational_status: na(cMeeting.operational_status),
      operational_status_source: na(cMeeting.operational_status_source),
      event_status: na(cMeeting.event_status || source.event),
      status_history: na(cMeeting.status_history || source.eventHistory),
      was_rescheduled: Boolean(cMeeting.was_rescheduled),
      blocks_capacity: cMeeting.blocks_capacity === null || cMeeting.blocks_capacity === undefined ? "NA" : Boolean(cMeeting.blocks_capacity),
      reminder_sent: na(source.reminderSent),
      client_invited: na(source.clientInvited),
      invite_accepted: na(source.inviteAccepted),
      ist_datetime: na(source.istDateTime),
      cst_datetime: na(source.cstDateTime)
    },
    qualification: {
      manufacturing_process: na(cQualification.manufacturing_process || source.manufacturingProcess || source.commodity),
      commodity: na(cQualification.commodity || source.commodity),
      material: na(cQualification.material || source.material),
      part_requirement: na(cQualification.part_requirement || source.specificPart),
      volume: na(cQualification.volume || source.volume),
      urgency: na(cQualification.urgency || source.urgency),
      qt_msop: na(cQualification.qt_msop || source.qtMsop),
      sdr_rating: cQualification.sdr_rating ?? (Number.isFinite(source.sdrRating) ? source.sdrRating : "NA"),
      tl_rating: cQualification.tl_rating ?? (Number.isFinite(source.tlRating) ? source.tlRating : "NA"),
      signal: na(signals.level),
      tags: mergeStructured(cQualification.tags ?? source.tags, cEvidence.positive_signals || signals.positiveSignals),
      negatives: structuredList(cEvidence.negative_signals || signals.negativeSignals)
    },
    evidence: {
      call_summary: na(cEvidence.call_summary || source.callSummary),
      call_recording: na(cEvidence.call_recording || source.callRecording),
      os_update: na(source.osUpdate)
    },
    lineage: {
      qbo_eligible: cLineage.qbo_eligible === null || cLineage.qbo_eligible === undefined
        ? source.qboEligible === undefined ? "NA" : Boolean(source.qboEligible)
        : Boolean(cLineage.qbo_eligible),
      qbo_achievement_date: na(cLineage.qbo_achievement_date || source.qboAchievementDate || source.achievementDate),
      qbo_execution_date: na(cLineage.qbo_execution_date || source.qboExecutionDate || source.executionDate),
      slack_update: na(cLineage.slack_update || source.slackUpdate),
      record_identity: `Response ID ${na(cIdentity.response_id || source.responseId || source.id)}`,
      source_ref: na(cLineage.source_ref || source.sourceRef),
      source_row: cLineage.source_row ?? source.sourceRowNumber ?? "NA",
      recorded_historical_tl: na(cLineage.recorded_historical_tl || source.recordedHistoricalTeamLead || source.recordedTeamLead),
      current_canonical_tl: na(cLineage.current_canonical_tl || source.currentTeamLead || source.teamLead),
      data_quality_issues: Array.isArray(cLineage.data_quality_issues) ? cLineage.data_quality_issues : (source.dataQualityIssues || [])
    }
  };
}

export function renderCanonicalQfrRecord(payload, { includeMachinePayload = false } = {}) {
  const p = payload || buildCanonicalQfrRecord({});
  const lines = [
    `*Full record — Response ID ${p.identity.response_id}*`,
    "",
    "*Identity*",
    `Response ID: ${safe(p.identity.response_id)}`,
    `Source: ${safe(p.identity.source)}`,
    `QBO Type: ${safe(p.identity.type)}`,
    `Source Reference: ${safe(p.identity.source_ref)}`,
    `Identity Conflict: ${p.identity.identity_conflict ? "YES" : "No"}`,
    ...(p.identity.identity_conflict ? [`Identity Conflict Detail: ${safe(p.identity.identity_conflict_detail)}`] : []),
    "",
    "*Account / Prospect*",
    `Account: ${safe(p.account.client_account)}`,
    `Company: ${safe(p.account.prospect_company)}`,
    `Company Domain / Website: ${safe(p.account.company_domain)}`,
    `Prospect: ${safe(p.contact.name)}`,
    `Job Title: ${safe(p.contact.title)}`,
    `Email: ${safe(p.contact.email)}`,
    `Phone: ${safe(p.contact.phone)}`,
    "",
    "*Ownership*",
    `SDR: ${person(p.ownership.sdr)}`,
    `COE: ${person(p.ownership.coe)}`,
    `ATL: ${person(p.ownership.atl)}`,
    `Current TL: ${person(p.ownership.current_tl || p.ownership.tl)}`,
    `Recorded TL: ${person(p.ownership.recorded_tl)}`,
    `APM: ${person(p.ownership.apm)}`,
    `Ownership Resolution Source: ${safe(p.ownership.resolution_source)}`,
    `Approved: ${safe(p.ownership.approved)}`,
    `Approved By: ${safe(p.ownership.approved_by)}`,
    `Approved Timestamp: ${safe(p.ownership.approved_timestamp)}`,
    "",
    "*Meeting / Outcome*",
    `Via: ${safe(p.meeting.via)}`,
    `Booked Date: ${safe(p.meeting.booked_date)}`,
    `Actual Date: ${safe(p.meeting.actual_date)}`,
    `Meeting Time: ${safe(p.meeting.time)}`,
    `Timezone: ${safe(p.meeting.timezone)}`,
    `Raw Verdict: ${safe(p.meeting.raw_verdict)}`,
    `Canonical Outcome: ${safe(p.meeting.canonical_outcome)}`,
    `Outcome Reason: ${safe(p.meeting.outcome_reason)}`,
    `Operational Status: ${safe(p.meeting.operational_status)}`,
    `Event Status: ${safe(p.meeting.event_status)}`,
    `Status History: ${safe(p.meeting.status_history)}`,
    `Was Rescheduled: ${p.meeting.was_rescheduled ? "Yes" : "No"}`,
    `Blocks Capacity: ${safe(p.meeting.blocks_capacity)}`,
    `Reminder Sent: ${safe(p.meeting.reminder_sent)}`,
    `Client Invited: ${safe(p.meeting.client_invited)}`,
    `Invite Accepted: ${safe(p.meeting.invite_accepted)}`,
    "",
    "*Qualification*",
    `Manufacturing Process: ${safe(p.qualification.manufacturing_process)}`,
    `Commodity: ${safe(p.qualification.commodity)}`,
    `Material: ${safe(p.qualification.material)}`,
    `Part / Requirement: ${safe(p.qualification.part_requirement)}`,
    `Volume: ${safe(p.qualification.volume)}`,
    `Urgency: ${safe(p.qualification.urgency)}`,
    `QT MSOP: ${safe(p.qualification.qt_msop)}`,
    `SDR Rating: ${safe(p.qualification.sdr_rating)}`,
    `TL Rating: ${safe(p.qualification.tl_rating)}`,
    `Signal: ${safe(p.qualification.signal)}`,
    `Tags: ${safe(p.qualification.tags)}`,
    `Negatives: ${safe(p.qualification.negatives)}`,
    "",
    "*Evidence*",
    `Call Summary: ${safe(p.evidence.call_summary)}`,
    `Call Recording: ${safe(p.evidence.call_recording)}`,
    `OS Update: ${safe(p.evidence.os_update)}`,
    "",
    "*Lineage*",
    `QBO Eligible: ${safe(p.lineage.qbo_eligible)}`,
    `QBO Achievement Date: ${safe(p.lineage.qbo_achievement_date)}`,
    `QBO Execution Date: ${safe(p.lineage.qbo_execution_date)}`,
    `SlackUpdate: ${safe(p.lineage.slack_update)}`,
    `Source Row (provenance only): ${safe(p.lineage.source_row)}`,
    `Recorded Historical TL: ${safe(p.lineage.recorded_historical_tl)}`,
    `Current Canonical TL: ${safe(p.lineage.current_canonical_tl)}`,
    `Data Quality Issues: ${safe(p.lineage.data_quality_issues)}`,
    `Record Identity: ${safe(p.lineage.record_identity)}`
  ];

  if (includeMachinePayload) {
    lines.push("", `*Machine payload · schema ${p.schema_version}*`, fencedJson(p));
  }
  return lines.join("\n");
}

export function fencedJson(value) {
  const json = safeJsonStringify(value, { space: 2 }).replace(/```/g, "` ` `");
  return `\`\`\`json\n${json}\n\`\`\``;
}

function canonicalPerson(value = {}, fallbackName = "", fallbackId = "") {
  return {
    name: na(value?.name || value?.owner || fallbackName),
    slack_id: na(value?.slack_id || value?.memberId || fallbackId),
    identity_conflict: Boolean(value?.identity_conflict)
  };
}

function person(value = {}) {
  const text = `${na(value?.name)} (${na(value?.slack_id)})`;
  return value?.identity_conflict ? `${text} — IDENTITY_MAPPING_CONFLICT` : text;
}

function mergeStructured(rawTags, signalTags) {
  const values = [];
  const add = value => {
    if (value === null || value === undefined || value === "") return;
    const key = safeJsonStringify(value);
    if (!values.some(existing => safeJsonStringify(existing) === key)) values.push(value);
  };
  if (Array.isArray(rawTags)) rawTags.forEach(add);
  else if (rawTags && typeof rawTags === "object") add(rawTags);
  else String(rawTags || "").split(/[,;|]+/).map(part => part.trim()).filter(Boolean).forEach(add);
  (Array.isArray(signalTags) ? signalTags : []).forEach(add);
  return values.length ? values : ["NA"];
}

function structuredList(value) {
  if (!Array.isArray(value) || !value.length) return ["NA"];
  return value;
}

function safe(value) {
  const rendered = serializeStructuredValue(value);
  return rendered || "NA";
}

function na(value) {
  if (value === null || value === undefined) return "NA";
  const text = typeof value === "string" ? value.trim() : value;
  return text === "" ? "NA" : text;
}
