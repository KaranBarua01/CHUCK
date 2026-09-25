import { identityConflictAffectedFields, normalizeValidationIssue, planDependencies } from "../../core/dependencyValidation.js";
// ======================================================
// CHUCK 3.9.7 - EXPLICIT FILTER SAFETY
// ======================================================
// Required user constraints are immutable through planning/execution.
// ======================================================

import { extractExplicitAccountCandidate } from "../identity/accountRegistry.js";
import { extractExplicitRoleValue, extractPortfolioOwnerValue, resolvePortfolioOwnerReference, resolveRolePersonReference } from "../identity/actorContext.js";
import { canonicalCoeForRecord, canonicalApmForRecord, isUnmappedCoeValue, isUnknownSdrRequest, isUnknownSdrValue, UNKNOWN_SDR } from "../identity/ownership.js";
import { canonicalOutcomeLabel, canonicalOutcomeOf } from "../../brains/truth/canonicalRecord.js";
import { deriveMeetingStatus } from "../../brains/truth/status.js";
import { normalizeName } from "../../brains/truth/mapping.js";
import { resolveRelevantRole, PERSON_STATUSES } from "../identity/personSemantics.js";
import { isProtectedBusinessGrammarCandidate, resolveEntityReference, resolveExplicitEntitiesFromRequest } from "../identity/entityResolver.js";
import { semanticTargetText } from "../../core/semanticContract.js";
import { parseQboTypes, parseStatuses } from "../analytics/query.js";
import {
  compileStatusIntent,
  validateStatusPlanAgainstRawQuery,
  validateStatusResultAgainstRawQuery
} from "../../core/statusIntentCompiler.js";

const ROLE_FIELDS = Object.freeze({ COE: "coe_owner", APM: "apm_owner", TL: "tl_owner", ATL: "atl_owner", SDR: "sdr" });

export function validateExplicitConstraintResolution(context = {}, snapshot = {}, plan = {}) {
  const constraints = captureRequiredConstraints(context, plan, snapshot);
  const issues = constraints
    .filter(item => item.required && !["MATCHED", "SENTINEL"].includes(item.resolution_status))
    .map(item => ({
      type: item.semantic_type,
      role: item.role || "",
      value: item.raw_text || item.canonical_value || "",
      status: item.resolution_status,
      candidates: item.candidates || [],
      constraint_id: item.id
    }));
  return { ok: issues.length === 0, issues, constraints };
}

