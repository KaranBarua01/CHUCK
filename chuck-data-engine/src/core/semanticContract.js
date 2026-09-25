// ======================================================
// CHUCK 3.9.9.5 - USER SEMANTIC PRESERVATION CONTRACT
// ======================================================
// Captures explicit non-entity constraints from the current human turn and
// proves that the compiled plan still represents them.  Entity constraints
// remain owned by filterSafety.js; this layer closes the other dangerous gap:
// a period / metric / grouping / threshold / sample / status may not silently
// disappear while a plausible query still executes.
// ======================================================

import {
  parseCallSignalFilters,
  parseComparisonPeriods,
  parseDateBasis,
  parsePeriod,
  parseQboTypes,
  parseStatuses
} from "../brains/analysis/query.js";

import { isUnknownSdrRequest } from "../identity/ownership.js";

// This identifies the semantic-contract schema, not the Chuck product release.
// It remains stable for backwards-compatible persisted plans until that schema
// itself changes.
export const SEMANTIC_CONTRACT_VERSION = "3.9.11";

export function buildSemanticContract(text, plan = {}, options = {}) {
  const raw = String(text || "").trim();
  const targetText = semanticTargetText(raw);
  const timeZone = plan?.displayTimeZone || plan?.timeWindow?.displayTimeZone || options.timeZone || "America/Chicago";
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  const constraints = [];

  addIntentConstraint(constraints, targetText, plan);
  addPeriodConstraint(constraints, targetText, plan, timeZone, now);
  addComparisonConstraint(constraints, targetText, plan, timeZone, now);
  addDateBasisConstraint(constraints, targetText, plan);
  addMetricConstraint(constraints, targetText, plan);
  addGroupingConstraint(constraints, targetText, plan);
  addThresholdConstraint(constraints, targetText, plan);
  addMinimumSampleConstraint(constraints, targetText, plan);
  addStatusConstraint(constraints, targetText, plan);
  addQboTypeConstraint(constraints, targetText, plan);
  addRatingTypeConstraint(constraints, targetText, plan);
  addSignalConstraint(constraints, targetText, plan);

  const explicitConstraintCount = constraints.length;
  const boundConstraintCount = constraints.filter(item => item.bound).length;
  const unboundConstraints = constraints.filter(item => !item.bound);
  const constraintCoverage = explicitConstraintCount ? boundConstraintCount / explicitConstraintCount : 1;

  return {
    version: SEMANTIC_CONTRACT_VERSION,
    raw_text: raw,
    semantic_target_text: targetText,
    explicitConstraintCount,
    boundConstraintCount,
    unboundConstraints,
    constraintCoverage,
    ok: unboundConstraints.length === 0,
    constraints
  };
}

export function semanticTargetText(text) {
  const raw = String(text || "").trim();
  if (!raw) return "";

  // Corrections own only the replacement half.  Rejected wording such as
  // `Not QBOs, meetings` must never become an explicit metric/entity again.
  const notReplacement = raw.match(/^\s*not\s+.+?[,;:]\s*(.+)$/i);
  if (notReplacement?.[1]) return notReplacement[1].trim();

  const noReplacement = raw.match(/^\s*(?:no|nope|nah)\s*[,;:-]\s*(.+)$/i);
  if (noReplacement?.[1]) return noReplacement[1].trim();

  const patterns = [
    /\bi\s+meant\s+(.+)$/i,
    /\bmake\s+that\s+(.+)$/i,
    /\bactually\s*[,;:-]?\s+(.+)$/i,
    /^\s*(.+?)\s+instead\s*[.!?]*$/i,
    /\buse\s+(.+?)\s+instead\s*[.!?]*$/i
  ];
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return raw;
}

export function semanticContractFailureMessage(contract) {
  const first = contract?.unboundConstraints?.[0];
  if (!first) return "I couldn't safely preserve the full request, so I did not run a broader or different query.";
  const label = humanLabel(first.kind);
  const requested = printable(first.expected);
  return `I couldn't safely preserve the requested ${label}${requested ? ` (${requested})` : ""}. I did not run a broader or different query.`;
}

