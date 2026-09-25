// ======================================================
// CHUCK 3.3.0-alpha.2.5 - UNIVERSAL QFR ANALYSIS ENGINE
// ======================================================
// One deterministic engine for time x person x account x owner x metric.
// Every metric keeps its frozen business date basis.
// ======================================================

import {
  addDays,
  formatMinutes,
  minutesInZone,
  parseDateKey,
  todayKeyInZone
} from "../time/dateTime.js";

import {
  normalizeName
} from "../../brains/truth/mapping.js";

import {
  canonicalApmForRecord,
  canonicalCoeForRecord,
  resolveCanonicalAccountOwnership,
  UNMAPPED_COE,
  UNMAPPED_APM
} from "../identity/ownership.js";

import {
  canonicalOutcomeOf,
  canonicalOutcomeLabel,
  normalizeVerdict
} from "../../brains/truth/canonicalRecord.js";

import {
  daysInclusive,
  previousComparablePeriod
} from "./query.js";

import {
  matchesEntities,
  safeMean,
  withinPeriod
} from "./helpers.js";

import {
  GROUP_LABELS,
  UNIVERSAL_METRICS
} from "./universalQuery.js";

export function runUniversalAnalysis(snapshot, plan) {
  const spec = plan.analysis || {};
  const metrics = spec.metrics?.length ? spec.metrics : ["qbo_total"];
  const groupBy = spec.groupBy || "";
  const comparisonPeriod = spec.compare
    ? plan.comparisonPeriod || previousComparablePeriod(plan.period, plan.displayTimeZone)
    : null;

  const current = buildMetricSources(snapshot, plan, plan.period);
  const previous = comparisonPeriod
    ? buildMetricSources(snapshot, plan, comparisonPeriod)
    : null;

  const groups = buildGroups(snapshot, plan, current, previous, groupBy, spec, plan.displayTimeZone);
  let rows = groups.map(group => {
    const metricValues = Object.fromEntries(
      metrics.map(metric => [metric, calculateMetric(metric, current, groupBy, group, snapshot, plan.period, plan.displayTimeZone)])
    );
    const previousMetrics = previous
      ? Object.fromEntries(
          metrics.map(metric => [metric, calculateMetric(metric, previous, groupBy, group, snapshot, comparisonPeriod, plan.displayTimeZone)])
        )
      : null;

    const deltas = previousMetrics
      ? Object.fromEntries(metrics.map(metric => {
          const now = metricValues[metric]?.value;
          const before = previousMetrics[metric]?.value;
          return [metric, Number.isFinite(now) && Number.isFinite(before) ? now - before : null];
        }))
      : null;

    const recordIds = unique([
      ...Object.values(metricValues).flatMap(item => item?.recordIds || []),
      ...(previousMetrics ? Object.values(previousMetrics).flatMap(item => item?.recordIds || []) : [])
    ]);

    return {
      group,
      metrics: metricValues,
      previousMetrics,
      deltas,
      recordIds
    };
  });

  rows = applyMinimumSample(rows, spec);
  rows = applyThreshold(rows, spec.threshold);
  rows = sortRows(rows, spec);
  const totalMatchedGroups = rows.length;
  const metricTotals = buildAdditiveMetricTotals(rows, metrics);
  const reconciliation = metrics.includes("qbo_total") && groupBy && !spec.threshold && !spec.minimumSampleSize
    ? {
        metric: "qbo_total",
        basePopulationTotal: current.qbos.length,
        groupedTotal: Number(metricTotals.qbo_total || 0),
        ok: Number(metricTotals.qbo_total || 0) === current.qbos.length
      }
    : null;
  if (spec.limitExplicit) rows = rows.slice(0, spec.limit || 10);

  const sortMetric = spec.sortMetric || metrics[0];
  const facts = [
    `Period: ${plan.period.startDate} to ${plan.period.endDate} (${plan.period.label})`,
    `Group by: ${groupBy ? GROUP_LABELS[groupBy] || groupBy : "Overall"}`,
    `Metrics: ${metrics.map(metric => UNIVERSAL_METRICS[metric] || metric).join(", ")}`,
    `Groups matching filters: ${totalMatchedGroups}`
  ];

  if (spec.threshold) {
    facts.push(`Metric filter: ${UNIVERSAL_METRICS[spec.threshold.metric] || spec.threshold.metric} ${spec.threshold.operator} ${spec.threshold.value}`);
  }
  if (spec.minimumSampleSize) facts.push(`Minimum rating sample: n=${spec.minimumSampleSize}`);
  if (comparisonPeriod) facts.push(`Comparison period: ${comparisonPeriod.startDate} to ${comparisonPeriod.endDate} (${comparisonPeriod.label})`);
  if (plan.actorScope?.label) facts.push(`Actor-relative scope: ${plan.actorScope.label}`);
  if (ownerFilterLabel(spec.ownerFilters)) facts.push(`Owner filter: ${ownerFilterLabel(spec.ownerFilters)}`);

  const calculations = [
    "QBO metrics use Booked Date (Meeting + NDA + RFQ; Meeting requires Approved=Yes).",
    "Rating metrics use Booked Date and Approved=Yes Meeting QBOs; blank ratings are excluded and n is shown.",
    "Meeting/outcome/signal metrics use Actual Date; recorded Show Rate = Show / (Show + No Show), with outcome coverage shown against eligible past meetings."
  ];

  const patterns = buildPatterns(rows, sortMetric, spec);
  const recordIds = unique(rows.flatMap(row => row.recordIds));
  if (spec.ownerFilters?.coe?.some(value => normalizeName(value) === normalizeName(UNMAPPED_COE))) {
    facts.push(`Unmapped COE Response IDs: ${recordIds.length ? recordIds.join(", ") : "None"}`);
  }

  return {
    kind: "universal-analysis",
    title: buildTitle(plan, groupBy, metrics),
    basis: {
      period: plan.period,
      comparisonPeriod,
      metricDateRules: {
        qbo: "Booked Date",
        ratings: "Booked Date / Approved=Yes Meeting QBOs",
        meetings: "Actual Date",
        signals: "Actual Date / Call Summary"
      },
      actor: plan.actorContext || null,
      actorScope: plan.actorScope || null
    },
    facts,
    calculations,
    patterns,
    inferences: [],
    recommendations: [],
    rows,
    recordIds,
    summary: summarizeRows(rows, metrics, groupBy, spec),
    memorySummary: `${plan.period.label}; groupBy=${groupBy || "overall"}; metrics=${metrics.join(",")}; groups=${totalMatchedGroups}`,
    metadata: {
      universal: true,
      groupBy,
      metrics,
      sortMetric,
      totalMatchedGroups,
      metricTotals,
      reconciliation,
      actorContext: plan.actorContext || null,
      actorScope: plan.actorScope || null,
      analysis: spec
    }
  };
}

