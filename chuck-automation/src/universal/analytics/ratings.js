// ======================================================
// CHUCK 3.2 - SDR / TL RATING ANALYTICS
// ======================================================
// Business rules:
// - Rating period is Booked Date.
// - Only Approved=Yes Meeting QBOs are included.
// - Blank/non-numeric ratings are ignored.
// - SDR, TL, or both may be requested; sample size is always exposed.
// ======================================================

import {
  countBy,
  matchesEntities,
  safeMean,
  topNames,
  withinPeriod
} from "./helpers.js";

export function runRatingInsight(snapshot, plan) {
  const ratingType = ["sdr", "tl", "both"].includes(plan.ratingType)
    ? plan.ratingType
    : "";

  if (!ratingType) {
    return clarification(
      "ratingType",
      "Which rating do you want me to analyse — SDR Rating, TL Rating, or both?"
    );
  }

  if ((ratingType === "sdr" || ratingType === "both") && !plan.people?.length) {
    return clarification(
      "ratingPerson",
      "Which SDR should I analyse?"
    );
  }

  const eligibleMeetings = (snapshot.meetings || []).filter(row =>
    row.qboEligible &&
    matchesEntities(row, plan) &&
    withinPeriod(row.bookedDate, plan.period)
  );

  if (ratingType === "both") {
    return runBothRatings(eligibleMeetings, plan);
  }

  return runSingleRating(eligibleMeetings, plan, ratingType);
}

function runSingleRating(eligibleMeetings, plan, ratingType) {
  const ratingField = ratingType === "tl" ? "tlRating" : "sdrRating";
  const ratingLabel = ratingType === "tl" ? "TL Rating" : "SDR Rating";
  const ratedMeetings = eligibleMeetings.filter(row => Number.isFinite(row[ratingField]));
  const values = ratedMeetings.map(row => Number(row[ratingField]));
  const average = safeMean(values);
  const min = values.length ? Math.min(...values) : null;
  const max = values.length ? Math.max(...values) : null;
  const bySdr = ratingBySdr(ratedMeetings, ratingField);
  const byAccount = countBy(ratedMeetings, row => row.account);
  const personLabel = plan.people?.length ? ` · ${plan.people.join(", ")}` : "";

  return {
    kind: "rating-insight",
    title: `${ratingLabel} — ${plan.period.label}${personLabel}`,
    basis: ratingBasis(plan, ratingType),
    facts: [
      "Date basis: Rating period / Booked Date",
      "Scope: Approved=Yes Meeting QBOs only",
      `Approved Meeting QBOs in scope: ${eligibleMeetings.length}`,
      `Rated calls: ${ratedMeetings.length}`,
      `Average ${ratingLabel}: ${average === null ? "Not available" : average.toFixed(2)}`,
      `Range: ${min === null ? "Not available" : `${min.toFixed(2)} to ${max.toFixed(2)}`}`,
      `Top rated SDR averages: ${formatRatingAverages(bySdr)}`,
      `Accounts represented: ${topNames(byAccount)}`
    ],
    calculations: [
      `Blank/non-numeric ${ratingLabel} values were excluded from the average.`,
      `Sample size used for average: n=${ratedMeetings.length}.`
    ],
    patterns: [],
    inferences: [],
    recommendations: [],
    rows: plan.detail === "summary" ? [] : ratedMeetings.slice(0, 40),
    recordIds: ratedMeetings.map(row => row.id),
    summary: `${ratingLabel} average ${average === null ? "not available" : average.toFixed(2)} from ${ratedMeetings.length} approved rated calls in ${plan.period.label}.`,
    memorySummary: `${ratingLabel}; ${plan.period.label}; Booked Date; approved only; average=${average === null ? "NA" : average.toFixed(2)}; n=${ratedMeetings.length}`,
    metadata: {
      ratingType,
      ratingField,
      ratingLabel,
      average,
      min,
      max,
      eligibleMeetings,
      ratedMeetings,
      bySdr,
      byAccount,
      person: plan.people?.[0] || ""
    }
  };
}

