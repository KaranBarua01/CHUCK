// ======================================================
// CHUCK 3.9.6 - TYPED QUERY PLAN CONTRACT
// ======================================================

import { inferSpecialists } from "./specialists.js";

export const QUERY_PLAN_SCHEMA_VERSION = "chuck-query-plan-v1";

export const ALLOWED_OPERATIONS = Object.freeze([
  "count",
  "count_distinct",
  "sum",
  "average",
  "median",
  "min",
  "max",
  "percentage",
  "ratio",
  "rate",
  "correlation"
]);

export const ALLOWED_FILTER_OPERATORS = Object.freeze([
  "eq", "neq", "in", "not_in",
  "present", "blank",
  "gt", "gte", "lt", "lte",
  "contains", "date_between"
]);

export const ALLOWED_DERIVED_OPERATIONS = Object.freeze([
  "presence_bucket",
  "date_bucket",
  "rating_band",
  "boolean_match",
  "outlier_flag",
  "difference",
  "sum_fields",
  "ratio_fields"
]);

export const DATE_BUCKET_UNITS = Object.freeze(["day", "week", "month", "quarter", "year"]);

export function createQueryPlan(input = {}) {
  const plan = {
    schema_version: QUERY_PLAN_SCHEMA_VERSION,
    plan_id: clean(input.plan_id) || newPlanId(),
    intent: "ad_hoc_analysis",
    mode: Array.isArray(input.pipelines) && input.pipelines.length ? "composite" : "single",
    objective: clean(input.objective),
    question: clean(input.question),
    transformation_source: clean(input.transformation_source),
    parent_plan_id: clean(input.parent_plan_id),
    status_filter: input?.status_filter && typeof input.status_filter === "object" ? input.status_filter : null,
    base_result_id: clean(input.base_result_id),
    followup_patch: input?.followup_patch && typeof input.followup_patch === "object" ? input.followup_patch : null,
    output_mode: clean(input.output_mode).toLowerCase() === "records" ? "records" : "aggregate",
    datasets: normalizeDatasets(input.datasets),
    joins: Array.isArray(input.joins) ? input.joins.map(normalizeJoin) : [],
    pipelines: Array.isArray(input.pipelines)
      ? input.pipelines.slice(0, 8).map((pipeline, index) => normalizePipeline(pipeline, index))
      : [],
    scope: normalizeScope(input.scope),
    dedupe: normalizeDedupe(input.dedupe),
    select: unique(input.select || []),
    derived_fields: Array.isArray(input.derived_fields) ? input.derived_fields.map(normalizeDerived) : [],
    group_by: unique(input.group_by || []),
    metrics: Array.isArray(input.metrics) ? input.metrics.map(normalizeMetric) : [],
    sort: normalizeSort(input.sort),
    dependencies: normalizeDependencies(input.dependencies),
    limit: finitePositive(input.limit, 50),
    explanation: clean(input.explanation),
    assumptions: unique(input.assumptions || []),
    unresolved: Array.isArray(input.unresolved) ? input.unresolved : [],
    read_only: true,
    specialists: unique(input.specialists || []),
    planner: {
      source: clean(input?.planner?.source) || "deterministic-semantic",
      confidence: finiteProbability(input?.planner?.confidence, 1),
      replan_count: Number.isFinite(Number(input?.planner?.replan_count)) ? Number(input.planner.replan_count) : 0
    }
  };
  if (plan.mode === "single" && !plan.dependencies.critical_fields.length) {
    plan.dependencies = inferDependencies(plan);
  }
  if (plan.mode === "composite") {
    plan.pipelines = plan.pipelines.map(pipeline => ({
      ...pipeline,
      dependencies: pipeline.dependencies.critical_fields.length ? pipeline.dependencies : inferDependencies(pipeline)
    }));
  }
  if (!plan.specialists.length) plan.specialists = inferSpecialists(plan);
  return deepFreeze(plan);
}

export function cloneQueryPlan(plan) {
  // Return a mutable draft. Callers may apply one coherent transformation;
  // the next createQueryPlan() call normalizes and freezes the executable plan.
  return JSON.parse(JSON.stringify(plan || {}));
}

export function newPlanId() {
  const now = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `plan_${now}_${rand}`;
}

function normalizePipeline(value = {}, index = 0) {
  return {
    pipeline_id: clean(value.pipeline_id) || `pipeline_${index + 1}`,
    label: clean(value.label) || `Analysis ${index + 1}`,
    output_mode: clean(value.output_mode).toLowerCase() === "records" ? "records" : "aggregate",
    datasets: normalizeDatasets(value.datasets),
    joins: Array.isArray(value.joins) ? value.joins.map(normalizeJoin) : [],
    scope: normalizeScope(value.scope),
    dedupe: normalizeDedupe(value.dedupe),
    select: unique(value.select || []),
    derived_fields: Array.isArray(value.derived_fields) ? value.derived_fields.map(normalizeDerived) : [],
    group_by: unique(value.group_by || []),
    metrics: Array.isArray(value.metrics) ? value.metrics.map(normalizeMetric) : [],
    sort: normalizeSort(value.sort),
    dependencies: normalizeDependencies(value.dependencies),
    limit: finitePositive(value.limit, 50)
  };
}

