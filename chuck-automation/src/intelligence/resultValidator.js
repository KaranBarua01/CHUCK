// ======================================================
// CHUCK 3.9.6 - ANALYTICAL RESULT VALIDATOR
// ======================================================

export function validateAnalysisResult(plan, result) {
  const errors = [];
  const warnings = [];

  if (!result || result.kind !== "ad-hoc-analysis") {
    errors.push("Executor did not return an ad-hoc analytical result.");
    return verdict(errors, warnings);
  }

  const pipelines = plan.mode === "composite"
    ? (plan.pipelines || []).map((pipeline, index) => ({ plan: pipeline, result: result.pipelines?.[index] }))
    : [{ plan, result }];

  for (const item of pipelines) validatePipelineResult(item.plan, item.result, errors, warnings);
  return verdict(errors, warnings);
}

function validatePipelineResult(plan, result, errors, warnings) {
  const prefix = plan?.pipeline_id ? `[${plan.pipeline_id}] ` : "";
  if (!result) {
    errors.push(`${prefix}Missing pipeline result.`);
    return;
  }

  const rows = result.rows || [];
  const groupBy = plan.group_by || [];
  const derived = plan.derived_fields || [];

  // Partition invariant: a presence bucket used as the only grouping dimension
  // must account for every eligible row exactly once.
  const presenceFields = derived.filter(item => item.operation === "presence_bucket").map(item => item.name);
  if (plan.output_mode !== "records" && groupBy.length === 1 && presenceFields.includes(groupBy[0])) {
    const grouped = rows.reduce((sum, row) => sum + Number(row.record_count || 0), 0);
    const eligibleRows = Number(result?.metadata?.eligibleRowCount ?? result?.eligibleRowCount);
    if (grouped !== eligibleRows) {
      errors.push(`${prefix}Presence-category partition ${grouped} does not equal eligible rows ${eligibleRows}.`);
    }
  }

  // Sort invariant.
  if (plan.sort?.field && rows.length > 1) {
    const values = rows.map(row => plan.output_mode === "records" ? row?.record?.[plan.sort.field] : valueForSort(row, plan.sort.field));
    for (let i = 1; i < values.length; i += 1) {
      if (values[i - 1] === null || values[i] === null) continue;
      const ordered = plan.sort.direction === "asc"
        ? compare(values[i - 1], values[i]) <= 0
        : compare(values[i - 1], values[i]) >= 0;
      if (!ordered) {
        errors.push(`${prefix}Result is not sorted ${plan.sort.direction} by '${plan.sort.field}'.`);
        break;
      }
    }
  }

  // All-available must stay all-available.
  if (plan.scope?.all_available && plan.scope?.period) {
    errors.push(`${prefix}Plan claims all_available while also applying a period filter.`);
  }

  // Date basis must be explicit whenever a period is used.
  if (plan.scope?.period && !plan.scope.period.date_field) {
    errors.push(`${prefix}Period result has no date basis.`);
  }

  // Percentages should never exceed physical bounds.
  for (const row of rows) {
    for (const metric of plan.metrics || []) {
      if (!["percentage", "rate"].includes(metric.operation)) continue;
      const value = row.metrics?.[metric.id];
      if (value !== null && (value < 0 || value > 100)) errors.push(`${prefix}Metric '${metric.id}' is outside 0-100%.`);
    }
  }

  const eligibleRows = Number(result?.metadata?.eligibleRowCount ?? result?.eligibleRowCount);
  if (!Number.isFinite(eligibleRows)) errors.push(`${prefix}Eligible-row count is unavailable.`);
  if (Number.isFinite(eligibleRows) && eligibleRows === 0) warnings.push(`${prefix}No eligible rows matched the validated plan.`);
}

function valueForSort(row, field) {
  if (Object.prototype.hasOwnProperty.call(row.metrics || {}, field)) return row.metrics[field];
  if (Object.prototype.hasOwnProperty.call(row.group || {}, field)) return row.group[field];
  return null;
}

function compare(a, b) {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

function verdict(errors, warnings) {
  return {
    valid: errors.length === 0,
    status: errors.length ? "invalid" : "valid",
    errors,
    warnings
  };
}
