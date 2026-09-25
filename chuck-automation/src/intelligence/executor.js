// ======================================================
// CHUCK 3.9.6 - GENERIC DETERMINISTIC ANALYTICAL EXECUTOR
// ======================================================

import { buildSemanticDataset } from "./semanticLayer.js";

export function executeQueryPlan(snapshot, plan, options = {}) {
  const startedAt = Date.now();
  const maxDataRows = clamp(Number(options.maxDataRows || 10000), 100, 50000);

  if (plan.mode === "composite") {
    const pipelineResults = (plan.pipelines || []).map(pipeline => executePipeline(snapshot, pipeline, maxDataRows));
    const recordIds = unique(pipelineResults.flatMap(result => result.recordIds || []));
    return {
      kind: "ad-hoc-analysis",
      mode: "composite",
      title: plan.objective || "Ad-hoc analysis",
      plan_id: plan.plan_id,
      pipelines: pipelineResults,
      rows: [],
      recordIds,
      facts: pipelineResults.map(result => `${result.label}: ${result.eligibleRowCount} eligible rows · ${result.rows.length} result groups`),
      calculations: pipelineResults.flatMap(result => result.calculations || []),
      patterns: [],
      inferences: [],
      recommendations: [],
      warnings: unique(pipelineResults.flatMap(result => result.warnings || [])),
      summary: `${pipelineResults.length} analytical pipelines executed deterministically.`,
      memorySummary: `${pipelineResults.length} analytical pipelines executed.`,
      metadata: {
        execution_id: executionId(plan.plan_id),
        execution_ms: Date.now() - startedAt,
        sources: unique(pipelineResults.flatMap(result => result.sources)),
        sourceRowCount: pipelineResults.reduce((sum, result) => sum + result.sourceRowCount, 0),
        eligibleRowCount: pipelineResults.reduce((sum, result) => sum + result.eligibleRowCount, 0),
        dedupeCount: pipelineResults.reduce((sum, result) => sum + result.dedupeCount, 0),
        queryPlan: plan
      }
    };
  }

  const result = executePipeline(snapshot, plan, maxDataRows);
  return {
    kind: "ad-hoc-analysis",
    mode: "single",
    title: plan.objective || "Ad-hoc analysis",
    plan_id: plan.plan_id,
    rows: result.rows,
    supportingRows: result.supportingRows,
    recordIds: result.recordIds,
    facts: result.facts,
    calculations: result.calculations,
    patterns: [],
    inferences: [],
    recommendations: [],
    warnings: result.warnings || [],
    summary: result.summary,
    memorySummary: result.summary,
    basis: {
      datasets: result.sources,
      period: result.period,
      filters: result.filters,
      dedupe: result.dedupe,
      groupBy: plan.group_by || [],
      metrics: (plan.metrics || []).map(metric => metric.id)
    },
    metadata: {
      execution_id: executionId(plan.plan_id),
      execution_ms: Date.now() - startedAt,
      sources: result.sources,
      sourceRowCount: result.sourceRowCount,
      eligibleRowCount: result.eligibleRowCount,
      dedupeCount: result.dedupeCount,
      metricDefinitions: plan.metrics || [],
      groupBy: plan.group_by || [],
      queryPlan: plan,
      aggregateRows: result.rows
    }
  };
}

