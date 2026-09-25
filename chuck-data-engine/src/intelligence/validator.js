import { resolveCanonicalAccountOwnership } from "../identity/ownership.js";
// ======================================================
// CHUCK 3.9.6 - QUERY PLAN VALIDATOR
// ======================================================
// No AI-produced plan executes before passing this allowlist validator.
// ======================================================

import {
  ALLOWED_DERIVED_OPERATIONS,
  ALLOWED_FILTER_OPERATORS,
  ALLOWED_OPERATIONS,
  DATE_BUCKET_UNITS,
  QUERY_PLAN_SCHEMA_VERSION
} from "./queryPlan.js";
import {
  getSourceDefinition,
  isSourceExecutable,
  sourceSupportsField
} from "./sourceRegistry.js";
import {
  semanticFieldExists,
  semanticFieldDefinition
} from "./semanticLayer.js";
import { normalizeName } from "../brains/truth/mapping.js";

const MAX_PIPELINES = 8;
const MAX_METRICS = 12;
const MAX_DERIVED = 12;
const MAX_GROUP_BY = 4;
const MAX_FILTERS = 20;
const MAX_LIMIT = 250;

export function validateQueryPlan(plan, options = {}) {
  const errors = [];
  const warnings = [];

  if (!plan || typeof plan !== "object") {
    return verdict(false, ["Plan is not an object."], warnings);
  }
  if (plan.schema_version !== QUERY_PLAN_SCHEMA_VERSION) {
    errors.push(`Unsupported query plan schema '${String(plan.schema_version || "missing")}'.`);
  }
  if (plan.intent !== "ad_hoc_analysis") errors.push("Plan intent must be ad_hoc_analysis.");
  if (plan.read_only !== true) errors.push("Intelligence plans must be explicitly read-only.");

  const pipelines = plan.mode === "composite" ? plan.pipelines || [] : [plan];
  if (!pipelines.length) errors.push("Plan has no analytical pipeline.");
  const pipelineLimit = Math.max(1, Math.min(MAX_PIPELINES, Number(options.maxPipelines || MAX_PIPELINES)));
  if (pipelines.length > pipelineLimit) errors.push(`Plan exceeds ${pipelineLimit} pipelines.`);

  for (const pipeline of pipelines) {
    validatePipeline(pipeline, errors, warnings, options);
  }

  if (plan.unresolved?.length) {
    warnings.push(...plan.unresolved.map(item => `Unresolved: ${formatUnresolved(item)}`));
  }

  return verdict(errors.length === 0, errors, warnings);
}

