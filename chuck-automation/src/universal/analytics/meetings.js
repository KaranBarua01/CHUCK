// ======================================================
// CHUCK V3.1.2 / PHASE 1 - MEETING REPORTING
// ======================================================
// Default meeting questions use Actual Date (aligned/scheduled meetings).
// Explicit "meetings booked" questions use Booked Date.
// Final outcome always comes from canonical Verdict interpretation. Explicit
// historical-reschedule wording can separately inspect reschedule history.
// ======================================================

import {
  formatMeetingLine,
  matchesEntities,
  withinPeriod,
  countBy,
  topNames
} from "./helpers.js";

import {
  timeWindowEpochs
} from "./query.js";

import {
  canonicalOutcomeLabel,
  canonicalOutcomeOf,
  normalizeVerdict
} from "../../brains/truth/canonicalRecord.js";

import {
  deriveMeetingStatus,
  meetingStatusBucket
} from "../../brains/truth/status.js";

export function runMeetingSearch(snapshot, plan) {
  const dateBasis = plan.dateBasis === "achievement" ? "achievement" : "execution";
  const dates = plan.dates?.length
    ? plan.dates
    : null;
  const statuses = plan.statuses || [];
  const rawVerdictFamilies = plan.rawVerdictFamilies || [];
  const intervals = dateBasis === "execution" ? buildIntervals(plan, dates) : [];

  const sourceMeetings = (snapshot.meetings || []).map(meeting => enrichMeetingStatus(meeting, plan));
  const meetings = sourceMeetings
    .filter(meeting => {
      if (!matchesEntities(meeting, plan)) return false;
      if (!matchesMeetingStatuses(meeting, statuses, plan.question)) return false;
      if (rawVerdictFamilies.length && !rawVerdictFamilies.includes(meeting.__meetingStatusTruth?.rawVerdictFamily)) return false;

      const meetingDate = dateBasis === "achievement"
        ? meeting.bookedDate || meeting.achievementDate
        : meeting.actualDate || meeting.executionDate;

      if (dates) {
        if (!dates.includes(meetingDate)) return false;
      } else if (!withinPeriod(meetingDate, plan.period)) {
        return false;
      }

      if (intervals.length && Number.isFinite(meeting.startEpoch)) {
        if (!intervals.some(interval => meeting.startEpoch >= interval.startEpoch && meeting.startEpoch < interval.endEpoch)) {
          return false;
        }
      }

      if (/\b(active|upcoming)\b/i.test(plan.question) && !meeting.blocksCapacity) {
        return false;
      }

      return true;
    })
    .sort((a, b) => {
      if (dateBasis === "achievement") {
        return String(a.bookedDate || "").localeCompare(String(b.bookedDate || "")) ||
          (a.startEpoch || 0) - (b.startEpoch || 0);
      }
      return (a.startEpoch || 0) - (b.startEpoch || 0);
    });

  const byStatus = countBy(meetings, row => meetingStatusBucket(row, statusOptions(plan)));
  const byAccount = countBy(meetings, row => row.account);
  const bySdr = countBy(meetings, row => row.sdrName);
  const historicalReschedule = statuses.includes("Rescheduled") && asksForHistoricalReschedule(plan.question);
  const annotateRescheduleHistory = plan.annotateRescheduleHistory === true;
  // Cancelled remains canonical NO_SHOW for analytics. When the user
  // explicitly requests the raw Cancelled subset, only the presentation copy
  // gets a literal Cancelled label so the answer does not misleadingly render
  // those rows as ordinary No Shows.
  const literalCancelledDisplay = rawVerdictFamilies.includes("CANCELLED") && !plan.statusAggregation;
  const presentationMeetings = literalCancelledDisplay
    ? meetings.map(row => ({ ...row, currentStatus: "Cancelled", status: "Cancelled", literalRawVerdictDisplay: true }))
    : meetings;
  const displayMeetings = annotateRescheduleHistory
    ? presentationMeetings.map(row => ({
        ...row,
        rescheduleHistoryAnnotated: true,
        wasPreviouslyRescheduled: Boolean(
          row.wasRescheduled ||
          row.eventHistory === "Rescheduled" ||
          String(row.event || "").trim().toLowerCase() === "rescheduled"
        )
      }))
    : presentationMeetings;
  const statusGrouping = asksForStatusBreakdown(plan.question);
  const statusAggregation = buildStatusAggregation(meetings, plan.statusAggregation);
  const countOnly = plan.questionFunction === "count";
  const groupedRows = statusGrouping
    ? byStatus.map(item => ({ status: item.name, count: item.count }))
    : statusAggregation || countOnly
      ? []
      : displayMeetings.slice(0, 40);
  const dateBasisLabel = dateBasis === "achievement"
    ? "Meeting booking / Booked Date"
    : "Meeting schedule / Actual Date";

  return {
    kind: "meeting-search",
    title: `${dateBasis === "achievement" ? "QFR meetings booked" : "QFR meetings"} — ${dates?.length ? dates.join(", ") : plan.period.label}`,
    basis: {
      dateBasis,
      dateBasisLabel,
      period: plan.period,
      dates: dates || [],
      statuses,
      rawVerdictFamilies,
      statusRule: historicalReschedule
        ? "Historical reschedule filter uses reschedule history; final outcome filters use canonical Verdict outcome"
        : annotateRescheduleHistory
          ? "Outcome filter uses canonical Verdict outcome; reschedule history is annotated separately"
          : "Outcome filters use canonical Verdict outcome",
      displayTimeZone: plan.displayTimeZone,
      timeWindow: plan.timeWindow
    },
    facts: [
      `Date basis: ${dateBasisLabel}`,
      `Meetings found: ${meetings.length}`,
      `Status mix: ${topNames(byStatus, 10)}`,
      `Top accounts: ${topNames(byAccount)}`,
      `Top SDRs: ${topNames(bySdr)}`
    ],
    calculations: [],
    patterns: [],
    inferences: [],
    recommendations: [],
    rows: groupedRows,
    recordIds: meetings.map(row => row.id),
    summary: `${meetings.length} meetings; ${topNames(byStatus, 6)}.`,
    memorySummary: `${meetings.length} meetings in ${dates?.join(", ") || plan.period.label}; dateBasis=${dateBasisLabel}; statuses=${topNames(byStatus, 10)}`,
    metadata: { meetings, byStatus, byAccount, bySdr, dateBasis, historicalReschedule, annotateRescheduleHistory, statusGrouping, rawVerdictFamilies, statusAggregation, countOnly }
  };
}