function runBothRatings(eligibleMeetings, plan) {
  const sdrRows = eligibleMeetings.filter(row => Number.isFinite(row.sdrRating));
  const tlRows = eligibleMeetings.filter(row => Number.isFinite(row.tlRating));
  const sdrValues = sdrRows.map(row => Number(row.sdrRating));
  const tlValues = tlRows.map(row => Number(row.tlRating));
  const sdrAverage = safeMean(sdrValues);
  const tlAverage = safeMean(tlValues);
  const rows = eligibleMeetings.filter(row => Number.isFinite(row.sdrRating) || Number.isFinite(row.tlRating));
  const accounts = countBy(rows, row => row.account);
  const personLabel = plan.people?.length ? ` · ${plan.people.join(", ")}` : "";

  return {
    kind: "rating-insight",
    title: `SDR + TL Ratings — ${plan.period.label}${personLabel}`,
    basis: ratingBasis(plan, "both"),
    facts: [
      "Date basis: Rating period / Booked Date",
      "Scope: Approved=Yes Meeting QBOs only",
      `Approved Meeting QBOs in scope: ${eligibleMeetings.length}`,
      `SDR-rated calls: ${sdrRows.length}`,
      `Average SDR Rating: ${sdrAverage === null ? "Not available" : sdrAverage.toFixed(2)}`,
      `SDR range: ${formatRange(sdrValues)}`,
      `TL-rated calls: ${tlRows.length}`,
      `Average TL Rating: ${tlAverage === null ? "Not available" : tlAverage.toFixed(2)}`,
      `TL range: ${formatRange(tlValues)}`,
      `Accounts represented: ${topNames(accounts)}`
    ],
    calculations: [
      "Blank/non-numeric SDR and TL rating values were excluded independently.",
      `Sample sizes: SDR n=${sdrRows.length}; TL n=${tlRows.length}.`
    ],
    patterns: [],
    inferences: [],
    recommendations: [],
    rows: plan.detail === "summary" ? [] : rows.slice(0, 40),
    recordIds: rows.map(row => row.id),
    summary: `SDR average ${sdrAverage === null ? "not available" : sdrAverage.toFixed(2)} (n=${sdrRows.length}); TL average ${tlAverage === null ? "not available" : tlAverage.toFixed(2)} (n=${tlRows.length}) in ${plan.period.label}.`,
    memorySummary: `Both ratings; ${plan.period.label}; Booked Date; approved only; SDR=${sdrAverage === null ? "NA" : sdrAverage.toFixed(2)} n=${sdrRows.length}; TL=${tlAverage === null ? "NA" : tlAverage.toFixed(2)} n=${tlRows.length}`,
    metadata: {
      ratingType: "both",
      sdrAverage,
      tlAverage,
      sdrRows,
      tlRows,
      eligibleMeetings,
      ratedMeetings: rows,
      person: plan.people?.[0] || ""
    }
  };
}

export function ratingRowsToLines(rows, ratingType) {
  if (ratingType === "both") {
    return rows.map(row => {
      const sdr = Number(row.sdrRating);
      const tl = Number(row.tlRating);
      return `• ${row.bookedDate || "Unknown date"} · ${row.sdrName || "Unknown SDR"} · *${row.account || "Unknown account"}* · ${row.company || "Unknown company"} · SDR ${Number.isFinite(sdr) ? sdr.toFixed(2) : "N/A"} · TL ${Number.isFinite(tl) ? tl.toFixed(2) : "N/A"} · ${row.sourceRef || ""}`;
    });
  }

  const field = ratingType === "tl" ? "tlRating" : "sdrRating";
  const label = ratingType === "tl" ? "TL" : "SDR";
  return rows.map(row => {
    const value = Number(row[field]);
    return `• ${row.bookedDate || "Unknown date"} · ${row.sdrName || "Unknown SDR"} · *${row.account || "Unknown account"}* · ${row.company || "Unknown company"} · ${label} Rating ${Number.isFinite(value) ? value.toFixed(2) : "N/A"} · ${row.sourceRef || ""}`;
  });
}

function ratingBasis(plan, ratingType) {
  return {
    dateBasis: "achievement",
    dateBasisLabel: "Rating period / Booked Date",
    eligibility: "Approved=Yes Meeting QBOs only",
    period: plan.period,
    ratingType
  };
}

function formatRange(values) {
  if (!values.length) return "Not available";
  return `${Math.min(...values).toFixed(2)} to ${Math.max(...values).toFixed(2)}`;
}

function ratingBySdr(rows, field) {
  const groups = new Map();
  for (const row of rows) {
    const name = row.sdrName || "Unknown";
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(Number(row[field]));
  }

  return [...groups.entries()]
    .map(([name, values]) => ({ name, count: values.length, average: safeMean(values) }))
    .filter(item => Number.isFinite(item.average))
    .sort((a, b) => b.average - a.average || b.count - a.count || a.name.localeCompare(b.name));
}

function formatRatingAverages(items, limit = 5) {
  if (!items.length) return "None";
  return items.slice(0, limit)
    .map(item => `${item.name} ${item.average.toFixed(2)} (n=${item.count})`)
    .join(", ");
}

function clarification(field, message) {
  return {
    kind: "clarification",
    title: "Need one detail",
    basis: {},
    facts: [message],
    calculations: [],
    patterns: [],
    inferences: [],
    recommendations: [],
    rows: [],
    recordIds: [],
    summary: message,
    memorySummary: message,
    pendingField: field,
    metadata: {}
  };
}
