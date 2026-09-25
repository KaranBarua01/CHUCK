// ======================================================
// CHUCK 3.9.7 - CANONICAL OWNERSHIP
// ======================================================
// One record-level ownership interpretation for analytics, Full Record,
// account-team views, provenance and operational decisions.
// ======================================================

import { normalizeName } from "../../brains/truth/mapping.js";
import { canonicalDisplayName } from "./personSemantics.js";

export const UNMAPPED_COE = "Unmapped COE";
export const UNMAPPED_APM = "Unmapped APM";
export const UNKNOWN_SDR = "Unknown SDR";

export function resolveCanonicalAccountOwnership(record = null, snapshot = null) {
  const recordOwnership = record?.ownership || record?.accountOwnership || {};
  const account = clean(record?.account || record?.canonical?.account?.client_account);
  const mapped = account && snapshot?.organization?.accountOwnership
    ? snapshot.organization.accountOwnership[normalizeName(account)] || {}
    : {};

  const coe = normalizeOwner(recordOwnership?.coe, "COE", recordOwnership?.coe ? "canonical_record" : "", snapshot);
  const apm = normalizeOwner(recordOwnership?.apm, "APM", recordOwnership?.apm ? "canonical_record" : "", snapshot);
  const mappedCoe = normalizeOwner(mapped?.coe, "COE", "approved_direct_mapping", snapshot);
  const mappedApm = normalizeOwner(mapped?.apm, "APM", "approved_direct_mapping", snapshot);

  return {
    account,
    coe: coe || mappedCoe || null,
    apm: apm || mappedApm || null,
    source: {
      coe: coe ? "canonical_record" : mappedCoe ? "approved_direct_mapping" : "unmapped",
      apm: apm ? "canonical_record" : mappedApm ? "approved_direct_mapping" : "unmapped"
    }
  };
}

export function canonicalCoeForRecord(record, snapshot = null) {
  return resolveCanonicalAccountOwnership(record, snapshot).coe?.owner || UNMAPPED_COE;
}

export function canonicalApmForRecord(record, snapshot = null) {
  return resolveCanonicalAccountOwnership(record, snapshot).apm?.owner || UNMAPPED_APM;
}

export function isUnmappedCoeValue(value) {
  const normalized = normalizeName(value);
  return normalized === normalizeName(UNMAPPED_COE) ||
    normalized === "unmapped" ||
    normalized === "missing coe" ||
    normalized === "no coe" ||
    normalized === "no coe mapping" ||
    normalized === "missing coe mapping";
}

export function isUnknownSdrValue(value) {
  const normalized = normalizeName(value);
  return normalized === normalizeName(UNKNOWN_SDR) ||
    normalized === "unmapped sdr" ||
    normalized === "missing sdr" ||
    normalized === "no sdr" ||
    normalized === "no sdr mapping" ||
    normalized === "missing sdr mapping" ||
    normalized === "blank sdr" ||
    normalized === "sdr blank" ||
    normalized === "empty sdr" ||
    normalized === "sdr empty";
}

export function isUnknownSdrRequest(value) {
  const text = String(value || "").replace(/[’]/g, "'").toLowerCase();
  return /\b(?:unknown|unmapped|missing)\s+sdr\b/.test(text) ||
    /\b(?:no|without)\s+(?:an?\s+)?(?:mapped\s+)?sdr\b/.test(text) ||
    /\bsdr\s+(?:is|=|was|are)?\s*(?:blank|empty|unknown|unmapped|missing)\b/.test(text) ||
    /\bsdr\b[^?.;,]{0,40}\bnot\s+(?:in|inside)\b[^?.;,]{0,24}\bmapping\b/.test(text) ||
    /\bsdr\b[^?.;,]{0,50}\b(?:may\s+be\s+)?not\b[^?.;,]{0,24}\bmapp(?:ed|ing)\b/.test(text) ||
    /\bqbos?\s+(?:where|with)\s+(?:the\s+)?sdr\b[^?.;,]{0,50}\b(?:blank|empty|unknown|unmapped|missing|not\s+mapped)\b/.test(text);
}

