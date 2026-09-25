// ======================================================
// CHUCK V3.1.3 / PHASE 1 - QBO REPORTING / COMPARISON
// ======================================================

import {
  countBy,
  formatChange,
  formatQboLine,
  matchesEntities,
  topNames,
  withinPeriod
} from "./helpers.js";

import {
  daysInclusive,
  parseComparisonPeriods
} from "./query.js";

import {
  todayKeyInZone
} from "../time/dateTime.js";

import { ownerMatches } from "../identity/ownership.js";

export function runQboSummary(snapshot, plan) {
  const records = filterQbos(snapshot.qbos || [], plan, plan.period, snapshot);
  const byType = countBy(records, row => row.qboType);
  const byAccount = countBy(records, row => row.account);
  const bySdr = countBy(records, row => row.sdrName);
  const meeting = records.filter(row => row.qboType === "Meeting").length;
  const nda = records.filter(row => row.qboType === "NDA").length;
  const rfq = records.filter(row => row.qboType === "RFQ").length;
  const dateBasisLabel = plan.dateBasis === "execution"
    ? "Meeting execution / Actual Date"
    : "QBO achievement / Booked Date";

  const facts = [
    `Total QBOs: ${records.length}`,
    `Meetings: ${meeting}`,
    `NDAs: ${nda}`,
    `RFQs: ${rfq}`,
    `Top accounts: ${topNames(byAccount)}`,
    `Top SDRs: ${topNames(bySdr)}`
  ];

  return {
    kind: "qbo-summary",
    title: `QBO summary — ${plan.period.label}`,
    basis: {
      dateBasis: plan.dateBasis,
      dateBasisLabel,
      period: plan.period,
      rules: [
        "Meeting QBO: QBO Form + Approved=Yes + Actual Date exists",
        "Meeting achievement date: Booked date (Actual QBO Received)",
        "Meeting execution date: Actual Date",
        "NDA/RFQ: Non_meeting_QBO; approval not required; date is Booked date"
      ]
    },
    facts,
    calculations: [],
    patterns: [],
    inferences: [],
    recommendations: [],
    rows: plan.detail === "summary" ? [] : records.slice(0, 40),
    recordIds: records.map(row => row.id),
    summary: `${records.length} QBOs: ${meeting} Meetings, ${nda} NDAs, ${rfq} RFQs.`,
    memorySummary: `${plan.period.label}; ${dateBasisLabel}; total=${records.length}; Meetings=${meeting}; NDA=${nda}; RFQ=${rfq}`,
    metadata: {
      total: records.length,
      meeting,
      nda,
      rfq,
      byType,
      byAccount,
      bySdr
    }
  };
}