export function executePipeline(snapshot, pipeline, maxDataRows = 10000) {
  const sourceSets = new Map();
  let sourceRowCount = 0;
  for (const dataset of pipeline.datasets || []) {
    const rows = buildSemanticDataset(snapshot, dataset);
    sourceRowCount += rows.length;
    if (rows.length > maxDataRows) {
      throw new Error(`Analytical source '${dataset}' has ${rows.length} rows, exceeding configured MAX_DATA_ROWS=${maxDataRows}.`);
    }
    sourceSets.set(dataset, applyDedupe(rows, pipeline.dedupe || [], dataset));
  }

  const dedupedTotal = [...sourceSets.values()].reduce((sum, rows) => sum + rows.length, 0);
  const dedupeCount = Math.max(0, sourceRowCount - dedupedTotal);

  let rows;
  if ((pipeline.datasets || []).length === 1) {
    rows = [...(sourceSets.get(pipeline.datasets[0]) || [])];
  } else {
    rows = joinSources(sourceSets, pipeline.datasets, pipeline.joins || [], maxDataRows);
  }

  rows = applyPeriod(rows, pipeline.scope?.period);
  // 3.9.8.5 latest-outcome safety: future rows that already carry a final
  // Verdict remain visible as data-quality anomalies, but are excluded from a
  // normal historical "latest" result by the lte execution-time predicate.
  const futureCutoff = (pipeline.scope?.filters || []).find(filter => filter.field === "meeting_datetime_epoch" && filter.operator === "lte");
  const outcomeFilter = (pipeline.scope?.filters || []).find(filter => filter.field === "meeting_outcome" && filter.operator === "eq");
  const futureOutcomeIds = futureCutoff && outcomeFilter
    ? rows.filter(row => compare(row?.meeting_outcome, outcomeFilter.value) === 0 && numericOrNull(row?.meeting_datetime_epoch) !== null && numeric(row.meeting_datetime_epoch) > numeric(futureCutoff.value)).map(row => row.response_id).filter(Boolean)
    : [];
  const pipelineWarnings = futureOutcomeIds.length
    ? [`FUTURE_OUTCOME_DATE_ANOMALY: ${futureOutcomeIds.length} source row(s) with a future effective Actual datetime were excluded from latest historical outcome selection.`]
    : [];
  // Derived fields are materialized before generic filters so follow-up plans
  // may safely filter a prior derived category/date bucket.
  rows = applyDerivedFieldsToRows(rows, pipeline.derived_fields || []);
  rows = rows.filter(row => (pipeline.scope?.filters || []).every(filter => evaluateFilter(row, filter)));

  const eligibleRowCount = rows.length;
  const recordIds = unique(rows.map(row => row.response_id).filter(Boolean));

  if (pipeline.output_mode === "records") {
    const sortedRecords = sortDetailRows(rows, pipeline.sort);
    const limitedRecords = sortedRecords.slice(0, clamp(Number(pipeline.limit || 50), 1, 250));
    const selectFields = (pipeline.select || []).length ? pipeline.select : ["response_id"];
    const detailRows = limitedRecords.map(row => ({
      response_id: row.response_id || "",
      record: Object.fromEntries(selectFields.map(field => [field, row?.[field] ?? null])),
      record_count: 1,
      response_ids: row.response_id ? [row.response_id] : []
    }));
    const calculations = [
      `Source rows: ${sourceRowCount}`,
      `Rows after dedupe/join/filter: ${eligibleRowCount}`,
      `Distinct Response IDs: ${recordIds.length}`
    ];
    if (pipeline.scope?.period) calculations.push(`Date filter: ${pipeline.scope.period.date_field} ${pipeline.scope.period.start} to ${pipeline.scope.period.end}`);
    return {
      pipeline_id: pipeline.pipeline_id || "single",
      label: pipeline.label || "Analysis",
      output_mode: "records",
      rows: detailRows,
      supportingRows: rows.slice(0, 200),
      recordIds,
      sourceRowCount,
      eligibleRowCount,
      dedupeCount,
      sources: [...(pipeline.datasets || [])],
      period: pipeline.scope?.period || null,
      filters: pipeline.scope?.filters || [],
      dedupe: pipeline.dedupe || [],
      calculations,
      facts: [
        `${eligibleRowCount} eligible rows after deterministic scope/filtering.`,
        `${recordIds.length} unique Response IDs in the eligible set.`
      ],
      summary: `${eligibleRowCount} eligible records matched the validated plan.`,
      warnings: pipelineWarnings
    };
  }

  const groups = groupRows(rows, pipeline.group_by || []);
  const aggregateRows = [...groups.entries()].map(([groupKey, groupRowsValue]) => {
    const groupValues = decodeGroupKey(groupKey, pipeline.group_by || []);
    const metricValues = Object.fromEntries(
      (pipeline.metrics || []).map(metric => [metric.id, calculateMetric(metric, groupRowsValue, rows)])
    );
    return {
      group: groupValues,
      group_label: groupLabel(groupValues, pipeline.group_by || []),
      metrics: metricValues,
      record_count: groupRowsValue.length,
      response_ids: unique(groupRowsValue.map(row => row.response_id).filter(Boolean))
    };
  });

  const sorted = sortAggregateRows(aggregateRows, pipeline.sort);
  const limited = sorted.slice(0, clamp(Number(pipeline.limit || 50), 1, 250));

  const calculations = [
    `Source rows: ${sourceRowCount}`,
    `Rows after dedupe/join/filter: ${eligibleRowCount}`,
    `Distinct Response IDs: ${recordIds.length}`
  ];

  if (pipeline.scope?.period) {
    calculations.push(`Date filter: ${pipeline.scope.period.date_field} ${pipeline.scope.period.start} to ${pipeline.scope.period.end}`);
  }

  return {
    pipeline_id: pipeline.pipeline_id || "single",
    label: pipeline.label || "Analysis",
    rows: limited,
    supportingRows: rows.slice(0, 200),
    recordIds,
    sourceRowCount,
    eligibleRowCount,
    dedupeCount,
    sources: [...(pipeline.datasets || [])],
    period: pipeline.scope?.period || null,
    filters: pipeline.scope?.filters || [],
    dedupe: pipeline.dedupe || [],
    calculations,
    facts: [
      `${eligibleRowCount} eligible rows after deterministic scope/filtering.`,
      `${recordIds.length} unique Response IDs in the eligible set.`
    ],
    summary: `${eligibleRowCount} eligible rows produced ${aggregateRows.length} group${aggregateRows.length === 1 ? "" : "s"}.`,
    warnings: pipelineWarnings
  };
}