// 3.9.8.5: explicit semantic constraints exist independently of successful
// resolution. This prevents an unknown person/account from disappearing and
// turning a scoped request into an organization-wide query.
export function captureRequiredConstraints(context = {}, plan = {}, snapshot = {}) {
  const transformSource = String(plan?.conversationMeta?.source || "");
  const transformOnly = plan?.conversationMeta?.operation === "transform_active" &&
    ["analysis-transform", "period-transform", "metric-transform"].includes(transformSource);
  const resolvedReferenceTurn = ["reference", "reference-set", "side_question"].includes(String(plan?.conversationMeta?.operation || "")) &&
    /(?:reference|pronoun|ordinal)/i.test(transformSource) &&
    Boolean((plan?.accounts || []).length || (plan?.people || []).length);
  const originalText = (transformOnly || resolvedReferenceTurn)
    ? ""
    : String(context?.text || context?.activeInstruction || plan?.question || "").trim();
  // On a correction turn, only the replacement clause is active semantics.
  // This prevents rejected grammar such as `Not QBOs, meetings` from being
  // misread as an explicit entity called `Not`.
  const text = plan?.conversationMeta?.operation === "correction" ? semanticTargetText(originalText) : originalText;
  const unknownSdrRequest = isUnknownSdrRequest(text);
  const out = [];
  const add = item => {
    if (!item?.semantic_type || !item?.raw_text) return;
    const key = `${item.semantic_type}|${item.role || ""}|${normalizeName(item.raw_text)}`;
    if (out.some(existing => existing.__key === key)) return;
    out.push({
      id: item.id || `constraint_${out.length + 1}`,
      semantic_type: item.semantic_type,
      raw_text: item.raw_text,
      canonical_value: item.canonical_value || "",
      field: item.field || "",
      operator: item.operator || "eq",
      resolution_status: item.resolution_status || "NOT_FOUND",
      source: "explicit_user_text",
      required: true,
      sentinel: Boolean(item.sentinel),
      role: item.role || "",
      candidates: item.candidates || [],
      confidence: Number(item.confidence || 0),
      suggested_candidate: item.suggested_candidate || null,
      __key: key
    });
  };

  if (unknownSdrRequest) {
    add({ semantic_type: "PERSON_SENTINEL", raw_text: UNKNOWN_SDR, canonical_value: UNKNOWN_SDR, field: "person", resolution_status: "SENTINEL", sentinel: true, role: "SDR", confidence: 1 });
  }

  // A correction can be only a replacement name (`No, Sunil.` /
  // `Actually Somnath.`) with no metric noun around it. Bind that replacement
  // directly when it resolves and matches the corrected plan scope.
  if (plan?.conversationMeta?.operation === "correction" && text && text !== originalText) {
    const correctedEntity = resolveEntityReference(text, snapshot, { contextText: originalText });
    if (correctedEntity.status === "MATCHED" && correctedEntity.kind === "account" && (plan.accounts || []).includes(correctedEntity.canonical)) {
      add({ semantic_type: "ACCOUNT", raw_text: text, canonical_value: correctedEntity.canonical, field: "account", resolution_status: "MATCHED", confidence: correctedEntity.confidence || 0 });
    } else if (correctedEntity.status === "MATCHED" && correctedEntity.kind === "person" && (plan.people || []).includes(correctedEntity.canonical)) {
      const person = correctedEntity.source_resolution;
      const roleResolution = resolveRelevantRole(person, plan, originalText);
      const selected = String(roleResolution?.selected_role || correctedEntity.role || "").toUpperCase();
      const field = ROLE_FIELDS[selected] || (selected === "SDR" ? "sdr" : "");
      if (roleResolution?.status === PERSON_STATUSES.MATCHED && field) {
        add({ semantic_type: "PERSON", raw_text: text, canonical_value: roleResolution.canonical_role_name || roleResolution.canonical_name, field: "person", resolution_status: "MATCHED", role: selected, confidence: correctedEntity.confidence || 0 });
      }
    }
  }

  // Portfolio-owner grammar such as "Steve's accounts" is an ownership
  // constraint, not an account/entity subject. Bind it through Mapping and
  // suppress the broad entity scanner so words such as "zero" cannot become
  // a fake account candidate.
  const portfolioOwnerValue = extractPortfolioOwnerValue(text);
  if (portfolioOwnerValue) {
    const owner = resolvePortfolioOwnerReference(text, snapshot);
    if (owner.status === "MATCHED") {
      add({
        semantic_type: "PERSON_ROLE",
        raw_text: portfolioOwnerValue,
        canonical_value: owner.canonical,
        field: owner.role === "APM" ? "apm_owner" : "coe_owner",
        resolution_status: "MATCHED",
        role: owner.role,
        confidence: 1
      });
    } else {
      add({
        semantic_type: "PERSON_ROLE",
        raw_text: portfolioOwnerValue,
        canonical_value: "",
        field: "",
        resolution_status: owner.status === "AMBIGUOUS" ? "AMBIGUOUS" : "NOT_FOUND",
        role: "PORTFOLIO_OWNER",
        candidates: owner.candidates || [],
        confidence: 0
      });
    }
  }

  // Multi-entity constraints are captured one-by-one.  A phrase such as
  // `Ojas and Somanth QBOs` or `slots for Orion and EnerG Linkage` must never
  // collapse into one unresolved string and then broaden the query.
  const explicitEntityList = (portfolioOwnerValue || unknownSdrRequest)
    ? { explicit: false, parts: [], resolutions: [] }
    : resolveExplicitEntitiesFromRequest(text, snapshot);
  const singleSignalEntity = explicitEntityList.explicit && explicitEntityList.parts.length === 1 &&
    ["call_insight", "meeting_signal_search"].includes(String(plan?.intent || ""));
  const hasExplicitEntityList = explicitEntityList.explicit && (explicitEntityList.parts.length > 1 || singleSignalEntity);
  if (hasExplicitEntityList) {
    for (let index = 0; index < explicitEntityList.parts.length; index += 1) {
      const rawEntity = explicitEntityList.parts[index];
      const resolvedEntity = explicitEntityList.resolutions[index];
      if (resolvedEntity?.status === "MATCHED" && resolvedEntity.kind === "account") {
        add({ semantic_type: "ACCOUNT", raw_text: rawEntity, canonical_value: resolvedEntity.canonical, field: "account", resolution_status: "MATCHED", candidates: resolvedEntity.candidates || [], confidence: resolvedEntity.confidence || 0 });
      } else if (resolvedEntity?.status === "MATCHED" && resolvedEntity.kind === "person") {
        // A single explicit human is just as binding as a multi-entity list.
        // Resolve the executable business role when possible, but retain the
        // generic person field as a safe deterministic fallback for engines
        // (for example Call Insight) whose record predicate is SDR identity.
        const person = resolvedEntity.source_resolution;
        const roleResolution = person ? resolveRelevantRole(person, plan, text) : null;
        const selected = String(roleResolution?.selected_role || resolvedEntity.role || "").toUpperCase();
        const canonical = roleResolution?.status === PERSON_STATUSES.MATCHED
          ? (roleResolution.canonical_role_name || roleResolution.canonical_name || resolvedEntity.canonical)
          : resolvedEntity.canonical;
        const field = "person";
        add({ semantic_type: "PERSON", raw_text: rawEntity, canonical_value: canonical, field, resolution_status: "MATCHED", role: selected, candidates: roleResolution?.candidates || resolvedEntity.candidates || [], confidence: resolvedEntity.confidence || 0 });
      } else {
        add({
          semantic_type: "ENTITY",
          raw_text: rawEntity,
          resolution_status: resolvedEntity?.status === "AMBIGUOUS" ? "AMBIGUOUS" : "NOT_FOUND",
          candidates: resolvedEntity?.candidates || [],
          confidence: resolvedEntity?.confidence || 0,
          suggested_candidate: resolvedEntity?.suggested_candidate || null
        });
      }
    }
  }

  const account = (hasExplicitEntityList || portfolioOwnerValue || unknownSdrRequest)
    ? { explicit: false, resolution: null }
    : extractExplicitAccountCandidate(text, snapshot);
  if (account.explicit) {
    add({
      semantic_type: "ACCOUNT",
      raw_text: account.phrase,
      canonical_value: account.resolution?.matched ? account.resolution.account : "",
      field: account.resolution?.matched ? "account" : "",
      resolution_status: account.resolution?.matched ? "MATCHED" : statusName(account.resolution?.status),
      candidates: account.resolution?.candidates || account.resolution?.suggestions || [],
      confidence: Number(account.resolution?.confidence || 0),
      suggested_candidate: (account.resolution?.suggestions || []).length === 1
        ? { canonical: account.resolution.suggestions[0], entity_type: "account" }
        : null
    });
  }

  // If the deterministic planner has already bound an exact canonical account
  // named literally in this turn, mirror it into the required-constraint audit
  // even when the phrase is also ordinary business vocabulary (for example a
  // real account named `Zero Account`). Protected grammar may suppress fuzzy
  // candidate extraction, but it must never erase an exact canonical scope.
  if (!out.some(item => item.semantic_type === "ACCOUNT")) {
    for (const canonical of plan?.accounts || []) {
      if (!containsNormalizedPhrase(text, canonical)) continue;
      add({ semantic_type: "ACCOUNT", raw_text: canonical, canonical_value: canonical, field: "account", resolution_status: "MATCHED", confidence: 1 });
    }
  }

  for (const role of ["COE", "APM", "ATL", "TL", "SDR"]) {
    if (role === "SDR" && unknownSdrRequest) continue;
    const raw = extractExplicitRoleValue(text, role);
    if (!raw) continue;
    if (role === "COE" && isUnmappedCoeValue(raw)) {
      add({ semantic_type: "OWNERSHIP_SENTINEL", raw_text: raw, canonical_value: "Unmapped COE", field: "coe_owner", resolution_status: "SENTINEL", sentinel: true, role });
      continue;
    }
    const resolved = resolveRolePersonReference(text, snapshot, role);
    add({
      semantic_type: "PERSON_ROLE",
      raw_text: raw,
      canonical_value: resolved.status === "MATCHED" ? resolved.canonical : "",
      field: resolved.status === "MATCHED" ? ROLE_FIELDS[role] : "",
      resolution_status: statusName(resolved.status),
      role,
      candidates: resolved.candidates || []
    });
  }

  // Natural ownership sentinel is a business value, never a human identity.
  if (/\b(?:unmapped\s+coe|without\s+(?:a\s+)?mapped\s+coe|no\s+coe\s+mapped|no\s+coe\s+mapping|missing\s+coe(?:\s+mapping)?|qbos?\s+with\s+unmapped\s+coe)\b/i.test(text)) {
    add({ semantic_type: "OWNERSHIP_SENTINEL", raw_text: "Unmapped COE", canonical_value: "Unmapped COE", field: "coe_owner", resolution_status: "SENTINEL", sentinel: true, role: "COE" });
  }

  // Role-free subject grammar covers the dangerous fail-open form:
  // "How many QBOs did Zqxwrt have this month?". If the phrase resolves as a
  // person, the executable business role must also resolve. If it resolves as
  // an account, compile account. If neither resolves, keep NOT_FOUND.
  if (!out.some(item => ["ACCOUNT", "PERSON", "PERSON_ROLE", "PERSON_SENTINEL", "OWNERSHIP_SENTINEL", "ENTITY"].includes(item.semantic_type))) {
    const subject = extractExplicitEntitySubject(text);
    if (subject) {
      const entity = resolveEntityReference(subject, snapshot, { contextText: text });
      if (entity.status === "MATCHED" && entity.kind === "account") {
        add({
          semantic_type: "ACCOUNT",
          raw_text: subject,
          canonical_value: entity.canonical,
          field: "account",
          resolution_status: "MATCHED",
          candidates: entity.candidates || []
        });
      } else if (entity.status === "MATCHED" && entity.kind === "person") {
        const person = entity.source_resolution;
        const roleResolution = resolveRelevantRole(person, plan, text);
        const selected = String(roleResolution?.selected_role || entity.role || "").toUpperCase();
        const field = ROLE_FIELDS[selected] || "";
        add({
          semantic_type: "PERSON",
          raw_text: subject,
          canonical_value: roleResolution.status === PERSON_STATUSES.MATCHED ? (roleResolution.canonical_role_name || roleResolution.canonical_name) : "",
          field: roleResolution.status === PERSON_STATUSES.MATCHED ? field : "",
          resolution_status: roleResolution.status === PERSON_STATUSES.MATCHED ? "MATCHED" : statusName(roleResolution.status),
          role: selected,
          candidates: roleResolution.candidates || entity.candidates || []
        });
      } else {
        add({
          semantic_type: "ENTITY",
          raw_text: subject,
          resolution_status: entity.status === "AMBIGUOUS" ? "AMBIGUOUS" : "NOT_FOUND",
          candidates: entity.candidates || [],
          confidence: entity.confidence || 0,
          suggested_candidate: entity.suggested_candidate || null
        });
      }
    }
  }

  return out.map(({__key, ...item}) => item);
}

