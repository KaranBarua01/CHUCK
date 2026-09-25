import { canonicalOutcomeLabel, canonicalOutcomeOf } from "../../brains/truth/canonicalRecord.js";
// ======================================================
// CHUCK V3.1.2 - LEVEL 2 BUSINESS INSIGHTS
// ======================================================

import {
  countBy,
  formatChange,
  formatPercent,
  matchesEntities,
  percentage,
  safeMean,
  topNames,
  withinPeriod
} from "./helpers.js";

import {
  filterQbos
} from "./qbo.js";

import {
  previousComparablePeriod,
  daysInclusive
} from "./query.js";

import {
  summarizeSignalCounts
} from "../../brains/truth/signals.js";

import {
  dateKeyInZone,
  formatMinutes,
  minutesInZone,
  todayKeyInZone
} from "../time/dateTime.js";

import {
  normalizeName
} from "../../brains/truth/mapping.js";

import {
  resolveCanonicalAccountOwnership
} from "../identity/ownership.js";

import {
  runRatingInsight
} from "./ratings.js";

export function runPeriodBrief(snapshot, plan) {
  const priorPeriod = plan.comparisonPeriod || previousComparablePeriod(plan.period, plan.displayTimeZone);
  const currentQbos = filterQbos(snapshot.qbos || [], { ...plan, dateBasis: "achievement" }, plan.period);
  const priorQbos = filterQbos(snapshot.qbos || [], { ...plan, dateBasis: "achievement" }, priorPeriod);
  const meetings = filterMeetingsByPeriod(snapshot.meetings || [], plan, plan.period);
  const priorMeetings = filterMeetingsByPeriod(snapshot.meetings || [], plan, priorPeriod);
  const statusCounts = countBy(meetings, row => canonicalOutcomeLabel(canonicalOutcomeOf(row)));
  const accountCounts = countBy(currentQbos, row => row.account);
  const sdrCounts = countBy(currentQbos, row => row.sdrName);
  const signalCounts = summarizeSignalCounts(meetings);
  const highSignal = meetings
    .filter(row => row.callSignals?.level === "High")
    .sort((a, b) => b.callSignals.score - a.callSignals.score);
  const mediumSignal = meetings.filter(row => row.callSignals?.level === "Medium");
  // Rating business rule: ratings belong to the call/QBO generation date, so
  // Booked Date is used and only approved Meeting QBOs are eligible.
  const ratingMeetings = (snapshot.meetings || []).filter(row =>
    row.qboEligible &&
    matchesEntities(row, plan) &&
    withinPeriod(row.bookedDate, plan.period)
  );
  const sdrRatings = ratingMeetings.map(row => row.sdrRating).filter(Number.isFinite);
  const tlRatings = ratingMeetings.map(row => row.tlRating).filter(Number.isFinite);
  const averageSdrRating = safeMean(sdrRatings);
  const averageTlRating = safeMean(tlRatings);

  const qboDelta = currentQbos.length - priorQbos.length;
  const meetingDelta = meetings.length - priorMeetings.length;
  const patterns = [
    `QBO achievement changed by ${qboDelta > 0 ? "+" : ""}${qboDelta} versus ${priorPeriod.label}.`,
    `Meeting execution volume changed by ${meetingDelta > 0 ? "+" : ""}${meetingDelta}.`
  ];

  const show = statusCount(statusCounts, "Show");
  const noShow = statusCount(statusCounts, "No Show");
  const rescheduled = statusCount(statusCounts, "Rescheduled");

  if (meetings.length) {
    patterns.push(`Show rate among recorded meeting outcomes: ${formatPercent(percentage(show, show + noShow))}.`);
    if (rescheduled) patterns.push(`${rescheduled} meetings are Rescheduled or Reschedule Pending.`);
  }

  const recommendations = [];
  if (noShow > show && show + noShow >= 4) {
    recommendations.push("Review confirmation and invite-acceptance follow-up because No Shows exceed Shows in this period.");
  }
  if (rescheduled >= Math.max(3, Math.ceil(meetings.length * 0.2))) {
    recommendations.push("Prioritize the reschedule queue; it is a material share of meeting activity.");
  }
  if (accountCounts[0] && currentQbos.length && accountCounts[0].count / currentQbos.length >= 0.3) {
    recommendations.push(`QBO output is concentrated in ${accountCounts[0].name}; monitor account-dependency risk.`);
  }

  return {
    kind: "period-brief",
    title: `InsideJobSales QFR brief — ${plan.period.label}`,
    basis: {
      qboDateBasis: "QBO achievement / Booked Date",
      meetingDateBasis: "Meeting execution / Actual Date",
      period: plan.period,
      comparisonPeriod: priorPeriod
    },
    facts: [
      `QBOs achieved: ${currentQbos.length} (${typeMix(currentQbos)})`,
      `Meetings happening: ${meetings.length}`,
      `Meeting status mix: ${topNames(statusCounts, 10)}`,
      `Top QBO accounts: ${topNames(accountCounts)}`,
      `Top QBO SDRs: ${topNames(sdrCounts)}`,
      `High-signal call summaries: ${highSignal.length}`,
      `Medium-signal call summaries: ${mediumSignal.length}`,
      `Average SDR rating (Approved Meeting QBOs / Booked Date): ${averageSdrRating === null ? "Not available" : averageSdrRating.toFixed(2)}${sdrRatings.length ? ` (n=${sdrRatings.length})` : ""}`,
      `Average TL rating (Approved Meeting QBOs / Booked Date): ${averageTlRating === null ? "Not available" : averageTlRating.toFixed(2)}${tlRatings.length ? ` (n=${tlRatings.length})` : ""}`
    ],
    calculations: [
      `Previous comparable period QBOs: ${priorQbos.length}`,
      `QBO change: ${qboDelta > 0 ? "+" : ""}${qboDelta}`,
      `Previous comparable period meetings: ${priorMeetings.length}`,
      `Meeting-volume change: ${meetingDelta > 0 ? "+" : ""}${meetingDelta}`,
      `Most common call signals: ${signalCounts.slice(0, 6).map(item => `${item.label} (${item.count})`).join(", ") || "None"}`
    ],
    patterns,
    inferences: buildPeriodInferences({ qboDelta, meetingDelta, show, noShow, rescheduled, signalCounts }),
    recommendations,
    rows: plan.detail === "drilldown" ? highSignal.slice(0, 15) : [],
    recordIds: [...currentQbos, ...meetings].map(row => row.id),
    summary: `${currentQbos.length} QBOs achieved and ${meetings.length} meetings happening in ${plan.period.label}.`,
    memorySummary: `${plan.period.label}: qbos=${currentQbos.length}, meetings=${meetings.length}, show=${show}, noShow=${noShow}, rescheduled=${rescheduled}`,
    metadata: { currentQbos, priorQbos, meetings, priorMeetings, statusCounts, accountCounts, sdrCounts, highSignal, mediumSignal, signalCounts, averageSdrRating, averageTlRating, sdrRatings, tlRatings, ratingMeetings }
  };
}

