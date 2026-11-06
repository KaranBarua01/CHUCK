import { runAuditedAI } from '../ai/usageAudit.js';
import { resolveCanonicalAccountOwnership } from "../identity/ownership.js";
// ======================================================
// CHUCK 3.9.6 - SEMANTIC / NOVEL ANALYSIS PLANNER
// ======================================================
// The planner may decide HOW to analyze. It never calculates authoritative
// business numbers. Every returned plan is schema-controlled and validated
// before deterministic execution.
// ======================================================

import { getQfrConfig } from "../config.js";
import { parsePeriod, parseStatuses, previousComparablePeriod } from "../brains/analysis/query.js";
import { isDeterministicUniversalAnalysisRequest } from "../brains/analysis/universalQuery.js";
import { createQueryPlan, cloneQueryPlan } from "./queryPlan.js";
import { SOURCE_REGISTRY } from "./sourceRegistry.js";
import { semanticSchemaSummary } from "./semanticLayer.js";
import { claimIntelligenceToolCall } from "./budget.js";

const ANALYTICAL_NOUNS = /\b(?:meetings?|bookings?|qbos?|ratings?|rating|scores?|show\s*rate|no\s*shows?|outcomes?|accounts?|sdrs?|team\s+leads?|tls?|atls?|coe|apm|calls?|call\s+summar(?:y|ies)|prospects?|quality|completeness|missing|distribution|correlation|relationship|trend|change|pattern|performance)\b/i;
const ANALYTICAL_OPERATORS = /\b(?:how\s+many|count|average|avg|median|percentage|percent|share|rate|ratio|break\s+down|distribution|group|rank|most|least|highest|lowest|best|worst|compare|comparison|difference|gap|spread|relationship|correlat|outlier|unusual|often|missing|blank|filled|both|neither|only\s+one|complete|incomplete|changed?|moved?|movement|improve|trend|quality)\b/i;
const FOLLOW_UP_LANGUAGE = /^(?:no\b|no,|actually\b|i\s+meant\b|not\s+that\b|instead\b|only\b|use\b|break\s+that\b|break\s+it\b|what\s+about\b|and\b|then\b|show\s+all\b|show\s+(?:the\s+)?records?\b|which\s+records?\b|list\s+them\b|more\s+detail\b|why\??$|which\s+(?:month|week|day)\s+(?:is|has)\s+(?:the\s+)?worst\b|worst\s+(?:month|week|day)\b|which\s+sdrs?\b.*\b(?:caused|contributed|most)\b|who\s+contributed\s+most\b)/i;

export function classifyAnalyticalIntent(text, memory = null) {
  const value = String(text || "").trim();
  if (!value) return { intent: "NONE", route: "none", confidence: 0 };
  // Explicit, complete analytical questions beat stale conversation state.
  // Context inheritance is considered only after current-turn semantic intent.
  if (isLatestOutcomeQuestion(value)) return { intent: "LATEST_OUTCOME_EVENT", route: "intelligence-core", confidence: 1 };
  // Literal/canonical meeting-status filters and counts are already owned by
  // the deterministic Meeting engine. Keep them out of the ad-hoc planner so
  // raw Verdict constraints (notably Cancelled) cannot be dropped or widened.
  if (isDeterministicMeetingStatusRequest(value)) return { intent: "KNOWN_DETERMINISTIC", route: "deterministic", confidence: 1 };
  if (isOutcomeCountQuestion(value)) return { intent: "COUNT_OUTCOMES", route: "intelligence-core", confidence: 1 };
  if (isPresenceDistributionQuestion(value)) return { intent: "RATING_COMPLETENESS", route: "intelligence-core", confidence: 1 };
  if (isMissingFieldAnalysis(value)) return { intent: "MISSING_RATING_ANALYSIS", route: "intelligence-core", confidence: 1 };
  if (isRatingOutcomeRelationship(value)) return { intent: "RATING_OUTCOME_RELATIONSHIP", route: "intelligence-core", confidence: 1 };
  // Grouped/threshold/ranking requests that the deterministic Universal
  // Analysis grammar can fully represent must reach that engine through the
  // same live route instead of being captured by a looser Intelligence Core
  // rating heuristic. Specialized missing/relationship intents above retain
  // precedence.
  if (isDeterministicUniversalAnalysisRequest(value)) return { intent: "KNOWN_DETERMINISTIC", route: "deterministic", confidence: 1 };
  if (isHighRatedOutcomeQuestion(value)) return { intent: "HIGH_RATED_OUTCOME_ANALYSIS", route: "intelligence-core", confidence: 0.98 };
  if (isQualityVsVolumeQuestion(value)) return { intent: "QUALITY_VS_VOLUME", route: "intelligence-core", confidence: 0.98 };
  if (isManagementChangeQuestion(value)) return { intent: "MANAGEMENT_CHANGE_ANALYSIS", route: "intelligence-core", confidence: 0.95 };
  if (isCrossSourceInvestigation(value)) return { intent: "CROSS_SOURCE_INVESTIGATION", route: "intelligence-core", confidence: 0.95 };

  // Existing deterministic handlers stay fast only when their actual contract
  // matches. This check is intentionally after the semantic contracts above.
  if (looksLikeKnownFastPath(value)) return { intent: "KNOWN_DETERMINISTIC", route: "deterministic", confidence: 1 };

  if (memory?.activePlan?.intent === "ad_hoc_analysis" && FOLLOW_UP_LANGUAGE.test(value)) {
    return { intent: "FOLLOW_UP_ANALYSIS", route: "intelligence-core", confidence: 1 };
  }

  const questionLike = /^(?:which|what|how|are|does|do|did|across|for\s+all|look\s+at|compare|rank|show|tell\s+me)\b/i.test(value) || /\?$/.test(value);
  if (ANALYTICAL_NOUNS.test(value) && (ANALYTICAL_OPERATORS.test(value) || questionLike) && hasMultipleSemanticConcepts(value)) {
    return { intent: "AD_HOC_ANALYSIS", route: "intelligence-core", confidence: 0.8 };
  }
  return { intent: "NONE", route: "none", confidence: 0 };
}

export function shouldUseIntelligenceCore(text, memory = null) {
  return classifyAnalyticalIntent(text, memory).route === "intelligence-core";
}