export function captureRequiredFilters(context = {}, plan = {}, snapshot = {}) {
  const originalText = String(context?.text || context?.activeInstruction || plan?.question || "");
  const text = plan?.conversationMeta?.operation === "correction" ? semanticTargetText(originalText) : originalText;
  const unknownSdrRequest = isUnknownSdrRequest(text);
  const required = [];
  const add = item => {
    if (!item?.field) return;
    const values = Array.isArray(item.values) ? item.values.filter(value => value !== undefined && value !== null && String(value).trim() !== "") : [];
    const hasScalar = item.value !== undefined && item.value !== null && String(item.value).trim() !== "";
    if (!hasScalar && !values.length) return;
    const normalizedValues = values.length ? values.map(normalizeName).sort().join(",") : normalizeName(item.value);
    const key = `${item.field}|${item.operator || (values.length ? "in" : "eq")}|${normalizedValues}`;
    if (!required.some(existing => filterIdentity(existing) === key)) {
      required.push({ operator: values.length ? "in" : "eq", source: "explicit_user_text", required: true, ...item, ...(values.length ? { values } : {}) });
    }
  };

  const portfolioOwnerValue = extractPortfolioOwnerValue(text);
  const portfolioOwner = portfolioOwnerValue ? resolvePortfolioOwnerReference(text, snapshot) : { status: "NONE" };
  if (portfolioOwner.status === "MATCHED") {
    add({ field: portfolioOwner.role === "APM" ? "apm_owner" : "coe_owner", value: portfolioOwner.canonical });
  }

  const account = portfolioOwnerValue
    ? { explicit: false, resolution: null }
    : extractExplicitAccountCandidate(text, snapshot);
  if (account.explicit && account.resolution?.matched) add({ field: "account", value: account.resolution.account });

  // Prefix-style natural account requests such as `Sigma QBOs this month`
  // deliberately bypass the broad sentence scanner. Reuse the same explicit
  // subject grammar as required-constraint capture so the executable/audit
  // filter remains present without mistaking analytical universe language for
  // an entity.
  if (!account.explicit && !unknownSdrRequest) {
    const subject = extractExplicitEntitySubject(text);
    if (subject) {
      const entity = resolveEntityReference(subject, snapshot, { contextText: text });
      if (entity.status === "MATCHED" && entity.kind === "account") add({ field: "account", value: entity.canonical });
    }
  }

  for (const role of ["COE", "APM", "ATL", "TL", "SDR"]) {
    if (role === "SDR" && unknownSdrRequest) continue;
    const raw = extractExplicitRoleValue(text, role);
    if (!raw) continue;
    if (role === "COE" && isUnmappedCoeValue(raw)) {
      add({ field: "coe_owner", value: "Unmapped COE", sentinel: true });
      continue;
    }
    const resolved = resolveRolePersonReference(text, snapshot, role);
    if (resolved.status === "MATCHED") add({ field: ROLE_FIELDS[role], value: resolved.canonical });
  }

  if (unknownSdrRequest) add({ field: "person", value: UNKNOWN_SDR, sentinel: true });

  // A role-free known human that was safely resolved by person semantics must
  // compile to a concrete business field. This is the zero-safety gate that
  // prevents `person = Known Human` from passing when no real source field was
  // selected.
  if (plan?.personResolution?.status === "MATCHED" && plan?.personResolution?.selected_role) {
    const role = String(plan.personResolution.selected_role).toUpperCase();
    const field = ROLE_FIELDS[role];
    const value = plan.personResolution.canonical_role_name || plan.personResolution.canonical_name;
    if (field && value) add({ field, value });
  }

  // Audit-sentinel natural language that does not use "COE is ...".
  if (/\b(?:unmapped\s+coe|no\s+coe\s+mapping|missing\s+coe(?:\s+mapping)?)\b/i.test(text)) {
    add({ field: "coe_owner", value: "Unmapped COE", sentinel: true });
  }

  // Explicit QBO-type and meeting-outcome constraints are also material.
  // Final outcomes use the canonical Verdict-derived model; operational/raw
  // states retain their separate fields.
  // Keep filtering separate from presentation breakdowns.  A request for the
  // Meeting/NDA/RFQ totals of ALL QBOs asks to display all three subtypes; it
  // does not ask to filter the population down to those words individually.
  const explicitQboTypes = parseQboTypes(text).filter(Boolean);
  if (explicitQboTypes.length === 1) add({ field: "qbo_type", value: explicitQboTypes[0] });
  else if (explicitQboTypes.length > 1) add({ field: "qbo_type", operator: "in", values: [...new Set(explicitQboTypes)] });

  const requestedStatuses = parseStatuses(text);
  const compiledStatusIntent = compileStatusIntent(text);
  const nestedRawSubset = compiledStatusIntent?.aggregation?.kind === "canonical_with_raw_subset";
  const mentionsReschedule = requestedStatuses.includes("Rescheduled") || requestedStatuses.includes("Reschedule Pending") || /\breschedul/i.test(text);
  const historicalReschedule = mentionsReschedule && asksForRescheduleHistory(text);

  // 3.9.14 keeps terminal outcome, current scheduling state and reschedule
  // history as independent predicates. Event=Rescheduled may prove history,
  // but it can never satisfy a terminal/current-state filter by itself.
  if (historicalReschedule) add({ field: "was_rescheduled", value: true });

  for (const status of requestedStatuses) {
    if (["Show", "No Show", "Cancelled", "Declined", "Not Accepted"].includes(status)) {
      if (status === "Cancelled") {
        add({ field: "outcome", value: "No Show" });
        if (!nestedRawSubset) add({ field: "raw_verdict_family", value: "CANCELLED" });
      } else {
        add({ field: "outcome", value: status });
      }
      continue;
    }
    if (status === "Needs Verdict Update") {
      add({ field: "needs_verdict_update", value: true });
      continue;
    }
    if (status === "Reschedule Pending") {
      add({ field: "operational_status", value: "Reschedule Pending" });
      continue;
    }
    if (status === "Rescheduled") {
      if (!historicalReschedule) add({ field: "operational_status", value: "Rescheduled" });
      continue;
    }
    if (["Accepted", "Pending", "Confirmed on Call"].includes(status)) {
      add({ field: "operational_status", value: status });
    }
  }

  // Independent canonical status compiler. It also distinguishes nested raw
  // subset metrics (for example No Show family + Cancelled subset) from true
  // global row filters, so the safety layer cannot widen or over-constrain the
  // business population independently of the executable plan.
  for (const statusFilter of compiledStatusIntent.filters || []) add(statusFilter);

  // Matched multi-entity constraints compile into the same executable filter
  // set used by the plan.  This keeps the pre-execution audit symmetric with
  // entity resolution rather than validating only the first name/account.
  for (const constraint of plan?.requiredConstraints || []) {
    if (!constraint?.required || !["MATCHED", "SENTINEL"].includes(String(constraint.resolution_status || "").toUpperCase())) continue;
    if (!constraint.field || !constraint.canonical_value) continue;
    add({ field: constraint.field, value: constraint.canonical_value, sentinel: Boolean(constraint.sentinel) });
  }

  for (const existing of plan?.requiredFilters || []) add(existing);
  return required;
}

