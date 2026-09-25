// ======================================================
// CHUCK 3.9.11 / PHASE 1 - WORKBOOK-NATIVE QFR PARSER
// ======================================================
// Response ID remains canonical identity. Physical row position is provenance
// only. Header order, harmless whitespace and Excel value shape may change.
// ======================================================

import {
  normalizeTimeZone,
  parseDateCell,
  parseTimeCell,
  resolveBusinessTimeZone,
  zonedDateTimeToEpoch
} from "../../../core/dateTime.js";
import {
  blocksMeetingCapacity,
  deriveMeetingStatus,
  isApproved,
  normalizeYesNo
} from "../../truth/status/status.js";
import { buildCanonicalRecord } from "../../truth/canonical/canonicalRecord.js";
import { extractCallSignals } from "../../truth/canonical/signals.js";
import { canonicalAccountName, getAccountOwnership, resolveSdrIdentity } from "../../truth/canonical/mapping.js";
import {
  canonicalMultilineText,
  canonicalText,
  dataQualityIssue,
  DATA_QUALITY_CATEGORY,
  DATA_QUALITY_SEVERITY,
  normalizeEmailValue,
  normalizeNumericValue,
  normalizeWorkbookHeader,
  normalizeWorkbookText
} from "../../truth/normalization/normalization.js";

export const MEETING_HEADERS = Object.freeze({
  id: ["id", "response id"], completionTime: ["completion time"], email: ["email", "responders email"], typedName: ["name", "sdr name", "sdr"],
  bookedDate: ["booked date actual qbo recieved", "booked date actual qbo received", "booked date", "date booked"], account: ["account", "client account"],
  prospectName: ["prospect name"], prospectEmail: ["prospect email"], jobTitle: ["job title", "title"], phoneNumber: ["phone number", "phone"],
  company: ["company name", "company"], prospectWebsite: ["prospect website", "company website", "website", "company domain"], osUpdate: ["os update"],
  source: ["source"], qbo: ["qbo", "qbo type", "qbo category"], actualDate: ["actual date", "actual rescheduled date", "rescheduled date"],
  meetingTime: ["meeting time", "time of meeting"], timeZone: ["time zone", "timezone"], material: ["material"], volume: ["volume"],
  commodity: ["commodity offered", "commodity"], manufacturingProcess: ["manufacturing process", "process"], specificPart: ["specific part", "part"],
  urgency: ["urgency"], callSummary: ["call summary"], callRecording: ["call recording"], sdrRating: ["sdr rating"], reminderSent: ["reminder sent"],
  atl: ["atl"], teamLead: ["team lead", "tl"], tlRating: ["tl rating"], approved: ["approved", "approval"], approvedBy: ["approved by", "approver"],
  approvedAt: ["approved at", "approval timestamp", "approved timestamp"], tags: ["tags", "tag"], clientInvited: ["client invited"], inviteAccepted: ["invite accepted"],
  verdict: ["verdict"], event: ["event", "event created"], qtMsop: ["qt msop"], slackUpdate: ["slackupdate", "slack update"],
  istDateTime: ["ist date time", "ist datetime"], cstDateTime: ["cst date time", "ct date time", "cst datetime"]
});

const MEETING_REQUIRED_HEADERS = Object.freeze(["id", "bookedDate", "account", "actualDate", "approved"]);
const NON_MEETING_REQUIRED_HEADERS = Object.freeze(["id", "bookedDate", "account", "qbo"]);

export function parseMeetingRows(rows, mapping, config = {}) {
  const parsed = parseSheetRows(rows, MEETING_HEADERS, {
    requiredFields: config.validateSchema ? MEETING_REQUIRED_HEADERS : [],
    sourceName: "QBO Form"
  });
  const result = parsed.records.map(item => normalizeMeeting(item, parsed.map, mapping, config)).filter(Boolean);
  attachParseMeta(result, parsed);
  return result;
}

export function parseNonMeetingRows(rows, mapping, config = {}) {
  const parsed = parseSheetRows(rows, MEETING_HEADERS, {
    requiredFields: config.validateSchema ? NON_MEETING_REQUIRED_HEADERS : [],
    sourceName: "Non_meeting_QBO"
  });
  const result = parsed.records.map(item => normalizeNonMeeting(item, parsed.map, mapping, config)).filter(Boolean);
  attachParseMeta(result, parsed);
  return result;
}

