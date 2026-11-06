import { runAuditedAI } from '../../ai/usageAudit.js';
// ======================================================
// CHUCK 3.3.0-alpha.2.5.2 - CONVERSATION UNDERSTANDING + DIALOGUE ENGINE
// ======================================================
// Responsibilities:
// 1. Decide whether a message is a new request or a transformation of context.
// 2. Resolve short clarification answers without losing the pending plan.
// 3. Transform the ACTIVE_PLAN for entity/period/metric/filter follow-ups.
// 4. Keep LAST_RESULT drill-down separate from ACTIVE_PLAN transformation.
// 5. Understand corrections, pronouns, ordinal references and topic returns.
// 6. Classify WHAT/WHO/WHICH/WHEN/WHERE/WHY/HOW without doing arithmetic.
// 7. Use Workers AI only for semantic interpretation, never arithmetic.
// ======================================================

import {
  resolveAccountPhrase,
  resolvePersonPhrase
} from "../../brains/analysis/entities.js";

import {
  BUSINESS_INTENTS,
  businessContractPrompt
} from "../context/contract.js";

import {
  naturalBusinessExamplePrompt
} from "./naturalBusinessExamples.js";

import {
  QUESTION_FUNCTIONS,
  classifyQuestionFunction,
  detectSideQuestion,
  detectTopicReturn,
  hasDateSignal as understandingHasDateSignal,
  isCorrectionLanguage,
  parseCorrectionDirective,
  resolveReferenceDirective
} from "./understanding.js";

import {
  resolveDialogueAnswer
} from "../followups/dialogue.js";

import {
  isPendingClarificationOverrideCommand
} from "../routing/commandPriority.js";
import { classifyTurnType, TURN_TYPES } from "../routing/turnType.js";
import { classifyFollowUp, FOLLOW_UP_FAMILIES } from "../followups/followUpContract.js";

const OPERATIONS = Object.freeze([
  "new_query",
  "transform_active",
  "fill_pending",
  "drilldown_last",
  "explain_last",
  "side_query",
  "return_topic",
  "correction",
  "reference",
  "dialogue_follow_up",
  "reset",
  "unknown"
]);

export function conversationState(memory = {}) {
  return {
    activePlan: memory?.activePlan || memory?.lastPlan || null,
    lastResult: memory?.lastResult || null,
    lastResponse: String(memory?.lastResponse || ""),
    responseBase: String(memory?.responseBase || memory?.lastResponse || ""),
    pendingDialogue: memory?.pendingDialogue || null,
    pendingClarification: memory?.pendingClarification || memory?.pending || null,
    recentTurns: Array.isArray(memory?.recentTurns) ? memory.recentTurns : [],
    topicStack: Array.isArray(memory?.topicStack) ? memory.topicStack : [],
    referenceFrame: memory?.referenceFrame || memory?.lastResult?.referenceFrame || null,
    lastTurnKind: String(memory?.lastTurnKind || ""),
    socialContext: memory?.socialContext || null
  };
}

export function isConversationalFollowUp(text, memory = null) {
  const lower = normalize(text);
  const state = conversationState(memory || {});
  if (!lower) return false;

  if (state.pendingClarification && lower.split(" ").length <= 12) return true;
  if (state.pendingDialogue && /^(?:yes|y|yeah|yep|sure|okay|ok|do it|go ahead|please|yes please|show me|go for it|absolutely|no|n|nope|nah|not now|skip|leave it|thats fine|that is fine|im good|i am good)$/.test(lower)) return true;
  if (!state.activePlan && !state.lastResult) return false;

  // A social turn deliberately preserves the last business plan without
  // pushing it onto TOPIC_STACK. Route an explicit "where were we?" back to
  // Conversation Engine so its social-business-return branch can restore that
  // plan instead of letting the social router treat it as fresh chatter.
  if (/^where\s+were\s+we\??$/.test(lower) && state.lastTurnKind === "social" && state.activePlan) return true;

  return isReset(lower) ||
    Boolean(detectTopicReturn(text, state.topicStack)) ||
    isCorrectionLanguage(text) ||
    isRecordDrilldown(lower) ||
    isExplain(lower) ||
    isBusinessMethodologyFollowUp(lower) ||
    isLikelyPeriodTransform(lower) ||
    /^(?:what|how)\s+about\b/.test(lower) ||
    /^and\b/.test(lower) ||
    /^(?:now|okay|ok|then)\b/.test(lower) ||
    /^(?:both|all|everything|same|same for|just|only)\b/.test(lower) ||
    /\b(?:those|these|them|they|their|his|her|it|its|that number|that result|the ones|first one|second one|third one|account above|same account|same person)\b/.test(lower) ||
    isUniversalAnalysisTransform(lower) ||
    /^(?:which ones|show me(?:\s+(?:those|them|details|evidence))?|show details|give me evidence|list them|break that down|compare that)\b/.test(lower);
}