export function validatePlanRequiredFilters(plan = {}) {
  const required = plan?.requiredFilters || plan?.requestContract?.filters?.filter(item => item.required) || [];
  const requiredConstraints = plan?.requiredConstraints || plan?.requestContract?.required_constraints || [];
  const executable = executableFilters(plan);
  const missing = required.filter(req => !requiredFilterCompiled(req, executable));

  for (const constraint of requiredConstraints) {
    if (!constraint?.required) continue;
    if (!["MATCHED", "SENTINEL"].includes(String(constraint.resolution_status || "").toUpperCase())) {
      missing.push({ ...constraint, reason: "Required explicit entity/constraint was not resolved." });
      continue;
    }
    if (!constraint.field) {
      missing.push({ ...constraint, reason: "Resolved required constraint has no executable field." });
      continue;
    }
    const equivalent = { field: constraint.field, operator: constraint.operator || "eq", value: constraint.canonical_value, values: constraint.values, required: true };
    if (!requiredFilterCompiled(equivalent, executable)) missing.push({ ...constraint, reason: "Required explicit constraint was not compiled into the plan." });
  }

  // 3.9.7.5 zero-safety: a known role-free human cannot be treated as an
  // executable generic person filter unless a concrete business role/field was
  // selected. Role ambiguity is allowed only when the plan is explicitly a
  // clarification and therefore will not execute a business population.
  const semanticContract = plan?.semanticContract || plan?.requestContract?.semantic_contract || null;
  if (semanticContract && semanticContract.ok === false) {
    for (const item of semanticContract.unboundConstraints || []) {
      missing.push({
        field: `semantic:${item.kind || "constraint"}`,
        operator: "preserved",
        value: item.expected,
        source: "explicit_user_text",
        required: true,
        reason: "Explicit semantic constraint was not preserved in the compiled plan."
      });
    }
  }

  const personResolution = plan?.personResolution || null;
  const personNeedsRole = personResolution?.status === "MATCHED" && !personResolution?.selected_role && !plan?.clarification;
  if (personNeedsRole) {
    missing.push({
      field: "person_role",
      operator: "resolved_business_role",
      value: personResolution?.canonical_name || personResolution?.input_text || "known person",
      source: "person_semantics",
      required: true,
      reason: "Known person has no executable role field."
    });
  }

  return { ok: missing.length === 0, required, executed: executable, missing };
}