function buildAdditiveMetricTotals(rows, metrics) {
  const totals = {};
  // Only additive metrics belong here. Rates/averages must never be summed.
  if (metrics.includes("qbo_total")) {
    totals.qbo_total = rows.reduce((sum, row) => {
      const raw = row?.metrics?.qbo_total?.value ?? row?.metrics?.qbo_total;
      const value = Number(raw);
      return sum + (Number.isFinite(value) ? value : 0);
    }, 0);
  }
  return totals;
}

function buildMetricSources(snapshot, plan, period) {
  const qbos = (snapshot.qbos || []).filter(record =>
    record.qboEligible &&
    recordMatchesScope(record, snapshot, plan) &&
    withinPeriod(record.qboAchievementDate || record.bookedDate, period)
  );

  const meetingsAligned = (snapshot.meetings || []).filter(record =>
    recordMatchesScope(record, snapshot, plan) &&
    withinPeriod(record.actualDate || record.executionDate, period)
  );

  const meetingsBooked = (snapshot.meetings || []).filter(record =>
    recordMatchesScope(record, snapshot, plan) &&
    withinPeriod(record.bookedDate || record.achievementDate, period)
  );

  const ratingMeetings = meetingsBooked.filter(record => record.qboEligible);

  return { qbos, meetingsAligned, meetingsBooked, ratingMeetings };
}

