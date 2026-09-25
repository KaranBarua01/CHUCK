// ======================================================
// CHUCK 3.3.0-alpha.2.5 / PHASE 1 - TRUSTED ANALYTICAL TOOL EXECUTOR
// ======================================================

import {
  runQboComparison,
  runQboSummary
} from "./qbo.js";

import {
  runMeetingSearch
} from "./meetings.js";

import {
  runMeetingSignalSearch
} from "./meetingSignals.js";

import {
  runSlotSearch
} from "./slots.js";

import {
  runRatingInsight
} from "./ratings.js";

import {
  runUniversalAnalysis
} from "./universal.js";

import {
  runTemporalLookup
} from "./temporal.js";

import {
  runOrganizationLookup
} from "./organization.js";

import {
  runAccountInsight,
  runCallInsight,
  runDataQuality,
  runDrilldownLast,
  runExplainLast,
  runManagementBrief,
  runPeriodBrief,
  runSdrInsight
} from "./insights.js";

export function executeBusinessPlan(snapshot, plan, config, env, memory) {
  if (plan?.clarification?.message) {
    return planClarification(plan);
  }

  if (requiresIncentiveEligibilityRules(plan)) {
    return incentiveRulesPending(plan);
  }

  switch (plan.intent) {
    case "qbo_summary":
      return runQboSummary(snapshot, plan);

    case "qbo_compare":
      return runQboComparison(snapshot, plan);

    case "meeting_search":
      return runMeetingSearch(snapshot, plan);

    case "meeting_signal_search":
      return runMeetingSignalSearch(snapshot, plan, memory);

    case "slot_search":
      return runSlotSearch(snapshot, plan, config);

    case "account_insight":
      return runAccountInsight(snapshot, plan);

    case "sdr_insight":
      return runSdrInsight(snapshot, plan);

    case "universal_analysis":
      return runUniversalAnalysis(snapshot, plan);

    case "temporal_lookup":
      return runTemporalLookup(snapshot, plan);

    case "organization_lookup":
      return runOrganizationLookup(snapshot, plan);

    case "call_insight":
      return runCallInsight(snapshot, plan);

    case "data_quality":
      return runDataQuality(snapshot, plan, config);

    case "management_brief":
      return runManagementBrief(snapshot, plan, env);

    case "rating_insight":
      return runRatingInsight(snapshot, plan);

    case "explain_last":
      return runExplainLast(memory, snapshot);

    case "drilldown_last":
      return runDrilldownLast(memory, snapshot, plan);

    case "period_brief":
    default:
      return runPeriodBrief(snapshot, plan);
  }
}

function planClarification(plan) {
  const message = plan.clarification.message;
  return {
    kind: "clarification",
    title: "Need one detail",
    basis: {
      period: plan.period,
      ambiguity: plan.clarification.field || "meaning"
    },
    facts: [message],
    calculations: [],
    patterns: [],
    inferences: [],
    recommendations: [],
    rows: [],
    recordIds: [],
    summary: message,
    memorySummary: message,
    pendingField: plan.clarification.field || "meaning",
    metadata: {}
  };
}



function requiresIncentiveEligibilityRules(plan) {
  const incentiveRequested =
    plan?.period?.kind === "incentive-cycle" ||
    plan?.comparisonPeriod?.kind === "incentive-cycle";

  if (!incentiveRequested) return false;

  return [
    "qbo_summary",
    "qbo_compare",
    "account_insight",
    "sdr_insight",
    "period_brief",
    "management_brief"
  ].includes(plan.intent);
}

function incentiveRulesPending(plan) {
  const message = [
    "I understand the incentive-cycle calendar as the 26th through the 25th.",
    "I am not calculating incentive-qualified QBOs yet because the complete ‘positive response’ eligibility list has not been frozen.",
    "I will not guess which Accepted, Confirmed on Call, Rescheduled, NDA, RFQ, or other outcomes qualify."
  ].join(" ");

  return {
    kind: "clarification",
    title: "Incentive eligibility rule needed",
    basis: {
      period: plan.period,
      knownRule: "26th through 25th",
      unresolvedRule: "exact positive-response eligibility"
    },
    facts: [message],
    calculations: [],
    patterns: [],
    inferences: [],
    recommendations: [],
    rows: [],
    recordIds: [],
    summary: message,
    memorySummary: message,
    pendingField: "incentivePositiveResponseRules",
    metadata: {}
  };
}