export function parseSheetRows(rows, aliases, options = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    if ((options.requiredFields || []).length) throw new Error(`FATAL_SCHEMA_ERROR: ${options.sourceName || "QFR"} is empty.`);
    return { headerRow: -1, map: {}, records: [], dataQualityIssues: [] };
  }

  let best = null;
  const scanLimit = Math.min(20, rows.length);
  for (let r = 0; r < scanLimit; r += 1) {
    const headers = Array.isArray(rows[r]) ? rows[r] : [];
    const normalizedHeaders = headers.map(normalizeHeader);
    const map = {};
    let score = 0;
    for (const [field, candidates] of Object.entries(aliases)) {
      const index = findAlias(normalizedHeaders, candidates);
      map[field] = index;
      if (index >= 0) score += importantFieldWeight(field);
    }
    if (!best || score > best.score) best = { headerRow: r, map, score, headers };
  }
  if (!best || best.score < 10) throw new Error(`FATAL_SCHEMA_ERROR: Could not identify the expected ${options.sourceName || "QFR"} header row.`);

  const missingRequired = (options.requiredFields || []).filter(field => !(best.map[field] >= 0));
  if (missingRequired.length) {
    throw new Error(`FATAL_SCHEMA_ERROR: ${options.sourceName || "QFR"} is missing required column(s): ${missingRequired.join(", ")}.`);
  }

  const records = [];
  for (let r = best.headerRow + 1; r < rows.length; r += 1) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    if (!row.some(value => canonicalText(value) !== "")) continue;
    records.push({ row, sourceRowNumber: r + 1 });
  }
  return { headerRow: best.headerRow + 1, map: best.map, records, missingRequired, dataQualityIssues: [] };
}