function validatePipeline(pipeline, errors, warnings, options) {
  const prefix = pipeline.pipeline_id ? `[${pipeline.pipeline_id}] ` : "";
  const datasets = Array.isArray(pipeline.datasets) ? pipeline.datasets : [];
  if (!datasets.length) errors.push(`${prefix}No dataset selected.`);

  for (const dataset of datasets) {
    const source = getSourceDefinition(dataset);
    if (!source) {
      errors.push(`${prefix}Unknown dataset/source '${dataset}'.`);
      continue;
    }
    if (source.capability !== "read") errors.push(`${prefix}Source '${dataset}' is not read-only.`);
    if (!isSourceExecutable(dataset)) errors.push(`${prefix}Source '${dataset}' is registered but not executable in 3.9.6 (${source.executor_status || "unavailable"}).`);
  }

  if (datasets.length > 1 && !(pipeline.joins || []).length) {
    errors.push(`${prefix}Multiple datasets require an explicit validated join.`);
  }

  for (const join of pipeline.joins || []) {
    validateJoin(join, datasets, errors, prefix);
  }

  const derivedNames = new Set();
  if ((pipeline.derived_fields || []).length > MAX_DERIVED) errors.push(`${prefix}Too many derived fields.`);
  for (const derived of pipeline.derived_fields || []) {
    if (!derived.name) errors.push(`${prefix}Derived field is missing a name.`);
    if (derived.name && (semanticFieldExists(derived.name) || derivedNames.has(derived.name))) {
      errors.push(`${prefix}Derived field '${derived.name}' collides with an existing field.`);
    }
    if (derived.name) derivedNames.add(derived.name);
    if (!ALLOWED_DERIVED_OPERATIONS.includes(derived.operation)) {
      errors.push(`${prefix}Derived operation '${derived.operation}' is not allowlisted.`);
      continue;
    }
    validateDerived(derived, datasets, derivedNames, errors, prefix);
  }

  if ((pipeline.scope?.filters || []).length > MAX_FILTERS) errors.push(`${prefix}Too many filters.`);
  for (const filter of pipeline.scope?.filters || []) {
    if (!ALLOWED_FILTER_OPERATORS.includes(filter.operator)) {
      errors.push(`${prefix}Filter operator '${filter.operator}' is not allowlisted.`);
    }
    if (!isKnownField(filter.field, datasets, derivedNames)) {
      errors.push(`${prefix}Unknown filter field '${filter.field}'.`);
    } else {
      validateEntityFilter(filter, options.snapshot, errors, prefix);
    }
  }

  if (pipeline.scope?.period) {
    const period = pipeline.scope.period;
    if (!period.date_field) errors.push(`${prefix}Period requires an explicit date_field.`);
    else if (!isKnownField(period.date_field, datasets, derivedNames)) errors.push(`${prefix}Unknown period date field '${period.date_field}'.`);
    else {
      const def = semanticFieldDefinition(period.date_field);
      if (def && def.type !== "date") errors.push(`${prefix}Period field '${period.date_field}' is not a date.`);
    }
    if (!period.start || !period.end) errors.push(`${prefix}Period requires start and end dates.`);
    if (period.start && period.end && period.start > period.end) errors.push(`${prefix}Period start is after end.`);
  }

  if ((pipeline.group_by || []).length > MAX_GROUP_BY) errors.push(`${prefix}Too many group-by fields.`);
  for (const group of pipeline.group_by || []) {
    if (!isKnownField(group, datasets, derivedNames)) errors.push(`${prefix}Unknown group-by field '${group}'.`);
  }

  const outputMode = pipeline.output_mode === "records" ? "records" : "aggregate";
  if (outputMode === "records" && !(pipeline.select || []).length) errors.push(`${prefix}Record output requires at least one selected field.`);
  for (const field of pipeline.select || []) {
    if (!isKnownField(field, datasets, derivedNames)) errors.push(`${prefix}Unknown selected field '${field}'.`);
  }

  if (outputMode === "aggregate" && !(pipeline.metrics || []).length) errors.push(`${prefix}At least one metric is required for aggregate output.`);
  if ((pipeline.metrics || []).length > MAX_METRICS) errors.push(`${prefix}Too many metrics.`);
  const metricIds = new Set();
  for (const metric of pipeline.metrics || []) {
    if (!metric.id) errors.push(`${prefix}Metric is missing id.`);
    if (metric.id && metricIds.has(metric.id)) errors.push(`${prefix}Duplicate metric id '${metric.id}'.`);
    metricIds.add(metric.id);
    validateMetric(metric, datasets, derivedNames, errors, prefix);
  }

  if (pipeline.sort?.field) {
    const sortable = outputMode === "records"
      ? isKnownField(pipeline.sort.field, datasets, derivedNames)
      : metricIds.has(pipeline.sort.field) || (pipeline.group_by || []).includes(pipeline.sort.field);
    if (!sortable) errors.push(`${prefix}Sort field '${pipeline.sort.field}' is not valid for ${outputMode} output.`);
  }

  if (Number(pipeline.limit || 0) > MAX_LIMIT) errors.push(`${prefix}Limit exceeds ${MAX_LIMIT}.`);

  for (const dedupe of pipeline.dedupe || []) {
    if (!dedupe.key || !isKnownField(dedupe.key, datasets, derivedNames)) {
      errors.push(`${prefix}Invalid dedupe key '${dedupe.key}'.`);
    }
    if (dedupe.dataset && !datasets.includes(dedupe.dataset)) {
      errors.push(`${prefix}Dedupe dataset '${dedupe.dataset}' is not selected.`);
    }
  }

  if (options.maxDataRows && Number(options.maxDataRows) < 1) {
    warnings.push(`${prefix}Configured max-data-row limit is invalid; runtime default will be used.`);
  }
}