export function resolveAccountTeam(snapshot = {}, account = "") {
  const canonicalAccount = clean(account);
  const direct = snapshot?.organization?.accountOwnership?.[normalizeName(canonicalAccount)] || {};
  const directCoe = normalizeOwner(direct?.coe, "COE", "approved_direct_mapping", snapshot);
  const directApm = normalizeOwner(direct?.apm, "APM", "approved_direct_mapping", snapshot);

  const records = relevantAccountRecords(snapshot, canonicalAccount);
  const recordCoe = distinctOwners(records.map(record => normalizeOwner((record?.ownership || record?.accountOwnership)?.coe, "COE", "canonical_record", snapshot)));
  const recordApm = distinctOwners(records.map(record => normalizeOwner((record?.ownership || record?.accountOwnership)?.apm, "APM", "canonical_record", snapshot)));

  const coe = reconcileRole("COE", directCoe, recordCoe);
  const apm = reconcileRole("APM", directApm, recordApm);

  return {
    account: canonicalAccount,
    coe,
    apm,
    records_considered: records.length,
    response_ids: records.map(record => clean(record?.responseId || record?.id)).filter(Boolean),
    conflicts: [coe, apm].filter(item => item.status === "CONFLICT").map(item => ({ role: item.role, candidates: item.candidates, direct: item.direct, record_values: item.record_values }))
  };
}

export function resolveOperationalActionOwner(record = {}, actionType = "", snapshot = null) {
  const action = clean(actionType).toLowerCase();
  const declared = record?.operationalActionOwners?.[action] ||
    record?.actionOwners?.[action] ||
    record?.actionOwner || null;
  const normalizedDeclared = normalizeOwner(declared, "ACTION", "explicit_operational_mapping", snapshot);
  if (normalizedDeclared) {
    return { status: "RESOLVED", action_type: action, owner: normalizedDeclared, source: "explicit_operational_mapping" };
  }

  const account = clean(record?.account);
  const configured = account && snapshot?.organization?.operationalActionOwnership?.[normalizeName(account)]?.[action];
  const normalizedConfigured = normalizeOwner(configured, "ACTION", "approved_operational_mapping", snapshot);
  if (normalizedConfigured) {
    return { status: "RESOLVED", action_type: action, owner: normalizedConfigured, source: "approved_operational_mapping" };
  }

  // Deliberately no COE->APM->ATL->TL->SDR fallback. The spec requires a
  // documented approved responsibility rule; absence is data, not permission
  // to guess another owner.
  return { status: "UNAVAILABLE", action_type: action, owner: null, source: "no_approved_operational_owner_rule" };
}

export function ownerMatches(record, role, expected, snapshot = null) {
  const target = clean(expected);
  if (!target) return true;
  const key = String(role || "").toUpperCase();
  if (key === "COE") {
    const actual = canonicalCoeForRecord(record, snapshot);
    if (isUnmappedCoeValue(target)) return actual === UNMAPPED_COE;
    return normalizeName(actual) === normalizeName(target);
  }
  if (key === "APM") return normalizeName(canonicalApmForRecord(record, snapshot)) === normalizeName(target);
  if (key === "TL") return normalizeName(record?.ownership?.tl?.name || record?.teamLead) === normalizeName(target);
  if (key === "ATL") return normalizeName(record?.ownership?.atl?.name || record?.atl) === normalizeName(target);
  if (key === "SDR") return normalizeName(record?.ownership?.sdr?.name || record?.sdrName) === normalizeName(target);
  return false;
}

