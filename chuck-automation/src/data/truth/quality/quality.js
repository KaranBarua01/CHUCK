// ======================================================
// CHUCK 3.9.11 - PHASE 1 TRUTH QUALITY / OBSERVABILITY
// ======================================================
// BLOCK = unsafe truth; WARN = usable data imperfection; INFO = normalization.
// Mapping gaps never erase otherwise valid business facts.
// ======================================================

import { DATA_QUALITY_CATEGORY, DATA_QUALITY_SEVERITY } from "../normalization/normalization.js";
import { canonicalApmForRecord, canonicalCoeForRecord, UNMAPPED_APM, UNMAPPED_COE } from "../../../identity/ownership.js";

export const TRUTH_QUALITY_CODES = Object.freeze({
  MISSING_RESPONSE_ID: "MISSING_RESPONSE_ID",
  DUPLICATE_RESPONSE_ID: "DUPLICATE_RESPONSE_ID",
  IDENTITY_MISMATCH: "IDENTITY_MISMATCH",
  INVALID_QBO_TYPE: "INVALID_QBO_TYPE",
  INVALID_ACHIEVEMENT_DATE: "INVALID_ACHIEVEMENT_DATE",
  INVALID_EXECUTION_DATE: "INVALID_EXECUTION_DATE",
  MISSING_SOURCE_TRACE: "MISSING_SOURCE_TRACE",
  COUNT_RECONCILIATION_FAILED: "COUNT_RECONCILIATION_FAILED",
  STALE_SNAPSHOT: "STALE_SNAPSHOT",
  MISSING_OWNERSHIP_MAPPING: "MISSING_OWNERSHIP_MAPPING",
  STATUS_SOURCE_CONFLICT: "STATUS_SOURCE_CONFLICT",
  CAPACITY_CONFLICT: "CAPACITY_CONFLICT",
  OPERATIONAL_SNAPSHOT_CONFLICT: "OPERATIONAL_SNAPSHOT_CONFLICT",
  NORMALIZATION_WARNING: "NORMALIZATION_WARNING"
});