export async function generateAdHocPlan(context, snapshot, memory = null, options = {}) {
  const text = String(context?.text || "").trim();
  const existing = memory?.activePlan?.intent === "ad_hoc_analysis"
    ? memory.activePlan.queryPlan || null
    : null;

  if (existing && FOLLOW_UP_LANGUAGE.test(text)) {
    const transformed = transformFollowUpPlan(text, existing, context, { ...options, memory, snapshot });
    if (transformed) return transformed;
  }

  const deterministic = buildSemanticPlan(text, context, { ...options, memory, snapshot });
  if (deterministic) return deterministic;

  const config = getQfrConfig(context?.env || {});
  if (config.aiEnabled && context?.env?.AI) {
    const aiPlan = await planWithWorkersAI(context, snapshot, memory, options).catch(error => {
      console.warn("Chuck Intelligence Core AI planner failed:", error);
      return null;
    });
    if (aiPlan) return aiPlan;
  }

  return createQueryPlan({
    objective: "Novel analytical request",
    question: text,
    datasets: [],
    metrics: [],
    unresolved: [{
      type: "planner",
      reason: "I understand this is an analytical question, but I could not construct a safe typed plan from the currently enabled planner capabilities."
    }],
    planner: { source: "safe-failure", confidence: 0 }
  });
}

export async function repairAdHocPlan(context, snapshot, plan, validationErrors, memory = null) {
  const config = getQfrConfig(context?.env || {});
  if (!config.aiEnabled || !context?.env?.AI) return deterministicRepair(plan, validationErrors);

  const repaired = await planWithWorkersAI(context, snapshot, memory, {
    repairPlan: plan,
    validationErrors,
    maxTokens: 1800
  }).catch(error => {
    console.warn("Chuck Intelligence Core AI repair failed:", error);
    return null;
  });
  return repaired || deterministicRepair(plan, validationErrors);
}

export function transformFollowUpPlan(text, existingPlan, context, options = {}) {
  const lower = normalize(text);
  const memory = options.memory || null;
  const plan = cloneQueryPlan(existingPlan);
  plan.question = String(text || "").trim();
  plan.plan_id = undefined;
  const config = getQfrConfig(context?.env || {});

  // "Break that down by month. Use Booked Date."
  const dateBasis = /\bbooked\s+date\b|\bbooking\s+date\b/i.test(text)
    ? "booked_date"
    : /\bactual\s+date\b|\bmeeting\s+date\b/i.test(text)
      ? "actual_date"
      : "";
  const bucket = /\bby\s+(day|week|month|quarter|year)\b|\bbreak\s+(?:that|it)\s+down\s+by\s+(day|week|month|quarter|year)\b/i.exec(text);
  if (bucket) {
    const unit = (bucket[1] || bucket[2]).toLowerCase();
    const field = dateBasis || plan.scope?.period?.date_field || inferDateBasisFromPlan(plan);
    const name = `${field}_${unit}`;
    if (!(plan.derived_fields || []).some(item => item.name === name)) {
      plan.derived_fields = [...(plan.derived_fields || []), {
        name,
        type: "category",
        operation: "date_bucket",
        field,
        unit
      }];
    }
    const existingGroups = plan.group_by || [];
    // Date bucket comes first, existing categorical analysis remains nested.
    plan.group_by = [name, ...existingGroups.filter(item => item !== name)];
    if (plan.scope?.period && dateBasis) plan.scope.period.date_field = dateBasis;
    plan.base_result_id = memory?.lastResult?.resultId || memory?.lastResult?.metadata?.result_id || "";
    plan.followup_patch = { modifications: { group_by: [...plan.group_by], date_basis: field }, preserved: { population: true, metric: true, classifications: true } };
    plan.explanation = `Preserved prior analysis and added ${unit} grouping using ${field}.`;
    plan.planner = { source: "follow-up-transform", confidence: 1, replan_count: Number(plan?.planner?.replan_count || 0) };
    return createQueryPlan(plan);
  }

  if (dateBasis) {
    if (plan.scope?.period) plan.scope.period.date_field = dateBasis;
    plan.explanation = `Preserved prior analysis and changed date basis to ${dateBasis}.`;
    plan.planner = { source: "follow-up-transform", confidence: 1, replan_count: Number(plan?.planner?.replan_count || 0) };
    return createQueryPlan(plan);
  }

  // "Which month is worst?" after a rating-completeness distribution.
  if (/\bwhich\s+(?:month|week|day)\s+(?:is|has)\s+(?:the\s+)?worst\b|\bworst\s+(?:month|week|day)\b/i.test(text)) {
    const dateDerived = (plan.derived_fields || []).find(item => item.operation === "date_bucket");
    const presence = (plan.derived_fields || []).find(item => item.operation === "presence_bucket");
    if (dateDerived && presence) {
      plan.group_by = [dateDerived.name];
      plan.metrics = [
        { id: "total_meetings", label: "Meetings", operation: "count_distinct", field: "response_id" },
        {
          id: "incomplete_rate",
          label: "Incomplete rating %",
          operation: "rate",
          numerator_filter: { field: presence.name, operator: "neq", value: "both" },
          denominator_scope: "group"
        }
      ];
      plan.sort = { field: "incomplete_rate", direction: "desc" };
      plan.limit = 12;
      plan.explanation = "Interpreted 'worst' as highest percentage of meetings with incomplete rating coverage.";
      plan.assumptions = unique([...(plan.assumptions || []), "Worst rating completeness = highest incomplete percentage."]);
      plan.planner = { source: "follow-up-transform", confidence: 1, replan_count: Number(plan?.planner?.replan_count || 0) };
      return createQueryPlan(plan);
    }
  }

  // "Which SDRs caused most of that?" after selecting the worst date bucket.
  if (/\bwhich\s+sdrs?\b.*\b(?:caused|contributed|most)\b|\bwho\s+contributed\s+most\b/i.test(text)) {
    const dateDerived = (plan.derived_fields || []).find(item => item.operation === "date_bucket");
    const presence = (plan.derived_fields || []).find(item => item.operation === "presence_bucket");
    const topRow = memory?.lastResult?.analysisRows?.[0] || null;
    const selectedBucket = dateDerived ? topRow?.group?.[dateDerived.name] : "";
    if (dateDerived && presence && selectedBucket) {
      plan.scope = plan.scope || { all_available: false, period: null, filters: [] };
      plan.scope.filters = [
        ...(plan.scope.filters || []).filter(filter => filter.field !== dateDerived.name),
        { field: dateDerived.name, operator: "eq", value: selectedBucket },
        { field: presence.name, operator: "neq", value: "both" }
      ];
      plan.group_by = ["sdr"];
      plan.metrics = [{ id: "incomplete_meetings", label: "Incomplete meetings", operation: "count_distinct", field: "response_id" }];
      plan.sort = { field: "incomplete_meetings", direction: "desc" };
      plan.limit = 50;
      plan.explanation = `Preserved the selected worst period (${selectedBucket}), filtered incomplete ratings, and grouped by SDR.`;
      plan.planner = { source: "follow-up-transform", confidence: 1, replan_count: Number(plan?.planner?.replan_count || 0) };
      return createQueryPlan(plan);
    }
  }

  // Generic "now by SDR/account/TL/ATL" pivot.
  const by = lower.match(/\b(?:now\s+)?by\s+(sdr|account|coe|apm|atl|tl|team\s+lead)\b/);
  if (by) {
    plan.group_by = [canonicalGroupField(by[1])];
    plan.explanation = `Preserved prior analysis and pivoted group-by to ${plan.group_by[0]}.`;
    plan.planner = { source: "follow-up-transform", confidence: 1, replan_count: Number(plan?.planner?.replan_count || 0) };
    return createQueryPlan(plan);
  }

  // Corrections are replanned from the corrected sentence but inherit the
  // original period when the correction omits any date signal.
  if (/^(?:no\b|actually\b|i\s+meant\b|not\s+that\b|instead\b)/i.test(text)) {
    const fresh = buildSemanticPlan(text, context, { inheritedPeriod: plan.scope?.period || null, snapshot: options.snapshot || null, memory });
    if (fresh) return fresh;
  }

  return null;
}