function normalizeMeeting(item, map, mapping, config) {
  const { row, sourceRowNumber } = item;
  const get = field => map[field] >= 0 ? row[map[field]] : "";
  const issues = [];
  const responseId = canonicalText(get("id"));
  if (!responseId) throw new Error("QBO Form contains a meeting record without a Response ID. Chuck refuses row-number identity fallback.");

  const email = normalizeEmailValue(get("email")).clean;
  const typedName = canonicalText(get("typedName"));
  const rawAccount = get("account");
  const account = canonicalAccountName(mapping, rawAccount);
  const bookedDate = parseDateCell(get("bookedDate"));
  const actualDate = parseDateCell(get("actualDate"));
  const meetingMinutes = parseTimeCell(get("meetingTime"));
  const tz = resolveBusinessTimeZone(get("timeZone"), config.timezone || "America/Chicago");
  if (!tz.valid) issues.push(dataQualityIssue({ severity: DATA_QUALITY_SEVERITY.WARN, category: DATA_QUALITY_CATEGORY.TIMEZONE_WARNING, code: "INVALID_SOURCE_TIMEZONE", message: "Unrecognized meeting timezone; configured fallback was used.", responseId, rawValue: canonicalText(get("timeZone")), fallback: tz.timeZone }));
  const startEpoch = actualDate && Number.isFinite(meetingMinutes) ? zonedDateTimeToEpoch(actualDate, meetingMinutes, tz.timeZone) : null;

  const sdrRating = normalizeNumericValue(get("sdrRating"), { field: "SDR Rating", min: 0, max: 5 });
  const tlRating = normalizeNumericValue(get("tlRating"), { field: "TL Rating", min: 0, max: 5 });
  if (sdrRating.warning) issues.push({ ...sdrRating.warning, responseId });
  if (tlRating.warning) issues.push({ ...tlRating.warning, responseId });

  const identity = resolveSdrIdentity(mapping, { email, typedName, atl: get("atl"), teamLead: get("teamLead") });
  const ownership = getAccountOwnership(mapping, account);
  addMappingWarnings(issues, responseId, account, identity, ownership, true);

  const base = {
    id: responseId, responseId, recordId: responseId, kind: "Meeting", sourceSheet: "QBO Form",
    sourceRef: `QBO Form · Response ID ${responseId}`, sourceRowNumber,
    email, typedName, ...identity,
    rawAccount: canonicalText(rawAccount), account, bookedDate, achievementDate: bookedDate, actualDate, executionDate: actualDate,
    prospectName: canonicalText(get("prospectName")), prospectEmail: normalizeEmailValue(get("prospectEmail")).clean,
    jobTitle: canonicalText(get("jobTitle")), phoneNumber: canonicalText(get("phoneNumber")), company: canonicalText(get("company")),
    prospectWebsite: canonicalText(get("prospectWebsite")), osUpdate: canonicalText(get("osUpdate")), source: canonicalText(get("source")),
    qboRaw: canonicalText(get("qbo")) || "Meeting", rawMeetingTime: get("meetingTime"), meetingMinutes: Number.isFinite(meetingMinutes) ? meetingMinutes : null,
    rawSourceTimeZone: canonicalText(get("timeZone")), sourceTimeZone: tz.timeZone, sourceTimeZoneSemanticClass: tz.semanticClass,
    startEpoch, endEpoch: Number.isFinite(startEpoch) ? startEpoch + Number(config.slotMinutes || 30) * 60000 : null,
    material: canonicalText(get("material")), volume: canonicalText(get("volume")), commodity: canonicalText(get("commodity")),
    manufacturingProcess: canonicalText(get("manufacturingProcess")) || canonicalText(get("commodity")), specificPart: canonicalText(get("specificPart")), urgency: canonicalText(get("urgency")),
    callSummary: canonicalMultilineText(get("callSummary")), callRecording: canonicalText(get("callRecording")),
    rawSdrRating: get("sdrRating"), rawTlRating: get("tlRating"), sdrRating: sdrRating.value, tlRating: tlRating.value,
    reminderSent: canonicalText(get("reminderSent")), approved: canonicalText(get("approved")), approvedBy: canonicalText(get("approvedBy")), approvedAt: canonicalText(get("approvedAt")),
    tags: canonicalText(get("tags")), approvedBoolean: isApproved(get("approved")), clientInvited: normalizeYesNo(get("clientInvited")), inviteAccepted: normalizeYesNo(get("inviteAccepted")),
    verdict: canonicalText(get("verdict")), event: canonicalText(get("event")), qtMsop: canonicalText(get("qtMsop")), slackUpdate: canonicalText(get("slackUpdate")),
    istDateTime: get("istDateTime") || null, cstDateTime: get("cstDateTime") || null,
    cstDateTimeBusinessClass: "CT", cstDateTimeSemanticTimezone: "America/Chicago", accountOwnership: ownership,
    dataQualityIssues: issues
  };

  const status = deriveMeetingStatus(base);
  if (Array.isArray(status.issues)) issues.push(...status.issues.map(issue => ({ ...issue, responseId })));
  const qboEligible = Boolean(base.approvedBoolean && base.actualDate);
  if (base.approvedBoolean && !base.actualDate) issues.push(dataQualityIssue({ severity: DATA_QUALITY_SEVERITY.WARN, category: DATA_QUALITY_CATEGORY.NORMALIZATION_WARNING, code: "APPROVED_MEETING_MISSING_ACTUAL_DATE", message: "Approved meeting is missing Actual Date and is therefore not an eligible Meeting QBO.", responseId }));

  const normalized = {
    ...base, ...status, source: base.source, statusSource: status.source, status: status.currentStatus,
    blocksCapacity: blocksMeetingCapacity({ ...base, ...status }), qboType: "Meeting", qboEligible,
    qboDate: qboEligible ? bookedDate : "", qboAchievementDate: qboEligible ? bookedDate : "", qboExecutionDate: qboEligible ? actualDate : ""
  };
  return buildCanonicalRecord({ ...normalized, callSignals: extractCallSignals(normalized) });
}

