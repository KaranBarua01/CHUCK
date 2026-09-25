// ======================================================
// CHUCK 3.9.7 - CANONICAL RESULT SAFETY
// ======================================================
// Final pre-display invariants shared by deterministic and Intelligence paths.
// This does not recalculate business truth; it verifies that the result is
// internally consistent with canonical Truth Layer records.
// ======================================================

import { CANONICAL_MEETING_OUTCOMES, canonicalOutcomeOf } from "../../brains/truth/canonicalRecord.js";
import { containsImplicitObjectCoercion } from "../../core/serialization.js";
import { identityConflictAffectedFields, normalizeValidationIssue, normalizeDependencies } from "../../core/dependencyValidation.js";

export function validateCanonicalResultInvariants(result = {}, snapshot = {}, options = {}) {
  if (["clarification", "ad-hoc-analysis-error"].includes(String(result?.kind || ""))) {
    return { ok: true, status: "NOT_APPLICABLE", stage: "canonical_result_validation", issues: [], blocking_issues: [], nonblocking_warnings: [], dependencies: normalizeDependencies(options?.dependencies || {}), record_ids: [] };
  }

  const primaryIds = (Array.isArray(result?.recordIds) ? result.recordIds : []).map(clean).filter(Boolean);
  const ids = canonicalRecordIds(result);
  const duplicateIds = duplicateValues(primaryIds);
  const source = Array.isArray(snapshot?.allRecords)
    ? snapshot.allRecords
    : [...(snapshot?.meetings || []), ...(snapshot?.nonMeetingQbos || [])];
  const byId = new Map(source.map(record => [clean(record?.responseId || record?.id), record]));
  const issues = [];
  const dependencies = normalizeDependencies(options?.dependencies || {});
  const dependencyAware = dependencies.critical_fields.length > 0;

  for (const id of duplicateIds) {
    issues.push(normalizeValidationIssue({ code: "DUPLICATE_RESULT_RECORD_ID", issue_type: "DUPLICATE_RESULT_RECORD_ID", response_id: id, affected_fields: ["response_id"], invalidates_record_identity: true }, dependencies, { defaultBlock: true }));
  }

  // A result may legitimately have no retained record IDs (for example a
  // pure aggregate). But if it provides an ID, that ID must resolve once in
  // the current authoritative snapshot.
  for (const id of ids) {
    const record = byId.get(id);
    if (!record) {
      issues.push(normalizeValidationIssue({ code: "RESULT_RECORD_ID_NOT_IN_TRUTH", issue_type: "RESULT_RECORD_ID_NOT_IN_TRUTH", response_id: id, affected_fields: ["response_id"], invalidates_record_identity: true }, dependencies, { defaultBlock: true }));
      continue;
    }
    if (record?.identityConflict || record?.canonical?.identity?.identity_conflict) {
      issues.push(normalizeValidationIssue({
        code: "IDENTITY_MAPPING_CONFLICT",
        issue_type: "IDENTITY_MAPPING_CONFLICT",
        response_id: id,
        affected_fields: identityConflictAffectedFields(record),
        detail: record?.identityConflictDetail || record?.canonical?.identity?.identity_conflict_detail || null
      }, dependencies, { defaultBlock: false }));
    }
    if (record?.kind === "Meeting" || record?.qboType === "Meeting") {
      const outcome = canonicalOutcomeOf(record);
      if (!CANONICAL_MEETING_OUTCOMES.includes(outcome)) {
        issues.push(normalizeValidationIssue({ code: "INVALID_CANONICAL_MEETING_OUTCOME", issue_type: "INVALID_CANONICAL_MEETING_OUTCOME", response_id: id, outcome, affected_fields: ["meeting_outcome", "canonical_outcome", "verdict"] }, dependencies, { defaultBlock: false }));
      }
    }
  }

  const blockingIssues = issues.filter(item => item.blocks_plan !== false);
  const nonblockingWarnings = issues.filter(item => item.blocks_plan === false);
  return {
    ok: blockingIssues.length === 0,
    status: blockingIssues.length ? "FAIL" : nonblockingWarnings.length ? "PASS_WITH_WARNINGS" : "PASS",
    stage: "canonical_result_validation",
    issues,
    blocking_issues: blockingIssues,
    nonblocking_warnings: nonblockingWarnings,
    dependencies,
    record_ids: [...new Set(ids)]
  };
}

export function validateRenderedBusinessText(text) {
  const value = String(text || "");
  const issues = [];
  if (containsImplicitObjectCoercion(value)) {
    issues.push({ code: "IMPLICIT_OBJECT_COERCION", message: "Rendered output contains [object Object]." });
  }
  if (/\bundefined\b/.test(value)) {
    issues.push({ code: "UNDEFINED_RENDER_VALUE", message: "Rendered output exposes an undefined value." });
  }
  return { ok: issues.length === 0, status: issues.length ? "FAIL" : "PASS", issues };
}

export function canonicalRecordIds(result = {}) {
  return [...new Set([
    ...(Array.isArray(result?.recordIds) ? result.recordIds : []),
    ...(Array.isArray(result?.canonicalResult?.lineage?.record_ids) ? result.canonicalResult.lineage.record_ids : []),
    ...(Array.isArray(result?.metadata?.canonicalResult?.lineage?.record_ids) ? result.metadata.canonicalResult.lineage.record_ids : [])
  ].map(clean).filter(Boolean))];
}

function duplicateValues(values) {
  const seen = new Set();
  const duplicates = new Set();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    else seen.add(value);
  }
  return [...duplicates];
}

function clean(value) { return String(value ?? "").trim(); }