export function runQboComparison(snapshot, plan) {
  if (plan?.comparisonDimension === "entity") {
    return runQboEntityComparison(snapshot, plan);
  }

  // Defensive sign-off guard: an explicit two-range comparison in the user's
  // own question always wins over an accidentally inherited/default prior
  // period. This keeps arithmetic deterministic even if planner state was
  // stale for one turn.
  const explicit = parseComparisonPeriods(
    plan.question || "",
    plan.displayTimeZone || "America/Chicago",
    Date.now()
  );
  const period = explicit?.period || plan.period;
  const comparisonPeriod = explicit?.comparisonPeriod || plan.comparisonPeriod;
  const effectivePlan = {
    ...plan,
    period,
    comparisonPeriod
  };

  const current = filterQbos(snapshot.qbos || [], effectivePlan, period, snapshot);
  const previous = filterQbos(snapshot.qbos || [], effectivePlan, comparisonPeriod, snapshot);
  const currentTypes = typeCounts(current);
  const previousTypes = typeCounts(previous);
  const currentAccounts = countBy(current, row => row.account);
  const previousAccounts = countBy(previous, row => row.account);
  const currentSdrs = countBy(current, row => row.sdrName);
  const previousSdrs = countBy(previous, row => row.sdrName);

  const totalChange = metricChange(current.length, previous.length);
  const typeChanges = ["Meeting", "NDA", "RFQ"].map(type => ({
    type,
    ...metricChange(currentTypes[type], previousTypes[type])
  }));

  const accountDrivers = rankDrivers(currentAccounts, previousAccounts);
  const sdrDrivers = rankDrivers(currentSdrs, previousSdrs);
  const currentDays = effectivePeriodDays(period, effectivePlan.displayTimeZone);
  const previousDays = Math.max(1, daysInclusive(comparisonPeriod.startDate, comparisonPeriod.endDate));
  const currentPace = currentDays > 0 ? current.length / currentDays : 0;
  const previousPace = previous.length / previousDays;

  const patterns = [];
  if (totalChange.delta < 0) {
    patterns.push(`QBOs decreased by ${Math.abs(totalChange.delta)} versus ${comparisonPeriod.label}.`);
  } else if (totalChange.delta > 0) {
    patterns.push(`QBOs increased by ${totalChange.delta} versus ${comparisonPeriod.label}.`);
  } else {
    patterns.push("Total QBO volume was unchanged.");
  }

  const largestType = [...typeChanges].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0];
  if (largestType && largestType.delta !== 0) {
    patterns.push(`${largestType.type} QBOs produced the largest type-level change: ${formatChange(largestType)}.`);
  }

  if (accountDrivers[0]?.delta) {
    patterns.push(`Largest account driver: ${accountDrivers[0].name} (${accountDrivers[0].delta > 0 ? "+" : ""}${accountDrivers[0].delta}).`);
  }

  if (sdrDrivers[0]?.delta) {
    patterns.push(`Largest SDR driver: ${sdrDrivers[0].name} (${sdrDrivers[0].delta > 0 ? "+" : ""}${sdrDrivers[0].delta}).`);
  }

  return {
    kind: "qbo-comparison",
    title: `QBO comparison — ${period.label} vs ${comparisonPeriod.label}`,
    basis: {
      dateBasis: plan.dateBasis,
      dateBasisLabel: plan.dateBasis === "execution"
        ? "Meeting execution / Actual Date"
        : "QBO achievement / Booked Date",
      period,
      comparisonPeriod
    },
    facts: [
      `Selected range: ${period.startDate} to ${period.endDate}`,
      `Comparison range: ${comparisonPeriod.startDate} to ${comparisonPeriod.endDate}`,
      `${period.label}: ${current.length} QBOs`,
      `Selected-period breakdown: Meeting ${currentTypes.Meeting} · NDA ${currentTypes.NDA} · RFQ ${currentTypes.RFQ} · Total ${current.length}`,
      `${comparisonPeriod.label}: ${previous.length} QBOs`,
      `Comparison-period breakdown: Meeting ${previousTypes.Meeting} · NDA ${previousTypes.NDA} · RFQ ${previousTypes.RFQ} · Total ${previous.length}`,
      `Net change: ${formatChange(totalChange)}`,
      ...typeChanges.map(item => `${item.type}: ${item.current} vs ${item.previous} (${item.delta > 0 ? "+" : ""}${item.delta})`)
    ],
    calculations: [
      `QBO pace: ${currentPace.toFixed(2)}/day vs ${previousPace.toFixed(2)}/day`,
      `Pace day counts: ${currentDays} day(s) vs ${previousDays} day(s)`,
      `Account drivers: ${accountDrivers.slice(0, 5).map(item => `${item.name} ${item.delta > 0 ? "+" : ""}${item.delta}`).join(", ") || "None"}`,
      `SDR drivers: ${sdrDrivers.slice(0, 5).map(item => `${item.name} ${item.delta > 0 ? "+" : ""}${item.delta}`).join(", ") || "None"}`
    ],
    patterns,
    inferences: [],
    recommendations: [],
    rows: plan.detail === "drilldown" ? current.slice(0, 30) : [],
    recordIds: [...new Set([...current, ...previous].map(row => row.id).filter(Boolean))],
    summary: `${current.length} vs ${previous.length} QBOs; change ${totalChange.delta}.`,
    memorySummary: `${period.label} ${current.length} vs ${comparisonPeriod.label} ${previous.length}; change=${totalChange.delta}`,
    metadata: {
      comparisonDimension: "period",
      totalChange,
      typeChanges,
      accountDrivers,
      sdrDrivers,
      current,
      previous,
      currentTypes,
      previousTypes,
      currentPace,
      previousPace,
      currentDays,
      previousDays
    }
  };
}