function normalizeDatasets(value) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return unique(list.map(item => typeof item === "string" ? item : item?.id).filter(Boolean));
}

function normalizeJoin(join = {}) {
  return {
    left: clean(join.left),
    right: clean(join.right),
    left_key: clean(join.left_key),
    right_key: clean(join.right_key),
    type: ["inner", "left"].includes(clean(join.type)) ? clean(join.type) : "inner",
    cardinality: clean(join.cardinality) || "many_to_one"
  };
}

function normalizeScope(scope = {}) {
  return {
    all_available: Boolean(scope.all_available),
    period: scope?.period ? {
      kind: clean(scope.period.kind),
      start: clean(scope.period.start),
      end: clean(scope.period.end),
      label: clean(scope.period.label),
      date_field: clean(scope.period.date_field)
    } : null,
    filters: Array.isArray(scope.filters) ? scope.filters.map(filter => ({
      field: clean(filter?.field),
      operator: clean(filter?.operator),
      value: filter?.value,
      values: Array.isArray(filter?.values) ? filter.values : undefined,
      start: clean(filter?.start),
      end: clean(filter?.end)
    })) : []
  };
}

function normalizeDedupe(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.map(item => typeof item === "string"
    ? { dataset: "", key: clean(item), policy: "first" }
    : {
        dataset: clean(item?.dataset),
        key: clean(item?.key),
        policy: ["first", "last"].includes(clean(item?.policy)) ? clean(item.policy) : "first"
      });
}

function normalizeDerived(value = {}) {
  return {
    name: clean(value.name),
    type: clean(value.type) || "category",
    operation: clean(value.operation),
    fields: unique(value.fields || []),
    field: clean(value.field),
    unit: clean(value.unit),
    labels: value.labels && typeof value.labels === "object" ? value.labels : undefined,
    thresholds: Array.isArray(value.thresholds) ? value.thresholds : undefined,
    filter: value.filter && typeof value.filter === "object" ? value.filter : undefined,
    method: clean(value.method) || undefined
  };
}

function normalizeMetric(value = {}) {
  return {
    id: clean(value.id) || `${clean(value.operation)}_${clean(value.field || "rows")}`,
    label: clean(value.label),
    operation: clean(value.operation),
    field: clean(value.field),
    field_b: clean(value.field_b),
    distinct: Boolean(value.distinct),
    numerator_filter: value.numerator_filter || null,
    denominator_filter: value.denominator_filter || null,
    denominator_scope: clean(value.denominator_scope) || "group"
  };
}

function normalizeDependencies(value = {}) {
  return {
    critical_fields: unique(value?.critical_fields || []),
    noncritical_fields: unique(value?.noncritical_fields || []),
    optional_fields: unique(value?.optional_fields || [])
  };
}

function inferDependencies(pipeline = {}) {
  const critical = new Set();
  const noncritical = new Set();
  const derivedByName = new Map((pipeline.derived_fields || []).map(item => [item.name, item]));
  const addCritical = field => {
    const name = clean(field);
    if (!name) return;
    critical.add(name);
    const derived = derivedByName.get(name);
    if (derived) {
      for (const sourceField of derived.fields || []) critical.add(clean(sourceField));
      if (derived.field) critical.add(clean(derived.field));
      if (derived.filter?.field) critical.add(clean(derived.filter.field));
    }
  };
  for (const item of pipeline.dedupe || []) addCritical(item.key);
  if (pipeline.scope?.period?.date_field) addCritical(pipeline.scope.period.date_field);
  for (const filter of pipeline.scope?.filters || []) addCritical(filter.field);
  for (const field of pipeline.group_by || []) addCritical(field);
  for (const metric of pipeline.metrics || []) {
    addCritical(metric.field);
    addCritical(metric.field_b);
    addCritical(metric.numerator_filter?.field);
    addCritical(metric.denominator_filter?.field);
  }
  // Record identity is foundational whenever the selected source supports it.
  if ((pipeline.datasets || []).some(dataset => ["qfr_meetings", "qfr_qbos"].includes(dataset))) critical.add("response_id");
  for (const field of pipeline.select || []) {
    const name = clean(field);
    if (name && !critical.has(name)) noncritical.add(name);
  }
  return {
    critical_fields: [...critical].filter(Boolean),
    noncritical_fields: [...noncritical].filter(Boolean),
    optional_fields: []
  };
}

function normalizeSort(value) {
  if (!value) return null;
  return {
    field: clean(value.field),
    direction: clean(value.direction).toLowerCase() === "asc" ? "asc" : "desc"
  };
}

function unique(values) {
  return [...new Set((values || []).map(clean).filter(Boolean))];
}

function finitePositive(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function finiteProbability(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : fallback;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

function clean(value) {
  return String(value ?? "").trim();
}