export function buildSemanticPlan(text, context, options = {}) {
  const value = String(text || "").trim();
  const lower = normalize(value);
  const config = getQfrConfig(context?.env || {});
  const inheritedPeriod = options.inheritedPeriod || null;

  if (isLatestOutcomeQuestion(value)) {
    const outcome = requestedOutcome(value);
    const period = explicitPeriod(value, config.timezone, "actual_date") || inheritedPeriod;
    const executionEpoch = Number.isFinite(Number(context?.queryExecutionEpoch)) ? Number(context.queryExecutionEpoch) : Date.now();
    return createQueryPlan({
      objective: `Latest ${outcome}`,
      question: value,
      output_mode: "records",
      datasets: ["qfr_meetings"],
      scope: {
        all_available: !period,
        period,
        filters: [
          { field: "meeting_outcome", operator: "eq", value: outcome },
          { field: "meeting_datetime_epoch", operator: "lte", value: executionEpoch }
        ]
      },
      dedupe: [{ dataset: "qfr_meetings", key: "response_id", policy: "first" }],
      select: ["response_id", "prospect_company", "account", "sdr", "actual_date", "meeting_time_minutes", "timezone", "meeting_datetime_epoch", "meeting_outcome"],
      group_by: [],
      metrics: [],
      sort: { field: "meeting_datetime_epoch", direction: "desc" },
      dependencies: {
        critical_fields: ["response_id", "meeting_outcome", "actual_date", "meeting_time_minutes", "timezone", "meeting_datetime_epoch"],
        noncritical_fields: ["prospect_company", "account", "sdr"],
        optional_fields: []
      },
      limit: 1,
      explanation: `Filter canonical meeting outcome to ${outcome}, exclude effective meeting datetimes later than query execution time, then choose the most recent completed/past meeting using Actual Date plus timezone-normalized meeting time with Response ID as the deterministic tie-breaker.`,
      planner: { source: "semantic-primitive", confidence: 1 }
    });
  }

  if (isOutcomeCountQuestion(value)) {
    const period = explicitPeriod(value, config.timezone, "actual_date") || inheritedPeriod;
    return createQueryPlan({
      objective: "Show / No Show outcome counts",
      question: value,
      datasets: ["qfr_meetings"],
      scope: {
        all_available: !period,
        period,
        filters: [{ field: "meeting_outcome", operator: "in", values: ["Show", "No Show"] }]
      },
      dedupe: [{ dataset: "qfr_meetings", key: "response_id", policy: "first" }],
      select: ["response_id", "actual_date", "meeting_outcome"],
      group_by: ["meeting_outcome"],
      metrics: [{ id: "outcome_count", label: "Meetings", operation: "count_distinct", field: "response_id" }],
      sort: { field: "meeting_outcome", direction: "asc" },
      limit: 4,
      explanation: "Use Meeting Actual Date, restrict to recorded Show/No Show outcomes, deduplicate by Response ID, and count each outcome separately.",
      planner: { source: "semantic-primitive", confidence: 1 }
    });
  }

  if (isPresenceDistributionQuestion(value)) {
    const fields = detectRatingFields(value);
    const pair = fields.length >= 2 ? fields.slice(0, 2) : ["sdr_rating", "tl_rating"];
    const period = explicitPeriod(value, config.timezone, "booked_date") || inheritedPeriod;
    return createQueryPlan({
      objective: "Rating completeness distribution",
      question: value,
      datasets: ["qfr_meetings"],
      scope: {
        all_available: !period,
        period,
        filters: []
      },
      dedupe: [{ dataset: "qfr_meetings", key: "response_id", policy: "first" }],
      select: ["response_id", ...pair],
      derived_fields: [{
        name: "rating_coverage",
        type: "category",
        operation: "presence_bucket",
        fields: pair,
        labels: { both: "both", first_only: "sdr_only", second_only: "tl_only", neither: "neither" }
      }],
      group_by: ["rating_coverage"],
      metrics: [
        { id: "meeting_count", label: "Meetings", operation: "count_distinct", field: "response_id" },
        { id: "share_pct", label: "Share", operation: "percentage", denominator_scope: "all" }
      ],
      sort: null,
      limit: 10,
      explanation: "Deduplicate meetings by Response ID, derive rating coverage from SDR Rating + TL Rating, then count each mutually-exclusive category.",
      planner: { source: "semantic-primitive", confidence: 1 }
    });
  }

  if (isMissingFieldAnalysis(value)) {
    const missingField = /\bmissing\s+(?:the\s+)?(?:team\s+lead|tl)\s+ratings?\b/i.test(value) ? "tl_rating" : /\bmissing\s+sdr\s+ratings?\b/i.test(value) ? "sdr_rating" : "tl_rating";
    const group = detectGroup(value) || "sdr";
    const period = explicitPeriod(value, config.timezone, "booked_date") || inheritedPeriod;
    return createQueryPlan({
      objective: `Meetings missing ${missingField.replaceAll("_", " ")} by ${group}`,
      question: value,
      datasets: ["qfr_meetings"],
      scope: { all_available: !period, period, filters: [{ field: missingField, operator: "blank" }] },
      dedupe: [{ dataset: "qfr_meetings", key: "response_id", policy: "first" }],
      select: ["response_id", group, missingField],
      group_by: [group],
      metrics: [{ id: "missing_meetings", label: "Missing meetings", operation: "count_distinct", field: "response_id" }],
      sort: { field: "missing_meetings", direction: "desc" },
      limit: 250,
      explanation: `Filter ${missingField}=blank, group by ${group}, count unique Response IDs.`,
      planner: { source: "semantic-primitive", confidence: 1 }
    });
  }

  if (isRatingOutcomeRelationship(value)) {
    const ratingField = /\bsdr\s+ratings?\b/i.test(value) && !/\btl\s+ratings?|team\s+lead\s+ratings?/i.test(value) ? "sdr_rating" : "tl_rating";
    const period = explicitPeriod(value, config.timezone, "actual_date") || inheritedPeriod;
    return createQueryPlan({
      objective: `Show rate by ${ratingField.replaceAll("_", " ")}`,
      question: value,
      datasets: ["qfr_meetings"],
      scope: { all_available: !period, period, filters: [
        { field: ratingField, operator: "present" },
        { field: "meeting_outcome", operator: "in", values: ["Show", "No Show"] }
      ] },
      dedupe: [{ dataset: "qfr_meetings", key: "response_id", policy: "first" }],
      // Actual Date is retained as the attendance/run-date evidence even when
      // the user asks for the all-available relationship rather than a bounded
      // period. This keeps the outcome basis explicit in provenance.
      select: ["response_id", "actual_date", ratingField, "meeting_outcome"],
      group_by: [ratingField],
      metrics: [
        {
          id: "show_rate",
          label: "Show Rate",
          operation: "rate",
          numerator_filter: { field: "meeting_outcome", operator: "eq", value: "Show" },
          denominator_filter: { field: "meeting_outcome", operator: "in", values: ["Show", "No Show"] },
          denominator_scope: "group"
        },
        {
          id: "recorded_outcomes",
          label: "Recorded outcomes",
          operation: "count_distinct",
          field: "response_id"
        }
      ],
      sort: { field: ratingField, direction: "asc" },
      limit: 10,
      explanation: "Group meetings by rating and calculate Show / (Show + No Show) from recorded attendance outcomes. Include sample size.",
      planner: { source: "semantic-primitive", confidence: 1 }
    });
  }

  if (isHighRatedOutcomeQuestion(value)) {
    const ratingField = /\bsdr\s+rat/i.test(value) && !/\btl\s+rat|team\s+lead\s+rat/i.test(value) ? "sdr_rating" : "tl_rating";
    const thresholdMatch = value.match(/\b(?:rating|rated)\s*(?:>=|at\s+least|of)?\s*([1-5](?:\.\d+)?)\b/i);
    const threshold = thresholdMatch ? Number(thresholdMatch[1]) : 4;
    const period = explicitPeriod(value, config.timezone, "actual_date") || inheritedPeriod;
    const contextualRecord = /\b(?:this|that)\s+meeting\b/i.test(value) && options?.memory?.lastResult?.recordIds?.length === 1
      ? options.memory.lastResult.recordIds[0]
      : "";
    return createQueryPlan({
      objective: "High-rated meetings with negative attendance outcome",
      question: value,
      output_mode: "records",
      datasets: ["qfr_meetings"],
      scope: {
        all_available: !period,
        period,
        filters: [
          ...(contextualRecord ? [{ field: "response_id", operator: "eq", value: contextualRecord }] : []),
          { field: ratingField, operator: "gte", value: threshold },
          { field: "meeting_outcome", operator: "eq", value: "No Show" }
        ]
      },
      dedupe: [{ dataset: "qfr_meetings", key: "response_id", policy: "first" }],
      select: ["response_id", "account", "prospect_company", "sdr", "sdr_rating", "tl_rating", "meeting_outcome", "actual_date", "call_summary"],
      group_by: [],
      metrics: [],
      sort: { field: ratingField, direction: "desc" },
      limit: 50,
      explanation: `Interpreted high-rated as ${ratingField} >= ${threshold}; outcome analysis uses Actual Date.`,
      assumptions: thresholdMatch ? [] : [`High-rated = ${ratingField} >= 4 for this analysis.`],
      planner: { source: "semantic-primitive", confidence: thresholdMatch ? 1 : 0.85 }
    });
  }

  if (isQualityVsVolumeQuestion(value)) {
    const period = explicitPeriod(value, config.timezone, "actual_date") || inheritedPeriod;
    return createQueryPlan({
      objective: "SDR meeting-quality comparison without inventing a composite score",
      question: value,
      datasets: ["qfr_meetings"],
      scope: { all_available: !period, period, filters: [] },
      dedupe: [{ dataset: "qfr_meetings", key: "response_id", policy: "first" }],
      select: ["response_id", "sdr", "sdr_rating", "tl_rating", "meeting_outcome"],
      group_by: ["sdr"],
      metrics: [
        { id: "meeting_count", label: "Meetings", operation: "count_distinct", field: "response_id" },
        { id: "avg_tl_rating", label: "Avg TL Rating", operation: "average", field: "tl_rating" },
        { id: "avg_sdr_rating", label: "Avg SDR Rating", operation: "average", field: "sdr_rating" },
        {
          id: "show_rate",
          label: "Show Rate",
          operation: "rate",
          numerator_filter: { field: "meeting_outcome", operator: "eq", value: "Show" },
          denominator_filter: { field: "meeting_outcome", operator: "in", values: ["Show", "No Show"] },
          denominator_scope: "group"
        }
      ],
      sort: { field: "show_rate", direction: "desc" },
      limit: 50,
      explanation: "There is no approved single 'quality score'. Compare defensible quality signals separately: Show Rate and ratings, with meeting volume shown alongside.",
      assumptions: ["No composite quality score is invented; rows are ordered by Show Rate while ratings and volume remain visible."],
      planner: { source: "semantic-primitive", confidence: 0.95 }
    });
  }

  if (isManagementChangeQuestion(value)) {
    const current = parsePeriod("this week", config.timezone, Date.now(), "this-week");
    const previous = previousComparablePeriod(current, config.timezone, Date.now());
    return createQueryPlan({
      objective: "Weekly management change scan",
      question: value,
      pipelines: [
        {
          pipeline_id: "qbo_weekly",
          label: "QBO movement",
          datasets: ["qfr_qbos"],
          scope: {
            all_available: false,
            period: { kind: "two-week-window", start: previous.startDate, end: current.endDate, label: "previous + current week", date_field: "booked_date" },
            filters: []
          },
          dedupe: [{ dataset: "qfr_qbos", key: "response_id", policy: "first" }],
          derived_fields: [{ name: "booked_week", type: "category", operation: "date_bucket", field: "booked_date", unit: "week" }],
          group_by: ["booked_week"],
          metrics: [{ id: "qbos", label: "QBOs", operation: "count_distinct", field: "response_id" }],
          sort: { field: "booked_week", direction: "asc" },
          limit: 4
        },
        {
          pipeline_id: "meeting_outcomes_weekly",
          label: "Meeting outcome movement",
          datasets: ["qfr_meetings"],
          scope: {
            all_available: false,
            period: { kind: "two-week-window", start: previous.startDate, end: current.endDate, label: "previous + current week", date_field: "actual_date" },
            filters: []
          },
          dedupe: [{ dataset: "qfr_meetings", key: "response_id", policy: "first" }],
          derived_fields: [{ name: "actual_week", type: "category", operation: "date_bucket", field: "actual_date", unit: "week" }],
          group_by: ["actual_week"],
          metrics: [
            { id: "meetings", label: "Meetings", operation: "count_distinct", field: "response_id" },
            {
              id: "show_rate",
              label: "Show Rate",
              operation: "rate",
              numerator_filter: { field: "meeting_outcome", operator: "eq", value: "Show" },
              denominator_filter: { field: "meeting_outcome", operator: "in", values: ["Show", "No Show"] },
              denominator_scope: "group"
            }
          ],
          sort: { field: "actual_week", direction: "asc" },
          limit: 4
        },
        {
          pipeline_id: "rating_completeness_weekly",
          label: "Rating completeness movement",
          datasets: ["qfr_meetings"],
          scope: {
            all_available: false,
            period: { kind: "two-week-window", start: previous.startDate, end: current.endDate, label: "previous + current week", date_field: "booked_date" },
            filters: []
          },
          dedupe: [{ dataset: "qfr_meetings", key: "response_id", policy: "first" }],
          derived_fields: [
            { name: "booked_week", type: "category", operation: "date_bucket", field: "booked_date", unit: "week" },
            { name: "rating_coverage", type: "category", operation: "presence_bucket", fields: ["sdr_rating", "tl_rating"], labels: { both: "both", first_only: "sdr_only", second_only: "tl_only", neither: "neither" } }
          ],
          group_by: ["booked_week"],
          metrics: [
            {
              id: "incomplete_rate",
              label: "Incomplete rating %",
              operation: "rate",
              numerator_filter: { field: "rating_coverage", operator: "neq", value: "both" },
              denominator_scope: "group"
            }
          ],
          sort: { field: "booked_week", direction: "asc" },
          limit: 4
        }
      ],
      explanation: "Run separate deterministic weekly pipelines for QBOs, meeting outcomes and rating completeness; compare current-week movement to the previous comparable week.",
      planner: { source: "semantic-composite", confidence: 0.95 }
    });
  }

  if (isCrossSourceInvestigation(value)) {
    // Client targeting requires an approved industry/document source that the
    // 3.9.6 analytical executor cannot yet query as row-level structured data.
    const account = detectKnownAccount(value, options.snapshot);
    return createQueryPlan({
      objective: "Cross-source client intelligence investigation",
      question: value,
      datasets: ["qfr_meetings"],
      scope: { all_available: true, period: null, filters: account ? [{ field: "account", operator: "eq", value: account }] : [] },
      dedupe: [{ dataset: "qfr_meetings", key: "response_id", policy: "first" }],
      metrics: [{ id: "meeting_count", label: "Meetings", operation: "count_distinct", field: "response_id" }],
      group_by: ["prospect_company"],
      limit: 50,
      unresolved: [{
        type: "source",
        source: "client_documents/industry intelligence",
        reason: "QFR can rank historical meetings/prospects, but 3.9.6 does not yet expose structured prospect-industry/client-document contents to the analytical executor."
      }],
      explanation: "Partial QFR analysis is possible, but industry targeting requires an additional approved structured source.",
      planner: { source: "semantic-safe-partial", confidence: 0.9 }
    });
  }

  return null;
}