export function validateResultPopulation(plan = {}, result = {}, snapshot = {}) {
  if (plan?.intent === "qbo_compare" && plan?.comparisonDimension === "entity") {
    return validateEntityComparisonPopulation(plan, result, snapshot);
  }

  const required = plan?.requiredFilters || plan?.requestContract?.filters?.filter(item => item.required) || [];
  const recordIds = unique([
    ...(result?.recordIds || []),
    ...(result?.metadata?.canonicalResult?.lineage?.record_ids || []),
    ...(result?.canonicalResult?.lineage?.record_ids || [])
  ].map(clean).filter(Boolean));
  const source = snapshot?.allRecords || [...(snapshot?.meetings || []), ...(snapshot?.nonMeetingQbos || [])];
  const lookup = new Map(source.map(record => [clean(record?.responseId || record?.id), record]));
  const records = recordIds.map(id => lookup.get(id)).filter(Boolean);
  const unresolved = recordIds.filter(id => !lookup.has(id));
  const violations = [];
  const nonblockingWarnings = [];
  const dependencies = planDependencies(plan);
  const dependencyAware = dependencies.critical_fields.length > 0;

  for (const record of records) {
    if (record?.identityConflict || record?.canonical?.identity?.identity_conflict) {
      const issue = normalizeValidationIssue({
        response_id: clean(record?.responseId || record?.id),
        code: "IDENTITY_MAPPING_CONFLICT",
        issue_type: "IDENTITY_MAPPING_CONFLICT",
        affected_fields: identityConflictAffectedFields(record),
        detail: record?.identityConflictDetail || record?.canonical?.identity?.identity_conflict_detail || null
      }, dependencies, { defaultBlock: false });
      if (issue.blocks_plan) violations.push(issue);
      else nonblockingWarnings.push(issue);
    }
    for (const requiredFilter of required) {
      if (!recordSatisfies(record, requiredFilter, snapshot, plan)) {
        violations.push({ response_id: clean(record?.responseId || record?.id), code: "REQUIRED_FILTER_VIOLATION", filter: requiredFilter, actual: actualValue(record, requiredFilter.field, snapshot, plan) });
      }
    }
  }

  return {
    ok: violations.length === 0 && (required.length === 0 || unresolved.length === 0),
    checked_records: records.length,
    violations,
    nonblocking_warnings: nonblockingWarnings,
    unresolved_record_ids: unresolved
  };
}

export function validateBusinessResult(plan = {}, result = {}, snapshot = {}) {
  const planValidation = validatePlanRequiredFilters(plan);
  const resultValidation = validateResultPopulation(plan, result, snapshot);
  const semanticResult = validateSemanticResult(plan, result);
  const statusPlan = validateStatusPlanAgainstRawQuery(plan?.question || "", plan);
  const statusResult = validateStatusResultAgainstRawQuery(plan?.question || "", result, snapshot, plan);
  const ok = planValidation.ok && resultValidation.ok && semanticResult.ok && statusPlan.ok && statusResult.ok;
  return {
    ok,
    plan: planValidation,
    result: resultValidation,
    semanticResult,
    statusPlan,
    statusResult,
    status: ok ? "PASS" : "FAIL"
  };
}

function validateEntityComparisonPopulation(plan = {}, result = {}, snapshot = {}) {
  const source = snapshot?.allRecords || [...(snapshot?.meetings || []), ...(snapshot?.nonMeetingQbos || [])];
  const lookup = new Map(source.map(record => [clean(record?.responseId || record?.id), record]));
  const resultSides = Array.isArray(result?.metadata?.comparisonSides) ? result.metadata.comparisonSides : [];
  const planSides = [plan?.left, plan?.right];
  const violations = [];
  const unresolved = [];
  let checked = 0;

  if (result?.kind !== "qbo-comparison" || result?.metadata?.comparisonDimension !== "entity" || resultSides.length !== 2) {
    violations.push({ code: "COMPARISON_RESULT_SHAPE_MISMATCH", expected: "two entity comparison sides", actual: result?.metadata?.comparisonDimension || result?.kind || "missing" });
  }

  for (let index = 0; index < 2; index += 1) {
    const planned = planSides[index] || {};
    const actualSide = resultSides[index] || {};
    const sideFilters = comparisonSideFilters(planned);
    const ids = unique((actualSide.recordIds || []).map(clean).filter(Boolean));
    for (const id of ids) {
      const record = lookup.get(id);
      if (!record) { unresolved.push(id); continue; }
      checked += 1;
      for (const requiredFilter of sideFilters) {
        if (!recordSatisfies(record, requiredFilter, snapshot)) {
          violations.push({ response_id: id, code: "COMPARISON_SIDE_FILTER_VIOLATION", side: index === 0 ? "left" : "right", filter: requiredFilter, actual: actualValue(record, requiredFilter.field, snapshot) });
        }
      }
    }
    if (!sameStringSet(planned.accounts, actualSide.accounts) || !sameStringSet(planned.people, actualSide.people)) {
      violations.push({ code: "COMPARISON_SIDE_SCOPE_MISMATCH", side: index === 0 ? "left" : "right", planned: { accounts: planned.accounts || [], people: planned.people || [] }, actual: { accounts: actualSide.accounts || [], people: actualSide.people || [] } });
    }
  }

  const leftLabel = normalizeName(resultSides[0]?.label);
  const rightLabel = normalizeName(resultSides[1]?.label);
  if (!leftLabel || !rightLabel || leftLabel === rightLabel) {
    violations.push({ code: "COMPARISON_SIDES_NOT_DISTINCT", left: resultSides[0]?.label || "", right: resultSides[1]?.label || "" });
  }

  return {
    ok: violations.length === 0 && unresolved.length === 0,
    checked_records: checked,
    violations,
    nonblocking_warnings: [],
    unresolved_record_ids: unique(unresolved)
  };
}