export function runAccountInsight(snapshot, plan) {
  const account = plan.accounts?.[0];
  if (!account) {
    return clarification("account", "Which account should I analyse?");
  }

  const currentPlan = { ...plan, accounts: [account], dateBasis: "achievement" };
  const priorPeriod = plan.comparisonPeriod || previousComparablePeriod(plan.period, plan.displayTimeZone);
  const currentQbos = filterQbos(snapshot.qbos || [], currentPlan, plan.period);
  const priorQbos = filterQbos(snapshot.qbos || [], currentPlan, priorPeriod);
  const meetings = filterMeetingsByPeriod(snapshot.meetings || [], currentPlan, plan.period);
  const priorMeetings = filterMeetingsByPeriod(snapshot.meetings || [], currentPlan, priorPeriod);
  const statuses = countBy(meetings, row => canonicalOutcomeLabel(canonicalOutcomeOf(row)));
  const sdrs = countBy(currentQbos, row => row.sdrName);
  const companies = countBy(meetings, row => row.company);
  const highSignal = meetings.filter(row => row.callSignals?.level === "High")
    .sort((a, b) => b.callSignals.score - a.callSignals.score);
  const mediumSignal = meetings.filter(row => row.callSignals?.level === "Medium");
  const signalCounts = summarizeSignalCounts(meetings);
  const ownership = resolveCanonicalAccountOwnership(meetings[0] || currentQbos[0] || null, snapshot);
  const qboDelta = currentQbos.length - priorQbos.length;
  const currentPaceDays = effectivePeriodDays(plan.period, plan.displayTimeZone);
  const priorPaceDays = Math.max(1, daysInclusive(priorPeriod.startDate, priorPeriod.endDate));
  const currentPace = currentPaceDays > 0 ? currentQbos.length / currentPaceDays : 0;
  const priorPace = priorQbos.length / priorPaceDays;
  const ratings = accountRatingsComponent(snapshot, plan, account);
  const evidenceRows = uniqueRecordsById([
    ...currentQbos,
    ...meetings,
    ...(ratings.result?.metadata?.ratedMeetings || [])
  ]);

  return {
    kind: "account-insight",
    title: `${account} — account intelligence (${plan.period.label})`,
    basis: {
      qboDateBasis: "achievement / Booked Date",
      meetingDateBasis: "execution / Actual Date",
      period: plan.period,
      comparisonPeriod: priorPeriod
    },
    facts: [
      `QBOs achieved: ${currentQbos.length} (${typeMix(currentQbos)})`,
      `Meetings happening: ${meetings.length}`,
      `Status mix: ${topNames(statuses, 10)}`,
      `Contributing SDRs: ${topNames(sdrs)}`,
      `Companies engaged: ${topNames(companies)}`,
      `COE owner: ${ownership.coe?.owner || "Not mapped"}`,
      `APM owner: ${ownership.apm?.owner || "Not mapped"}`,
      `Ratings: ${ratings.summary}`,
      `High-signal call summaries: ${highSignal.length}`,
      `Medium-signal call summaries: ${mediumSignal.length}`,
      `Most common call signals: ${signalCounts.slice(0, 6).map(item => `${item.label} (${item.count})`).join(", ") || "None"}`
    ],
    calculations: [
      `Selected period: ${plan.period.startDate} to ${plan.period.endDate}`,
      `Comparison period: ${priorPeriod.label} (${priorPeriod.startDate} to ${priorPeriod.endDate})`,
      `Previous-period QBOs: ${priorQbos.length}; change ${qboDelta > 0 ? "+" : ""}${qboDelta}`,
      `Booked-date QBO pace: ${currentPace.toFixed(2)}/day vs ${priorPace.toFixed(2)}/day`,
      `Previous-period meetings: ${priorMeetings.length}; change ${meetings.length - priorMeetings.length > 0 ? "+" : ""}${meetings.length - priorMeetings.length}`
    ],
    patterns: accountPatterns(meetings, statuses, highSignal, qboDelta),
    inferences: accountInferences(meetings, statuses, highSignal, qboDelta),
    recommendations: accountRecommendations(meetings, statuses, highSignal, qboDelta),
    rows: plan.detail === "summary" ? uniqueRecordsById(highSignal).slice(0, 5) : evidenceRows.slice(0, 30),
    recordIds: evidenceRows.map(row => row.id || row.responseId).filter(Boolean),
    summary: `${account}: ${currentQbos.length} QBOs, ${meetings.length} meetings, change ${qboDelta}.`,
    memorySummary: `${account}; qbos=${currentQbos.length}; meetings=${meetings.length}; qboDelta=${qboDelta}; ratings=${ratings.summary}; statuses=${topNames(statuses, 10)}`,
    metadata: { account, currentQbos, priorQbos, meetings, priorMeetings, statuses, sdrs, companies, highSignal, mediumSignal, signalCounts, ownership, ratings, currentPace, priorPace }
  };
}