async function planWithWorkersAI(context, snapshot, memory, options = {}) {
  const config = getQfrConfig(context.env);
  const currentPlan = options.repairPlan || (memory?.activePlan?.intent === "ad_hoc_analysis" ? memory.activePlan.queryPlan : null);
  const payload = {
    question: String(context.text || "").trim(),
    current_plan: currentPlan,
    validation_errors: options.validationErrors || [],
    semantic_fields: semanticSchemaSummary(),
    sources: Object.fromEntries(Object.entries(SOURCE_REGISTRY).map(([id, source]) => [id, {
      authority: source.authority,
      fields: source.supported_fields,
      capability: source.capability,
      executor_status: source.executor_status || "available",
      join_keys: source.join_keys
    }])),
    entities: {
      accounts: (snapshot?.accounts || []).slice(0, 250),
      people: [...new Set((snapshot?.meetings || []).flatMap(row => {
        const ownership = resolveCanonicalAccountOwnership(row, snapshot);
        return [row?.sdrName, row?.atl, row?.teamLead, ownership?.coe?.owner, ownership?.apm?.owner];
      }).filter(Boolean))].slice(0, 250)
    },
    business_rules: {
      qbo: "Meeting + NDA + RFQ; Meeting QBO requires approved eligibility; QBO achievement uses booked_date.",
      meeting_outcome: "Final meeting outcome uses actual_date and Verdict-authoritative canonical SHOW/NO_SHOW/RESCHEDULED/UNRESOLVED. Operational scheduling status remains separate.",
      ratings: "SDR/TL rating period uses booked_date for approved meeting-QBO reporting unless the human explicitly changes basis.",
      show_rate: "SHOW / (SHOW + NO_SHOW) from canonical Verdict outcomes; exclude RESCHEDULED and UNRESOLVED; report sample size and coverage.",
      week: "Sunday through Saturday.",
      safety: "Read-only. Never invent fields, sources, joins or write actions."
    }
  };

  claimIntelligenceToolCall(context, options.repairPlan ? "plan-repair" : "semantic-planner");
  const response = await runAuditedAI(context.env,config.aiModel, {
    messages: [
      {
        role: "system",
        content: [
          "You are the semantic planner inside Chuck 3.9.6.",
          "Do NOT calculate business numbers and do NOT answer the human.",
          "Return exactly one JSON object describing a typed READ-ONLY analytical plan.",
          "Use only the supplied semantic fields, sources, allowed operations and business rules.",
          "Prefer one reusable plan over phrase-specific handlers.",
          "When the question materially requires unavailable data, put that in unresolved instead of inventing a source.",
          "If this is a follow-up/correction, modify current_plan rather than discarding valid scope.",
          "Allowed metric operations: count, count_distinct, sum, average, median, min, max, percentage, ratio, rate, correlation.",
          "Allowed filters: eq, neq, in, not_in, present, blank, gt, gte, lt, lte, contains, date_between.",
          "Allowed derived operations: presence_bucket, date_bucket, rating_band, boolean_match, outlier_flag (IQR only), difference, sum_fields, ratio_fields.",
          "For rates, use numerator_filter and denominator_filter; never estimate.",
          "Dedupe meetings/QBO records by response_id when counting business records.",
          "Do not generate JavaScript or SQL."
        ].join("\n")
      },
      { role: "user", content: JSON.stringify(payload) }
    ],
    response_format: {
      type: "json_schema",
      json_schema: intelligencePlanJsonSchema()
    },
    temperature: 0,
    max_tokens: options.maxTokens || 1800
  }, options.repairPlan?'intelligence-plan-repair':'intelligence-planner');

  const raw = response?.response ?? response;
  const object = typeof raw === "string" ? JSON.parse(raw) : raw;
  return createQueryPlan({
    ...object,
    question: String(context.text || "").trim(),
    planner: {
      source: options.repairPlan ? "workers-ai-repair" : "workers-ai-semantic",
      confidence: Number(object?.planner?.confidence ?? 0.8),
      replan_count: Number(options.repairPlan?.planner?.replan_count || 0) + (options.repairPlan ? 1 : 0)
    }
  });
}