export function evaluateFilter(row, filter = {}) {
  const actual = row?.[filter.field];
  const op = filter.operator;
  if (op === "present") return isPresent(actual);
  if (op === "blank") return !isPresent(actual);
  if (op === "eq") return compare(actual, filter.value) === 0;
  if (op === "neq") return compare(actual, filter.value) !== 0;
  if (op === "in") return (filter.values || []).some(value => compare(actual, value) === 0);
  if (op === "not_in") return !(filter.values || []).some(value => compare(actual, value) === 0);
  if (op === "contains") return String(actual ?? "").toLowerCase().includes(String(filter.value ?? "").toLowerCase());
  if (op === "gt") return numeric(actual) > numeric(filter.value);
  if (op === "gte") return numeric(actual) >= numeric(filter.value);
  if (op === "lt") return numeric(actual) < numeric(filter.value);
  if (op === "lte") return numeric(actual) <= numeric(filter.value);
  if (op === "date_between") {
    const value = String(actual || "");
    return Boolean(value && value >= String(filter.start || "") && value <= String(filter.end || ""));
  }
  return false;
}

function joinSources(sourceSets, datasets, joins, maxDataRows) {
  let rows = [...(sourceSets.get(datasets[0]) || [])];
  const incorporated = new Set([datasets[0]]);

  for (const join of joins) {
    let leftIsCurrent = incorporated.has(join.left);
    let rightDataset = join.right;
    let leftKey = join.left_key;
    let rightKey = join.right_key;

    if (!leftIsCurrent && incorporated.has(join.right)) {
      leftIsCurrent = true;
      rightDataset = join.left;
      leftKey = join.right_key;
      rightKey = join.left_key;
    }
    if (!leftIsCurrent) throw new Error(`Join graph is disconnected at ${join.left} -> ${join.right}.`);

    const rightRows = sourceSets.get(rightDataset) || [];
    const index = new Map();
    for (const right of rightRows) {
      const key = joinKey(right?.[rightKey]);
      if (!key) continue;
      const list = index.get(key) || [];
      list.push(right);
      index.set(key, list);
    }

    const next = [];
    for (const left of rows) {
      const matches = index.get(joinKey(left?.[leftKey])) || [];
      if (!matches.length) {
        if (join.type === "left") next.push(left);
        continue;
      }
      if (join.cardinality !== "many_to_many" && matches.length > 1) {
        // Deterministic first-record selection avoids count multiplication;
        // the validator blocks many-to-many joins entirely.
        next.push(mergeRows(left, matches[0], rightDataset));
      } else {
        for (const right of matches) next.push(mergeRows(left, right, rightDataset));
      }
      if (next.length > maxDataRows) throw new Error("Join result exceeded MAX_DATA_ROWS safety limit.");
    }
    rows = next;
    incorporated.add(rightDataset);
  }
  return rows;
}