function recordMatchesScope(record, snapshot, plan) {
  if (!matchesEntities(record, plan)) return false;

  const filters = plan.analysis?.ownerFilters || {};
  const coe = canonicalCoeForRecord(record, snapshot);
  const apm = canonicalApmForRecord(record, snapshot);

  if (filters.coe?.length && !filters.coe.some(name => normalizeName(name) === normalizeName(coe))) return false;
  if (filters.apm?.length && !filters.apm.some(name => normalizeName(name) === normalizeName(apm))) return false;
  if (filters.tl?.length && !filters.tl.some(name => normalizeName(name) === normalizeName(record.teamLead))) return false;
  if (filters.atl?.length && !filters.atl.some(name => normalizeName(name) === normalizeName(record.atl))) return false;

  return true;
}

function buildGroups(snapshot, plan, current, previous, groupBy, spec, timeZone) {
  if (!groupBy) return ["Overall"];

  const names = new Set();
  const collect = (records, dateField) => {
    for (const record of records) {
      const value = groupValue(record, groupBy, dateField(record), snapshot, timeZone);
      if (value) names.add(value);
    }
  };

  collect(current.qbos, row => row.qboAchievementDate || row.bookedDate);
  collect(current.meetingsAligned, row => row.actualDate || row.executionDate);
  collect(current.meetingsBooked, row => row.bookedDate || row.achievementDate);
  collect(current.ratingMeetings, row => row.bookedDate || row.achievementDate);
  if (previous) {
    collect(previous.qbos, row => row.qboAchievementDate || row.bookedDate);
    collect(previous.meetingsAligned, row => row.actualDate || row.executionDate);
    collect(previous.meetingsBooked, row => row.bookedDate || row.achievementDate);
    collect(previous.ratingMeetings, row => row.bookedDate || row.achievementDate);
  }

  if (spec.includeZero) {
    for (const value of zeroUniverse(snapshot, plan, groupBy, spec)) names.add(value);
  }

  return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b));
}

function zeroUniverse(snapshot, plan, groupBy, spec) {
  if (groupBy === "account") {
    if (plan.accounts?.length) return plan.accounts;
    if (spec.ownerFilters?.coe?.length || spec.ownerFilters?.apm?.length) {
      return (snapshot.accounts || []).filter(account => {
        const ownership = resolveCanonicalAccountOwnership({ account }, snapshot);
        const coe = ownership.coe?.owner || UNMAPPED_COE;
        const apm = ownership.apm?.owner || UNMAPPED_APM;
        const coeOk = !spec.ownerFilters.coe?.length || spec.ownerFilters.coe.some(name => normalizeName(name) === normalizeName(coe));
        const apmOk = !spec.ownerFilters.apm?.length || spec.ownerFilters.apm.some(name => normalizeName(name) === normalizeName(apm));
        return coeOk && apmOk;
      });
    }
    return snapshot.accounts || [];
  }
  if (groupBy === "sdr") {
    if (plan.people?.length) return plan.people;
    return (snapshot.people || []).map(item => item.sdrName).filter(Boolean);
  }
  if (groupBy === "coe_owner") {
    const values = [...(snapshot.organization?.roleMembers?.COE || [])];
    if ((snapshot.qbos || []).some(record => canonicalCoeForRecord(record, snapshot) === UNMAPPED_COE)) values.push(UNMAPPED_COE);
    return unique(values);
  }
  if (groupBy === "apm_owner") {
    const values = [...(snapshot.organization?.roleMembers?.APM || [])];
    if ((snapshot.qbos || []).some(record => canonicalApmForRecord(record, snapshot) === UNMAPPED_APM)) values.push(UNMAPPED_APM);
    return unique(values);
  }
  if (groupBy === "team_lead") return snapshot.organization?.roleMembers?.TL || [];
  if (groupBy === "atl") return snapshot.organization?.roleMembers?.ATL || [];
  return [];
}

