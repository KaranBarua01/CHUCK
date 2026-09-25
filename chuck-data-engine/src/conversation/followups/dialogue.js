// ======================================================
// CHUCK 3.3.0-alpha.2.5 - DIALOGUE MANAGER
// ======================================================
// Decides when Chuck should ask one useful question after answering, and when
// a vague subjective ranking needs clarification before analysis.
// ======================================================

import {
  previousComparablePeriod
} from "../../brains/analysis/query.js";

export function detectSubjectiveRankingClarification(text) {
  const lower = normalize(text);
  if (!lower) return null;

  const asksSubjectiveRank = /\b(?:best|worst|strongest|weakest|top performer|bottom performer|doing best|doing worst)\b/.test(lower);
  const collection = /\b(?:sdrs?|sales\s+reps?|reps?|accounts?|team|people|coe\s+owners?|apm\s+owners?|tls?|team\s+leads?|atls?)\b/.test(lower);
  const explicitMetric = /\b(?:qbos?|meetings?|tl\s+rating|sdr\s+rating|ratings?|show\s+rate|no\s*shows?|high[- ]signal|rfqs?|ndas?|pace)\b/.test(lower);

  if (!asksSubjectiveRank || !collection || explicitMetric) return null;

  return {
    field: "rankingMetric",
    message: "What should I use to judge that — QBO volume, TL Rating, SDR Rating, Show Rate, or High-signal meetings?"
  };
}

export function buildNextDialogue(result, plan, config = {}) {
  if (!result || !plan) return null;
  if (["clarification", "record-drilldown", "explain-last", "data-quality", "slot-search", "organization-lookup", "temporal-lookup"].includes(result.kind)) return null;
  if (plan?.detail === "summary") return null;

  if (result.kind === "qbo-summary" && plan.period?.startDate) {
    const comparisonPeriod = previousComparablePeriod(
      plan.period,
      plan.displayTimeZone || config.timezone || "America/Chicago",
      Date.now()
    );
    return {
      id: "compare-qbo-period",
      question: `Want me to compare that with ${comparisonPeriod.label}?`,
      answerType: "yes_no",
      action: {
        type: "plan_patch",
        patch: {
          intent: "qbo_compare",
          comparisonPeriod,
          clarification: null,
          conversationMeta: {
            operation: "dialogue_follow_up",
            source: "dialogue-manager"
          }
        }
      }
    };
  }

  if (result.kind === "rating-insight") {
    const metricText = plan.ratingType === "tl"
      ? "TL Rating"
      : plan.ratingType === "sdr"
        ? "SDR Rating"
        : "ratings";
    return {
      id: "ratings-by-account",
      question: `Want me to break those ${metricText} down by account?`,
      answerType: "yes_no",
      action: {
        type: "plan_patch",
        patch: {
          intent: "universal_analysis",
          followUpAnalysisText: `break that down by account using ${metricText}`,
          clarification: null,
          conversationMeta: {
            operation: "dialogue_follow_up",
            source: "dialogue-manager"
          }
        }
      }
    };
  }

  if (result.kind === "account-insight") {
    return {
      id: "account-by-sdr",
      question: "Want me to break that account down by SDR contribution?",
      answerType: "yes_no",
      action: {
        type: "plan_patch",
        patch: {
          intent: "universal_analysis",
          followUpAnalysisText: "break that down by SDR using QBOs",
          clarification: null,
          conversationMeta: {
            operation: "dialogue_follow_up",
            source: "dialogue-manager"
          }
        }
      }
    };
  }

  if (result.kind === "sdr-insight") {
    return {
      id: "sdr-by-account",
      question: "Want me to break that SDR's performance down by account?",
      answerType: "yes_no",
      action: {
        type: "plan_patch",
        patch: {
          intent: "universal_analysis",
          followUpAnalysisText: "break that down by account using QBOs",
          clarification: null,
          conversationMeta: {
            operation: "dialogue_follow_up",
            source: "dialogue-manager"
          }
        }
      }
    };
  }

  if (result.kind === "meeting-signal-search" && (result.recordIds || []).length) {
    return {
      id: "signal-records",
      question: "Want me to show the exact Response IDs behind those meetings?",
      answerType: "yes_no",
      action: {
        type: "plan_patch",
        patch: {
          intent: "drilldown_last",
          detail: "drilldown",
          clarification: null,
          conversationMeta: {
            operation: "dialogue_follow_up",
            source: "dialogue-manager"
          }
        }
      }
    };
  }

  if (result.kind === "universal-analysis" && (result.rows || []).length > 3) {
    return {
      id: "universal-summary",
      question: "Want me to turn that into a short management summary?",
      answerType: "yes_no",
      action: {
        type: "response_transform",
        request: { mode: "management" }
      }
    };
  }

  return null;
}

export function isDialogueAnswer(text, pendingDialogue) {
  if (!pendingDialogue) return false;
  const lower = normalize(text);
  return isYes(lower) || isNo(lower);
}

export function resolveDialogueAnswer(text, pendingDialogue, activePlan) {
  if (!pendingDialogue) return null;
  const lower = normalize(text);

  if (isNo(lower)) {
    return {
      accepted: false,
      dismiss: true,
      response: "Got it."
    };
  }

  if (!isYes(lower)) return null;
  const action = pendingDialogue.action || null;
  if (!action) return null;

  if (action.type === "plan_patch") {
    return {
      accepted: true,
      actionType: "plan_patch",
      partial: {
        ...(activePlan || {}),
        ...(action.patch || {}),
        fromMemory: true,
        clarification: null,
        dialogueResolved: true
      }
    };
  }

  if (action.type === "response_transform") {
    return {
      accepted: true,
      actionType: "response_transform",
      request: action.request || { mode: "summary" }
    };
  }

  return null;
}

export function compactDialogue(value) {
  if (!value || typeof value !== "object") return null;
  return {
    id: String(value.id || ""),
    question: String(value.question || "").slice(0, 300),
    answerType: String(value.answerType || "yes_no"),
    action: compactAction(value.action)
  };
}

function compactAction(action) {
  if (!action || typeof action !== "object") return null;
  if (action.type === "response_transform") {
    return {
      type: "response_transform",
      request: {
        mode: String(action.request?.mode || "summary"),
        limit: Number.isFinite(Number(action.request?.limit)) ? Number(action.request.limit) : undefined
      }
    };
  }
  if (action.type === "plan_patch") {
    const patch = action.patch || {};
    return {
      type: "plan_patch",
      patch: {
        intent: patch.intent || "",
        detail: patch.detail || "",
        comparisonPeriod: patch.comparisonPeriod || null,
        followUpAnalysisText: patch.followUpAnalysisText || "",
        clarification: null,
        conversationMeta: patch.conversationMeta || null
      }
    };
  }
  return null;
}

function isYes(lower) {
  return /^(?:yes|y|yeah|yep|sure|okay|ok|do it|go ahead|please|yes please|show me|go for it|absolutely)$/.test(lower);
}

function isNo(lower) {
  return /^(?:no|n|nope|nah|not now|skip|leave it|thats fine|that is fine|im good|i am good)$/.test(lower);
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