function accountRatingsComponent(snapshot, plan, account) {
  try {
    const result = runRatingInsight(snapshot, {
      ...plan,
      accounts: [account],
      people: [],
      ratingType: "both",
      dateBasis: "achievement",
      detail: "summary"
    });
    if (!result || result.kind !== "rating-insight") {
      return { available: false, summary: "Unavailable", result: null, reason: "rating component did not return an analytical result" };
    }
    return { available: true, summary: result.summary || "Available", result };
  } catch (error) {
    return { available: false, summary: "Unavailable", result: null, reason: error?.message || String(error) };
  }
}

function uniqueRecordsById(records = []) {
  const seen = new Set();
  const out = [];
  for (const row of records) {
    if (!row) continue;
    const id = String(row.id || row.responseId || "").trim();
    if (!id) {
      out.push(row);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(row);
  }
  return out;
}

export function runSdrInsight(snapshot, plan) {
  const person = plan.people?.[0];
  if (!person) {
    return clarification("person", "Which SDR should I analyse?");
  }

  const currentPlan = { ...plan, people: [person], dateBasis: "achievement" };
  const priorPeriod = plan.comparisonPeriod || previousComparablePeriod(plan.period, plan.displayTimeZone);
  const currentQbos = filterQbos(snapshot.qbos || [], currentPlan, plan.period);
  const priorQbos = filterQbos(snapshot.qbos || [], currentPlan, priorPeriod);
  const meetings = filterMeetingsByPeriod(snapshot.meetings || [], currentPlan, plan.period);
  const statuses = countBy(meetings, row => canonicalOutcomeLabel(canonicalOutcomeOf(row)));
  const accounts = countBy(currentQbos, row => row.account);
  const highSignal = meetings.filter(row => row.callSignals?.level === "High")
    .sort((a, b) => b.callSignals.score - a.callSignals.score);
  const qboDelta = currentQbos.length - priorQbos.length;
  const approvedMeetings = (snapshot.meetings || []).filter(row =>
    normalizeName(row.sdrName) === normalizeName(person) &&
    withinPeriod(row.bookedDate, plan.period) &&
    row.qboEligible
  );
  const bookedMeetings = (snapshot.meetings || []).filter(row =>
    normalizeName(row.sdrName) === normalizeName(person) &&
    withinPeriod(row.bookedDate, plan.period)
  );

  return {
    kind: "sdr-insight",
    title: `${person} — SDR intelligence (${plan.period.label})`,
    basis: {
      qboDateBasis: "achievement / Booked Date",
      meetingOutcomes: "execution / Actual Date",
      period: plan.period,
      comparisonPeriod: priorPeriod
    },
    facts: [
      `QBOs achieved: ${currentQbos.length} (${typeMix(currentQbos)})`,
      `Meetings booked in period: ${bookedMeetings.length}`,
      `Approved meeting QBOs booked in period: ${approvedMeetings.length}`,
      `Meetings happening in period: ${meetings.length}`,
      `Outcome/status mix: ${topNames(statuses, 10)}`,
      `Top accounts: ${topNames(accounts)}`,
      `High-signal call summaries: ${highSignal.length}`
    ],
    calculations: [
      `Selected period: ${plan.period.startDate} to ${plan.period.endDate}`,
      `Comparison period: ${priorPeriod.label} (${priorPeriod.startDate} to ${priorPeriod.endDate})`,
      `Previous-period QBOs: ${priorQbos.length}; change ${qboDelta > 0 ? "+" : ""}${qboDelta}`,
      `Meeting approval rate for QBOs booked in period: ${formatPercent(percentage(approvedMeetings.length, bookedMeetings.length))}`
    ],
    patterns: sdrPatterns({ currentQbos, priorQbos, meetings, statuses, accounts }),
    inferences: sdrInferences({ currentQbos, priorQbos, meetings, statuses, highSignal }),
    recommendations: sdrRecommendations({ meetings, statuses, highSignal, qboDelta }),
    rows: plan.detail === "summary" ? highSignal.slice(0, 5) : [...currentQbos, ...meetings].slice(0, 30),
    recordIds: [...currentQbos, ...meetings].map(row => row.id),
    summary: `${person}: ${currentQbos.length} QBOs; change ${qboDelta}; ${meetings.length} meetings happening.`,
    memorySummary: `${person}; qbos=${currentQbos.length}; prior=${priorQbos.length}; meetings=${meetings.length}; statuses=${topNames(statuses, 10)}`,
    metadata: { person, currentQbos, priorQbos, meetings, statuses, accounts, highSignal, bookedMeetings, approvedMeetings }
  };
}

export function runCallInsight(snapshot, plan) {
  // Team language contract: promising-call questions refer to calls/meetings
  // aligned in the requested period, so Actual Date is the default. Explicit
  // "calls booked" / "QBOs booked" language can still select Booked Date.
  const dateBasis = plan.dateBasis === "achievement" ? "achievement" : "execution";
  const dateBasisLabel = dateBasis === "execution"
    ? "Call/meeting alignment / Actual Date"
    : "Call/QBO achievement / Booked Date";
  const requestedSignals = new Set(plan.callSignalKeys || []);

  const meetings = (snapshot.meetings || [])
    .filter(row => {
      if (!row.callSummary) return false;
      if (!matchesEntities(row, plan)) return false;
      const dateKey = dateBasis === "execution"
        ? row.actualDate
        : row.bookedDate || row.achievementDate;
      if (!withinPeriod(dateKey, plan.period)) return false;
      return matchesRequestedCallSignals(row, requestedSignals, plan.requirePositiveAndNegative === true);
    })
    .sort((a, b) => (b.callSignals?.score || 0) - (a.callSignals?.score || 0));

  const high = meetings.filter(row => row.callSignals?.level === "High");
  const medium = meetings.filter(row => row.callSignals?.level === "Medium");
  const signalCounts = summarizeSignalCounts(meetings);
  const top = meetings.slice(0, 15);
  const hasEvidence = meetings.length > 0;
  const filterLabel = [...requestedSignals].map(signalLabelFromKey).filter(Boolean).join(", ");

  return {
    kind: "call-insight",
    title: `Call-summary intelligence — ${plan.period.label}`,
    basis: {
      period: plan.period,
      dateBasis,
      dateBasisLabel,
      signalFilters: [...requestedSignals],
      evidence: "Original Call Summary plus deterministic signal extraction",
      caveat: "Signals are inferences and do not create a confirmed QBO"
    },
    facts: [
      `Date basis: ${dateBasisLabel}`,
      `Call summaries analysed: ${meetings.length}`,
      ...(filterLabel ? [`Signal filter: ${filterLabel}`] : []),
      ...(plan.requirePositiveAndNegative ? ["Signal logic: requires at least one positive AND one negative buying signal"] : []),
      `High-signal summaries: ${high.length}`,
      `Medium-signal summaries: ${medium.length}`,
      `Most common signals: ${signalCounts.slice(0, 8).map(item => `${item.label} (${item.count})`).join(", ") || "None"}`
    ],
    calculations: [],
    patterns: hasEvidence
      ? signalCounts.slice(0, 6).map(item => `${item.label} appeared in ${item.count} call summaries.`)
      : [],
    inferences: hasEvidence
      ? top.slice(0, 5).map(row => {
          const positives = row.callSignals?.positiveSignals?.map(item => item.label).join(", ") || "limited positive evidence";
          const negatives = row.callSignals?.negativeSignals?.map(item => item.label).join(", ") || "no detected negative signal";
          return `${row.account} / ${row.company}: ${row.callSignals?.level || "Low"} commercial signal. Positives: ${positives}. Negatives: ${negatives}.`;
        })
      : ["No call summaries fall inside the selected period and filters. That is insufficient evidence to judge whether any calls were promising; it does not prove that no promising calls existed."],
    recommendations: hasEvidence
      ? ["Review the highest-signal summaries first and validate whether the inferred requirement/RFQ signal is still current."]
      : ["Broaden the period or remove account/SDR/signal filters, then run the analysis again."],
    rows: top,
    recordIds: top.map(row => row.id),
    summary: hasEvidence
      ? `${meetings.length} summaries analysed; ${high.length} high signal.`
      : "No call-summary evidence matched the selected period and filters.",
    memorySummary: `${plan.period.label}; ${dateBasisLabel}; call summaries=${meetings.length}; high=${high.length}; filters=${filterLabel || "none"}; top signals=${signalCounts.slice(0, 5).map(item => item.label).join(",")}`,
    metadata: {
      meetings,
      high,
      medium,
      signalCounts,
      top,
      evidenceCount: meetings.length,
      hasEvidence,
      dateBasis,
      requestedSignals: [...requestedSignals]
    }
  };
}

function matchesRequestedCallSignals(row, requestedSignals, requirePositiveAndNegative = false) {
  const signals = row.callSignals?.signals || [];
  const positive = row.callSignals?.positiveSignals || [];
  const negative = row.callSignals?.negativeSignals || [];
  const keys = new Set(signals.map(item => item.key).filter(Boolean));

  if (requirePositiveAndNegative && !(positive.length > 0 && negative.length > 0)) {
    return false;
  }

  if (!requestedSignals.size) return true;

  return [...requestedSignals].some(key => {
    if (key === "__negative__") return negative.length > 0;
    if (keys.has(key)) return true;
    return positive.some(item => item.key === key) || negative.some(item => item.key === key);
  });
}

function signalLabelFromKey(key) {
  const labels = {
    rfqMentioned: "RFQ mentioned",
    ndaMentioned: "NDA mentioned",
    currentRequirement: "Current requirement",
    futureRequirement: "Future requirement",
    openToSuppliers: "Open to new suppliers",
    pricingDiscussion: "Pricing discussion",
    volumeSpecified: "Volume specified",
    materialSpecified: "Material specified",
    commoditySpecified: "Commodity specified",
    partSpecified: "Specific part specified",
    noCurrentRequirement: "No current requirement",
    notOnboardingSuppliers: "Not onboarding/changing suppliers",
    __negative__: "Negative/objection signal"
  };
  return labels[key] || key;
}

export function runManagementBrief(snapshot, plan, env) {
  const base = runPeriodBrief(snapshot, plan);
  const qbos = base.metadata.currentQbos;
  const byAccount = base.metadata.accountCounts;
  const bySdr = base.metadata.sdrCounts;
  const target = Number(env.CHUCK_QBO_MONTHLY_TARGET || 0);
  const today = todayKeyInZone(plan.displayTimeZone || "America/Chicago");
  const elapsedDays = today < plan.period.startDate
    ? 0
    : Math.min(daysInclusive(plan.period.startDate, plan.period.endDate), daysInclusive(plan.period.startDate, today));
  const totalDays = daysInclusive(plan.period.startDate, plan.period.endDate);
  const projection = elapsedDays > 0 ? Math.round(qbos.length / elapsedDays * totalDays) : qbos.length;
  const concentration = qbos.length
    ? byAccount.slice(0, 3).reduce((sum, item) => sum + item.count, 0) / qbos.length
    : 0;

  const facts = [
    ...base.facts,
    `Projected period-end QBOs at current booked-date pace: ${projection}`,
    `Top-three account concentration: ${formatPercent(concentration)}`
  ];

  if (target > 0) {
    facts.push(`Target: ${target}; actual: ${qbos.length}; attainment: ${formatPercent(percentage(qbos.length, target))}; projected attainment: ${formatPercent(percentage(projection, target))}.`);
  }

  const recommendations = [...base.recommendations];
  if (target > 0 && projection < target) {
    recommendations.push(`Current projection is ${target - projection} below target; investigate the largest negative account and SDR drivers.`);
  }
  if (concentration >= 0.5) {
    recommendations.push("Results are highly concentrated in the top three accounts; diversify the active account pipeline.");
  }

  return {
    ...base,
    kind: "management-brief",
    title: `Management brief — ${plan.period.label}`,
    facts,
    calculations: [
      ...base.calculations,
      `Elapsed calendar days used for projection: ${elapsedDays}/${totalDays}`,
      `Projected QBOs: ${projection}`,
      `Top SDRs: ${topNames(bySdr)}`,
      `Top accounts: ${topNames(byAccount)}`
    ],
    recommendations,
    summary: `${qbos.length} QBOs; projection ${projection}${target ? ` vs target ${target}` : ""}.`,
    memorySummary: `${plan.period.label}; qbos=${qbos.length}; projection=${projection}; target=${target || "not-set"}; concentration=${formatPercent(concentration)}`,
    metadata: { ...base.metadata, target, projection, elapsedDays, totalDays, concentration }
  };
}

export function runDataQuality(snapshot, plan, config) {
  const issues = [];
  const meetings = snapshot.meetings || [];
  const qbos = snapshot.qbos || [];
  const seenIds = new Map();

  for (const record of [...meetings, ...(snapshot.nonMeetingQbos || [])]) {
    if (seenIds.has(record.id)) {
      issues.push(issue("duplicate-response-id", "error", `${record.id} appears more than once (${seenIds.get(record.id)} and ${record.sourceRef}).`, record));
    } else {
      seenIds.set(record.id, record.sourceRef);
    }

    if (!record.account) issues.push(issue("missing-account", "error", `${record.sourceRef} is missing Account.`, record));
    if (!record.sdrName) issues.push(issue("unmapped-sdr", "warning", `${record.sourceRef} could not map SDR identity from ${record.email || "blank email"}.`, record));
  }

  for (const meeting of meetings) {
    if (!meeting.bookedDate) issues.push(issue("missing-booked-date", "error", `${meeting.sourceRef} is missing Booked Date, so QBO achievement-period reporting cannot place it on a date.`, meeting));
    if (!meeting.actualDate) issues.push(issue("missing-actual-date", "error", `${meeting.sourceRef} is missing Actual Date.`, meeting));
    if (!Number.isFinite(meeting.meetingMinutes)) issues.push(issue("missing-meeting-time", "error", `${meeting.sourceRef} has an invalid Meeting Time.`, meeting));
    if (meeting.verdict && meeting.inviteAccepted !== null) {
      const conflict =
        meeting.currentStatus === "Accepted" && meeting.inviteAccepted === false ||
        meeting.currentStatus === "Not Accepted" && meeting.inviteAccepted === true;
      if (conflict) issues.push(issue("calendar-status-conflict", "warning", `${meeting.sourceRef}: Verdict (${meeting.currentStatus}) conflicts with Invite Accepted. Verdict is being trusted.`, meeting));
    }
  }

  const active = meetings.filter(row => row.blocksCapacity && Number.isFinite(row.startEpoch));
  const slotGroups = new Map();
  for (const meeting of active) {
    const key = `${meeting.startEpoch}`;
    if (!slotGroups.has(key)) slotGroups.set(key, []);
    slotGroups.get(key).push(meeting);
  }

  for (const group of slotGroups.values()) {
    if (group.length > config.maxMeetingsPerSlot) {
      issues.push(issue(
        "slot-over-capacity",
        "error",
        `${group[0].actualDate} at ${formatMinutes(group[0].meetingMinutes)}: ${group.length} active meetings; maximum ${config.maxMeetingsPerSlot}. Response IDs: ${group.map(row => row.responseId).join(", ")}.`,
        group
      ));
    }
    const accountCounts = countBy(group, row => normalizeName(row.account));
    for (const account of accountCounts.filter(item => item.name !== "Unknown" && item.count > 1)) {
      const accountMeetings = group.filter(row => normalizeName(row.account) === account.name);
      issues.push(issue(
        "duplicate-account-slot",
        "error",
        `${accountMeetings[0]?.account || account.name} has ${account.count} active meetings in the same slot on ${group[0].actualDate} at ${formatMinutes(group[0].meetingMinutes)}. Response IDs: ${accountMeetings.map(row => row.responseId).join(", ")}.`,
        accountMeetings
      ));
    }
  }

  const errors = issues.filter(item => item.severity === "error");
  const warnings = issues.filter(item => item.severity === "warning");

  return {
    kind: "data-quality",
    title: "QFR Truth Layer audit",
    basis: {
      rules: [
        "Verdict overrides Invite Accepted/Event",
        "Event=Yes has no status meaning",
        "Non-meeting source Actual Date may be blank; normalized date is Booked Date",
        `maximum ${config.maxMeetingsPerSlot} active meetings per slot`,
        "maximum 1 active meeting per account per slot"
      ]
    },
    facts: [
      `Errors: ${errors.length}`,
      `Warnings: ${warnings.length}`,
      `Total issues: ${issues.length}`,
      `Meeting rows checked: ${meetings.length}`,
      `Eligible QBOs checked: ${qbos.length}`
    ],
    calculations: [],
    patterns: [],
    inferences: [],
    recommendations: issues.length ? ["Resolve errors before relying on affected detailed reports; warnings remain visible but do not automatically remove records."] : [],
    rows: issues.slice(0, 30),
    recordIds: [...new Set(issues.flatMap(item => item.recordIds || [item.recordId]).filter(Boolean))],
    summary: `${errors.length} errors and ${warnings.length} warnings.`,
    memorySummary: `audit: errors=${errors.length}, warnings=${warnings.length}`,
    metadata: { issues, errors, warnings }
  };
}

export function runDrilldownLast(memory, snapshot, plan) {
  const last = memory?.lastResult;
  if (!last) {
    return clarification("history", "I don't have a previous result to drill into yet.");
  }

  const retainedIds = [...new Set((last.recordIds || []).filter(Boolean))];
  const requestedIds = [...new Set((plan?.selectedRecordIds || []).filter(Boolean))];
  const uniqueIds = requestedIds.length
    ? requestedIds.filter(id => retainedIds.includes(id))
    : retainedIds;
  const records = new Map((snapshot.allRecords || []).map(row => [row.id, row]));
  const rows = uniqueIds.map(id => records.get(id)).filter(Boolean);

  return {
    kind: "record-drilldown",
    title: `Records behind: ${last.title || "previous result"}`,
    basis: last.basis || {},
    facts: [
      last.summary || "Previous result retained in conversation memory.",
      requestedIds.length
        ? `Selected records from that result: ${rows.length}`
        : `Unique records behind that result: ${rows.length}`
    ],
    calculations: [],
    patterns: [],
    inferences: [],
    recommendations: [],
    rows,
    recordIds: uniqueIds,
    summary: last.summary || "",
    memorySummary: last.summary || "",
    metadata: {
      originalKind: last.kind || "",
      originalIntent: plan?.originalIntent || ""
    }
  };
}

export function runExplainLast(memory, snapshot) {
  const last = memory?.lastResult;
  if (!last) {
    return clarification("history", "I don't have a previous calculation in this conversation yet.");
  }

  const plan = memory?.activePlan || memory?.lastPlan || {};
  const records = new Map((snapshot.allRecords || []).map(row => [row.id, row]));
  const rows = (last.recordIds || []).map(id => records.get(id)).filter(Boolean).slice(0, 40);

  const previousTitle = String(last.title || last.kind || "previous result")
    .replace(/^How Chuck calculated:\s*/i, "")
    .trim();

  const filters = [];
  if (plan.accounts?.length) filters.push(`Account: ${plan.accounts.join(", ")}`);
  if (plan.people?.length) filters.push(`SDR/person: ${plan.people.join(", ")}`);
  if (plan.statuses?.length) filters.push(`Status/Verdict: ${plan.statuses.join(", ")}`);
  if (plan.qboTypes?.length) filters.push(`QBO type: ${plan.qboTypes.join(", ")}`);
  if (plan.ratingType) filters.push(`Rating type: ${plan.ratingType}`);
  if (plan.callSignalKeys?.length) filters.push(`Call signals: ${plan.callSignalKeys.join(", ")}`);
  if (plan.analysis?.groupBy) filters.push(`Group by: ${plan.analysis.groupBy}`);
  if (plan.analysis?.threshold) {
    const t = plan.analysis.threshold;
    filters.push(`Metric threshold: ${t.metric} ${t.operator} ${t.value}`);
  }
  if (plan.analysis?.minimumSampleSize) filters.push(`Minimum rated-call sample: n=${plan.analysis.minimumSampleSize}`);

  const basisLabel = last.basis?.dateBasisLabel ||
    (plan.dateBasis === "execution" ? "Meeting execution / Actual Date" : "QBO achievement / Booked Date");
  const period = plan.period?.startDate && plan.period?.endDate
    ? `${plan.period.startDate} to ${plan.period.endDate} (${plan.period.label || "selected period"})`
    : "Not explicitly constrained";

  return {
    kind: "explain-last",
    title: `How Chuck calculated: ${previousTitle}`,
    basis: last.basis || {},
    facts: [
      `Date basis: ${basisLabel}`,
      `Period: ${period}`,
      `Filters: ${filters.length ? filters.join(" · ") : "No additional entity/status/type filters"}`,
      last.summary || "Previous result retained in conversation memory."
    ],
    calculations: [
      `Records retained for drill-down: ${(last.recordIds || []).length}`,
      "Chuck uses deterministic code for counts, date windows, timezones and slot capacity; AI does not perform the arithmetic."
    ],
    patterns: [],
    inferences: [],
    recommendations: ["If the number is still wrong, specify whether you mean QBO achievement/Booked Date or meeting execution/Actual Date."],
    rows,
    recordIds: last.recordIds || [],
    summary: last.summary || "",
    memorySummary: last.summary || "",
    metadata: { methodology: true, filters, dateBasis: basisLabel, period }
  };
}

function filterMeetingsByPeriod(meetings, plan, period) {
  return meetings.filter(row =>
    matchesEntities(row, plan) && withinPeriod(row.actualDate, period)
  );
}

function typeMix(qbos) {
  const types = countBy(qbos, row => row.qboType);
  return types.map(item => `${item.name} ${item.count}`).join(" · ") || "No QBOs";
}

function statusCount(items, name) {
  return items.find(item => item.name === name)?.count || 0;
}

function buildPeriodInferences({ qboDelta, meetingDelta, show, noShow, rescheduled, signalCounts }) {
  const inferences = [];
  if (qboDelta < 0 && meetingDelta >= 0) {
    inferences.push("QBO achievement fell despite stable/rising meeting execution volume; the shortfall is not explained by meeting volume alone.");
  }
  if (qboDelta < 0 && meetingDelta < 0) {
    inferences.push("Lower meeting execution volume is one plausible contributor to the QBO decline, but upstream calling/research data would be needed to establish the root cause.");
  }
  if (noShow > show && show + noShow >= 4) {
    inferences.push("Meeting progression appears weak because recorded No Shows exceed Shows.");
  }
  if (rescheduled >= 3) {
    inferences.push("Rescheduling is a material operational pattern in this period.");
  }
  if (signalCounts.some(item => item.label === "No current requirement" && item.count >= 3)) {
    inferences.push("Several call summaries indicate no current requirement, which may reduce near-term conversion quality.");
  }
  return inferences;
}

function accountPatterns(meetings, statuses, highSignal, qboDelta) {
  const patterns = [];
  if (qboDelta !== 0) patterns.push(`QBO change versus previous comparable period: ${qboDelta > 0 ? "+" : ""}${qboDelta}.`);
  const rescheduled = statusCount(statuses, "Rescheduled");
  if (rescheduled) patterns.push(`${rescheduled} meetings are rescheduled or awaiting a new time.`);
  if (highSignal.length) patterns.push(`${highSignal.length} call summaries contain high commercial-signal patterns.`);
  if (meetings.length === 0) patterns.push("No meetings execute in the selected period.");
  return patterns;
}

function accountInferences(meetings, statuses, highSignal, qboDelta) {
  const inferences = [];
  const noShow = statusCount(statuses, "No Show");
  const show = statusCount(statuses, "Show");
  if (qboDelta < 0 && meetings.length > 0) inferences.push("The account is still active, so lower QBO output may reflect progression/quality rather than complete inactivity.");
  if (noShow > show && noShow >= 2) inferences.push("No Show outcomes are a stronger concern than meeting generation in this period.");
  if (highSignal.length > 0) inferences.push("At least one call summary suggests commercial potential; this remains an inference until NDA/RFQ or other confirmed outcome is recorded.");
  return inferences;
}

function accountRecommendations(meetings, statuses, highSignal, qboDelta) {
  const recommendations = [];
  if (statusCount(statuses, "Rescheduled") > 0) recommendations.push("Review the reschedule queue and secure new dates before adding more low-priority meetings.");
  if (highSignal.length) recommendations.push("Prioritize follow-up on the highest-signal call summaries and validate current requirements.");
  if (qboDelta < 0 && !highSignal.length) recommendations.push("Review recent call quality and prospect fit; QFR alone cannot determine whether the upstream issue is calls, contact quality or research supply.");
  return recommendations;
}

function sdrPatterns({ currentQbos, priorQbos, meetings, statuses, accounts }) {
  const patterns = [`QBO change versus prior period: ${currentQbos.length - priorQbos.length > 0 ? "+" : ""}${currentQbos.length - priorQbos.length}.`];
  if (accounts.length) patterns.push(`Most productive account: ${accounts[0].name} (${accounts[0].count}).`);
  if (meetings.length) patterns.push(`Meeting outcome mix: ${topNames(statuses, 10)}.`);
  return patterns;
}

function sdrInferences({ currentQbos, priorQbos, meetings, statuses, highSignal }) {
  const inferences = [];
  if (currentQbos.length < priorQbos.length && meetings.length >= currentQbos.length) {
    inferences.push("The decline may be more related to conversion/approval mix than a total absence of meeting activity.");
  }
  if (statusCount(statuses, "No Show") > statusCount(statuses, "Show")) {
    inferences.push("Meeting outcomes suggest confirmation/progression may be limiting realised results.");
  }
  if (highSignal.length) inferences.push("Some calls contain strong commercial signals that may deserve priority follow-up.");
  return inferences;
}

function sdrRecommendations({ statuses, highSignal, qboDelta }) {
  const recommendations = [];
  if (statusCount(statuses, "No Show") >= 2) recommendations.push("Strengthen pre-meeting confirmation for the upcoming pipeline.");
  if (statusCount(statuses, "Rescheduled") >= 2) recommendations.push("Close pending reschedules before the pipeline ages further.");
  if (highSignal.length) recommendations.push("Work the high-signal call-summary follow-ups before colder activity.");
  if (qboDelta < 0 && !recommendations.length) recommendations.push("Compare account mix and call-summary quality with the prior period before concluding the issue is activity volume.");
  return recommendations;
}

function effectivePeriodDays(period, timeZone = "America/Chicago") {
  if (!period?.startDate || !period?.endDate) return 0;
  const today = todayKeyInZone(timeZone);
  if (today < period.startDate) return 0;
  const effectiveEnd = today < period.endDate ? today : period.endDate;
  return daysInclusive(period.startDate, effectiveEnd);
}

function issue(type, severity, message, recordOrRecords) {
  const records = (Array.isArray(recordOrRecords) ? recordOrRecords : [recordOrRecords])
    .filter(Boolean);
  const recordIds = [...new Set(records.map(record => record?.responseId || record?.id || "").filter(Boolean))];
  const sourceRefs = [...new Set(records.map(record => record?.sourceRef || "").filter(Boolean))];

  return {
    type,
    severity,
    message,
    recordId: recordIds[0] || "",
    recordIds,
    sourceRef: sourceRefs[0] || "",
    sourceRefs
  };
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