function calculateMetric(metric, sources, groupBy, group, snapshot, period, timeZone) {
  if (metric === "qbo_total" || metric === "meeting_qbo" || metric === "nda" || metric === "rfq" || metric === "qbo_pace") {
    let records = recordsForGroup(sources.qbos, groupBy, group, row => row.qboAchievementDate || row.bookedDate, snapshot, timeZone);
    if (metric === "meeting_qbo") records = records.filter(row => row.qboType === "Meeting");
    if (metric === "nda") records = records.filter(row => row.qboType === "NDA");
    if (metric === "rfq") records = records.filter(row => row.qboType === "RFQ");
    if (metric === "qbo_pace") {
      const days = effectiveDays(period, timeZone);
      return metricResult(days ? records.length / days : 0, records, records.length, "per-day");
    }
    return metricResult(records.length, records, records.length, "count");
  }

  if (metric === "meetings_aligned" || metric === "show_count" || metric === "no_show_count" || metric === "show_rate" || metric === "rescheduled_count" || metric === "cancelled_count" || metric === "accepted_count" || metric === "high_signal_count" || metric === "medium_signal_count") {
    let records = recordsForGroup(sources.meetingsAligned, groupBy, group, row => row.actualDate || row.executionDate, snapshot, timeZone);
    if (metric === "show_count") records = records.filter(row => canonicalOutcomeOf(row) === "SHOW");
    if (metric === "no_show_count") records = records.filter(row => canonicalOutcomeOf(row) === "NO_SHOW");
    if (metric === "rescheduled_count") records = records.filter(row => String(row.currentStatus || row.status || row?.canonical?.meeting?.operational_status || "") === "Rescheduled");
    if (metric === "cancelled_count") records = records.filter(row => normalizeVerdict(row?.meeting?.raw_verdict ?? row?.verdict) === "cancelled");
    if (metric === "accepted_count") records = records.filter(row => row.currentStatus === "Accepted");
    if (metric === "high_signal_count") records = records.filter(row => row.callSignals?.level === "High");
    if (metric === "medium_signal_count") records = records.filter(row => row.callSignals?.level === "Medium");
    if (metric === "show_rate") {
      const all = recordsForGroup(sources.meetingsAligned, groupBy, group, row => row.actualDate || row.executionDate, snapshot, timeZone);
      const eligible = all.filter(row => isAttendanceOutcomeEligible(row, timeZone));
      const show = eligible.filter(row => canonicalOutcomeOf(row) === "SHOW");
      const noShow = eligible.filter(row => canonicalOutcomeOf(row) === "NO_SHOW");
      const denominator = show.length + noShow.length;
      const coverage = eligible.length ? denominator / eligible.length : null;
      return {
        ...metricResult(denominator ? show.length / denominator : null, [...show, ...noShow], denominator, "percent"),
        eligiblePopulation: eligible.length,
        recordedOutcomes: denominator,
        coverage
      };
    }
    return metricResult(records.length, records, records.length, "count");
  }

  if (metric === "meetings_booked") {
    const records = recordsForGroup(sources.meetingsBooked, groupBy, group, row => row.bookedDate || row.achievementDate, snapshot, timeZone);
    return metricResult(records.length, records, records.length, "count");
  }

  if (metric === "avg_sdr_rating" || metric === "avg_tl_rating") {
    const field = metric === "avg_tl_rating" ? "tlRating" : "sdrRating";
    const records = recordsForGroup(sources.ratingMeetings, groupBy, group, row => row.bookedDate || row.achievementDate, snapshot)
      .filter(row => Number.isFinite(row[field]));
    const value = safeMean(records.map(row => Number(row[field])));
    return metricResult(value, records, records.length, "rating");
  }

  return metricResult(null, [], 0, "unknown");
}

function recordsForGroup(records, groupBy, group, dateFn, snapshot, timeZone) {
  if (!groupBy) return records;
  return records.filter(record => groupValue(record, groupBy, dateFn(record), snapshot, timeZone) === group);
}