function mergeRows(left, right, rightDataset) {
  const merged = { ...left };
  for (const [key, value] of Object.entries(right || {})) {
    if (key.startsWith("__")) continue;
    if (!isPresent(merged[key]) && isPresent(value)) merged[key] = value;
    else if (isPresent(value) && compare(merged[key], value) !== 0) merged[`${rightDataset}__${key}`] = value;
  }
  return merged;
}

function applyDedupe(rows, rules, dataset) {
  const rule = (rules || []).find(item => !item.dataset || item.dataset === dataset);
  if (!rule?.key) return [...rows];
  const map = new Map();
  for (const row of rows) {
    const key = joinKey(row?.[rule.key]);
    if (!key) {
      map.set(`__blank_${map.size}`, row);
      continue;
    }
    if (rule.policy === "last" || !map.has(key)) map.set(key, row);
  }
  return [...map.values()];
}

function applyPeriod(rows, period) {
  if (!period) return rows;
  return rows.filter(row => {
    const value = String(row?.[period.date_field] || "");
    return Boolean(value && value >= period.start && value <= period.end);
  });
}

function applyDerivedFieldsToRows(rows, derivedFields) {
  let output = rows.map(row => ({ ...row }));
  const outlierSpecs = (derivedFields || []).filter(item => item.operation === "outlier_flag");
  const regularSpecs = (derivedFields || []).filter(item => item.operation !== "outlier_flag");
  output = output.map(row => applyDerivedFields(row, regularSpecs));
  for (const spec of outlierSpecs) {
    const values = output.map(row => numericOrNull(row?.[spec.field])).filter(value => value !== null).sort((a, b) => a - b);
    if (values.length < 4) {
      output = output.map(row => ({ ...row, [spec.name]: "insufficient_sample" }));
      continue;
    }
    const q1 = percentile(values, 0.25);
    const q3 = percentile(values, 0.75);
    const iqr = q3 - q1;
    const low = q1 - 1.5 * iqr;
    const high = q3 + 1.5 * iqr;
    output = output.map(row => {
      const value = numericOrNull(row?.[spec.field]);
      return { ...row, [spec.name]: value !== null && (value < low || value > high) ? "outlier" : "normal" };
    });
  }
  return output;
}