function comparisonSideFilters(side = {}) {
  const out = [];
  addSetFilter(out, "account", side?.accounts || []);
  addSetFilter(out, "person", side?.people || []);
  const owners = side?.ownerFilters || {};
  addSetFilter(out, "coe_owner", owners.coe || []);
  addSetFilter(out, "apm_owner", owners.apm || []);
  addSetFilter(out, "tl_owner", owners.tl || []);
  addSetFilter(out, "atl_owner", owners.atl || []);
  return out;
}

function addSetFilter(target, field, values = []) {
  const uniqueValues = [...new Set((values || []).filter(Boolean))];
  if (uniqueValues.length === 1) target.push(filter(field, uniqueValues[0]));
  else if (uniqueValues.length > 1) target.push({ field, operator: "in", values: uniqueValues, source: "compiled_plan" });
}

function validateSemanticResult(plan = {}, result = {}) {
  if (result?.kind === "clarification") return { ok: false, issues: [{ code: "UNEXPECTED_CLARIFICATION_RESULT" }] };
  const issues = [];
  const expectedKinds = {
    qbo_summary: "qbo-summary",
    qbo_compare: "qbo-comparison",
    meeting_search: "meeting-search",
    meeting_signal_search: "meeting-signal-search",
    slot_search: "slot-search",
    rating_insight: "rating-insight",
    universal_analysis: "universal-analysis",
    organization_lookup: "organization-lookup",
    temporal_lookup: "temporal-lookup"
  };
  const expectedKind = expectedKinds[plan?.intent];
  if (expectedKind && result?.kind !== expectedKind) issues.push({ code: "RESULT_INTENT_MISMATCH", expected: expectedKind, actual: result?.kind || "" });

  if (plan?.intent === "universal_analysis" && result?.kind === "universal-analysis") {
    const expectedGroup = normalizeName(plan?.analysis?.groupBy || "");
    const actualGroup = normalizeName(result?.metadata?.groupBy || "");
    if (expectedGroup !== actualGroup) issues.push({ code: "RESULT_GROUPING_MISMATCH", expected: expectedGroup, actual: actualGroup });
    const expectedMetrics = new Set((plan?.analysis?.metrics || []).map(value => normalizeName(value)));
    const actualMetrics = new Set((result?.metadata?.metrics || []).map(value => normalizeName(value)));
    for (const metric of expectedMetrics) if (!actualMetrics.has(metric)) issues.push({ code: "RESULT_METRIC_MISMATCH", expected: metric, actual: [...actualMetrics] });
  }

  if (plan?.intent === "qbo_compare" && result?.kind === "qbo-comparison") {
    const expectedDimension = String(plan?.comparisonDimension || "period");
    const actualDimension = String(result?.metadata?.comparisonDimension || result?.basis?.comparisonDimension || "period");
    if (expectedDimension !== actualDimension) issues.push({ code: "RESULT_COMPARISON_DIMENSION_MISMATCH", expected: expectedDimension, actual: actualDimension });
    if (expectedDimension === "entity") {
      const sides = result?.metadata?.comparisonSides || [];
      if (sides.length !== 2 || normalizeName(sides[0]?.label) === normalizeName(sides[1]?.label)) issues.push({ code: "RESULT_COMPARISON_SIDES_INVALID" });
    }
  }

  const expectedDateBasis = normalizeDateBasisClass(plan?.dateBasis);
  const actualDateBasis = normalizeDateBasisClass(result?.basis?.dateBasis);
  if (expectedDateBasis && actualDateBasis && expectedDateBasis !== actualDateBasis) issues.push({ code: "RESULT_DATE_BASIS_MISMATCH", expected: expectedDateBasis, actual: actualDateBasis });
  return { ok: issues.length === 0, issues };
}

function normalizeDateBasisClass(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!text) return "";
  if (/booked\s+date|achievement|rating\s+period/.test(text)) return "achievement";
  if (/actual\s+date|execution|meeting\s+date|call[-\s]?summary/.test(text)) return "execution";
  return text.replace(/\s*\/.*$/, "").trim();
}

