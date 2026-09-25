// ======================================================
// CHUCK 3.9.95ph1 - MULTI-TURN FOLLOW-UP CONTRACT
// ======================================================
// Pure classification/compatibility only. This module never calculates
// business truth and never authorizes side effects.
// ======================================================

import { detectResponseTransformation } from "./responseIntelligence.js";

export const FOLLOW_UP_FAMILIES = Object.freeze({
  PRESENTATION: "presentation",
  SCOPE_PIVOT: "scope_pivot",
  EVIDENCE: "evidence",
  EXPLANATION: "explanation",
  AUDIT: "audit",
  ANALYTICAL: "analytical",
  CORRECTION_REFERENCE: "correction_reference",
  STANDALONE: "standalone",
  UNKNOWN: "unknown"
});

export function classifyFollowUp(text, state = {}) {
  const raw = String(text || "").trim();
  const lower = normalize(raw);
  if (!lower) return classification(FOLLOW_UP_FAMILIES.UNKNOWN, { compatible: false, reason: "Empty follow-up." });

  const presentation = detectResponseTransformation(raw, {
    ...state,
    lastResponse: state?.lastResponse || "__follow_up_probe__",
    responseBase: state?.responseBase || "__follow_up_probe__"
  });
  if (presentation) {
    const hasResponse = Boolean(String(state?.responseBase || state?.lastResponse || "").trim());
    return classification(FOLLOW_UP_FAMILIES.PRESENTATION, {
      mode: presentation.mode || "",
      compatible: hasResponse,
      reason: hasResponse ? "" : "A previous answer/response is required for this presentation transform."
    });
  }

  if (/^(?:and|what\s+about|how\s+about)\b/.test(lower) && hasPeriodSignal(lower)) {
    return classification(FOLLOW_UP_FAMILIES.SCOPE_PIVOT, {
      patchKind: "period",
      compatible: Boolean(state?.activePlan),
      reason: state?.activePlan ? "" : "An active business plan is required for a period pivot."
    });
  }

  if (/^(?:what|how)\s+about\b|^(?:same\s+for|what\s+about)\b/.test(lower)) {
    return classification(FOLLOW_UP_FAMILIES.SCOPE_PIVOT, {
      patchKind: "entity",
      compatible: Boolean(state?.activePlan),
      reason: state?.activePlan ? "" : "An active business plan is required for an entity pivot."
    });
  }

  if (/^(?:which exact records|show exact records|show me the exact records|show underlying records|show me the underlying records|give me evidence|show details)(?:\?|\.)?$/.test(lower)) {
    const hasEvidence = Boolean(
      state?.lastResult ||
      state?.referenceFrame ||
      state?.activePlan
    );
    return classification(FOLLOW_UP_FAMILIES.EVIDENCE, {
      patchKind: "drilldown",
      compatible: hasEvidence,
      reason: hasEvidence ? "" : "A previous structured result is required for evidence drill-down."
    });
  }

  if (/^(?:why\??|why this answer\??|explain this answer\??|how did you calculate that\??|methodology\??|source\??)$/.test(lower)) {
    const hasPrior = Boolean(state?.lastResult || state?.lastResponse || state?.responseBase);
    return classification(FOLLOW_UP_FAMILIES.EXPLANATION, {
      compatible: hasPrior,
      reason: hasPrior ? "" : "A previous business answer is required for explanation."
    });
  }

  if (/^(?:audit this answer|full audit|show the audit|debug details|machine payload|raw json|agent view|bot view)\??$/.test(lower)) {
    const hasPrior = Boolean(state?.lastResult || state?.lastResponse || state?.responseBase);
    return classification(FOLLOW_UP_FAMILIES.AUDIT, {
      compatible: hasPrior,
      reason: hasPrior ? "" : "A previous business answer is required for audit/machine output."
    });
  }

  if (/\b(?:break (?:that|this) down|now by|rank (?:them|that|this)|sort (?:them|that|this)|compare (?:them|that|this)|only (?:cancelled|canceled|rescheduled|show|no show)|of those|of them)\b/.test(lower)) {
    const compatible = isAnalyticalPlanCompatible(state?.activePlan);
    return classification(FOLLOW_UP_FAMILIES.ANALYTICAL, {
      patchKind: "analysis",
      compatible,
      reason: compatible ? "" : "The current business result does not support this analytical follow-up without a new explicit query."
    });
  }

  if (/^(?:no[, ]|actually\b|i meant\b|not that\b|same account\b|same person\b|the first one\b|the second one\b|the third one\b)/.test(lower) || /\b(?:those|these|them|they|their|his|her|it|its|that result|that number|account above)\b/.test(lower)) {
    return classification(FOLLOW_UP_FAMILIES.CORRECTION_REFERENCE, {
      compatible: Boolean(state?.activePlan || state?.lastResult || state?.referenceFrame),
      reason: (state?.activePlan || state?.lastResult || state?.referenceFrame) ? "" : "Prior conversation context is required for this reference/correction."
    });
  }

  if (looksSelfContainedBusinessQuery(lower)) {
    return classification(FOLLOW_UP_FAMILIES.STANDALONE, {
      compatible: true,
      reason: ""
    });
  }

  return classification(FOLLOW_UP_FAMILIES.UNKNOWN, {
    compatible: false,
    reason: "No supported contextual follow-up contract matched."
  });
}

export function isCompatibleFollowUp(value, state = {}) {
  const classified = typeof value === "string" ? classifyFollowUp(value, state) : value;
  return Boolean(classified?.compatible);
}

function classification(family, extra = {}) {
  return Object.freeze({
    family,
    mode: "",
    patchKind: "",
    compatible: false,
    reason: "",
    ...extra
  });
}

function looksSelfContainedBusinessQuery(lower) {
  const businessObject = /\b(?:qbos?|meetings?|ratings?|slots?|availability|accounts?|sdrs?|rfqs?|ndas?|calls?|signals?|response ids?|owners?|ownership|show rate)\b/.test(lower);
  const questionShape = /^(?:how|what|which|who|when|where|why|show|give|list|find|rank|are|is|did|were|was|qbos?|meetings?|sdrs?|coes?|atls?|tls?|apms?)\b/.test(lower);
  return businessObject && questionShape && !/^(?:what|how)\s+about\b/.test(lower);
}

function isAnalyticalPlanCompatible(plan) {
  return Boolean(plan && [
    "qbo_summary",
    "qbo_compare",
    "meeting_search",
    "meeting_signal_search",
    "rating_insight",
    "account_insight",
    "sdr_insight",
    "call_insight",
    "period_brief",
    "management_brief",
    "ad_hoc_analysis",
    "universal_analysis"
  ].includes(String(plan.intent || "")));
}

function hasPeriodSignal(lower) {
  return /\b(?:today|yesterday|tomorrow|this\s+(?:week|month)|last\s+(?:week|month)|previous\s+(?:week|month)|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|20\d{2})\b/.test(lower);
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