export function sideQuestionDirective(text, memory = null) {
  const state = conversationState(memory || {});
  return detectSideQuestion(text, Boolean(state.activePlan));
}
export function interpretConversationTurn({ text, rawText = "", snapshot, memory }) {
  const lower = normalize(text);
  const state = conversationState(memory || {});
  const activePlan = state.activePlan;
  const pending = state.pendingClarification;
  const followUpContract = classifyFollowUp(rawText || text, state);

  if (!lower && !rawText) return null;

  // 3.9.15: transformation recognition precedes fresh-query/entity parsing.
  // This is deliberately restricted to contextual phrases; a self-contained
  // business request still starts from a clean plan below.
  if (activePlan && !isSelfContainedQuery(lower)) {
    const earlyCorrection = parseCorrectionDirective(rawText || text, activePlan, snapshot);
    if (earlyCorrection) {
      return {
        operation: "correction",
        partial: earlyCorrection,
        confidence: 1,
        source: "deterministic-correction"
      };
    }

    // Literal subset continuation: the pronoun refers to the current meeting
    // population, while Cancelled narrows only the raw Verdict dimension.
    // Preserve the active period/entity scope rather than starting a fresh
    // default-month query.
    if (activePlan?.intent === "meeting_search" && /\b(?:of\s+those|of\s+them|those)\b.*\b(?:cancelled|canceled)\b/i.test(lower)) {
      return directive(activePlan, {
        intent: "meeting_search",
        dateBasis: "execution",
        statuses: ["No Show"],
        rawVerdictFamilies: ["CANCELLED"],
        replaceStatuses: true,
        replaceRawVerdictFamilies: true,
        statusAggregation: null,
        replaceStatusAggregation: true,
        questionFunction: classifyQuestionFunction(text),
        question: String(text || "")
      }, "cancelled-subset-follow-up");
    }

    if (isUniversalAnalysisTransform(lower)) {
      if (followUpContract.family === FOLLOW_UP_FAMILIES.ANALYTICAL && !followUpContract.compatible) {
        return directive(activePlan, {
          clarification: {
            field: "followUp",
            message: "That analytical follow-up doesn't fit the current result safely. Please restate which business population you want me to rank, group, or compare."
          }
        }, "incompatible-analysis-follow-up");
      }
      return directive(activePlan, {
        intent: "universal_analysis",
        followUpAnalysisText: text,
        clarification: null
      }, "analysis-transform");
    }

    if (isLikelyPeriodTransform(lower) && hasDateSignal(lower)) {
      return directive(activePlan, {
        followUpDateText: text,
        clarification: null
      }, "period-transform");
    }
  }

  const turnType = classifyTurnType(rawText || text, {
    hasActivePlan: Boolean(activePlan),
    hasLastResult: Boolean(state.lastResult),
    hasPending: Boolean(pending)
  });

  // Contextual explanation requests target the exact previous business result.
  // A complete analytical WHY (for example, "Why did QBOs fall in August?")
  // is classified as NEW_QUERY and still starts fresh below.
  if (turnType === TURN_TYPES.EXPLANATION_REQUEST && state.lastResult) {
    return explainLastDirective(activePlan, text);
  }

  // 3.9.8.5 precedence: a complete current-turn question is authoritative.
  // It bypasses pending/correction/reference state and builds a fresh plan.
  if ([TURN_TYPES.NEW_QUERY, TURN_TYPES.CONTROL_COMMAND, TURN_TYPES.AUDIT_REQUEST, TURN_TYPES.EXPLANATION_REQUEST, TURN_TYPES.META_CONTEXT].includes(turnType)) {
    return null;
  }

  if (isReset(lower)) {
    return {
      operation: "reset",
      partial: null,
      confidence: 1,
      source: "conversation-control"
    };
  }

  // 3.9.2: a new explicit, high-confidence standalone command owns the turn.
  // Pending clarification is context, not a modal lock, and must never hijack
  // diagnostics, Help, Cleaner/Learning commands, trusted-agent commands, or a
  // complete fresh business request. Returning null lets normal feature/planner
  // routing execute the new command independently.
  if (pending && (isPendingClarificationOverrideCommand(lower) || isStandaloneBusinessRequest(lower))) return null;

  // A genuine clarification answer may fill the pending request.
  if (pending) {
    const resolved = resolvePendingReply(lower, rawText, pending, snapshot);
    if (resolved) {
      return {
        operation: "fill_pending",
        partial: {
          ...resolved,
          questionFunction: classifyQuestionFunction(text),
          conversationMeta: { operation: "fill_pending", source: "pending-clarification" }
        },
        confidence: 1,
        source: "pending-clarification"
      };
    }
  }

  // Optional Dialogue Manager follow-ups are distinct from required
  // clarifications. A short "yes" may apply a stored plan patch, while "no"
  // is handled by the response/dialogue feature without re-running analysis.
  if (state.pendingDialogue) {
    const dialogue = resolveDialogueAnswer(rawText || text, state.pendingDialogue, activePlan);
    if (dialogue?.accepted && dialogue.actionType === "plan_patch" && dialogue.partial) {
      return {
        operation: "dialogue_follow_up",
        partial: {
          ...dialogue.partial,
          questionFunction: classifyQuestionFunction(text),
          conversationMeta: {
            operation: "dialogue_follow_up",
            source: "dialogue-manager"
          }
        },
        confidence: 1,
        source: "dialogue-manager"
      };
    }
  }

  // Explicit return to a topic that was temporarily interrupted.
  const topicReturn = detectTopicReturn(rawText || text, state.topicStack);
  if (topicReturn?.plan) {
    const restored = {
      ...topicReturn.plan,
      fromMemory: true,
      clarification: null,
      questionFunction: classifyQuestionFunction(topicReturn.remainder || text),
      conversationMeta: {
        operation: "return_topic",
        source: topicReturn.source,
        popTopic: true
      }
    };

    if (topicReturn.remainder) {
      const remainder = normalize(topicReturn.remainder);
      if (understandingHasDateSignal(topicReturn.remainder)) restored.followUpDateText = topicReturn.remainder;
      if (/\bqbos?\b/.test(remainder)) {
        restored.intent = /\b(?:why|change|changed|higher|lower|better|worse|increase|decrease|fell|drop|trend|compare)\b/.test(remainder)
          ? "qbo_compare"
          : "qbo_summary";
        restored.dateBasis = "achievement";
      } else if (/\bmeetings?\b/.test(remainder)) {
        restored.intent = "meeting_search";
        restored.dateBasis = "execution";
      } else if (/\bratings?\b/.test(remainder)) {
        restored.intent = "rating_insight";
      }
    }

    return {
      operation: "return_topic",
      partial: restored,
      confidence: 1,
      source: "topic-return"
    };
  }

  if (/^where\s+were\s+we\??$/.test(lower) && state.lastTurnKind === "social" && activePlan) {
    return {
      operation: "return_topic",
      partial: {
        ...clonePlan(activePlan),
        fromMemory: true,
        clarification: null,
        conversationMeta: { operation: "return_topic", source: "social-business-return" }
      },
      confidence: 1,
      source: "social-business-return"
    };
  }

  // Natural corrections are transformations of the active plan, not new
  // questions. This runs before standalone-question detection so phrases such
  // as "No, I meant September" cannot lose the existing account/person scope.
  if (activePlan) {
    const correction = parseCorrectionDirective(rawText || text, activePlan, snapshot);
    if (correction) {
      return {
        operation: "correction",
        partial: correction,
        confidence: 1,
        source: "deterministic-correction"
      };
    }
  }

  // A self-contained business request owns its own nouns/pronouns. For
  // example, "How many QBOs...? Break them into Meeting/NDA/RFQ" uses "them"
  // for QBOs in the same sentence, not for an older account/result. Explicit
  // conversational references remain eligible below.
  const standaloneBusinessRequest = isSelfContainedQuery(lower);

  // 3.9.95ph1: contextual analysis is fail-closed before generic pronoun
  // resolution. Phrases such as `rank them by QBOs` contain a pronoun, but
  // their primary operation is analytical; an incompatible base result must
  // not be reinterpreted as a reference-only transform.
  if (!standaloneBusinessRequest && followUpContract.family === FOLLOW_UP_FAMILIES.ANALYTICAL) {
    if (!followUpContract.compatible) {
      return directive(activePlan, {
        clarification: {
          field: "followUp",
          message: "That analytical follow-up doesn't fit the current result safely. Please restate which business population you want me to rank, group, or compare."
        }
      }, "incompatible-analysis-follow-up");
    }

    return directive(activePlan, {
      intent: "universal_analysis",
      followUpAnalysisText: text,
      clarification: null
    }, "analysis-transform");
  }

  // Resolve ordinal/pronoun references against deterministic prior output only
  // when this turn is not already a complete new business request.
  const reference = standaloneBusinessRequest && !hasExplicitContextReference(lower)
    ? null
    : resolveReferenceDirective(rawText || text, state, snapshot);
  if (reference?.partial) {
    const referenceIntent = String(reference.partial.intent || "");
    const deicticSideQuestion = Boolean(
      activePlan &&
      referenceIntent &&
      referenceIntent !== String(activePlan.intent || "") &&
      /^(?:who\b|which\b|what\b)/.test(lower) &&
      /\b(?:them|they|their|him|her|it|those|these|the ones)\b/.test(lower)
    );
    if (deicticSideQuestion) {
      return {
        operation: "side_question",
        partial: {
          ...reference.partial,
          conversationMeta: {
            ...(reference.partial.conversationMeta || {}),
            operation: "side_question",
            source: reference.partial?.conversationMeta?.source || "reference-side-question",
            pushTopic: true
          }
        },
        confidence: 1,
        source: "reference-side-question"
      };
    }
    return {
      operation: reference.operation || "reference",
      partial: reference.partial,
      confidence: 1,
      source: reference.partial?.conversationMeta?.source || "reference-resolution"
    };
  }

  if (isRecordDrilldown(lower) || (followUpContract.family === FOLLOW_UP_FAMILIES.EVIDENCE && followUpContract.compatible)) {
    return {
      operation: "drilldown_last",
      partial: {
        ...(activePlan || {}),
        fromMemory: true,
        intent: "drilldown_last",
        detail: "drilldown",
        originalIntent: activePlan?.originalIntent || activePlan?.intent || "",
        questionFunction: classifyQuestionFunction(text),
        conversationMeta: { operation: "drilldown_last", source: "last-result" }
      },
      confidence: 1,
      source: "last-result"
    };
  }

  if (isExplain(lower)) {
    return explainLastDirective(activePlan, text);
  }

  if (!activePlan) return null;

  // A complete, self-contained business question must start a NEW plan before
  // generic analytical-transform grammar is considered. Otherwise a sequence
  // such as:
  //   "Show me all SDRs ... lowest to highest"
  //   "Rank every account by QBOs ... complete list"
  // can leak the first query's rating/sort state into the second. Explicit
  // contextual wording such as "rank them", "break that down", "now sort"
  // remains eligible for transformation below.
  if (standaloneBusinessRequest) return null;

  // Universal analytical transformations preserve the active entity/time
  // scope and only change grouping/metric/filter/ranking semantics. This is
  // what lets users say "break that down by account" or "now rank them by TL
  // rating" without restating the original question.
  if (isUniversalAnalysisTransform(lower)) {
    return directive(activePlan, {
      intent: "universal_analysis",
      followUpAnalysisText: text,
      clarification: null
    }, "analysis-transform");
  }

  // Natural metric transformations.
  if (/\b(?:how (?:were|are) (?:his|her|their) ratings|what about (?:his|her|their) ratings|just ratings|show (?:me )?(?:his|her|their) ratings)\b/.test(lower)) {
    return directive(activePlan, {
      intent: "rating_insight",
      ratingType: inferRatingType(lower) || "unknown",
      clarification: null
    }, "metric-transform");
  }

  if (/^(?:just|only)\s+(?:the\s+)?meetings\b|\bshow (?:me )?just (?:the )?meetings\b/.test(lower)) {
    return directive(activePlan, {
      intent: "meeting_search",
      dateBasis: "execution",
      clarification: null,
      statuses: [],
      callSignalKeys: []
    }, "metric-transform");
  }

  if (/^(?:just|only)\s+(?:the\s+)?qbos?\b|\bshow (?:me )?just (?:the )?qbos?\b/.test(lower)) {
    return directive(activePlan, {
      intent: "qbo_summary",
      dateBasis: "achievement",
      clarification: null
    }, "metric-transform");
  }

  // Subset/filter follow-up: keep the analytical scope and let the planner
  // parse new signals/statuses from this message.
  if (isSubsetFollowUp(lower)) {
    const intent = shouldBecomeMeetingSignalSearch(lower, activePlan)
      ? "meeting_signal_search"
      : activePlan.intent;

    return directive(activePlan, {
      intent,
      detail: "drilldown",
      followUpFilterText: text,
      restrictToLastResult: true,
      clarification: null
    }, "filter-transform");
  }

  // Entity pivots: "what about Equimin?", "same for Phillips", etc.
  const entityRemainder = extractEntityPivot(lower);
  if (entityRemainder) {
    const account = resolveAccountPhrase(entityRemainder, snapshot);
    const person = resolvePersonPhrase(entityRemainder, snapshot);
    if (account || person) {
      return directive(activePlan, {
        followUpEntityText: entityRemainder,
        followUpDateText: hasDateSignal(entityRemainder) ? entityRemainder : "",
        accounts: [],
        people: [],
        clarification: null
      }, "entity-transform");
    }
  }

  // Period pivots can contain pronouns: "And how were they doing in July?"
  if (isLikelyPeriodTransform(lower) && hasDateSignal(lower)) {
    return directive(activePlan, {
      followUpDateText: text,
      clarification: null
    }, "period-transform");
  }

  // "Which ones look worth chasing?" turns a meeting set into signal-ranked
  // meetings while preserving entity and period scope.
  if (/\b(?:which ones|those|them)\b.*\b(?:worth chasing|promising|commercially interesting|strongest|best signals?)\b/.test(lower)) {
    return directive(activePlan, {
      intent: activePlan.intent === "meeting_search" ? "meeting_signal_search" : activePlan.intent,
      detail: "drilldown",
      followUpFilterText: text,
      restrictToLastResult: true,
      clarification: null
    }, "signal-transform");
  }

  return null;
}