function validateJoin(join, datasets, errors, prefix) {
  if (!datasets.includes(join.left) || !datasets.includes(join.right)) {
    errors.push(`${prefix}Join references an unselected dataset.`);
    return;
  }
  if (!sourceSupportsField(join.left, join.left_key)) errors.push(`${prefix}Join key '${join.left}.${join.left_key}' is unsupported.`);
  if (!sourceSupportsField(join.right, join.right_key)) errors.push(`${prefix}Join key '${join.right}.${join.right_key}' is unsupported.`);
  if (!sameSemanticType(join.left_key, join.right_key)) errors.push(`${prefix}Join keys have incompatible semantic types.`);
  if (!["many_to_one", "one_to_one", "many_to_many"].includes(join.cardinality)) {
    errors.push(`${prefix}Join cardinality '${join.cardinality}' is not allowlisted.`);
  }
  if (join.cardinality === "many_to_many") {
    errors.push(`${prefix}Many-to-many joins are blocked in 3.9.6 because they can multiply authoritative counts.`);
  }
}

function validateDerived(derived, datasets, derivedNames, errors, prefix) {
  if (derived.operation === "presence_bucket") {
    if (!Array.isArray(derived.fields) || derived.fields.length < 2 || derived.fields.length > 4) {
      errors.push(`${prefix}presence_bucket requires 2-4 fields.`);
    }
    for (const field of derived.fields || []) {
      if (!isKnownField(field, datasets, derivedNames, derived.name)) errors.push(`${prefix}Unknown presence field '${field}'.`);
    }
  }
  if (derived.operation === "date_bucket") {
    if (!isKnownField(derived.field, datasets, derivedNames, derived.name)) errors.push(`${prefix}Unknown date-bucket field '${derived.field}'.`);
    const def = semanticFieldDefinition(derived.field);
    if (def && def.type !== "date") errors.push(`${prefix}date_bucket field '${derived.field}' is not a date.`);
    if (!DATE_BUCKET_UNITS.includes(derived.unit)) errors.push(`${prefix}Unsupported date bucket '${derived.unit}'.`);
  }
  if (derived.operation === "rating_band") {
    if (!isKnownField(derived.field, datasets, derivedNames, derived.name)) errors.push(`${prefix}Unknown rating field '${derived.field}'.`);
    if (!Array.isArray(derived.thresholds) || !derived.thresholds.length) errors.push(`${prefix}rating_band requires thresholds.`);
  }
  if (derived.operation === "boolean_match") {
    if (!derived.filter || !isKnownField(derived.filter.field, datasets, derivedNames, derived.name)) errors.push(`${prefix}boolean_match requires a valid filter.`);
  }
  if (derived.operation === "outlier_flag") {
    if (!isKnownField(derived.field, datasets, derivedNames, derived.name)) errors.push(`${prefix}Unknown outlier field '${derived.field}'.`);
    const def = semanticFieldDefinition(derived.field);
    if (def && def.type !== "number") errors.push(`${prefix}outlier_flag requires a numeric field.`);
    if (derived.method && derived.method !== "iqr") errors.push(`${prefix}Only IQR outlier detection is enabled in 3.9.6.`);
  }
  if (["difference", "sum_fields", "ratio_fields"].includes(derived.operation)) {
    if (!Array.isArray(derived.fields) || derived.fields.length < 2) errors.push(`${prefix}${derived.operation} requires at least two numeric fields.`);
    if ((derived.operation === "difference" || derived.operation === "ratio_fields") && (derived.fields || []).length !== 2) errors.push(`${prefix}${derived.operation} requires exactly two fields.`);
    for (const field of derived.fields || []) {
      if (!isKnownField(field, datasets, derivedNames, derived.name)) errors.push(`${prefix}Unknown arithmetic field '${field}'.`);
      const def = semanticFieldDefinition(field);
      if (def && def.type !== "number") errors.push(`${prefix}${derived.operation} field '${field}' is not numeric.`);
    }
  }
}