function addIntentConstraint(out, text, plan) {
  const expected = explicitIntent(text);
  if (!expected) return;
  out.push(constraint("intent", expected, plan?.intent || "", expected === plan?.intent));
}

function addComparisonConstraint(out, text, plan, timeZone, now) {
  if (!/\b(?:compare|comparison|versus|vs\.?|compared\s+(?:with|to))\b/i.test(text)) return;
  const periods = parseComparisonPeriods(text, timeZone, now);
  const distinctPeriods = Boolean(periods?.period?.startDate && periods?.comparisonPeriod?.startDate &&
    (periods.period.startDate !== periods.comparisonPeriod.startDate || periods.period.endDate !== periods.comparisonPeriod.endDate));
  const expectedDimension = distinctPeriods ? "period" : "entity";
  const actualDimension = String(plan?.comparisonDimension || (plan?.comparisonPeriod ? "period" : ""));
  out.push(constraint("comparison dimension", expectedDimension, actualDimension, expectedDimension === actualDimension));
  if (expectedDimension === "period" && periods?.comparisonPeriod) {
    const actual = plan?.comparisonPeriod || null;
    out.push(constraint("comparison period", {
      startDate: periods.comparisonPeriod.startDate,
      endDate: periods.comparisonPeriod.endDate
    }, {
      startDate: actual?.startDate || "",
      endDate: actual?.endDate || ""
    }, Boolean(actual && actual.startDate === periods.comparisonPeriod.startDate && actual.endDate === periods.comparisonPeriod.endDate)));
  } else if (expectedDimension === "entity") {
    const left = plan?.left || null;
    const right = plan?.right || null;
    const bound = Boolean(left && right && comparisonSideKey(left) && comparisonSideKey(right) && comparisonSideKey(left) !== comparisonSideKey(right));
    out.push(constraint("comparison sides", "two distinct entity scopes", { left, right }, bound));
  }
}

function addDateBasisConstraint(out, text, plan) {
  const lower = normalize(text);
  const explicit = /\b(?:booked\s+date|actual\s+qbo\s+received|qbo\s+achievement|qbos?\s+achieved|achieved\s+qbos?)\b/.test(lower)
    ? "achievement"
    : /\b(?:actual\s+date|meetings?\s+(?:happening|happened|aligned|scheduled)|aligned\s+meetings?|scheduled\s+meetings?)\b/.test(lower)
      ? "execution"
      : "";
  if (!explicit) return;
  const actual = plan?.dateBasis || parseDateBasis(text, plan?.intent || "");
  out.push(constraint("date basis", explicit, actual, explicit === actual));
}

function addRatingTypeConstraint(out, text, plan) {
  const lower = normalize(text);
  let expected = "";
  if (/\b(?:tl|team lead)\s+ratings?\b/.test(lower)) expected = "tl";
  else if (/\bsdr\s+ratings?\b/.test(lower)) expected = "sdr";
  if (!expected) return;
  const metrics = new Set(plan?.analysis?.metrics || []);
  const actual = plan?.ratingType || (metrics.has("avg_tl_rating") ? "tl" : metrics.has("avg_sdr_rating") ? "sdr" : "");
  out.push(constraint("rating type", expected, actual, expected === actual));
}

function addSignalConstraint(out, text, plan) {
  // Signal taxonomy words such as RFQ/NDA can also appear as ordinary QBO
  // subtypes.  Only compile signal constraints when the user actually asked
  // for call-summary / buying-signal intelligence.
  if (!/\b(?:buying\s+signals?|commercial\s+signals?|signals?|call\s+summar(?:y|ies)|promising\s+calls?|current\s+requirements?|next\s+steps?|material\s+specified|volume\s+specified|pricing\s+discussed|supplier\s+pain|drawings?|specifications?)\b/i.test(text)) return;
  const expected = parseCallSignalFilters(text).filter(Boolean);
  if (!expected.length) return;
  const actual = plan?.callSignalKeys || [];
  const set = new Set(actual.map(value => String(value || "").toLowerCase()));
  out.push(constraint("signal filters", expected, actual, expected.every(value => set.has(String(value || "").toLowerCase()))));
}