export async function classifySemanticTurnWithAI({
  text,
  rawText = "",
  snapshot,
  memory,
  env,
  model
}) {
  if (!env?.AI || !model) return null;

  const state = conversationState(memory || {});
  const knownAccounts = (snapshot?.accounts || []).slice(0, 100);
  const knownPeople = (snapshot?.people || []).map(item => item.sdrName).filter(Boolean).slice(0, 70);
  const active = compactPlanForModel(state.activePlan);
  const pending = compactPlanForModel(state.pendingClarification);
  const recent = state.recentTurns.slice(-4);

  const response = await runAuditedAI(env,model, {
    messages: [
      {
        role: "system",
        content: [
          "You are the semantic Conversation Engine for Chuck, an InsideJobSales operating analyst.",
          "Do not answer the business question and do not calculate anything.",
          "Return only the structured meaning of the user's turn.",
          businessContractPrompt(),
          `READ_ONLY_NATURAL_LANGUAGE_EXAMPLES:\n${naturalBusinessExamplePrompt()}`,
          "Examples teach semantic equivalence only. Never answer from examples, never calculate facts from them, and never infer a side-effect action from them.",
          "Operations: new_query = independent request; transform_active = change/continue active plan; fill_pending = answer a clarification; drilldown_last = records/evidence behind immediately previous result; explain_last = explain previous result; return_topic = restore a temporarily interrupted topic; reset = clear context.",
          "For pronouns such as they/them/his/her/that account, preserve the entity from ACTIVE_PLAN unless the user names a replacement.",
          "If the user asks for meetings ranked/filtered by pricing, quotes, drawings, specifications, volume, requirements or buying signals, use meeting_signal_search.",
          "Do not infer a canonical account/person that is not named; return entityText and deterministic code will resolve it.",
          `Allowed intents: ${BUSINESS_INTENTS.join(", ")}.`,
          `Known accounts: ${knownAccounts.join(" | ")}`,
          `Known SDRs: ${knownPeople.join(" | ")}`,
          `ACTIVE_PLAN: ${JSON.stringify(active)}`,
          `PENDING_CLARIFICATION: ${JSON.stringify(pending)}`,
          `RECENT_TURNS: ${JSON.stringify(recent)}`,
          `REFERENCE_FRAME: ${JSON.stringify(state.referenceFrame || null)}`,
          `TOPIC_STACK_DEPTH: ${state.topicStack.length}`
        ].join("\n")
      },
      {
        role: "user",
        content: String(rawText || text || "")
      }
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        type: "object",
        properties: {
          operation: { type: "string", enum: OPERATIONS },
          intent: { type: "string", enum: BUSINESS_INTENTS },
          entityText: { type: "string" },
          periodText: { type: "string" },
          ratingType: { type: "string", enum: ["", "sdr", "tl", "both", "unknown"] },
          detail: { type: "string", enum: ["", "summary", "drilldown", "explain"] },
          annotateRescheduleHistory: { type: "boolean" },
          requirePositiveAndNegative: { type: "boolean" },
          questionFunction: { type: "string", enum: QUESTION_FUNCTIONS },
          confidence: { type: "number" }
        },
        required: [
          "operation",
          "intent",
          "entityText",
          "periodText",
          "ratingType",
          "detail",
          "annotateRescheduleHistory",
          "requirePositiveAndNegative",
          "questionFunction",
          "confidence"
        ]
      }
    },
    temperature: 0,
    max_tokens: 260
  }, 'semantic-conversation');

  const value = response?.response ?? response;
  const semantic = typeof value === "string" ? JSON.parse(value) : value;
  if (!semantic || typeof semantic !== "object") return null;

  const base = ["transform_active", "fill_pending"].includes(semantic.operation)
    ? (state.pendingClarification || state.activePlan || {})
    : {};

  if (semantic.operation === "drilldown_last") {
    return {
      operation: semantic.operation,
      partial: {
        ...(state.activePlan || {}),
        fromMemory: true,
        intent: "drilldown_last",
        detail: "drilldown",
        originalIntent: state.activePlan?.intent || "",
        questionFunction: QUESTION_FUNCTIONS.includes(semantic.questionFunction) ? semantic.questionFunction : classifyQuestionFunction(text),
        conversationMeta: { operation: "drilldown_last", source: "workers-ai-semantic" }
      },
      confidence: semantic.confidence,
      source: "workers-ai-semantic"
    };
  }

  if (semantic.operation === "explain_last") {
    return {
      operation: semantic.operation,
      partial: {
        ...(state.activePlan || {}),
        fromMemory: true,
        intent: "explain_last",
        detail: "explain",
        originalIntent: state.activePlan?.intent || "",
        questionFunction: QUESTION_FUNCTIONS.includes(semantic.questionFunction) ? semantic.questionFunction : classifyQuestionFunction(text),
        conversationMeta: { operation: "explain_last", source: "workers-ai-semantic" }
      },
      confidence: semantic.confidence,
      source: "workers-ai-semantic"
    };
  }

  const partial = {
    ...base,
    fromMemory: Boolean(Object.keys(base).length),
    intent: BUSINESS_INTENTS.includes(semantic.intent) ? semantic.intent : (base.intent || "unknown"),
    confidence: Number(semantic.confidence || 0),
    clarification: null,
    questionFunction: QUESTION_FUNCTIONS.includes(semantic.questionFunction)
      ? semantic.questionFunction
      : classifyQuestionFunction(text),
    conversationMeta: { operation: semantic.operation, source: "workers-ai-semantic" }
  };

  if (semantic.entityText) {
    partial.followUpEntityText = semantic.entityText;
    if (partial.fromMemory) {
      partial.accounts = [];
      partial.people = [];
    }
  }
  if (semantic.periodText) partial.followUpDateText = semantic.periodText;
  if (semantic.ratingType) partial.ratingType = semantic.ratingType;
  if (semantic.detail) partial.detail = semantic.detail;
  if (semantic.annotateRescheduleHistory) partial.annotateRescheduleHistory = true;
  if (semantic.requirePositiveAndNegative) partial.requirePositiveAndNegative = true;

  return {
    operation: semantic.operation,
    partial,
    confidence: Number(semantic.confidence || 0),
    source: "workers-ai-semantic"
  };
}