function buildStatusAggregation(meetings, aggregation) {
  if (aggregation?.kind !== "canonical_with_raw_subset") return null;
  const canonicalOutcome = String(aggregation.canonicalOutcome || "No Show");
  const rawVerdictFamily = String(aggregation.rawVerdictFamily || "CANCELLED");
  const subsetCount = meetings.filter(row => row.__meetingStatusTruth?.rawVerdictFamily === rawVerdictFamily).length;
  const rawNoShowCount = meetings.filter(row => row.__meetingStatusTruth?.rawVerdictFamily === "NO_SHOW").length;
  return {
    canonicalOutcome,
    canonicalCount: meetings.length,
    rawVerdictFamily,
    subsetCount,
    rawNoShowCount
  };
}

export function meetingRowsToLines(rows, timeZone) {
  return rows.map(row => {
    const base = formatMeetingLine(row, timeZone);
    if (!row.rescheduleHistoryAnnotated) return base;
    return `${base} · Previously rescheduled: ${row.wasPreviouslyRescheduled ? "Yes" : "No"}`;
  });
}

function matchesMeetingStatuses(meeting, statuses, question) {
  const truth = meeting.__meetingStatusTruth || deriveMeetingStatus(meeting);
  const text = String(question || "");

  if (asksForNeedsVerdictUpdate(text) && !truth.needsVerdictUpdate) return false;
  if (asksForReschedulePending(text) && truth.rescheduleState !== "Reschedule Pending") return false;

  const wantsHistorical = asksForHistoricalReschedule(text);
  const wantsFinalShowAfterReschedule = asksForRescheduledThenShow(text);
  if (wantsHistorical && !truth.wasRescheduled) return false;
  if (wantsFinalShowAfterReschedule && truth.finalOutcome !== "SHOW") return false;

  if (!statuses.length) return true;

  // If the query explicitly asks for reschedule history plus a terminal final
  // outcome, the Rescheduled token is a history predicate and the terminal
  // token is the outcome predicate.
  const effective = wantsHistorical
    ? statuses.filter(status => status !== "Rescheduled")
    : statuses;
  if (!effective.length) return true;

  return effective.every(status => matchesCanonicalStatus(meeting, status, truth));
}