export function auditTruthSnapshot(snapshot, options = {}) {
  const collected = [];
  const allRecords = Array.isArray(snapshot?.allRecords) ? snapshot.allRecords : [...(snapshot?.meetings || []), ...(snapshot?.nonMeetingQbos || [])];
  const qbos = Array.isArray(snapshot?.qbos) ? snapshot.qbos : [];
  const meetings = Array.isArray(snapshot?.meetings) ? snapshot.meetings : [];
  const ids = new Map();

  for (let index = 0; index < allRecords.length; index += 1) {
    const record = allRecords[index] || {};
    const responseId = clean(record.responseId || record?.canonical?.identity?.response_id);
    const sourceRef = clean(record.sourceRef || record?.canonical?.identity?.source_ref || record?.canonical?.lineage?.source_ref);
    if (!responseId) {
      collected.push(block(TRUTH_QUALITY_CODES.MISSING_RESPONSE_ID, "Record has no canonical Response ID.", { index, category: DATA_QUALITY_CATEGORY.IDENTITY_COLLISION }));
      continue;
    }
    const key = responseId.toLowerCase();
    const rows = ids.get(key) || [];
    rows.push(index);
    ids.set(key, rows);
    if (clean(record.id) && clean(record.id) !== responseId) collected.push(block(TRUTH_QUALITY_CODES.IDENTITY_MISMATCH, `Record ID does not match Response ID ${responseId}.`, { responseId, index, category: DATA_QUALITY_CATEGORY.IDENTITY_COLLISION }));
    if (!sourceRef) collected.push(block(TRUTH_QUALITY_CODES.MISSING_SOURCE_TRACE, `Response ID ${responseId} has no source-row traceability reference.`, { responseId, index, category: DATA_QUALITY_CATEGORY.SOURCE_TRACE_ERROR }));
    for (const issue of record.dataQualityIssues || record?.canonical?.lineage?.data_quality_issues || []) collected.push(normalizeIssue(issue, { responseId }));
  }

  for (const [responseId, indexes] of ids) {
    if (indexes.length > 1) collected.push(block(TRUTH_QUALITY_CODES.DUPLICATE_RESPONSE_ID, `Response ID ${responseId} appears ${indexes.length} times.`, { responseId, indexes, category: DATA_QUALITY_CATEGORY.IDENTITY_COLLISION }));
  }

  for (let index = 0; index < qbos.length; index += 1) {
    const record = qbos[index] || {};
    const responseId = clean(record.responseId || record.id);
    if (!["Meeting", "NDA", "RFQ"].includes(record.qboType)) collected.push(block(TRUTH_QUALITY_CODES.INVALID_QBO_TYPE, `Response ID ${responseId || "unknown"} has invalid QBO type.`, { responseId, value: record.qboType, index }));
    if (!isIsoCalendarDate(record.qboAchievementDate)) collected.push(block(TRUTH_QUALITY_CODES.INVALID_ACHIEVEMENT_DATE, `Response ID ${responseId || "unknown"} has invalid QBO achievement date.`, { responseId, value: record.qboAchievementDate, index }));
    if (!isIsoCalendarDate(record.qboExecutionDate)) collected.push(block(TRUTH_QUALITY_CODES.INVALID_EXECUTION_DATE, `Response ID ${responseId || "unknown"} has invalid QBO execution date.`, { responseId, value: record.qboExecutionDate, index }));
  }

  const counts = snapshot?.counts || {};
  const expected = Number(counts.approvedMeetingQbos || 0) + Number(counts.ndaQbos || 0) + Number(counts.rfqQbos || 0);
  const declared = Number(counts.totalEligibleQbos || 0);
  if (expected !== declared || qbos.length !== declared) collected.push(block(TRUTH_QUALITY_CODES.COUNT_RECONCILIATION_FAILED, "Eligible QBO counts do not reconcile with the canonical QBO collection.", { expected, declared, actual: qbos.length }));

  const loadedAt = parseInstant(snapshot?.checkedAt || snapshot?.loadedAt || snapshot?.createdAt);
  const maxAgeMs = Number(options.maxAgeMs || 0);
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  if (loadedAt && maxAgeMs > 0 && now - loadedAt > maxAgeMs) collected.push(warn(TRUTH_QUALITY_CODES.STALE_SNAPSHOT, "Truth snapshot is older than the configured freshness threshold.", { category: DATA_QUALITY_CATEGORY.STALE_SNAPSHOT, ageMs: now - loadedAt, maxAgeMs }));

  for (const issue of snapshot?.dataQualityIssues || []) collected.push(normalizeIssue(issue));
  collected.push(...detectCapacityConflicts(meetings, snapshot));

  // Backward-compatible ownership warning, now explicitly non-blocking.
  for (const record of qbos) {
    if (!clean(record.account)) continue;
    const noSdr = !clean(record.sdrName || record?.ownership?.sdr?.name);
    const noCoe = canonicalCoeForRecord(record, snapshot) === UNMAPPED_COE;
    const noApm = record.qboType === "Meeting" && canonicalApmForRecord(record, snapshot) === UNMAPPED_APM;
    if (noSdr && noCoe && noApm) collected.push(warn(TRUTH_QUALITY_CODES.MISSING_OWNERSHIP_MAPPING, `Response ID ${clean(record.responseId || record.id) || "unknown"} has no mapped ownership identity.`, { category: DATA_QUALITY_CATEGORY.MAPPING_GAP, responseId: clean(record.responseId || record.id), account: clean(record.account) }));
  }

  const unique = dedupeIssues(collected);
  const errors = unique.filter(i => i.severity === DATA_QUALITY_SEVERITY.BLOCK);
  const warnings = unique.filter(i => i.severity === DATA_QUALITY_SEVERITY.WARN);
  const info = unique.filter(i => i.severity === DATA_QUALITY_SEVERITY.INFO);
  const mappingCoverage = calculateMappingCoverage(snapshot, allRecords, meetings);

  return {
    status: errors.length ? "FAIL" : warnings.length ? "WARN" : "PASS",
    errors, warnings, info,
    counts: { records: allRecords.length, qbos: qbos.length, uniqueResponseIds: ids.size, errors: errors.length, warnings: warnings.length, info: info.length },
    duplicateResponseIds: errors.filter(i => i.code === TRUTH_QUALITY_CODES.DUPLICATE_RESPONSE_ID).map(i => i.responseId).filter(Boolean),
    invalidDates: errors.filter(i => [TRUTH_QUALITY_CODES.INVALID_ACHIEVEMENT_DATE, TRUTH_QUALITY_CODES.INVALID_EXECUTION_DATE].includes(i.code)),
    missingSourceRefs: errors.filter(i => i.code === TRUTH_QUALITY_CODES.MISSING_SOURCE_TRACE).map(i => i.responseId).filter(Boolean),
    mappingCoverage,
    identityIntegrity: snapshot?.organization?.identityIntegrity || { ok: !(snapshot?.organization?.identityConflicts || []).length, conflictCount: (snapshot?.organization?.identityConflicts || []).length },
    timezoneIntegrity: { warnings: warnings.filter(i => i.category === DATA_QUALITY_CATEGORY.TIMEZONE_WARNING).length },
    statusConsistency: { warnings: warnings.filter(i => i.category === DATA_QUALITY_CATEGORY.STATUS_CONFLICT).length },
    capacityConflicts: warnings.filter(i => i.category === DATA_QUALITY_CATEGORY.CAPACITY_CONFLICT),
    operationalSnapshotFreshness: { conflicts: warnings.filter(i => i.category === DATA_QUALITY_CATEGORY.SNAPSHOT_CONFLICT).length, canOverrideCanonicalFacts: snapshot?.operationalSnapshots?.canOverrideCanonicalFacts === true ? true : false }
  };
}