export function toAccountTeamPayloadDTO(team = {}, snapshot = {}, { atl = [] } = {}) {
  const roleDto = value => ({
    role: clean(value?.role),
    status: clean(value?.status || "UNAVAILABLE"),
    source: clean(value?.source),
    owner: ownerDto(value?.owner, snapshot, value?.role),
    direct: ownerDto(value?.direct, snapshot, value?.role),
    record_values: (value?.record_values || []).map(item => ownerDto(item, snapshot, value?.role)).filter(Boolean),
    candidates: (value?.candidates || []).map(item => ownerDto(item, snapshot, value?.role)).filter(Boolean)
  });
  const coe = roleDto(team?.coe || { role: "COE", status: "UNAVAILABLE" });
  const apm = roleDto(team?.apm || { role: "APM", status: "UNAVAILABLE" });
  return {
    schema_version: "chuck-account-team-v1",
    account: clean(team?.account),
    coe,
    apm,
    atl: (atl || []).map(item => ownerDto(item, snapshot, "ATL")).filter(Boolean),
    records_considered: Number(team?.records_considered || 0),
    response_ids: uniqueStrings(team?.response_ids || []),
    conflicts: [coe, apm].filter(item => item.status === "CONFLICT").map(item => ({
      role: item.role,
      source: item.source,
      direct: item.direct,
      candidates: item.candidates,
      record_values: item.record_values
    }))
  };
}

function ownerDto(value, snapshot = {}, role = "") {
  if (!value) return null;
  const memberId = clean(value?.memberId || value?.slack_id || value?.slackId);
  const rawName = clean(value?.owner || value?.name);
  if (!memberId && !rawName) return null;
  const name = canonicalDisplayName(snapshot, { name: rawName, memberId }, role) || rawName;
  return {
    name,
    slack_id: memberId,
    role: clean(role || value?.role),
    source: clean(value?.source)
  };
}

function uniqueStrings(values) { return [...new Set((values || []).map(clean).filter(Boolean))]; }

function relevantAccountRecords(snapshot, account) {
  const source = Array.isArray(snapshot?.qbos) && snapshot.qbos.length ? snapshot.qbos : snapshot?.allRecords || snapshot?.meetings || [];
  return source.filter(record => record?.qboEligible !== false && normalizeName(record?.account) === normalizeName(account));
}

function reconcileRole(role, direct, recordValues) {
  const recordKeys = new Map(recordValues.map(item => [ownerIdentity(item), item]));
  if (direct) {
    const directKey = ownerIdentity(direct);
    const disagreement = recordValues.filter(item => ownerIdentity(item) !== directKey);
    if (disagreement.length) {
      return {
        role,
        status: "CONFLICT",
        owner: direct,
        source: "approved_direct_mapping_conflicts_with_canonical_records",
        direct,
        record_values: recordValues,
        candidates: distinctOwners([direct, ...recordValues])
      };
    }
    return { role, status: "RESOLVED", owner: direct, source: recordValues.length ? "approved_direct_mapping_confirmed_by_records" : "approved_direct_mapping", direct, record_values: recordValues, candidates: [direct] };
  }
  if (recordKeys.size === 1) {
    const owner = [...recordKeys.values()][0];
    return { role, status: "RESOLVED", owner, source: "canonical_record_consensus", direct: null, record_values: recordValues, candidates: [owner] };
  }
  if (recordKeys.size > 1) {
    return { role, status: "CONFLICT", owner: null, source: "canonical_record_conflict", direct: null, record_values: recordValues, candidates: recordValues };
  }
  return { role, status: "UNAVAILABLE", owner: null, source: "no_authoritative_evidence", direct: null, record_values: [], candidates: [] };
}

function distinctOwners(values) {
  const map = new Map();
  for (const value of values.filter(Boolean)) map.set(ownerIdentity(value), value);
  return [...map.values()];
}

function normalizeOwner(value, role, source, snapshot = null) {
  if (!value) return null;
  const rawOwner = clean(value?.owner || value?.name);
  const memberId = clean(value?.memberId || value?.slack_id || value?.slackId);
  if (!rawOwner && !memberId) return null;
  const owner = canonicalDisplayName(snapshot || {}, { name: rawOwner, memberId }, role) || rawOwner;
  return { owner, memberId, slack_id: memberId, role, source };
}

function ownerIdentity(value) {
  return clean(value?.memberId) || normalizeName(value?.owner || value?.name);
}

function clean(value) { return String(value ?? "").replace(/\s+/g, " ").trim(); }