function intelligencePlanJsonSchema() {
  const filter = {
    type: "object",
    properties: {
      field: { type: "string" },
      operator: { type: "string" },
      value: {},
      values: { type: "array", items: {} },
      start: { type: "string" },
      end: { type: "string" }
    },
    required: ["field", "operator"]
  };
  const pipelineProperties = {
    output_mode: { type: "string", enum: ["aggregate", "records"] },
    datasets: { type: "array", items: { type: "string" } },
    joins: {
      type: "array",
      items: {
        type: "object",
        properties: {
          left: { type: "string" }, right: { type: "string" }, left_key: { type: "string" }, right_key: { type: "string" }, type: { type: "string" }, cardinality: { type: "string" }
        },
        required: ["left", "right", "left_key", "right_key"]
      }
    },
    scope: {
      type: "object",
      properties: {
        all_available: { type: "boolean" },
        period: {
          type: ["object", "null"],
          properties: { kind: { type: "string" }, start: { type: "string" }, end: { type: "string" }, label: { type: "string" }, date_field: { type: "string" } }
        },
        filters: { type: "array", items: filter }
      },
      required: ["all_available", "filters"]
    },
    dedupe: { type: "array", items: { type: "object", properties: { dataset: { type: "string" }, key: { type: "string" }, policy: { type: "string" } }, required: ["key"] } },
    select: { type: "array", items: { type: "string" } },
    derived_fields: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" }, type: { type: "string" }, operation: { type: "string" }, fields: { type: "array", items: { type: "string" } }, field: { type: "string" }, unit: { type: "string" }, labels: { type: "object" }, thresholds: { type: "array", items: { type: "object" } }, filter, method: { type: "string" }
        },
        required: ["name", "operation"]
      }
    },
    group_by: { type: "array", items: { type: "string" } },
    metrics: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" }, label: { type: "string" }, operation: { type: "string" }, field: { type: "string" }, field_b: { type: "string" }, distinct: { type: "boolean" }, numerator_filter: { type: ["object", "null"] }, denominator_filter: { type: ["object", "null"] }, denominator_scope: { type: "string" }
        },
        required: ["id", "operation"]
      }
    },
    sort: { type: ["object", "null"], properties: { field: { type: "string" }, direction: { type: "string" } } },
    limit: { type: "number" }
  };
  return {
    type: "object",
    properties: {
      objective: { type: "string" },
      output_mode: { type: "string", enum: ["aggregate", "records"] },
      specialists: { type: "array", items: { type: "string" } },
      datasets: pipelineProperties.datasets,
      joins: pipelineProperties.joins,
      scope: pipelineProperties.scope,
      dedupe: pipelineProperties.dedupe,
      select: pipelineProperties.select,
      derived_fields: pipelineProperties.derived_fields,
      group_by: pipelineProperties.group_by,
      metrics: pipelineProperties.metrics,
      sort: pipelineProperties.sort,
      limit: pipelineProperties.limit,
      pipelines: {
        type: "array",
        items: { type: "object", properties: { pipeline_id: { type: "string" }, label: { type: "string" }, ...pipelineProperties } }
      },
      explanation: { type: "string" },
      assumptions: { type: "array", items: { type: "string" } },
      unresolved: { type: "array", items: { type: "object" } },
      planner: { type: "object", properties: { confidence: { type: "number" } } }
    },
    required: ["objective", "datasets", "scope", "metrics", "group_by", "assumptions", "unresolved"]
  };
}