function normalizeNonMeeting(item, map, mapping, _config = {}) {
  const { row, sourceRowNumber } = item;
  const get = field => map[field] >= 0 ? row[map[field]] : "";
  const qboType = canonicalText(get("qbo")).toUpperCase();
  if (!qboType || !["NDA", "RFQ"].includes(qboType)) return null;

  const issues = [];
  const responseId = canonicalText(get("id"));
  if (!responseId) throw new Error("Non_meeting_QBO contains an NDA/RFQ record without a Response ID. Chuck refuses row-number identity fallback.");
  const bookedDate = parseDateCell(get("bookedDate"));
  if (!bookedDate) issues.push(dataQualityIssue({ severity: DATA_QUALITY_SEVERITY.WARN, category: DATA_QUALITY_CATEGORY.NORMALIZATION_WARNING, code: "NON_MEETING_MISSING_BOOKED_DATE", message: `${qboType} is missing a valid Booked Date and is retained for audit but excluded from eligible QBO totals.`, responseId }));
  const email = normalizeEmailValue(get("email")).clean;
  const typedName = canonicalText(get("typedName"));
  const rawAccount = get("account");
  const account = canonicalAccountName(mapping, rawAccount);
  const identity = resolveSdrIdentity(mapping, { email, typedName });
  const ownership = getAccountOwnership(mapping, account);
  addMappingWarnings(issues, responseId, account, identity, ownership, false);
  const eligible = Boolean(bookedDate);

  return buildCanonicalRecord({
    id: responseId, responseId, recordId: responseId, kind: "NonMeetingQBO", sourceSheet: "Non_meeting_QBO",
    sourceRef: `Non_meeting_QBO · Response ID ${responseId}`, sourceRowNumber,
    email, typedName, ...identity, rawAccount: canonicalText(rawAccount), bookedDate, achievementDate: bookedDate,
    sourceActualDate: parseDateCell(get("actualDate")), actualDate: bookedDate, executionDate: bookedDate, account,
    prospectName: canonicalText(get("prospectName")), prospectEmail: normalizeEmailValue(get("prospectEmail")).clean, jobTitle: canonicalText(get("jobTitle")),
    phoneNumber: canonicalText(get("phoneNumber")), company: canonicalText(get("company")), prospectWebsite: canonicalText(get("prospectWebsite")),
    osUpdate: canonicalText(get("osUpdate")), source: canonicalText(get("source")), manufacturingProcess: canonicalText(get("manufacturingProcess")) || canonicalText(get("commodity")),
    material: canonicalText(get("material")), volume: canonicalText(get("volume")), commodity: canonicalText(get("commodity")), specificPart: canonicalText(get("specificPart")), urgency: canonicalText(get("urgency")),
    approved: canonicalText(get("approved")), approvedBy: canonicalText(get("approvedBy")), approvedAt: canonicalText(get("approvedAt")), tags: canonicalText(get("tags")),
    qboRaw: qboType, qboType, qboEligible: eligible, qboDate: bookedDate, qboAchievementDate: bookedDate, qboExecutionDate: bookedDate,
    accountOwnership: ownership, callSummary: "", callSignals: { score: 0, level: "Low", signals: [], positiveSignals: [], negativeSignals: [], summaryAvailable: false }, dataQualityIssues: issues
  });
}

function addMappingWarnings(issues, responseId, account, identity, ownership, includeApm) {
  if (!canonicalText(identity?.sdrName)) issues.push(mappingIssue("UNMAPPED_SDR", "SDR mapping is unavailable; source fact is retained.", responseId, account));
  if (account && !ownership?.coe) issues.push(mappingIssue("UNMAPPED_COE", "COE mapping is unavailable; source fact is retained and may group under Unmapped COE.", responseId, account));
  if (includeApm && account && !ownership?.apm) issues.push(mappingIssue("UNMAPPED_APM", "APM mapping is unavailable; meeting is retained and may group under Unmapped APM.", responseId, account));
}
function mappingIssue(code, message, responseId, account) {
  return dataQualityIssue({ severity: DATA_QUALITY_SEVERITY.WARN, category: DATA_QUALITY_CATEGORY.MAPPING_GAP, code, message, responseId, account });
}
function attachParseMeta(array, parsed) { Object.defineProperty(array, "parseMeta", { value: { headerRow: parsed.headerRow, map: parsed.map, missingRequired: parsed.missingRequired || [] }, enumerable: false }); }
function findAlias(headers, aliases) { for (const alias of aliases.map(normalizeHeader)) { const index = headers.indexOf(alias); if (index >= 0) return index; } return -1; }
function importantFieldWeight(field) { if (["id", "email", "bookedDate", "account", "qbo"].includes(field)) return 4; if (["actualDate", "meetingTime", "approved", "callSummary"].includes(field)) return 3; return 1; }
export function normalizeHeader(value) { return normalizeWorkbookHeader(value); }