function resolvePendingReply(lower, rawText, pending, snapshot) {
  const field = pending.pendingField || pending?.clarification?.field || "";
  const mentioned = findMentionedPerson(rawText, snapshot);

  if (field === "entityConfirmation") {
    const suggestion = pending?.clarification?.entitySuggestion || null;
    const yes = /^(?:yes|y|yeah|yep|yup|correct|right|thats right|that's right|exactly|sure)$/i.test(String(lower || "").trim());
    const no = /^(?:no|n|nope|nah|not that|wrong)$/i.test(String(lower || "").trim());

    if (yes && suggestion?.canonical) {
      const entityType = String(suggestion.entity_type || "").toLowerCase();
      if (entityType === "account") {
        return resolvedPending(pending, {
          accounts: [suggestion.canonical],
          people: [],
          replaceAccounts: true,
          replacePeople: true,
          followUpEntityText: suggestion.canonical
        });
      }
      return resolvedPending(pending, {
        people: [suggestion.canonical],
        accounts: [],
        replacePeople: true,
        replaceAccounts: true,
        followUpEntityText: suggestion.canonical
      });
    }

    if (no) {
      return {
        ...pending,
        fromMemory: true,
        pendingResolved: false,
        pendingField: "entity",
        clarification: {
          field: "entity",
          message: "Okay — what person or account should I use?"
        },
        conversationMeta: { operation: "fill_pending", source: "entity-confirmation-rejected" }
      };
    }
  }

  if (field === "ratingType") {
    if (/^(?:both|all|both ratings|sdr and tl|tl and sdr|both of them)$/.test(lower)) {
      return resolvedPending(pending, { ratingType: "both" });
    }
    if (/^(?:sdr|sdr rating|sdr ratings)$/.test(lower)) {
      return resolvedPending(pending, { ratingType: "sdr" });
    }
    if (/^(?:tl|tl rating|tl ratings|team lead|team lead rating)$/.test(lower)) {
      return resolvedPending(pending, { ratingType: "tl" });
    }
  }

  if (field === "ratingPerson" || field === "person") {
    const person = mentioned || resolvePersonPhrase(lower, snapshot);
    if (person) return resolvedPending(pending, { people: [person] });
  }

  if (field === "account") {
    const account = resolveAccountPhrase(lower, snapshot);
    if (account) return resolvedPending(pending, { accounts: [account] });
  }

  if (field === "actorScope") {
    const actor = pending.actorContext || {};
    if (/^(?:personal|personal sdr|sdr|my sdr|sdr results|personal results|my own results|my own qbos?)$/.test(lower) && actor.sdrName) {
      return resolvedPending(pending, {
        people: [actor.sdrName],
        accounts: [],
        actorScope: {
          kind: "self-sdr",
          accounts: [],
          people: [actor.sdrName],
          label: actor.sdrName,
          clarification: null
        }
      });
    }

    if (/^(?:coe|coe accounts?|my coe accounts?|coe portfolio|portfolio as coe)$/.test(lower) && actor.coeAccounts?.length) {
      return resolvedPending(pending, {
        people: [],
        accounts: actor.coeAccounts,
        actorScope: {
          kind: "coe-portfolio",
          accounts: actor.coeAccounts,
          people: [],
          label: `${actor.name || actor.memberId} COE portfolio`,
          clarification: null
        }
      });
    }

    if (/^(?:apm|apm accounts?|my apm accounts?|apm portfolio|portfolio as apm)$/.test(lower) && actor.apmAccounts?.length) {
      return resolvedPending(pending, {
        people: [],
        accounts: actor.apmAccounts,
        actorScope: {
          kind: "apm-portfolio",
          accounts: actor.apmAccounts,
          people: [],
          label: `${actor.name || actor.memberId} APM portfolio`,
          clarification: null
        }
      });
    }
  }

  if (field === "businessScope") {
    if (/^(?:all|everything|overall|overall performance|overall intelligence|both)$/.test(lower)) {
      return resolvedPending(pending, {});
    }
    if (/^(?:qbo|qbos|opportunities|qbo achievement)$/.test(lower)) {
      return resolvedPending(pending, { intent: "qbo_summary", dateBasis: "achievement" });
    }
    if (/^(?:meeting|meetings|aligned meetings|scheduled meetings)$/.test(lower)) {
      return resolvedPending(pending, { intent: "meeting_search", dateBasis: "execution" });
    }
  }

  if (field === "qboDateMeaning") {
    if (/^(?:1|booked|booked date|achieved|achievement|qbo achievement)$/.test(lower)) {
      return resolvedPending(pending, { dateBasis: "achievement" });
    }
    if (/^(?:2|actual|actual date|meeting happened|meetings happened)$/.test(lower)) {
      return resolvedPending(pending, { dateBasis: "execution", qboTypes: ["Meeting"] });
    }
  }

  if (field === "rankingMetric") {
    if (/^(?:qbo|qbos|qbo volume|volume|qualified business opportunities)$/.test(lower)) {
      return resolvedPending(pending, {
        intent: "universal_analysis",
        followUpAnalysisText: "rank them by QBOs"
      });
    }
    if (/^(?:tl|tl rating|tl ratings|team lead rating|team lead ratings)$/.test(lower)) {
      return resolvedPending(pending, {
        intent: "universal_analysis",
        followUpAnalysisText: "rank them by average TL Rating"
      });
    }
    if (/^(?:sdr|sdr rating|sdr ratings)$/.test(lower)) {
      return resolvedPending(pending, {
        intent: "universal_analysis",
        followUpAnalysisText: "rank them by average SDR Rating"
      });
    }
    if (/^(?:show rate|shows|meeting show rate)$/.test(lower)) {
      return resolvedPending(pending, {
        intent: "universal_analysis",
        followUpAnalysisText: "rank them by Show Rate"
      });
    }
    if (/^(?:high signal|high signals|high signal meetings|high-signal meetings|buying signals)$/.test(lower)) {
      return resolvedPending(pending, {
        intent: "universal_analysis",
        followUpAnalysisText: "rank them by high-signal meetings"
      });
    }
  }

  if (field === "dates" && hasDateSignal(lower)) {
    return resolvedPending(pending, { followUpDateText: lower });
  }

  // Generic short entity answer is useful for clarifications produced by
  // deterministic tools.
  if (lower.split(" ").length <= 6) {
    const person = mentioned || resolvePersonPhrase(lower, snapshot);
    if (person) return resolvedPending(pending, { people: [person] });
    const account = resolveAccountPhrase(lower, snapshot);
    if (account) return resolvedPending(pending, { accounts: [account] });
  }

  return null;
}

function resolvedPending(pending, patch) {
  return {
    ...pending,
    ...patch,
    fromMemory: true,
    clarification: null,
    pendingResolved: true
  };
}

function directive(activePlan, patch, source) {
  const base = clonePlan(activePlan);
  return {
    operation: "transform_active",
    partial: {
      ...base,
      ...patch,
      fromMemory: true,
      conversationMeta: patch?.conversationMeta || { operation: "transform_active", source }
    },
    confidence: 1,
    source
  };
}


function isUniversalAnalysisTransform(lower) {
  if (!lower) return false;
  return /^(?:break|group|split|rank|sort)\b.*\b(?:account|sdr|coe|apm|owner|tl|team lead|atl|company|day|week|month|rating|qbo|meeting|signal|show)\b/.test(lower) ||
    /^(?:avg|average)?\s*(?:tl|sdr)?\s*ratings?\b.*(?:[<>]=?|\b(?:below|above|under|over|at least|at most)\b|\bgroup\s+by\b)/.test(lower) ||
    /^(?:now|then|okay|ok)\s+(?:break|group|split|rank|sort|by|per)\b/.test(lower) ||
    /^(?:by|per)\s+(?:account|sdr|coe|apm|owner|tl|team lead|atl|company|day|week|month)\b/.test(lower) ||
    /^(?:same|do the same)\b.*\b(?:by|per)\s+(?:account|sdr|coe|apm|owner|tl|atl|company|day|week|month)\b/.test(lower);
}

function hasExplicitContextReference(lower) {
  return /\b(?:those|these)\s+(?:\d{1,2}\s+)?(?:accounts?|clients?|sdrs?|people|reps?|ones?|records?|rows?)\b/.test(lower) ||
    /\b(?:the|those|these|top)\s+\d{1,2}\s+(?:you\s+mentioned|accounts?|clients?|sdrs?|people|persons?|reps?|records?|rows?|ones?)\b/.test(lower) ||
    /\b(?:the\s+)?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last)\s+(?:one|account|client|sdr|person|record|row|result|item)\b/.test(lower) ||
    /\b(?:this|that|same)\s+(?:account|client|sdr|person|result|number)\b/.test(lower) ||
    /\b(?:his|her|their)\s+(?:qbos?|meetings?|ratings?|accounts?|performance|calls?)\b/.test(lower) ||
    /\b(?:the\s+ones|account\s+above|same\s+person)\b/.test(lower);
}