function deterministicRepair(plan, errors) {
  if (!plan) return null;
  const repaired = cloneQueryPlan(plan);
  // Conservative repairs only. Never invent a field/source to make validation pass.
  if (errors.some(error => /sort field/i.test(error))) repaired.sort = null;
  if (errors.some(error => /limit exceeds/i.test(error))) repaired.limit = 100;
  repaired.planner = {
    ...repaired.planner,
    source: "deterministic-safe-repair",
    replan_count: Number(repaired?.planner?.replan_count || 0) + 1
  };
  return createQueryPlan(repaired);
}

function explicitPeriod(text, timeZone, dateField) {
  if (!hasPeriodLanguage(text)) return null;
  const period = parsePeriod(text, timeZone, Date.now(), "this-month");
  return {
    kind: period.kind,
    start: period.startDate,
    end: period.endDate,
    label: period.label,
    date_field: dateField
  };
}

function hasPeriodLanguage(text) {
  return /\b(?:today|yesterday|this\s+week|last\s+week|previous\s+week|this\s+month|last\s+month|previous\s+month|last\s+\d+\s+(?:days?|weeks?|months?)|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|20\d{2})\b|\b\d{1,2}[\/.\-]\d{1,2}(?:[\/.\-]\d{2,4})?\b/i.test(text);
}

