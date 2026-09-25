// ======================================================
// CHUCK 3.9.8 - DEPENDENCY-AWARE VALIDATION
// ======================================================
// Validation issues block only when they intersect fields required by the
// current analytical plan, or when they invalidate canonical record identity.
// ======================================================

const ROLE_FIELDS = Object.freeze({
  SDR: ["sdr", "sdr_slack_id"],
  COE: ["coe", "coe_slack_id"],
  APM: ["apm", "apm_slack_id"],
  ATL: ["atl", "atl_slack_id"],
  TL: ["tl", "tl_slack_id"]
});

const ALL_IDENTITY_FIELDS = Object.freeze([
  "person", "slack_id",
  ...Object.values(ROLE_FIELDS).flat()
]);

export function planDependencies(planLike = {}) {
  const queryPlan = planLike?.queryPlan || planLike;
  if (queryPlan?.mode === "composite") {
    return mergeDependencies([
      ...((queryPlan.pipelines || []).map(item => item.dependencies)),
      inferPlanDependencies(planLike, queryPlan)
    ]);
  }
  return mergeDependencies([
    normalizeDependencies(queryPlan?.dependencies),
    normalizeDependencies(planLike?.dependencies),
    inferPlanDependencies(planLike, queryPlan)
  ]);
}

export function identityConflictAffectedFields(record = {}) {
  const detail = record?.identityConflictDetail || record?.canonical?.identity?.identity_conflict_detail || null;
  const roles = Array.isArray(detail?.roles) ? detail.roles : [];
  const affected = new Set(["person"]);
  for (const roleValue of roles) {
    const role = String(roleValue || "").trim().toUpperCase();
    for (const field of ROLE_FIELDS[role] || []) affected.add(field);
  }
  if (!roles.length) for (const field of ALL_IDENTITY_FIELDS) affected.add(field);
  return [...affected];
}

export function issueBlocksDependencies(issue = {}, dependencies = {}, { defaultBlock = true } = {}) {
  if (issue?.invalidates_record_identity === true || issue?.invalidates_population === true) return true;
  const deps = normalizeDependencies(dependencies);
  if (!deps.critical_fields.length) return defaultBlock;
  const affected = new Set((issue?.affected_fields || []).map(clean).filter(Boolean));
  return deps.critical_fields.some(field => affected.has(clean(field)));
}

export function normalizeValidationIssue(issue = {}, dependencies = {}, options = {}) {
  const affectedFields = Array.isArray(issue?.affected_fields) ? issue.affected_fields : [];
  const blocks = issueBlocksDependencies({ ...issue, affected_fields: affectedFields }, dependencies, options);
  return {
    ...issue,
    affected_fields: [...new Set(affectedFields.map(clean).filter(Boolean))],
    severity: blocks ? "BLOCKING" : (issue?.severity || "WARNING"),
    blocks_plan: blocks
  };
}

export function normalizeDependencies(value = {}) {
  return {
    critical_fields: unique(value?.critical_fields || []),
    noncritical_fields: unique(value?.noncritical_fields || []),
    optional_fields: unique(value?.optional_fields || [])
  };
}

function inferPlanDependencies(plan = {}, queryPlan = {}) {
  const critical = new Set();
  const add = value => {
    const field = dependencyField(value);
    if (field) critical.add(field);
  };

  for (const filter of plan?.requiredFilters || []) add(filter?.field);
  for (const filter of plan?.requestContract?.filters || []) if (filter?.required) add(filter?.field);

  if ((plan?.people || []).length) add("person");
  if ((plan?.accounts || []).length) add("account");

  const owners = plan?.analysis?.ownerFilters || plan?.ownerFilters || {};
  if ((owners.coe || []).length) add("coe_owner");
  if ((owners.apm || []).length) add("apm_owner");
  if ((owners.tl || []).length) add("tl_owner");
  if ((owners.atl || []).length) add("atl_owner");

  add(plan?.analysis?.groupBy || queryPlan?.group_by?.[0]);
  return { critical_fields: [...critical], noncritical_fields: [], optional_fields: [] };
}

function dependencyField(value) {
  const field = clean(value).toLowerCase().replace(/\s+/g, "_");
  if (!field) return "";
  if (["person", "sdr", "sdr_owner"].includes(field)) return field === "person" ? "person" : "sdr";
  if (["coe", "coe_owner"].includes(field)) return "coe";
  if (["apm", "apm_owner"].includes(field)) return "apm";
  if (["atl", "atl_owner"].includes(field)) return "atl";
  if (["tl", "tl_owner", "team_lead", "team_lead_owner"].includes(field)) return "tl";
  if (["account", "client"].includes(field)) return "account";
  return field;
}

function mergeDependencies(values = []) {
  return normalizeDependencies({
    critical_fields: values.flatMap(item => item?.critical_fields || []),
    noncritical_fields: values.flatMap(item => item?.noncritical_fields || []),
    optional_fields: values.flatMap(item => item?.optional_fields || [])
  });
}

function unique(values) { return [...new Set((values || []).map(clean).filter(Boolean))]; }
function clean(value) { return String(value ?? "").trim(); }