function sameStringSet(left = [], right = []) {
  const a = [...new Set((left || []).map(normalizeName).filter(Boolean))].sort();
  const b = [...new Set((right || []).map(normalizeName).filter(Boolean))].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function executableFilters(plan = {}) {
  const out = [];
  for (const value of plan?.accounts || []) out.push(filter("account", value));
  for (const value of plan?.people || []) out.push(filter("person", value));
  if (plan?.comparisonDimension === "entity") {
    for (const side of [plan.left, plan.right]) {
      for (const value of side?.accounts || []) out.push(filter("account", value));
      for (const value of side?.people || []) out.push(filter("person", value));
      const sideOwners = side?.ownerFilters || {};
      for (const value of sideOwners.coe || []) out.push(filter("coe_owner", value));
      for (const value of sideOwners.apm || []) out.push(filter("apm_owner", value));
      for (const value of sideOwners.tl || []) out.push(filter("tl_owner", value));
      for (const value of sideOwners.atl || []) out.push(filter("atl_owner", value));
    }
  }
  // A canonical person selected for a concrete business role is executable on
  // that role field as well as the backwards-compatible generic person view.
  // This keeps required-filter validation aligned with what the business
  // executor actually means (e.g. role-free Ojas -> SDR).
  if (plan?.personResolution?.status === "MATCHED" && plan?.personResolution?.selected_role) {
    const role = String(plan.personResolution.selected_role).toUpperCase();
    const field = ROLE_FIELDS[role];
    const value = plan.personResolution.canonical_role_name || plan.personResolution.canonical_name;
    if (field && value) out.push(filter(field, value));
  }
  const historicalReschedule = asksForRescheduleHistory(plan?.question);
  for (const value of plan?.statuses || []) {
    const normalized = normalizeName(value);
    if (normalized === "rescheduled" && historicalReschedule) {
      out.push(filter("was_rescheduled", true));
    } else if (["show", "no show", "cancelled", "canceled", "declined", "not accepted"].includes(normalized)) {
      out.push(filter("outcome", normalized === "canceled" ? "Cancelled" : value));
    } else if (normalized === "needs verdict update") {
      out.push(filter("needs_verdict_update", true));
    } else if (normalized === "reschedule pending") {
      out.push(filter("operational_status", "Reschedule Pending"));
    } else if (normalized === "rescheduled") {
      out.push(filter("operational_status", "Rescheduled"));
    } else {
      out.push(filter("operational_status", value));
    }
  }

  for (const value of plan?.rawVerdictFamilies || []) out.push(filter("raw_verdict_family", value));
  for (const value of plan?.qboTypes || []) out.push(filter("qbo_type", value));
  const owners = plan?.analysis?.ownerFilters || {};
  for (const value of owners.coe || []) out.push(filter("coe_owner", value));
  for (const value of owners.apm || []) out.push(filter("apm_owner", value));
  for (const value of owners.tl || []) out.push(filter("tl_owner", value));
  for (const value of owners.atl || []) out.push(filter("atl_owner", value));

  for (const candidate of queryPlanFilters(plan)) {
    const field = normalizeFilterField(candidate?.field);
    if (!field) continue;
    const values = candidate?.values ?? (candidate?.value === undefined ? [] : [candidate.value]);
    const list = Array.isArray(values) ? values : [values];
    for (const value of list) {
      if (value === undefined || value === null || value === "") continue;
      out.push({ field, operator: candidate?.operator || "eq", value, source: "compiled_query_plan" });
    }
  }
  return dedupeFilters(out);
}

function queryPlanFilters(plan = {}) {
  const queryPlan = plan?.queryPlan || plan;
  if (queryPlan?.mode === "composite") {
    return (queryPlan.pipelines || []).flatMap(item => item?.scope?.filters || []);
  }
  return queryPlan?.scope?.filters || [];
}

function normalizeFilterField(field) {
  const value = String(field || "").trim().toLowerCase();
  const map = {
    account: "account",
    client_account: "account",
    coe: "coe_owner",
    coe_owner: "coe_owner",
    apm: "apm_owner",
    apm_owner: "apm_owner",
    atl: "atl_owner",
    atl_owner: "atl_owner",
    tl: "tl_owner",
    tl_owner: "tl_owner",
    sdr: "sdr",
    sdr_name: "sdr",
    response_id: "response_id",
    qbo_type: "qbo_type",
    meeting_outcome: "outcome",
    canonical_outcome: "outcome",
    outcome: "outcome",
    verdict: "raw_verdict",
    raw_verdict: "raw_verdict",
    raw_verdict_family: "raw_verdict_family",
    operational_status: "operational_status",
    status: "operational_status",
    was_rescheduled: "was_rescheduled",
    reschedule_state: "reschedule_state",
    needs_verdict_update: "needs_verdict_update"
  };
  return map[value] || value;
}

function dedupeFilters(values) {
  const map = new Map();
  for (const item of values) {
    const key = filterIdentity(item);
    if (!map.has(key)) map.set(key, item);
  }
  return [...map.values()];
}

export function filterToContract(item = {}) {
  const values = Array.isArray(item.values) ? [...item.values] : undefined;
  return {
    type: item.field,
    field: item.field,
    operator: item.operator || (values?.length ? "in" : "eq"),
    ...(values?.length ? { values } : { value: item.value }),
    provenance: item.source || item.provenance || "explicit",
    source: item.source || item.provenance || "explicit_user_text",
    required: item.required !== false,
    ...(item.sentinel ? { sentinel: true } : {})
  };
}

function requiredFilterCompiled(required, executable) {
  const requiredValues = filterValues(required);
  if (!requiredValues.length) return false;
  if ((required.operator || "eq") === "in") {
    return requiredValues.every(value => executable.some(item => item.field === required.field && filterValues(item).some(candidate => normalizeName(candidate) === normalizeName(value))));
  }
  return executable.some(item => equivalentFilter(required, item));
}
function equivalentFilter(left, right) {
  if (left.field !== right.field) return false;
  const leftValues = filterValues(left);
  const rightValues = filterValues(right);
  return leftValues.length === 1 && rightValues.some(value => normalizeName(value) === normalizeName(leftValues[0]));
}
function filterValues(item) {
  if (Array.isArray(item?.values)) return item.values;
  return item?.value === undefined || item?.value === null ? [] : [item.value];
}
function filterIdentity(item) {
  const values = filterValues(item).map(normalizeName).sort().join(",");
  return `${item.field}|${item.operator || (filterValues(item).length > 1 ? "in" : "eq")}|${values}`;
}
function filter(field, value) { return { field, operator: "eq", value, source: "compiled_plan" }; }
function recordSatisfies(record, item, snapshot, plan = null) {
  const rawActual = actualValue(record, item.field, snapshot, plan);
  if (item?.sentinel && ["person", "sdr"].includes(item.field) && filterValues(item).some(isUnknownSdrValue)) {
    return !normalizeName(rawActual) || isUnknownSdrValue(rawActual);
  }
  const actual = normalizeName(rawActual);
  return filterValues(item).some(value => actual === normalizeName(value));
}
function actualValue(record, field, snapshot, plan = null) {
  if (field === "response_id") return record?.responseId || record?.id;
  if (field === "account") return record?.account;
  if (field === "person" || field === "sdr") return record?.sdrName;
  if (field === "coe_owner") return canonicalCoeForRecord(record, snapshot);
  if (field === "apm_owner") return canonicalApmForRecord(record, snapshot);
  if (field === "tl_owner") return record?.ownership?.tl?.name || record?.teamLead;
  if (field === "atl_owner") return record?.ownership?.atl?.name || record?.atl;
  if (field === "qbo_type") return record?.qboType;
  if (field === "outcome") {
    if (record?.kind === "Meeting" || record?.qboType === "Meeting") return deriveMeetingStatus(record, meetingStatusOptions(plan)).finalOutcomeLabel;
    return canonicalOutcomeLabel(canonicalOutcomeOf(record));
  }
  if (field === "raw_verdict") return record?.meeting?.raw_verdict ?? record?.verdict;
  if (field === "raw_verdict_family") return deriveMeetingStatus(record, meetingStatusOptions(plan)).rawVerdictFamily;
  if (field === "operational_status" || field === "status") return deriveMeetingStatus(record, meetingStatusOptions(plan)).operationalStatus;
  if (field === "was_rescheduled") return deriveMeetingStatus(record, meetingStatusOptions(plan)).wasRescheduled;
  if (field === "reschedule_state") return deriveMeetingStatus(record, meetingStatusOptions(plan)).rescheduleState;
  if (field === "needs_verdict_update") return deriveMeetingStatus(record, meetingStatusOptions(plan)).needsVerdictUpdate;
  return record?.[field];
}
function meetingStatusOptions(plan) {
  return Number.isFinite(Number(plan?.now)) ? { now: Number(plan.now) } : {};
}

function asksForRescheduleHistory(question) {
  const text = String(question || "");
  return /\b(?:previously|historically|history|ever|was\s+rescheduled\s+before|had\s+been\s+rescheduled|were\s+previously\s+rescheduled|event(?:\s+status)?\s+(?:is|says)?\s*rescheduled|status\s+history\s+(?:is|says)?\s*rescheduled|regardless\s+of\s+(?:its\s+)?final|originally\s+rescheduled)\b/i.test(text) ||
    /\brescheduled\b.*\b(?:later|eventually|finally|became|ended\s+as)\b.*\bshow(?:ed)?\b/i.test(text);
}
function asksForFinalReschedule(question) {
  const text = String(question || "");
  return /\b(?:verdict|final\s+(?:outcome|status)|canonical\s+(?:outcome|status)|ended\s+(?:as\s+)?rescheduled|outcome\s+(?:is|was)?\s*rescheduled)\b/i.test(text);
}

function unique(values) { return [...new Set(values)]; }
function extractExplicitEntitySubject(text) {
  const value = String(text || "").replace(/[’]/g, "'").trim();
  const patterns = [
    /\bhow\s+many\s+qbos?\s+did\s+(.+?)\s+(?:bring\s+in|bring|brought\s+in|have|get|achieve|generate|book)(?=\s+(?:in|this|last|previous|next|today|yesterday|during|for)\b|[?.!,]|$)/i,
    /^(.+?)\s+qbos?\b/i,
    /^(?:show|list|give|get)(?:\s+me)?\s+(.+?)(?:['’]s)?\s+qbos?\b/i,
    /^(?:show|list|give\s+me)\s+(.+?)['’]s\s+(?:meetings?|qbos?)\b/i,
    /^(.+?)\s+account\s+performance\b/i,
    /^who\s+(?:owns?|handles?|manages?)\s+(.+?)(?:[?.!,]|$)/i
  ];
  for (const pattern of patterns) {
    const match = value.match(pattern);
    if (!match) continue;
    const candidate = String(match[1] || "").trim().replace(/['’]s$/i, "").replace(/\s+(?:in|for|during)\s+(?:this|last|previous)?\s*(?:month|week|year).*$/i, "").trim();
    if (candidate && candidate.length <= 100 && !/^(?:today|this month|this week|all|everyone)$/i.test(candidate) && !isAnalyticalUniverseSubject(candidate) && !isProtectedBusinessGrammarCandidate(candidate)) return candidate;
  }
  return "";
}

function isAnalyticalUniverseSubject(value) {
  const normalized = normalizeName(value);
  return /^(?:rank|show|list|compare|group|grouped|break|breakdown)\b/i.test(normalized) ||
    /\b(?:all|every|each|complete|full|entire|mapped)\s+(?:qbos?\s+)?(?:sdrs?|accounts?|clients?|coes?|apms?|atls?|tls?)\b/i.test(normalized) ||
    /\b(?:by|per)\s+(?:sdrs?|accounts?|clients?|coes?|apms?|atls?|tls?)\b/i.test(normalized);
}

function containsNormalizedPhrase(text, phrase) {
  const haystack = normalizeName(text);
  const needle = normalizeName(phrase);
  if (!haystack || !needle) return false;
  return (` ${haystack} `).includes(` ${needle} `);
}

function statusName(value) {
  const v = String(value || "").toUpperCase();
  if (v.includes("AMBIG")) return "AMBIGUOUS";
  if (v.includes("INVALID")) return "INVALID";
  if (v.includes("CONFLICT")) return "ROLE_AMBIGUOUS";
  if (v === "MATCHED") return "MATCHED";
  if (v === "SENTINEL") return "SENTINEL";
  return "NOT_FOUND";
}

function clean(value) { return String(value ?? "").trim(); }
