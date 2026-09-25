// ======================================================
// CHUCK 3.9.1 - SELF-CONSISTENCY AUDITOR
// ======================================================
// Detects contradictions; never rewrites deterministic business rules.
// ======================================================

export function auditBusinessTurn(plan = {}, result = {}) {
  const anomalies = [];

  if ((plan.unresolvedConstraints || []).length && result?.kind !== "clarification") {
    anomalies.push(anomaly("UNRESOLVED_CONSTRAINT_EXECUTED", "An explicit unresolved constraint reached execution instead of clarification/refusal."));
  }

  const visibleFilters = plan?.requestContract?.filters || [];
  if ((plan.accounts || []).length && !visibleFilters.some(item => item.type === "account")) {
    anomalies.push(anomaly("INVISIBLE_ACCOUNT_FILTER", "An applied Account filter is missing from canonical interpretation diagnostics."));
  }

  if (plan?.period?.invalid && result?.kind !== "clarification") {
    anomalies.push(anomaly("INVALID_PERIOD_EXECUTED", "An invalid date/period was executed instead of clarified."));
  }

  const rows = Array.isArray(result?.rows) ? result.rows : [];
  const total = numericAggregate(result, ["total", "qbo_total", "totalQbos", "count"]);
  if (Number.isFinite(total) && rows.length && result?.metadata?.rowsAreComplete === true && total !== rows.length) {
    anomalies.push(anomaly("AGGREGATE_RECORD_MISMATCH", `Aggregate total ${total} does not equal complete returned-record count ${rows.length}.`));
  }

  return anomalies;
}

export function auditDailyQboReport(report = {}) {
  const anomalies = [];
  const reportDate = String(report.reportDate || "");
  for (const record of report.detailedRecords || []) {
    const booked = String(record?.qboAchievementDate || record?.achievementDate || record?.bookedDate || "");
    if (booked && reportDate && booked > reportDate) {
      anomalies.push(anomaly("QBO_FUTURE_RECORD_LEAK", `Response ID ${record?.responseId || record?.id || "NA"} has Booked Date ${booked} after report date ${reportDate}.`));
    }
  }
  const dailyIds = new Set((report.reportRecords || []).map(record => String(record?.responseId || record?.id || "")));
  const detailedIds = new Set((report.detailedRecords || []).map(record => String(record?.responseId || record?.id || "")));
  for (const id of dailyIds) {
    if (id && !detailedIds.has(id)) anomalies.push(anomaly("QBO_DAILY_NOT_IN_DETAIL", `Daily Response ID ${id} is missing from detailed report set.`));
  }
  for (const id of detailedIds) {
    if (id && !dailyIds.has(id)) anomalies.push(anomaly("QBO_DETAIL_NOT_DAILY", `Detailed Response ID ${id} is not part of the requested daily record set.`));
  }
  return anomalies;
}

function numericAggregate(result, keys) {
  for (const key of keys) {
    const direct = Number(result?.aggregates?.[key] ?? result?.metadata?.aggregates?.[key]);
    if (Number.isFinite(direct)) return direct;
  }
  return NaN;
}

function anomaly(code, message) {
  return { code, message, severity: "warning" };
}