function addPeriodConstraint(out, text, plan, timeZone, now) {
  if (!hasExplicitPeriodSignal(text)) return;
  const comparison = /\b(?:compare|comparison|versus|vs\.?|compared\s+(?:with|to))\b/i.test(text)
    ? parseComparisonPeriods(text, timeZone, now)
    : null;
  const expected = comparison?.period?.startDate
    ? comparison.period
    : parsePeriod(text, timeZone, now, "this-month");
  const actual = plan?.period || null;
  const bound = Boolean(actual?.startDate && actual?.endDate &&
    expected?.startDate === actual.startDate && expected?.endDate === actual.endDate);
  out.push(constraint("period", {
    startDate: expected?.startDate || "",
    endDate: expected?.endDate || "",
    kind: expected?.kind || ""
  }, {
    startDate: actual?.startDate || "",
    endDate: actual?.endDate || "",
    kind: actual?.kind || ""
  }, bound));
}

function addMetricConstraint(out, text, plan) {
  const expected = explicitMetric(text);
  if (!expected) return;
  const actual = metricState(plan);
  const bound = metricIsBound(expected, plan, actual);
  out.push(constraint("metric", expected, actual, bound));
}

function addGroupingConstraint(out, text, plan) {
  const expected = explicitGrouping(text);
  if (!expected) return;
  const actual = plan?.analysis?.groupBy || plan?.queryPlan?.group_by?.[0] || "";
  out.push(constraint("grouping", expected, actual, canonicalGroup(expected) === canonicalGroup(actual)));
}

function addThresholdConstraint(out, text, plan) {
  const expected = explicitThreshold(text);
  if (!expected) return;
  const actual = plan?.analysis?.threshold || null;
  const bound = Boolean(actual &&
    canonicalMetric(actual.metric) === canonicalMetric(expected.metric) &&
    String(actual.operator || "") === String(expected.operator || "") &&
    Number(actual.value) === Number(expected.value));
  out.push(constraint("threshold", expected, actual, bound));
}

function addMinimumSampleConstraint(out, text, plan) {
  const expected = explicitMinimumSample(text);
  if (!expected) return;
  const actual = Number(plan?.analysis?.minimumSampleSize || 0);
  out.push(constraint("minimum sample", expected, actual, actual === expected));
}

function addStatusConstraint(out, text, plan) {
  // parseStatuses() already distinguishes the display verb in `show me ...`
  // from the canonical meeting outcome Show, so every explicit status can be
  // validated instead of dropping the whole constraint family.
  let expected = parseStatuses(text).filter(Boolean)
    .map(value => value === "Cancelled" ? "No Show" : value);
  // Historical reschedule language is a history predicate, not a second
  // current-status requirement. The independent status intent compiler owns
  // the required was_rescheduled filter.
  if (plan?.annotateRescheduleHistory === true) {
    expected = expected.filter(value => value !== "Rescheduled");
  }
  const lower = normalize(text).replace(/[.!?]+$/g, "");
  if (!expected.length && /^(?:only|just)\s+show$/.test(lower)) expected = ["Show"];
  if (!expected.length && /^(?:only|just)\s+no\s*show$/.test(lower)) expected = ["No Show"];
  if (!expected.length && /^(?:only|just)\s+(?:cancelled|declined|rescheduled|accepted|not\s+accepted)$/.test(lower)) {
    expected = [lower.replace(/^(?:only|just)\s+/, "").replace(/\b\w/g, char => char.toUpperCase())];
  }
  if (!expected.length) return;
  const actual = plan?.statuses || [];
  const normalized = new Set(actual.map(value => String(value || "").toLowerCase()));
  const bound = expected.every(value => normalized.has(String(value || "").toLowerCase()));
  out.push(constraint("status", expected, actual, bound));
}