function inferDateBasisFromPlan(plan) {
  const fields = new Set([
    ...(plan.select || []),
    ...(plan.metrics || []).map(metric => metric.field),
    ...(plan.scope?.filters || []).map(filter => filter.field)
  ]);
  if (fields.has("meeting_outcome") || fields.has("actual_date")) return "actual_date";
  return "booked_date";
}

function detectRatingFields(text) {
  const result = [];
  if (/\bsdr\s+ratings?\b/i.test(text)) result.push("sdr_rating");
  if (/\b(?:tl|team\s+lead)\s+ratings?\b/i.test(text)) result.push("tl_rating");
  if (/\bboth\s+ratings?\b|\btwo\s+ratings?\b|\brating\s+fields?\b/i.test(text)) {
    if (!result.includes("sdr_rating")) result.push("sdr_rating");
    if (!result.includes("tl_rating")) result.push("tl_rating");
  }
  return result;
}

function detectGroup(text) {
  if (/\b(?:by|per|which)\s+sdrs?\b|\bsdrs?\s+(?:have|with)\b/i.test(text)) return "sdr";
  if (/\b(?:by|per|which)\s+accounts?\b/i.test(text)) return "account";
  if (/\b(?:by|per)\s+(?:tl|team\s+lead)s?\b/i.test(text)) return "tl";
  if (/\b(?:by|per)\s+atls?\b/i.test(text)) return "atl";
  if (/\b(?:by|per)\s+coe\b/i.test(text)) return "coe";
  if (/\b(?:by|per)\s+apm\b/i.test(text)) return "apm";
  return "";
}

function canonicalGroupField(value) {
  const normalized = normalize(value);
  if (normalized === "team lead" || normalized === "tl") return "tl";
  return normalized;
}

function isLatestOutcomeQuestion(text) {
  const value = normalize(text);
  const latest = /\b(?:latest|newest|most\s+recent|last)\b/.test(value);
  const outcome = /\b(?:no\s*shows?|shows?|rescheduled?)\b/.test(value);
  return latest && outcome && !/\bshow\s+rate\b/.test(value);
}

function requestedOutcome(text) {
  const value = normalize(text);
  if (/\bno\s*shows?\b/.test(value)) return "No Show";
  if (/\brescheduled?\b/.test(value)) return "Rescheduled";
  return "Show";
}

function isDeterministicMeetingStatusRequest(text) {
  const value = normalize(text);
  const statuses = parseStatuses(text);
  if (!statuses.length) return false;

  // Relationship/rate questions still belong to Intelligence Core. This gate
  // is only for direct status populations, literal subsets, and their counts.
  if (/\b(?:ratings?|scores?|correlat|relationship|likely|probability|show\s+rate|attendance\s+rate|percentage|percent)\b/.test(value)) return false;

  const hasNoShow = /\bno\s*shows?\b|\bnoshow\b/.test(value);
  const hasCancelled = /\bcancell?ed\b/.test(value);
  const hasShow = statuses.includes("Show");

  // Existing paired Show-vs-No-Show aggregate analysis is intentionally left
  // on its mature Intelligence Core route. The Phase-1 closure change owns
  // canonical No Show and raw Cancelled subset semantics only.
  if (hasShow && hasNoShow && !hasCancelled) return false;

  return hasNoShow || hasCancelled || /\b(?:declined|not\s+accepted|reschedul(?:e|ed|ing)|needs?\s+verdict\s+update)\b/.test(value);
}

function isOutcomeCountQuestion(text) {
  const value = normalize(text);
  const countIntent = /\b(?:count|counts|how\s+many|number\s+of)\b/.test(value);
  const pairedOutcomes = /\bshow(?:s|ed)?\b/.test(value) && /\b(?:no[-\s]*show(?:s|ed)?|didn\s*t\s+show|did\s+not\s+show)\b/.test(value);
  const versusOutcomes = /\bshow(?:s|ed)?\s+(?:versus|vs|and|against)\s+no[-\s]*show(?:s|ed)?\b/.test(value);
  const attendanceOutcomeSummary = /\b(?:attendance\s+outcomes?|todays\s+attendance\s+outcomes?|outcomes?\s+today)\b/.test(value);
  const rateIntent = /\b(?:show\s+rate|attendance\s+rate|percentage|percent)\b/.test(value);
  const latestIntent = /\b(?:latest|newest|most\s+recent|last|when\s+was)\b/.test(value);
  return !rateIntent && !latestIntent && ((countIntent && pairedOutcomes) || versusOutcomes || attendanceOutcomeSummary);
}

function isPresenceDistributionQuestion(text) {
  const lower = normalize(text);
  const explicitCompleteness = /\b(?:rating|ratings|scoring|score)\s+completeness\b|\bcompleteness\s+(?:split|distribution|coverage)\b/.test(lower);
  const hasRatings = /\bratings?|scores?|scoring|reviewers?\s+score\b/.test(lower) || explicitCompleteness;
  const asksCoverage = /\b(?:both|neither|none|nothing|no\s+(?:ratings?|scores?)|(?:only|just)\s+(?:one|sdr|tl)|one\s+(?:rating|score)|complete|completeness|missing-rating|missing\s+(?:rating|score))\b/.test(lower) ||
    /\bhow\s+complete\b/.test(lower) ||
    /\b(?:both|sdr|tl|rating\s+fields?|reviewers?)\b.{0,35}\b(?:filled|score|scored)\b/.test(lower) ||
    (/\bsdr\b/.test(lower) && /\btl\b/.test(lower) && /\b(?:plus|and)\b/.test(lower) && /\b(?:one|nothing|none|neither)\b/.test(lower));
  const asksPopulation = /\b(?:all|every|database|across|meetings?|bookings?|how\s+many|how\s+complete|count|picture|distribution|split|coverage)\b/.test(lower) || explicitCompleteness;
  return hasRatings && asksCoverage && asksPopulation;
}

function isMissingFieldAnalysis(text) {
  const value = normalize(text);
  const hasMissing = /\b(?:missing|blank|unrated|not\s+rated|without|lacking|backlog)\b/.test(value);
  const ratingField = /\b(?:tl|team\s+lead|sdr)\s+(?:ratings?|scores?|scoring)\b/.test(value);
  const groupedOrRanked = /\b(?:which|what|who|whos|rank|ranked|order|ordered|most|highest|show|list)\b/.test(value) &&
    /\b(?:sdrs?|accounts?|tls?|team\s+leads?|atls?)\b/.test(value);
  const explicitGroup = /\b(?:by|per)\s+(?:sdrs?|accounts?|tls?|team\s+leads?|atls?)\b/.test(value);
  return hasMissing && ratingField && (groupedOrRanked || explicitGroup || /\bwho(?:s|\s+is)?\b/.test(value));
}