export function isSelfContainedQuery(text) {
  const lower = normalize(text);
  if (!lower) return false;
  // An explicit meeting-status grouping with its own period is a fresh query,
  // even though `break ... down by` normally looks like a contextual transform.
  if (/^(?:break|group)\b.*\bmeetings?\b.*\b(?:by\s+status|status\s+breakdown)\b/.test(lower) && hasDateSignal(lower)) return true;
  return isStandaloneBusinessRequest(lower);
}

function clonePlan(plan) {
  if (!plan || typeof plan !== "object") return {};
  if (typeof structuredClone === "function") {
    try { return structuredClone(plan); } catch {}
  }
  return JSON.parse(JSON.stringify(plan));
}

function isStandaloneBusinessRequest(lower) {
  if (/^(?:what|how)\s+about\b|^and\b|^(?:now|okay|ok|then)\b|^same\s+(?:thing\s+)?for\b|^do\s+the\s+same\b|^(?:just|only)\b/.test(lower)) {
    return false;
  }

  // Pronoun-led subset counts are contextual even when they name a status.
  // A complete compound query such as "How many No Shows ... and how many of those ..."
  // still starts fresh because it does not begin with this contextual form.
  if (/^how\s+many\s+of\s+(?:those|these|them)\b/.test(lower)) {
    return false;
  }

  if (/^(?:show|give|list)\s+me\s+(?:those|them|the ones|that)\b|^which\s+ones\b/.test(lower)) {
    return false;
  }

  if (/^(?:how|what)\b.{0,28}\b(?:his|her|their|they|them|that account|same account|same person)\b/.test(lower)) {
    return false;
  }

  const domain = /\b(?:qbos?|qualified business opportunit(?:y|ies)|meetings?|no\s+shows?|cancelled|canceled|ratings?|call summaries?|calls?|buying signals?|slots?|availability|accounts?|sdrs?|rfqs?|ndas?|management brief|data quality)\b/.test(lower);
  if (!domain) return false;

  // A complete subject-led buying-signal request with its own period is a new
  // business query, not an answer to an older clarification (for example:
  // `Ojas buying signals this month` after a ratings clarification).
  if (/^[a-z0-9][a-z0-9 .&'_-]{1,80}\s+buying signals?\b/.test(lower) && hasDateSignal(lower)) return true;

  // Sentence-initial "Show" is a display verb when the user supplies a
  // complete meeting object + date/period. Treat that as a fresh request so
  // stale analytical state cannot turn it into a period transform/drilldown.
  if (/^show\s+(?:all\s+)?meetings?\b/.test(lower) && hasDateSignal(lower)) return true;

  // Explicit collection ranking/sorting is self-contained. Contextual forms
  // like "rank them" or "sort those" are intentionally excluded so they can
  // transform ACTIVE_PLAN instead.
  const explicitCollectionRanking = /^(?:rank|sort)\s+(?!(?:them|those|these|the\s+ones|that|same)\b)(?:all\s+|every\s+|each\s+|the\s+)?(?:accounts?|sdrs?|sales\s+reps?|reps?|coe\s+owners?|apm\s+owners?|team\s+leads?|tls?|atls?|companies?)\b/.test(lower);

  return explicitCollectionRanking || /^(?:chuck\s+)?(?:how\s+many|how\s+(?:is|are|was|were|did)|what\s+(?:is|are|was|were|meetings?|qbos?)|which\b|show\s+me\b|give\s+me\b|list\b|compare\b|tell\s+me\b|analy[sz]e\b)/.test(lower);
}

function isReset(lower) {
  return /^(?:start over|new question|clear context|forget that|reset context|reset conversation)$/.test(lower);
}


function explainLastDirective(activePlan, text) {
  return {
    operation: "explain_last",
    partial: {
      ...(activePlan || {}),
      fromMemory: true,
      intent: "explain_last",
      detail: "explain",
      originalIntent: activePlan?.originalIntent || activePlan?.intent || "",
      questionFunction: classifyQuestionFunction(text),
      conversationMeta: { operation: "explain_last", source: "last-result" }
    },
    confidence: 1,
    source: "last-result"
  };
}

function isBusinessMethodologyFollowUp(lower) {
  return /^(?:tell\s+me\s+)?(?:exactly\s+)?what\s+(?:filters?|date\s+basis|rules?|logic)\b/.test(lower) ||
    /^(?:which|what)\s+filters?\b/.test(lower) ||
    /\b(?:filters?\s+and\s+date\s+basis|date\s+basis\s+and\s+filters?)\b/.test(lower);
}

function isExplain(lower) {
  // Contextual explanation language points at LAST_RESULT. A complete business
  // question such as "Why did QBOs fall in August?" must remain a fresh
  // analytical request rather than explaining an unrelated previous answer.
  // Bare `Explain` is a response-depth command in 3.9.9.5. Methodology
  // remains explicit (`explain this answer`, `why this answer`, filters, etc.).
  const explicitMethod = /^(?:explain\s+(?:that|this|it|the result|the number|this answer)\b|how did you (?:get|calculate|reach|derive|work out)\b|how was (?:that|this|it) calculated\b|why do you think(?: that| so)?\b|what makes you think(?: that)?\b|show me (?:the )?evidence\b|give me (?:the )?evidence\b|evidence behind\b|(?:tell me )?(?:exactly )?what (?:filters?|date basis|rules?|logic)\b|which filters?\b|this data is wrong\b|that (?:data|number|answer) is wrong\b)/.test(lower);
  if (explicitMethod) return true;
  return /^(?:why|why is that|why was that|why did that happen|why so|how come)\??$/.test(lower);
}

function isRecordDrilldown(lower) {
  return /\b(?:which|what|show|give|list)\b.*\b(?:exact\s+)?records?|\brows?\b/.test(lower) &&
    /\b(?:that|this|the|those|number|result|answer|made up|behind|produced|supporting|records?)\b/.test(lower) ||
    /^(?:which ones|show me|show me those|show me them|show details|list them)$/.test(lower);
}

function isSubsetFollowUp(lower) {
  return /^(?:now|okay|ok|then)\s+(?:show|give|find|filter|only|just)\b/.test(lower) ||
    /^show me the ones\b/.test(lower) ||
    /^only (?:the )?ones\b/.test(lower) ||
    /\b(?:those|the ones)\b.*\b(?:positive|negative|signals?|suppliers?|requirement|pricing|quote|drawings?|specifications?|volume)\b/.test(lower);
}

function shouldBecomeMeetingSignalSearch(lower, activePlan) {
  if (activePlan?.intent === "meeting_signal_search") return true;
  if (activePlan?.intent !== "meeting_search") return false;
  return /\b(?:signal|promising|commercial|pricing|price|quote|quotation|drawing|specification|volume|quantity|requirement|supplier)\b/.test(lower);
}

function extractEntityPivot(lower) {
  const patterns = [
    /^(?:what|how)\s+about\s+(.+)$/,
    /^same\s+(?:thing\s+)?for\s+(.+)$/,
    /^do\s+the\s+same\s+for\s+(.+)$/,
    /^and\s+(?:what|how)\s+about\s+(.+)$/
  ];
  for (const pattern of patterns) {
    const match = lower.match(pattern);
    if (match) return match[1].trim();
  }
  return "";
}

function isLikelyPeriodTransform(lower) {
  return /^(?:last|previous|this|next)\s+(?:day|week|month|year)[?.!]*$/.test(lower) ||
    /^(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+20\d{2})?[?.!]*$/.test(lower) ||
    /^(?:today|tomorrow|yesterday)[?.!]*$/.test(lower) ||
    /^and\b/.test(lower) ||
    /^(?:what|how) about (?:last|previous|this|next)\b/.test(lower) ||
    /\b(?:they|them|their|he|him|his|she|her|that account|same account|same person)\b/.test(lower) ||
    /^(?:in|for|during)\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\b/.test(lower);
}

function inferRatingType(lower) {
  if (/\bboth\b|\bsdr\s*(?:and|&)\s*tl\b|\btl\s*(?:and|&)\s*sdr\b/.test(lower)) return "both";
  if (/\btl\b|\bteam lead\b/.test(lower)) return "tl";
  if (/\bsdr\b/.test(lower)) return "sdr";
  return "";
}

function hasDateSignal(text) {
  return /\b(?:today|tomorrow|yesterday|week|month|mtd|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|last|previous|next)\b|\b20\d{2}\b|\b\d{1,2}(?:st|nd|rd|th)?\b/.test(String(text || ""));
}

function findMentionedPerson(rawText, snapshot) {
  const aliases = snapshot?.personAliases || {};
  for (const match of String(rawText || "").matchAll(/<@([A-Z0-9]+)(?:\|[^>]+)?>/gi)) {
    const member = normalize(match[1]);
    if (aliases[member]) return aliases[member];
    const direct = (snapshot?.people || []).find(item => normalize(item?.memberId) === member);
    if (direct?.sdrName) return direct.sdrName;
  }
  return "";
}

function compactPlanForModel(plan) {
  if (!plan || typeof plan !== "object") return null;
  return {
    intent: plan.intent || "",
    accounts: plan.accounts || [],
    people: plan.people || [],
    period: plan.period || null,
    comparisonPeriod: plan.comparisonPeriod || null,
    dateBasis: plan.dateBasis || "",
    statuses: plan.statuses || [],
    qboTypes: plan.qboTypes || [],
    ratingType: plan.ratingType || "",
    callSignalKeys: plan.callSignalKeys || [],
    analysis: plan.analysis || null,
    actorScope: plan.actorScope || null,
    questionFunction: plan.questionFunction || "",
    pendingField: plan.pendingField || ""
  };
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9@&\s.-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