function applyDerivedFields(row, derivedFields) {
  const output = { ...row };
  for (const derived of derivedFields || []) {
    if (derived.operation === "presence_bucket") {
      const states = (derived.fields || []).map(field => isPresent(output[field]));
      const presentCount = states.filter(Boolean).length;
      const labels = derived.labels || {};
      if (states.length === 2) {
        output[derived.name] = presentCount === 2
          ? labels.both || "both"
          : presentCount === 0
            ? labels.neither || "neither"
            : states[0]
              ? labels.first_only || `${derived.fields[0]}_only`
              : labels.second_only || `${derived.fields[1]}_only`;
      } else {
        output[derived.name] = presentCount === states.length ? labels.all || "all_present" : presentCount === 0 ? labels.none || "none_present" : labels.partial || "partially_present";
      }
    } else if (derived.operation === "date_bucket") {
      output[derived.name] = bucketDate(output[derived.field], derived.unit);
    } else if (derived.operation === "rating_band") {
      output[derived.name] = ratingBand(output[derived.field], derived.thresholds || []);
    } else if (derived.operation === "boolean_match") {
      output[derived.name] = evaluateFilter(output, derived.filter) ? "yes" : "no";
    } else if (derived.operation === "difference") {
      const [left, right] = (derived.fields || []).map(field => numericOrNull(output[field]));
      output[derived.name] = left === null || right === null ? null : round(left - right);
    } else if (derived.operation === "sum_fields") {
      const values = (derived.fields || []).map(field => numericOrNull(output[field]));
      output[derived.name] = values.some(value => value === null) ? null : round(values.reduce((sum, value) => sum + value, 0));
    } else if (derived.operation === "ratio_fields") {
      const [left, right] = (derived.fields || []).map(field => numericOrNull(output[field]));
      output[derived.name] = left === null || right === null || right === 0 ? null : round(left / right);
    }
  }
  return output;
}

function groupRows(rows, groupBy) {
  if (!groupBy?.length) return new Map([[JSON.stringify([]), rows]]);
  const map = new Map();
  for (const row of rows) {
    const values = groupBy.map(field => normalizeGroupValue(row?.[field]));
    const key = JSON.stringify(values);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }
  return map;
}

function calculateMetric(metric, groupRows, allRows) {
  const operation = metric.operation;
  if (operation === "count") return groupRows.length;
  if (operation === "count_distinct") return unique(groupRows.map(row => row?.[metric.field]).filter(isPresent)).length;

  const values = groupRows.map(row => numericOrNull(row?.[metric.field])).filter(value => value !== null);
  if (operation === "sum") return round(values.reduce((sum, value) => sum + value, 0));
  if (operation === "average") return values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
  if (operation === "median") return values.length ? round(median(values)) : null;
  if (operation === "min") return values.length ? Math.min(...values) : null;
  if (operation === "max") return values.length ? Math.max(...values) : null;

  if (operation === "correlation") {
    const pairs = groupRows
      .map(row => [numericOrNull(row?.[metric.field]), numericOrNull(row?.[metric.field_b])])
      .filter(([a, b]) => a !== null && b !== null);
    return pairs.length >= 2 ? round(pearson(pairs)) : null;
  }

  if (["percentage", "ratio", "rate"].includes(operation)) {
    const denominatorRows = metric.denominator_scope === "all" ? allRows : groupRows;
    const numeratorBase = metric.denominator_scope === "all" ? groupRows : groupRows;
    const numerator = metric.numerator_filter
      ? numeratorBase.filter(row => evaluateFilter(row, metric.numerator_filter)).length
      : numeratorBase.length;
    const denominator = metric.denominator_filter
      ? denominatorRows.filter(row => evaluateFilter(row, metric.denominator_filter)).length
      : denominatorRows.length;
    if (!denominator) return null;
    const ratio = numerator / denominator;
    return operation === "ratio" ? round(ratio) : round(ratio * 100);
  }
  return null;
}

function sortDetailRows(rows, sort) {
  if (!sort?.field) return rows;
  const direction = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = a?.[sort.field];
    const bv = b?.[sort.field];
    const an = numericOrNull(av);
    const bn = numericOrNull(bv);
    let primary = 0;
    if (an !== null && bn !== null) primary = direction * (an - bn);
    else primary = direction * String(av ?? "").localeCompare(String(bv ?? ""));
    if (primary !== 0) return primary;
    // Stable deterministic tie-breaker for record-mode queries such as latest
    // outcome. Response ID is canonical record identity.
    return direction * String(a?.response_id ?? "").localeCompare(String(b?.response_id ?? ""), undefined, { numeric: true });
  });
}