function isRatingOutcomeRelationship(text) {
  const value = normalize(text);
  const ratingField = /\b(?:tl|team\s+lead|sdr)[ -]?(?:ratings?|rated|scores?)\b/.test(value);
  const relationshipCue = /\b(?:higher|lower|better|worse|by|across|compare|comparison|relationship|correlat|vary|varies|variation|change|changes|different|differ|associated|association|aligned|more|less|more\s+often|less\s+often)\b|\bline\s+up\s+with\b/.test(value);
  const outcome = /\b(?:show\s+rate|showing|show|shows|no\s*shows?|attendance|attend|attended|outcomes?)\b/.test(value);
  return ratingField && relationshipCue && outcome;
}

function isHighRatedOutcomeQuestion(text) {
  return /\bhigh(?:ly)?[- ]rated\b|\brated\s+(?:so\s+)?high(?:ly)?\b|\b(?:ratings?|rated)\s*(?:4|5|>=|at\s+least)/i.test(text) && /\b(?:no\s*show|show|outcome|cancel)/i.test(text);
}

function isQualityVsVolumeQuestion(text) {
  return /\b(?:best|better|quality|high[- ]quality)\b.*\b(?:sdr|sales\s+rep|rep)\b|\b(?:sdr|sales\s+rep|rep)\b.*\b(?:quality|best)\b/i.test(text) && /\b(?:rather\s+than|not\s+just|instead\s+of|quality|most\s+meetings?)\b/i.test(text);
}

function isManagementChangeQuestion(text) {
  return /\bwhat\s+changed\b.*\b(?:this\s+week|management|care|important)\b|\bmanagement\b.*\b(?:changed|this\s+week|care)\b/i.test(text);
}

function isCrossSourceInvestigation(text) {
  return /\b(?:which\s+prospects?|best\s+fits?|industr(?:y|ies)|target)\b/i.test(text) && /\b(?:all\s+the\s+meetings|meetings?|client|account)\b/i.test(text);
}

function hasMultipleSemanticConcepts(text) {
  const concepts = [
    /\bratings?\b/i,
    /\bmeetings?\b/i,
    /\bshow|no\s*show|outcome/i,
    /\bqbos?|nda|rfq/i,
    /\bsdrs?|tls?|atls?|accounts?|coe|apm/i,
    /\bcall\s+summar/i
  ];
  return concepts.filter(pattern => pattern.test(text)).length >= 2;
}

function looksLikeKnownFastPath(text) {
  const value = normalize(text);
  // Direct meeting-status filtering is a mature deterministic Meeting contract.
  // Keep it out of the novel/ad-hoc Intelligence Core even when the message
  // begins with an analytical verb such as "Show".
  if (/\bmeetings?\b/i.test(text) && parseStatuses(text).length > 0) return true;
  if (/\bmeetings?\b/i.test(text) && /\b(?:status|outcome)\s+(?:mix|breakdown)|\bbreak(?:\s+meetings?)?.*\bby\s+(?:status|outcome)\b/i.test(text)) return true;
  // A direct display request for meetings with its own date/period belongs to
  // the deterministic Meeting engine. The leading "Show" is presentation
  // grammar, not a SHOW outcome and not an ad-hoc analytical objective.
  if (/^show\s+(?:me\s+)?(?:all\s+)?meetings?\b/.test(value) &&
      /\b(?:today|tomorrow|yesterday|this\s+(?:day|week|month)|last\s+(?:day|week|month)|next\s+(?:day|week|month)|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|20\d{2}[-/]\d{1,2}[-/]\d{1,2})\b/.test(value)) return true;
  if (isDeterministicUniversalAnalysisRequest(text)) return true;
  // Mature QBO summary grammar must own ordinary historical/count questions,
  // including Help-advertised wording such as "How many QBOs were achieved...".
  // Keep genuinely novel/cross-source analytical language with Intelligence Core.
  if (/\bqbos?\b/.test(value) &&
      /\b(?:how many|achieved|achievement|booked|meeting|nda|rfq|break|breakdown)\b/.test(value) &&
      !/\b(?:both|missing|correlat|relationship|quality|distribution|why|predict|forecast)\b/.test(value) &&
      !/\b(?:by|rank|compare|versus|vs)\b/.test(value)) return true;
  // Direct aggregate rating summaries are already supported by the deterministic
  // Ratings route. Do not let the ad-hoc planner steal this mature language.
  if (/\b(?:average|avg)\s+(?:tl|team lead|sdr)\s+ratings?\b/.test(value) &&
      !/\b(?:missing|correlat|relationship|quality|distribution|compare|versus|vs)\b/.test(value)) return true;
  if (/^qbos?\b/.test(value) && !/\b(?:both|missing|correlat|relationship|quality|distribution)\b/.test(value)) return true;
  // QBO comparisons are a mature deterministic business contract. Multiple
  // subtype words (Meeting/NDA/RFQ totals) must not accidentally make the
  // generic Intelligence Core claim the turn.
  if (/\b(?:compare|comparison|versus|vs\.?|compared\s+with)\b/i.test(text) && /\b(?:qbos?|qbo\s+achievement|qualified\s+business\s+opportunit)\b/i.test(text)) return true;
  if (/\bshow\s+rate\s+by\s+(?:slot|sdr|account|atl|tl|coe|apm)\b/i.test(text)) return true;
  if (/\bbetter\s+performing\s+account\b.*\bqbos?\b/i.test(text)) return true;
  if (/\bavailable\s+slots?|\bslots?\s+(?:available|after|before|on|for)\b/i.test(text)) return true;
  if (/\bresponse\s+id\b|^full\s+record\s+\d+/i.test(text)) return true;
  return false;
}

function detectKnownAccount(text, snapshot) {
  const value = String(text || "").toLowerCase();
  const accounts = [...(snapshot?.accounts || [])].sort((a, b) => String(b).length - String(a).length);
  for (const account of accounts) {
    const normalized = String(account || "").trim().toLowerCase();
    if (!normalized) continue;
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(normalized)}(?=$|[^a-z0-9])`, "i");
    if (pattern.test(value)) return account;
  }
  return "";
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\s>=]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function unique(values) {
  return [...new Set((values || []).map(value => String(value || "").trim()).filter(Boolean))];
}