function runQboEntityComparison(snapshot, plan) {
  const period = plan.period;
  const left = normalizeComparisonSide(plan.left, "Left");
  const right = normalizeComparisonSide(plan.right, "Right");

  if (!period?.startDate || !period?.endDate || !hasComparisonScope(left) || !hasComparisonScope(right)) {
    return {
      kind: "clarification",
      title: "Need comparison scope",
      basis: { period, comparisonDimension: "entity" },
      facts: ["I need two distinct people/accounts (or one requester-relative side plus one named side) before I can compare QBOs."],
      calculations: [], patterns: [], inferences: [], recommendations: [], rows: [], recordIds: [],
      summary: "Two comparison sides are required.", memorySummary: "Entity comparison needs two sides.",
      pendingField: "comparisonSides", metadata: { comparisonDimension: "entity" }
    };
  }

  const leftPlan = comparisonSidePlan(plan, left);
  const rightPlan = comparisonSidePlan(plan, right);
  const leftRecords = filterQbos(snapshot.qbos || [], leftPlan, period, snapshot);
  const rightRecords = filterQbos(snapshot.qbos || [], rightPlan, period, snapshot);
  const leftTypes = typeCounts(leftRecords);
  const rightTypes = typeCounts(rightRecords);
  const totalChange = metricChange(leftRecords.length, rightRecords.length);
  const days = effectivePeriodDays(period, plan.displayTimeZone);
  const leftPace = days > 0 ? leftRecords.length / days : 0;
  const rightPace = days > 0 ? rightRecords.length / days : 0;

  const leftMeta = comparisonSideMetadata(left, leftRecords, leftTypes, leftPace);
  const rightMeta = comparisonSideMetadata(right, rightRecords, rightTypes, rightPace);
  const leader = leftRecords.length === rightRecords.length
    ? "Neither side; QBO totals are tied."
    : `${leftRecords.length > rightRecords.length ? left.label : right.label} leads by ${Math.abs(leftRecords.length - rightRecords.length)} QBO${Math.abs(leftRecords.length - rightRecords.length) === 1 ? "" : "s"}.`;

  return {
    kind: "qbo-comparison",
    title: `QBO comparison — ${left.label} vs ${right.label}`,
    basis: {
      dateBasis: plan.dateBasis,
      dateBasisLabel: plan.dateBasis === "execution" ? "Meeting execution / Actual Date" : "QBO achievement / Booked Date",
      period,
      comparisonDimension: "entity"
    },
    facts: [
      `Period: ${period.startDate} to ${period.endDate}`,
      `${left.label}: ${leftRecords.length} QBOs`,
      `${left.label} breakdown: Meeting ${leftTypes.Meeting} · NDA ${leftTypes.NDA} · RFQ ${leftTypes.RFQ}`,
      `${right.label}: ${rightRecords.length} QBOs`,
      `${right.label} breakdown: Meeting ${rightTypes.Meeting} · NDA ${rightTypes.NDA} · RFQ ${rightTypes.RFQ}`,
      leader
    ],
    calculations: [
      `Difference (${left.label} - ${right.label}): ${totalChange.delta >= 0 ? "+" : ""}${totalChange.delta}`,
      `QBO pace: ${left.label} ${leftPace.toFixed(2)}/day · ${right.label} ${rightPace.toFixed(2)}/day`
    ],
    patterns: [leader],
    inferences: [], recommendations: [], rows: [],
    recordIds: [...new Set([...leftRecords, ...rightRecords].map(row => row.id).filter(Boolean))],
    summary: `${left.label} ${leftRecords.length} vs ${right.label} ${rightRecords.length} QBOs in ${period.label}.`,
    memorySummary: `${left.label}=${leftRecords.length}; ${right.label}=${rightRecords.length}; ${period.startDate}..${period.endDate}; entity comparison`,
    metadata: {
      comparisonDimension: "entity",
      left: leftMeta,
      right: rightMeta,
      comparisonSides: [leftMeta, rightMeta],
      totalChange,
      days
    }
  };
}