function addQboTypeConstraint(out, text, plan) {
  const expected = parseQboTypes(text).filter(Boolean);
  if (!expected.length) return;
  // Bare `QBOs` means all QBO types and is a metric, not a type filter.
  const explicitlyNarrowed = /\b(?:meeting\s+qbos?|ndas?|rfqs?|only\s+(?:meeting|nda|rfq)|just\s+(?:meeting|nda|rfq))\b/i.test(text);
  if (!explicitlyNarrowed) return;
  const actual = plan?.qboTypes || [];
  const normalized = new Set(actual.map(value => String(value || "").toLowerCase()));
  const bound = expected.every(value => normalized.has(String(value || "").toLowerCase()));
  out.push(constraint("QBO type", expected, actual, bound));
}

function explicitMetric(text) {
  const lower = normalize(text);
  if (/\bshow\s+rate\b/.test(lower)) return "show_rate";
  if (/\b(?:tl|team lead)\s+ratings?\b|\b(?:average|avg)\s+(?:tl|team lead)\s+ratings?\b/.test(lower)) return "avg_tl_rating";
  if (/\bsdr\s+ratings?\b|\b(?:average|avg)\s+sdr\s+ratings?\b/.test(lower)) return "avg_sdr_rating";
  if (/\bratings?\b/.test(lower)) return "rating";
  if (/\b(?:buying|commercial)\s+signals?\b|\bcall\s+summar(?:y|ies)\b|\bpromising\s+calls?\b/.test(lower)) return "signals";
  // Explicit subtype-only corrections are typed metrics in Universal Analysis.
  // Without this, `actually only RFQs` incorrectly demanded qbo_total even
  // though the corrected executable plan correctly contains only the RFQ metric.
  if (/\b(?:only|just)\s+rfqs?\b/.test(lower)) return "rfq";
  if (/\b(?:only|just)\s+ndas?\b/.test(lower)) return "nda";
  if (/\b(?:only|just)\s+meeting(?:\s+qbos?)?\b/.test(lower)) return "meeting_qbo";

  // In QBO questions, `Meeting / NDA / RFQ` is normally the QBO type breakdown.
  // It is not a request to switch the metric to scheduled/aligned meetings.
  if (/\bqbos?\b|\bqualified\s+business\s+opportunit/.test(lower) || /\bqbo\s+achievement\b/.test(lower)) return "qbo_total";
  if (/\bmeetings?\b/.test(lower) && !/\bmeeting\s+qbos?\b/.test(lower)) return "meetings";
  if (/\b(?:ndas?|rfqs?)\b/.test(lower)) return "qbo_total";
  return "";
}