export function detectCapacityConflicts(meetings = [], snapshot = null) {
  const bySlot = new Map();
  for (const row of meetings || []) {
    if (!row?.blocksCapacity || !Number.isFinite(Number(row.startEpoch))) continue;
    const key = String(Number(row.startEpoch));
    if (!bySlot.has(key)) bySlot.set(key, []);
    bySlot.get(key).push(row);
  }
  const issues = [];
  const max = Number(snapshot?.config?.maxMeetingsPerSlot || snapshot?.maxMeetingsPerSlot || 3);
  for (const [startEpoch, rows] of bySlot) {
    if (rows.length > max) issues.push(warn(TRUTH_QUALITY_CODES.CAPACITY_CONFLICT, `${rows.length} active meetings occupy one canonical slot; slot remains unavailable and source rows are preserved.`, { category: DATA_QUALITY_CATEGORY.CAPACITY_CONFLICT, startEpoch: Number(startEpoch), responseIds: rows.map(r => clean(r.responseId)).filter(Boolean), count: rows.length, max }));
    const byAccount = new Map();
    for (const row of rows) {
      const account = clean(row.account) || "Unmapped account";
      const key = account.toLowerCase();
      if (!byAccount.has(key)) byAccount.set(key, { account, rows: [] });
      byAccount.get(key).rows.push(row);
    }
    for (const { account, rows: same } of byAccount.values()) if (same.length > 1) issues.push(warn(TRUTH_QUALITY_CODES.CAPACITY_CONFLICT, `${account} has ${same.length} active meetings in the same canonical slot; slot remains unavailable.`, { category: DATA_QUALITY_CATEGORY.CAPACITY_CONFLICT, startEpoch: Number(startEpoch), account, responseIds: same.map(r => clean(r.responseId)).filter(Boolean), count: same.length }));
  }
  return issues;
}

export function calculateMappingCoverage(snapshot, allRecords = snapshot?.allRecords || [], meetings = snapshot?.meetings || []) {
  const facts = Array.isArray(allRecords) ? allRecords : [];
  const knownAccounts = snapshot?.accounts || [];
  const currentUsers = snapshot?.organization?.actors || [];
  const pct = (n, d) => d ? Math.round((n / d) * 10000) / 100 : 100;
  const sdrMapped = facts.filter(r => clean(r.memberId || r?.ownership?.sdr?.memberId)).length;
  const coeMapped = facts.filter(r => canonicalCoeForRecord(r, snapshot) !== UNMAPPED_COE).length;
  const apmMapped = meetings.filter(r => canonicalApmForRecord(r, snapshot) !== UNMAPPED_APM).length;
  const usersWithSlack = currentUsers.filter(a => clean(a.memberId)).length;
  const mappedAccounts = knownAccounts.filter(account => { const x = snapshot?.organization?.accountOwnership?.[normalizeAccount(account)] || {}; return Boolean(x?.coe?.owner || x?.apm?.owner); }).length;
  return {
    factsWithSdrPct: pct(sdrMapped, facts.length), factsWithCoePct: pct(coeMapped, facts.length), meetingsWithApmPct: pct(apmMapped, meetings.length),
    currentUsersWithSlackIdPct: pct(usersWithSlack, currentUsers.length), knownAccountsWithCurrentMappingPct: pct(mappedAccounts, knownAccounts.length),
    denominators: { facts: facts.length, meetings: meetings.length, currentUsers: currentUsers.length, knownAccounts: knownAccounts.length }
  };
}

export function isIsoCalendarDate(value) { const text = clean(value); const m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (!m) return false; const y=+m[1], mo=+m[2], d=+m[3], date=new Date(Date.UTC(y,mo-1,d)); return date.getUTCFullYear()===y && date.getUTCMonth()===mo-1 && date.getUTCDate()===d; }
function normalizeIssue(issue, extra = {}) { const severity = ["BLOCK","WARN","INFO"].includes(issue?.severity) ? issue.severity : DATA_QUALITY_SEVERITY.WARN; return { severity, category: issue?.category || DATA_QUALITY_CATEGORY.NORMALIZATION_WARNING, code: issue?.code || TRUTH_QUALITY_CODES.NORMALIZATION_WARNING, message: issue?.message || "Data quality issue.", ...issue, ...extra }; }
function block(code, message, detail={}) { return { severity: DATA_QUALITY_SEVERITY.BLOCK, category: detail.category || DATA_QUALITY_CATEGORY.SCHEMA_ERROR, code, message, ...detail }; }
function warn(code, message, detail={}) { return { severity: DATA_QUALITY_SEVERITY.WARN, category: detail.category || DATA_QUALITY_CATEGORY.NORMALIZATION_WARNING, code, message, ...detail }; }
function dedupeIssues(items) { const seen=new Set(); return items.filter(i=>{ const k=JSON.stringify([i.severity,i.category,i.code,i.responseId||"",i.account||"",i.startEpoch||"",i.message]); if(seen.has(k)) return false; seen.add(k); return true; }); }
function normalizeAccount(value) { return clean(value).toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9]+/g," ").replace(/\s+/g," ").trim(); }
function clean(value) { return String(value ?? "").trim(); }
function parseInstant(value) { if (typeof value === "number" && Number.isFinite(value)) return value; const ms=Date.parse(String(value||"")); return Number.isFinite(ms)?ms:0; }