function validateMetric(metric, datasets, derivedNames, errors, prefix) {
  if (!ALLOWED_OPERATIONS.includes(metric.operation)) {
    errors.push(`${prefix}Metric operation '${metric.operation}' is not allowlisted.`);
    return;
  }
  const fieldOptional = ["count", "percentage", "ratio", "rate"].includes(metric.operation);
  if (!fieldOptional && !metric.field) errors.push(`${prefix}Metric '${metric.id}' requires a field.`);
  if (metric.field && !isKnownField(metric.field, datasets, derivedNames)) errors.push(`${prefix}Unknown metric field '${metric.field}'.`);

  if (["sum", "average", "median", "min", "max"].includes(metric.operation) && metric.field) {
    const def = semanticFieldDefinition(metric.field);
    if (def && def.type !== "number") errors.push(`${prefix}${metric.operation} requires a numeric field; '${metric.field}' is ${def.type}.`);
  }

  if (metric.operation === "correlation") {
    if (!metric.field || !metric.field_b) errors.push(`${prefix}correlation requires field and field_b.`);
    if (metric.field && !isKnownField(metric.field, datasets, derivedNames)) errors.push(`${prefix}Unknown correlation field '${metric.field}'.`);
    if (metric.field_b && !isKnownField(metric.field_b, datasets, derivedNames)) errors.push(`${prefix}Unknown correlation field_b '${metric.field_b}'.`);
    const a = semanticFieldDefinition(metric.field);
    const b = semanticFieldDefinition(metric.field_b);
    if (a && a.type !== "number") errors.push(`${prefix}correlation field '${metric.field}' is not numeric.`);
    if (b && b.type !== "number") errors.push(`${prefix}correlation field '${metric.field_b}' is not numeric.`);
  }

  if (["percentage", "ratio", "rate"].includes(metric.operation)) {
    for (const filter of [metric.numerator_filter, metric.denominator_filter].filter(Boolean)) {
      if (!ALLOWED_FILTER_OPERATORS.includes(filter.operator)) errors.push(`${prefix}Metric filter operator '${filter.operator}' is not allowlisted.`);
      if (!isKnownField(filter.field, datasets, derivedNames)) errors.push(`${prefix}Unknown metric-filter field '${filter.field}'.`);
    }
  }
}

function validateEntityFilter(filter, snapshot, errors, prefix) {
  if (!snapshot || !["eq", "in"].includes(filter.operator)) return;
  const values = filter.operator === "in" ? (filter.values || []) : [filter.value];
  if (!values.length) return;
  const field = filter.field;
  if (field === "account") {
    const allowed = new Set((snapshot.accounts || []).map(normalizeName).filter(Boolean));
    for (const value of values) {
      if (value !== undefined && value !== null && !allowed.has(normalizeName(value))) errors.push(`${prefix}Unknown account '${String(value)}'.`);
    }
    return;
  }
  if (!["sdr", "coe", "apm", "atl", "tl", "person"].includes(field)) return;
  const allowed = collectPeople(snapshot, field);
  for (const value of values) {
    if (value !== undefined && value !== null && !allowed.has(normalizeName(value))) errors.push(`${prefix}Unknown ${field} '${String(value)}'.`);
  }
}

function collectPeople(snapshot, field) {
  const values = [];
  for (const person of snapshot.people || []) {
    values.push(person?.sdrName, person?.name, person?.atl, person?.teamLead);
  }
  for (const meeting of snapshot.meetings || []) {
    const ownership = resolveCanonicalAccountOwnership(meeting, snapshot);
    values.push(meeting?.sdrName, meeting?.atl, meeting?.teamLead, ownership?.coe?.owner, ownership?.apm?.owner);
  }
  for (const ownership of Object.values(snapshot?.organization?.accountOwnership || {})) {
    values.push(ownership?.coe?.owner, ownership?.apm?.owner);
  }
  return new Set(values.map(normalizeName).filter(Boolean));
}

function isKnownField(field, datasets, derivedNames, currentDerived = "") {
  if (!field) return false;
  if (field !== currentDerived && derivedNames.has(field)) return true;
  const def = semanticFieldDefinition(field);
  if (!def) return false;
  return datasets.some(dataset => def.sources.includes(dataset));
}

function sameSemanticType(left, right) {
  const l = semanticFieldDefinition(left)?.type;
  const r = semanticFieldDefinition(right)?.type;
  return Boolean(l && r && l === r);
}

function formatUnresolved(item) {
  if (typeof item === "string") return item;
  return item?.message || item?.reason || JSON.stringify(item);
}

function verdict(valid, errors, warnings) {
  return {
    valid,
    errors,
    warnings,
    status: valid ? "valid" : "invalid"
  };
}