function groupValue(record, groupBy, dateKey, snapshot, timeZone) {
  if (groupBy === "sdr") return record.sdrName || "Unknown SDR";
  if (groupBy === "account") return record.account || "Unknown account";
  if (groupBy === "company") return record.company || "Unknown company";
  if (groupBy === "outcome") return canonicalOutcomeLabel(canonicalOutcomeOf(record));
  if (groupBy === "team_lead") return record.teamLead || "Unmapped TL";
  if (groupBy === "atl") return record.atl || "Unmapped ATL";
  if (groupBy === "coe_owner") return canonicalCoeForRecord(record, snapshot);
  if (groupBy === "apm_owner") return canonicalApmForRecord(record, snapshot);
  if (groupBy === "slot") {
    if (Number.isFinite(record?.startEpoch)) {
      return `${formatMinutes(minutesInZone(record.startEpoch, timeZone || "America/Chicago"))} ${timeZone === "America/New_York" ? "ET" : timeZone === "America/Denver" ? "MT" : timeZone === "America/Los_Angeles" ? "PT" : "CT"}`;
    }
    if (Number.isFinite(record?.meetingMinutes)) return `${formatMinutes(record.meetingMinutes)} ${record.sourceTimeZone || ""}`.trim();
    return "Unknown slot";
  }
  if (groupBy === "day") return dateKey || "Unknown date";
  if (groupBy === "week") return weekBucket(dateKey);
  if (groupBy === "month") return dateKey ? dateKey.slice(0, 7) : "Unknown month";
  return "Overall";
}

function weekBucket(dateKey) {
  if (!dateKey) return "Unknown week";
  const parts = parseDateKey(dateKey);
  if (!parts) return dateKey;
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const start = addDays(dateKey, -date.getUTCDay());
  const end = addDays(start, 6);
  return `${start} to ${end}`;
}

function metricResult(value, records, sample, format) {
  return {
    value,
    sample,
    format,
    recordIds: unique(records.map(row => row.id))
  };
}

function applyMinimumSample(rows, spec) {
  if (!spec.minimumSampleSize) return rows;
  const ratingMetrics = (spec.metrics || []).filter(metric => metric === "avg_sdr_rating" || metric === "avg_tl_rating");
  if (!ratingMetrics.length) return rows;
  return rows.filter(row => ratingMetrics.some(metric => (row.metrics[metric]?.sample || 0) >= spec.minimumSampleSize));
}

function applyThreshold(rows, threshold) {
  if (!threshold) return rows;
  return rows.filter(row => compare(row.metrics?.[threshold.metric]?.value, threshold.operator, threshold.value));
}

function compare(value, operator, threshold) {
  if (!Number.isFinite(value)) return false;
  if (operator === ">") return value > threshold;
  if (operator === ">=") return value >= threshold;
  if (operator === "<") return value < threshold;
  if (operator === "<=") return value <= threshold;
  return Math.abs(value - threshold) < 1e-9;
}

function sortRows(rows, spec) {
  const metric = spec.sortMetric || spec.metrics?.[0] || "qbo_total";
  const direction = spec.sortDirection === "asc" ? 1 : -1;
  const useDelta = Boolean(spec.compare && /improv|change|trend|grew|growth|fell|drop|increase|decrease/i.test(String(spec.originalQuestion || "")));

  return [...rows].sort((a, b) => {
    const av = useDelta ? a.deltas?.[metric] : a.metrics?.[metric]?.value;
    const bv = useDelta ? b.deltas?.[metric] : b.metrics?.[metric]?.value;
    const aValue = Number.isFinite(av) ? av : direction < 0 ? -Infinity : Infinity;
    const bValue = Number.isFinite(bv) ? bv : direction < 0 ? -Infinity : Infinity;
    if (aValue !== bValue) return direction * (aValue - bValue);
    return a.group.localeCompare(b.group);
  });
}