function sortAggregateRows(rows, sort) {
  if (!sort?.field) return rows;
  const direction = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = sortValue(a, sort.field);
    const bv = sortValue(b, sort.field);
    if (typeof av === "number" && typeof bv === "number") return direction * (av - bv);
    return direction * String(av ?? "").localeCompare(String(bv ?? ""));
  });
}

function sortValue(row, field) {
  if (Object.prototype.hasOwnProperty.call(row.metrics || {}, field)) return row.metrics[field];
  return row.group?.[field];
}

function decodeGroupKey(key, fields) {
  const values = JSON.parse(key);
  return Object.fromEntries(fields.map((field, index) => [field, values[index]]));
}

function groupLabel(group, fields) {
  if (!fields.length) return "Overall";
  return fields.map(field => `${field}=${group[field]}`).join(" | ");
}

function bucketDate(value, unit) {
  const text = String(value || "");
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "NA";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (unit === "day") return text;
  if (unit === "month") return `${match[1]}-${match[2]}`;
  if (unit === "quarter") return `${year}-Q${Math.floor((month - 1) / 3) + 1}`;
  if (unit === "year") return String(year);
  if (unit === "week") {
    const date = new Date(Date.UTC(year, month - 1, day));
    const sunday = new Date(date);
    sunday.setUTCDate(date.getUTCDate() - date.getUTCDay());
    return sunday.toISOString().slice(0, 10);
  }
  return text;
}

function ratingBand(value, thresholds) {
  const number = numericOrNull(value);
  if (number === null) return "unrated";
  const sorted = [...thresholds].sort((a, b) => Number(a.min ?? -Infinity) - Number(b.min ?? -Infinity));
  for (const item of sorted) {
    const min = item.min === undefined ? -Infinity : Number(item.min);
    const max = item.max === undefined ? Infinity : Number(item.max);
    if (number >= min && number <= max) return String(item.label || `${min}-${max}`);
  }
  return "other";
}

function normalizeGroupValue(value) {
  if (!isPresent(value)) return "NA";
  if (Array.isArray(value)) return value.join(" | ");
  return value;
}

function isPresent(value) {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "number") return Number.isFinite(value);
  const text = String(value).trim();
  return Boolean(text && !/^(?:na|n\/a|null|undefined)$/i.test(text));
}

function compare(left, right) {
  const ln = numericOrNull(left);
  const rn = numericOrNull(right);
  if (ln !== null && rn !== null) return ln === rn ? 0 : ln < rn ? -1 : 1;
  return String(left ?? "").trim().toLowerCase().localeCompare(String(right ?? "").trim().toLowerCase());
}

function numeric(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : Number.NaN;
}

function numericOrNull(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function joinKey(value) {
  return String(value ?? "").trim().toLowerCase();
}

function unique(values) {
  return [...new Set(values)];
}

function round(value) {
  return Math.round(Number(value) * 100) / 100;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
}

function pearson(pairs) {
  const n = pairs.length;
  const meanA = pairs.reduce((sum, item) => sum + item[0], 0) / n;
  const meanB = pairs.reduce((sum, item) => sum + item[1], 0) / n;
  let numerator = 0;
  let sumA = 0;
  let sumB = 0;
  for (const [a, b] of pairs) {
    const da = a - meanA;
    const db = b - meanB;
    numerator += da * db;
    sumA += da * da;
    sumB += db * db;
  }
  const denominator = Math.sqrt(sumA * sumB);
  return denominator ? numerator / denominator : 0;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  const weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function executionId(planId) {
  return `exec_${String(planId || "plan")}_${Date.now().toString(36)}`;
}