function matchesCanonicalStatus(meeting, status, truth = meeting.__meetingStatusTruth || deriveMeetingStatus(meeting)) {
  if (status === "Show") return truth.finalOutcome === "SHOW";
  if (status === "No Show") return truth.finalOutcome === "NO_SHOW";
  if (status === "Cancelled") return truth.finalOutcome === "NO_SHOW" && truth.rawVerdictFamily === "CANCELLED";
  if (status === "Declined") return truth.finalOutcome === "DECLINED";
  if (status === "Not Accepted") return truth.finalOutcome === "NOT_ACCEPTED" || truth.operationalStatus === "Not Accepted";
  if (status === "Rescheduled") return truth.operationalStatus === "Rescheduled" && !truth.needsVerdictUpdate;
  if (status === "Reschedule Pending") return truth.rescheduleState === "Reschedule Pending";
  if (status === "Needs Verdict Update") return truth.needsVerdictUpdate === true;
  if (status === "Pending") return ["Pending", "Scheduled Today", "Confirmed"].includes(truth.operationalStatus) && !truth.needsVerdictUpdate;
  if (status === "Accepted") return truth.operationalStatus === "Accepted";
  if (status === "Confirmed on Call") return truth.operationalStatus === "Confirmed on Call" || truth.operationalStatus === "Confirmed";
  return String(truth.operationalStatus || meeting?.currentStatus || meeting?.status || "") === status;
}

function enrichMeetingStatus(meeting, plan = {}) {
  const truth = deriveMeetingStatus(meeting, statusOptions(plan));
  return {
    ...meeting,
    __meetingStatusTruth: truth,
    finalOutcome: truth.finalOutcome,
    finalOutcomeLabel: truth.finalOutcomeLabel,
    currentStatus: truth.operationalStatus,
    status: truth.operationalStatus,
    wasRescheduled: truth.wasRescheduled,
    rescheduleState: truth.rescheduleState,
    needsVerdictUpdate: truth.needsVerdictUpdate,
    dataQualityReason: truth.dataQualityReason,
    blocksCapacity: meeting.blocksCapacity
  };
}

function statusOptions(plan = {}) {
  return Number.isFinite(Number(plan?.now)) ? { now: Number(plan.now) } : {};
}

function asksForHistoricalReschedule(question) {
  const text = String(question || "");
  return /\b(?:previously|historically|history|ever|was\s+rescheduled\s+before|had\s+been\s+rescheduled|were\s+previously\s+rescheduled|originally\s+rescheduled|had\s+previously\s+been\s+rescheduled)\b/i.test(text) || asksForRescheduledThenShow(text);
}

function asksForRescheduledThenShow(question) {
  return /\brescheduled\b.*\b(?:later|eventually|finally)\b.*\bshow(?:ed)?\b|\brescheduled\b.*\b(?:became|ended\s+as)\s+show\b/i.test(String(question || ""));
}

function asksForCurrentReschedule(question) {
  return /\b(?:currently|current\s+status|still)\s+reschedul/i.test(String(question || ""));
}

function asksForReschedulePending(question) {
  return /\b(?:reschedule\s+pending|waiting\s+for\s+(?:a\s+)?(?:new\s+)?(?:reschedule\s+)?date|waiting\s+for\s+(?:a\s+)?new\s+reschedule\s+date)\b/i.test(String(question || ""));
}

function asksForNeedsVerdictUpdate(question) {
  return /\b(?:needs?|need|requiring|requires?)\s+(?:a\s+)?verdict\s+update\b|\bstatus\s+(?:needs?|requires?)\s+(?:an?\s+)?update\b/i.test(String(question || ""));
}

function asksForStatusBreakdown(question) {
  const text = String(question || "");
  return /\bbreak\b[^.!?]{0,120}\bdown\s+by\s+status\b/i.test(text) ||
    /\b(?:breakdown\s+by\s+status|status\s+(?:mix|breakdown)|group\s+(?:meetings?\s+)?by\s+status)\b/i.test(text);
}

function buildIntervals(plan, dates) {
  if (!plan.timeWindow?.explicitStart && !plan.timeWindow?.explicitEnd) return [];

  const dateList = dates?.length
    ? dates
    : plan.period.kind === "day"
      ? [plan.period.startDate]
      : [];

  return dateList.map(date => timeWindowEpochs(date, plan.timeWindow));
}