function isAttendanceOutcomeEligible(record, timeZone, now = Date.now()) {
  const actualDate = String(record?.actualDate || record?.executionDate || "").trim();
  if (!actualDate) return false;
  const today = todayKeyInZone(timeZone || "America/Chicago", now);
  if (actualDate < today) return true;
  if (actualDate > today) return false;
  return Number.isFinite(record?.startEpoch) ? Number(record.startEpoch) <= now : false;
}

function effectiveDays(period, timeZone) {
  if (!period?.startDate || !period?.endDate) return 0;
  const today = todayKeyInZone(timeZone || "America/Chicago");
  if (today < period.startDate) return 0;
  const end = today < period.endDate ? today : period.endDate;
  return Math.max(1, daysInclusive(period.startDate, end));
}

function buildPatterns(rows, metric, spec) {
  if (!rows.length) return ["No groups matched the requested analytical filters."];
  const first = rows[0];
  const label = UNIVERSAL_METRICS[metric] || metric;
  const value = formatMetric(first.metrics?.[metric]);
  const patterns = [`${first.group} ranks first in this result for ${label}: ${value}.`];
  if (spec.compare && Number.isFinite(first.deltas?.[metric])) {
    const delta = first.deltas[metric];
    patterns.push(`${first.group} changed by ${delta >= 0 ? "+" : ""}${formatRawDelta(delta, first.metrics?.[metric]?.format)} versus the comparison period.`);
  }
  return patterns;
}

function buildTitle(plan, groupBy, metrics) {
  const groupLabel = groupBy ? GROUP_LABELS[groupBy] || groupBy : "overall";
  const metricLabel = metrics.length <= 2
    ? metrics.map(metric => UNIVERSAL_METRICS[metric] || metric).join(" + ")
    : "multi-metric performance";
  return `${groupLabel} analysis — ${metricLabel} (${plan.period.label})`;
}

function summarizeRows(rows, metrics, groupBy, spec = {}) {
  if (!rows.length) return "No groups matched the requested filters.";
  const metric = spec.sortMetric || metrics[0] || "qbo_total";
  const first = rows[0];
  const directionLabel = spec.sortDirection === "asc" ? "is lowest for" : "leads";
  return `${rows.length} ${groupBy ? GROUP_LABELS[groupBy] || groupBy : "group"}(s); ${first.group} ${directionLabel} ${UNIVERSAL_METRICS[metric] || metric} at ${formatMetric(first.metrics[metric])}.`;
}

export function formatUniversalMetric(metric, item) {
  const label = UNIVERSAL_METRICS[metric] || metric;
  return `${label}: ${formatMetric(item)}`;
}

function formatMetric(item) {
  if (!item || !Number.isFinite(item.value)) return "N/A";
  if (item.format === "percent") {
    const coverage = Number.isFinite(item.coverage) ? `${(item.coverage * 100).toFixed(1)}%` : "unknown";
    const eligible = Number.isFinite(item.eligiblePopulation) ? item.eligiblePopulation : "unknown";
    return `recorded ${(item.value * 100).toFixed(1)}% (n=${item.sample}; coverage=${coverage} of ${eligible} eligible)`;
  }
  if (item.format === "rating") return `${item.value.toFixed(2)} (n=${item.sample})`;
  if (item.format === "per-day") return item.value.toFixed(2);
  return String(item.value);
}

function formatRawDelta(delta, format) {
  if (format === "percent") return `${(delta * 100).toFixed(1)} pp`;
  if (format === "rating" || format === "per-day") return delta.toFixed(2);
  return String(Math.round(delta * 100) / 100);
}

function ownerFilterLabel(filters = {}) {
  const parts = [];
  if (filters.coe?.length) parts.push(`COE=${filters.coe.join(", ")}`);
  if (filters.apm?.length) parts.push(`APM=${filters.apm.join(", ")}`);
  if (filters.tl?.length) parts.push(`TL=${filters.tl.join(", ")}`);
  if (filters.atl?.length) parts.push(`ATL=${filters.atl.join(", ")}`);
  return parts.join(" · ");
}

function unique(values) {
  return [...new Set((values || []).filter(Boolean))];
}