function explicitGrouping(text) {
  const lower = normalize(text);
  // In rating ranking/list language the grammatical population noun controls
  // grouping. "by TL Rating" names the metric, not a Team Lead grouping.
  if (/\brank(?:ed|ing)?\s+(?:all\s+|every\s+|each\s+)?sdrs?\b/.test(lower)) return "sdr";
  if (/\b(?:show|list)\s+(?:all\s+|every\s+|each\s+)?sdrs?\b/.test(lower) && /\bratings?\b/.test(lower)) return "sdr";
  if (/\bevery\s+sdrs?['’]?s?\s+(?:tl|sdr)?\s*ratings?\b/.test(lower)) return "sdr";
  const cue = "(?:by|per|each|every|all|group(?:ed)?\\s+by|break(?:\\s+it|\\s+that|\\s+them)?\\s+down\\s+by|breakdown\\s+by|rank(?:ed|ing)?\\s+(?:all\\s+|every\\s+|each\\s+)?)";
  const map = [
    ["coe_owner", new RegExp(`\\b${cue}\\s+coe(?:\\s+owners?)?\\b`)],
    ["apm_owner", new RegExp(`\\b${cue}\\s+apm(?:\\s+owners?)?\\b`)],
    ["sdr", new RegExp(`\\b${cue}\\s+(?:sdr|sales\\s+rep|rep)s?\\b`)],
    ["team_lead", new RegExp(`\\b${cue}\\s+(?:tl|team\\s+lead)s?\\b`)],
    ["atl", new RegExp(`\\b${cue}\\s+atls?\\b`)],
    ["account", new RegExp(`\\b${cue}\\s+(?:account|client)s?\\b`)],
    ["month", new RegExp(`\\b${cue}\\s+months?\\b`)],
    ["week", new RegExp(`\\b${cue}\\s+weeks?\\b`)],
    ["day", new RegExp(`\\b${cue}\\s+days?\\b`)]
  ];
  for (const [group, re] of map) if (re.test(lower)) return group;
  if (/\brank\s+(?:all\s+|every\s+|each\s+)?accounts?\b/.test(lower)) return "account";
  if (/\brank\s+(?:all\s+|every\s+|each\s+)?sdrs?\b/.test(lower)) return "sdr";
  // Selection questions name their analytical population through the noun.
  // `Which accounts had ...` is grouped by account even without a `by` cue.
  if (/^(?:which|what)\s+accounts?\b/.test(lower)) return "account";
  if (/^(?:which|what)\s+sdrs?\b/.test(lower)) return "sdr";
  if (/^(?:which|what)\s+apms?\b/.test(lower)) return "apm_owner";
  if (/^(?:which|what)\s+coes?(?:\s+owners?)?\b/.test(lower)) return "coe_owner";
  if (/^(?:which|what)\s+atls?\b/.test(lower)) return "atl";
  if (/^(?:which|what)\s+(?:tls?|team\s+leads?)\b/.test(lower)) return "team_lead";
  return "";
}

function explicitThreshold(text) {
  const lower = maskTemporalNumbers(normalize(text));
  const metric = /\b(?:tl|team lead)\s+ratings?\b/.test(lower) ? "avg_tl_rating"
    : /\bsdr\s+ratings?\b/.test(lower) ? "avg_sdr_rating"
      : /\bqbos?\b/.test(lower) ? "qbo_total"
        : /\bmeetings?\b/.test(lower) ? "meetings_aligned" : "";
  if (!metric) return null;

  const symbolic = lower.match(/(?:ratings?|qbos?|meetings?)[^0-9<>=]{0,20}(<=|>=|<|>|=)\s*(\d+(?:\.\d+)?)/);
  if (symbolic) return { metric, operator: symbolic[1], value: Number(symbolic[2]) };

  const postfix = lower.match(/(?:ratings?|qbos?|meetings?)[^0-9]{0,20}(\d+(?:\.\d+)?)\s+or\s+(above|higher|more|greater|below|lower|less)\b/);
  if (postfix) {
    const operator = /above|higher|more|greater/.test(postfix[2]) ? ">=" : "<=";
    return { metric, operator, value: Number(postfix[1]) };
  }

  const phrase = lower.match(/(?:ratings?|qbos?|meetings?)[^0-9]{0,24}?\b(at least|minimum(?: of)?|not less than|greater than or equal to|more than or equal to|above|over|greater than|more than|higher than|at most|maximum(?: of)?|not more than|less than or equal to|lower than or equal to|below|under|less than|lower than|exactly|equal to)\s*(\d+(?:\.\d+)?)/) ||
    lower.match(/\b(at least|minimum(?: of)?|not less than|greater than or equal to|more than or equal to|above|over|greater than|more than|higher than|at most|maximum(?: of)?|not more than|less than or equal to|lower than or equal to|below|under|less than|lower than|exactly|equal to)\s*(\d+(?:\.\d+)?)\b[^.]{0,24}(?:ratings?|qbos?|meetings?)/);
  if (!phrase) return null;
  return { metric, operator: operatorFromWords(phrase[1]), value: Number(phrase[2]) };
}

function explicitMinimumSample(text) {
  const lower = maskTemporalNumbers(normalize(text));
  const match = lower.match(/\b(?:at least|minimum|min(?:imum)?\s+of)\s+(\d+)\s+(?:rated\s+)?(?:calls?|ratings?|meetings?)\b/) ||
    lower.match(/\b(?:rated\s+calls?|rating\s+sample|sample\s+size)\s*(?:>=|=>)\s*(\d+)\b/) ||
    lower.match(/\bn\s*(?:>=|=)\s*(\d+)\b/);
  return Number(match?.[1] || 0) || 0;
}

function metricState(plan) {
  return {
    intent: plan?.intent || "",
    ratingType: plan?.ratingType || "",
    metrics: plan?.analysis?.metrics || plan?.queryPlan?.metrics?.map(item => item?.id).filter(Boolean) || []
  };
}

function metricIsBound(expected, plan, actual) {
  const metrics = new Set((actual?.metrics || []).map(canonicalMetric));
  if (expected === "qbo_total") {
    // Temporal "last/first RFQ/NDA/QBO" lookups still operate on canonical
    // QBO achievement facts.  The semantic validator must treat that typed
    // temporal event as satisfying the explicit QBO metric instead of
    // rejecting a correct temporal lookup merely because it is not a summary.
    const temporalQbo = plan?.intent === "temporal_lookup" &&
      ["qbo", "rfq", "nda", "meeting_qbo"].includes(String(plan?.temporal?.event || ""));
    return ["qbo_summary", "qbo_compare"].includes(plan?.intent) || temporalQbo || metrics.has("qbo_total");
  }
  if (expected === "meetings") return ["meeting_search", "meeting_signal_search", "slot_search"].includes(plan?.intent) || metrics.has("meetings_aligned") || metrics.has("meetings_booked");
  if (expected === "signals") return ["call_insight", "meeting_signal_search"].includes(plan?.intent) || metrics.has("high_signal_count") || metrics.has("medium_signal_count");
  if (expected === "show_rate") return metrics.has("show_rate");
  if (["rfq", "nda", "meeting_qbo"].includes(expected)) return metrics.has(expected);
  if (expected === "avg_tl_rating") return (plan?.intent === "rating_insight" && ["tl", "both"].includes(plan?.ratingType)) || metrics.has("avg_tl_rating");
  if (expected === "avg_sdr_rating") return (plan?.intent === "rating_insight" && ["sdr", "both"].includes(plan?.ratingType)) || metrics.has("avg_sdr_rating");
  if (expected === "rating") return plan?.intent === "rating_insight" || [...metrics].some(item => item.includes("rating"));
  return false;
}

function explicitIntent(text) {
  const lower = normalize(text);
  const grouping = explicitGrouping(text);
  const threshold = explicitThreshold(text);
  if (/\b(?:compare|comparison|versus|vs\.?|compared\s+(?:with|to))\b/.test(lower) && /\bqbos?\b|\bqbo\s+achievement\b/.test(lower)) return "qbo_compare";
  const unknownSdrSentinel = isUnknownSdrRequest(lower);
  const ownershipPredicate = !unknownSdrSentinel && /\b(?:where\s+)?(?:coe|apm|atl|tl|sdr)\s+(?:is|=)\b|\b(?:unmapped\s+coe|without\s+(?:a\s+)?mapped\s+coe|no\s+coe\s+(?:mapped|mapping)|missing\s+coe(?:\s+mapping)?)\b/.test(lower);
  const ownerPortfolio = /\b[^?.,;]+['’]s\s+(?:accounts?|portfolio|clients?)\b/.test(lower);
  if ((grouping || threshold || ownershipPredicate || ownerPortfolio) && /\b(?:qbos?|meetings?|ratings?|show\s+rate)\b/.test(lower)) return "universal_analysis";
  if (/\bqbos?\b/.test(lower) && !grouping && !threshold) return "qbo_summary";
  return "";
}

function comparisonSideKey(side = {}) {
  return JSON.stringify({
    people: [...(side.people || [])].sort(),
    accounts: [...(side.accounts || [])].sort(),
    ownerFilters: side.ownerFilters || {},
    actorScope: side.actorScope || ""
  });
}

function hasExplicitPeriodSignal(text) {
  const lower = normalize(text);
  return /\b(?:today|tomorrow|yesterday|month[- ]to[- ]date|mtd|this\s+(?:week|month|year)|last\s+(?:\d+\s+)?(?:days?|weeks?|months?|year)|previous\s+(?:week|month|year)|next\s+(?:week|month|year)|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b|\b20\d{2}\b|\b\d{1,2}[\/.\-]\d{1,2}(?:[\/.\-](?:20)?\d{2})?\b/.test(lower);
}

function maskTemporalNumbers(text) {
  return String(text || "")
    .replace(/\blast\s+\d{1,3}\s+(?:days?|weeks?|months?)\b/g, "last # duration")
    .replace(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:\s*,?\s*20\d{2})?/g, "calendar-date")
    .replace(/\b(?:20\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/](?:\d{2}|20\d{2}))\b/g, "calendar-date")
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/g, "clock-time");
}

function operatorFromWords(words) {
  const value = String(words || "");
  if (/at least|minimum|not less than|greater than or equal to|more than or equal to/.test(value)) return ">=";
  if (/above|over|greater than|more than|higher than/.test(value)) return ">";
  if (/at most|maximum|not more than|less than or equal to|lower than or equal to/.test(value)) return "<=";
  if (/below|under|less than|lower than/.test(value)) return "<";
  return "=";
}

function canonicalMetric(value) {
  const text = String(value || "").toLowerCase();
  if (["meeting_count", "meetings", "meetings_aligned"].includes(text)) return "meetings_aligned";
  if (["qbo", "qbos", "qbo_total"].includes(text)) return "qbo_total";
  if (["tl_rating", "avg_tl_rating"].includes(text)) return "avg_tl_rating";
  if (["sdr_rating", "avg_sdr_rating"].includes(text)) return "avg_sdr_rating";
  return text;
}

function canonicalGroup(value) {
  const text = String(value || "").toLowerCase().replace(/\s+/g, "_");
  if (["coe", "coe_owner"].includes(text)) return "coe_owner";
  if (["apm", "apm_owner"].includes(text)) return "apm_owner";
  if (["tl", "team_lead"].includes(text)) return "team_lead";
  if (["client", "account"].includes(text)) return "account";
  return text;
}

function constraint(kind, expected, actual, bound) {
  return { kind, expected, actual, bound: Boolean(bound) };
}

function humanLabel(kind) {
  const map = {
    intent: "intent",
    period: "period",
    "comparison dimension": "comparison dimension",
    "comparison period": "comparison period",
    "comparison sides": "comparison sides",
    "date basis": "date basis",
    metric: "metric",
    grouping: "grouping",
    threshold: "threshold",
    "minimum sample": "minimum sample size",
    status: "meeting status",
    "QBO type": "QBO type",
    "rating type": "rating type",
    "signal filters": "signal filters"
  };
  return map[kind] || String(kind || "constraint");
}

function printable(value) {
  if (value === null || value === undefined || value === "") return "";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") {
    if (value.startDate && value.endDate) return `${value.startDate} to ${value.endDate}`;
    if (value.metric && value.operator && value.value !== undefined) return `${value.metric} ${value.operator} ${value.value}`;
    return JSON.stringify(value);
  }
  return String(value);
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