function comparisonSidePlan(plan, side) {
  return {
    ...plan,
    accounts: [...(side.accounts || [])],
    people: [...(side.people || [])],
    actorScope: { kind: "none" },
    analysis: {
      ...(plan.analysis || {}),
      ownerFilters: side.ownerFilters && typeof side.ownerFilters === "object" ? side.ownerFilters : {}
    }
  };
}

function comparisonSideMetadata(side, records, types, pace) {
  return {
    label: side.label,
    accounts: [...(side.accounts || [])],
    people: [...(side.people || [])],
    ownerFilters: side.ownerFilters || {},
    total: records.length,
    meeting: types.Meeting,
    nda: types.NDA,
    rfq: types.RFQ,
    pace,
    recordIds: records.map(row => row.id).filter(Boolean)
  };
}

function normalizeComparisonSide(side, fallback) {
  const value = side && typeof side === "object" ? side : {};
  return {
    label: String(value.label || value.people?.[0] || value.accounts?.[0] || fallback),
    people: Array.isArray(value.people) ? value.people.filter(Boolean) : [],
    accounts: Array.isArray(value.accounts) ? value.accounts.filter(Boolean) : [],
    ownerFilters: value.ownerFilters && typeof value.ownerFilters === "object" ? value.ownerFilters : {}
  };
}

function hasComparisonScope(side) {
  return Boolean(side?.people?.length || side?.accounts?.length || Object.values(side?.ownerFilters || {}).some(values => Array.isArray(values) && values.length));
}

export function filterQbos(qbos, plan, period, snapshot = null) {
  const typeSet = new Set(plan.qboTypes || []);

  const filtered = qbos.filter(record => {
    if (!record.qboEligible) return false;
    if (!matchesEntities(record, plan)) return false;
    const owners = plan?.analysis?.ownerFilters || {};
    for (const [key, role] of [["coe", "COE"], ["apm", "APM"], ["tl", "TL"], ["atl", "ATL"]]) {
      if ((owners[key] || []).length && !(owners[key] || []).some(value => ownerMatches(record, role, value, snapshot))) return false;
    }
    if (typeSet.size && !typeSet.has(record.qboType)) return false;

    const dateKey = plan.dateBasis === "execution"
      ? record.qboExecutionDate
      : record.qboAchievementDate;

    return withinPeriod(dateKey, period);
  });

  // Defense in depth: the Truth Layer rejects duplicate Response IDs, but an
  // analytical engine must still not double-credit a dirty duplicate if one
  // reaches it from a stale/test/integration snapshot.
  return dedupeQbosByResponseId(filtered);
}

export function dedupeQbosByResponseId(records = []) {
  const seen = new Set();
  const out = [];
  for (const record of records) {
    const id = String(record?.responseId || record?.id || "").trim().toLowerCase();
    if (!id) {
      out.push(record);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(record);
  }
  return out;
}

export function qboRowsToLines(rows, dateBasis) {
  return rows.map(row => formatQboLine(row, dateBasis));
}

function effectivePeriodDays(period, timeZone = "America/Chicago") {
  if (!period?.startDate || !period?.endDate) return 0;
  const today = todayKeyInZone(timeZone || "America/Chicago");
  if (today < period.startDate) return 0;
  const effectiveEnd = today < period.endDate ? today : period.endDate;
  return daysInclusive(period.startDate, effectiveEnd);
}

function typeCounts(records) {
  return {
    Meeting: records.filter(row => row.qboType === "Meeting").length,
    NDA: records.filter(row => row.qboType === "NDA").length,
    RFQ: records.filter(row => row.qboType === "RFQ").length
  };
}

function metricChange(current, previous) {
  return {
    current,
    previous,
    delta: current - previous,
    rate: previous === 0 ? null : (current - previous) / previous
  };
}

function rankDrivers(currentItems, previousItems) {
  const current = new Map(currentItems.map(item => [item.name, item.count]));
  const previous = new Map(previousItems.map(item => [item.name, item.count]));
  const names = new Set([...current.keys(), ...previous.keys()]);

  return [...names]
    .map(name => ({
      name,
      current: current.get(name) || 0,
      previous: previous.get(name) || 0,
      delta: (current.get(name) || 0) - (previous.get(name) || 0)
    }))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.current - a.current);
}
