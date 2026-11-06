import { runAuditedAI } from "./usageAudit.js";
// ======================================================
// CHUCK 3.9.11 HALF 1 - LIVE-STABILIZED BUSINESS PLANNER
// ======================================================
// Deterministic parsing owns dates, times, identities, and calculations.
// Workers AI is used only to classify unfamiliar natural-language goals.
//
// Phase 1 language contract:
// - QBO = Qualified Business Opportunity.
// - QBO achievement defaults to Booked Date and includes Meeting + NDA + RFQ.
// - Meeting schedule/alignment defaults to Actual Date.
// - Explicit "meetings booked" uses Booked Date.
// - Promising-call analysis defaults to meeting Actual Date.
// - Ambiguous "QBOs happening/happened" asks instead of guessing.
// ======================================================

import {
  getQfrConfig
} from "../config.js";

import {
  sanitizeTransportMetadata
} from "../core/context.js";

import {
  enforceRequestSafety
} from "../core/contracts.js";

import {
  compileStatusIntent
} from "../core/statusIntentCompiler.js";

import {
  interpretConversationTurn,
  classifySemanticTurnWithAI,
  sideQuestionDirective
} from "../conversation/engine.js";

import {
  isNaturalSideEffectLike,
  resolveNaturalBusinessLanguage
} from "../conversation/naturalBusinessLanguage.js";

import {
  BUSINESS_INTENTS
} from "../conversation/contract.js";

import {
  classifyQuestionFunction,
  hasDateSignal as understandingHasDateSignal
} from "../conversation/understanding.js";

import {
  detectSubjectiveRankingClarification
} from "../conversation/dialogue.js";

import {
  resolveEntities,
  resolveAccountPhrase,
  resolvePersonPhrase
} from "../brains/analysis/entities.js";

import {
  actorScopeForQuestion,
  extractPortfolioOwnerValue,
  findRoleNamesInText,
  hasSelfReference,
  resolveActorContext
} from "../identity/actorContext.js";

import {
  isUnknownSdrRequest,
  UNKNOWN_SDR
} from "../identity/ownership.js";

import {
  isGenericGroupedRatingLanguage,
  looksLikeUniversalAnalysis,
  parseUniversalAnalysisSpec
} from "../brains/analysis/universalQuery.js";

import {
  parseTemporalSpec
} from "../brains/analysis/temporal.js";

import {
  parseCallSignalFilters,
  parseComparisonPeriods,
  parseDateBasis,
  parseDateList,
  parseDetailMode,
  parseMixedTimeWindow,
  parsePeriod,
  parseQboTypes,
  parseStatuses,
  previousComparablePeriod
} from "../brains/analysis/query.js";

const ALLOWED_INTENTS = BUSINESS_INTENTS;

const QBO_LANGUAGE = /\b(?:qbos?|qualified\s+business\s+opportunit(?:y|ies)|business\s+opportunit(?:y|ies))\b/i;
const COMPARISON_LANGUAGE = /\b(?:compare|comparison|versus|vs\.?|compared\s+(?:with|to)|what\s+changed|change\s+from|pace|trend|improv(?:e|ed|ing|ement)|declin(?:e|ed|ing)|increas(?:e|ed|ing)|decreas(?:e|ed|ing)|fall|falling|fell|fallen|dropped|grew|growth|higher|lower|better|worse)\b/i;

function looksLikeSlotTimeWindowSyntax(text) {
  const value = String(text || "");
  const zone = "(?:ET|EST|EDT|CT|CST|CDT|MT|MST|MDT|PT|PST|PDT|IST)";
  const clock = "(?:\\d{1,2}(?::\\d{2})?\\s*(?:AM|PM))";
  const lowerBound = new RegExp(`\\b(?:after|from)\\s+${clock}\\s*${zone}\\b`, "i");
  const upperBound = new RegExp(`\\b(?:before|until|to)\\s+${clock}\\s*${zone}\\b`, "i");
  return lowerBound.test(value) && upperBound.test(value);
}

export function looksLikeBusinessQuestion(text, memory = null) {
  const normalized = normalize(text);

  if (!normalized) return false;
  if (isNaturalSideEffectLike(normalized)) return false;

  const natural = resolveNaturalBusinessLanguage(normalized);
  if (natural.eligible || natural.ambiguity === "business_object") return true;

  if (
    memory?.lastPlan &&
    /^(?:why\b|explain\b|show\s+me\b|show\s+details\b|what\s+about\b|how\s+about\b|and\b|no\b|actually\b|sorry\b|anyway\b|back\s+to\b|this\s+data\s+is\s+wrong|that\s+number\s+is\s+wrong|which\s+records?\b|what\s+makes\s+you\s+think)/i.test(normalized)
  ) {
    return true;
  }

  return /\b(qfr|qbos?|qualified business opportunit(?:y|ies)|meetings?|slots?|availability|available|account|sdr|atl|tl|team lead|apm|coe|rfqs?|ndas?|call summary|call summaries|calls?|buying signals?|commercial signals?|call signals?|signals?|prospect|approved|approval|ratings?|scores?|show|no show|cancelled|declined|rescheduled|accepted|target|forecast|funnel|performance|pace|mtd|month to date|insight|insights|analysis|analyse|analyze|trend|trends|pattern|patterns|unusual|concerning|risk|promising|quiet|active|numbers?|figures?|stats?|what happened|what changed|what should i know|anything i should know|anything important|anything interesting|anything unusual|anything worrying|who needs help|who seems to need help|why are we|why did|story of|going on with|happening with|what do you see|whats up with|what is up with|feels off|management attention|documents?|files?|owners?|ownership|reporting line)\b/i.test(normalized) ||
    /\b(?:summari[sz]e|overview)\b.*\b(?:today|yesterday|tomorrow|this\s+(?:week|month)|last\s+(?:week|month)|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+20\d{2})?)\b/i.test(normalized) ||
    /\b(?:today|yesterday|tomorrow|this\s+(?:week|month)|last\s+(?:week|month)|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+20\d{2})?)\b.*\boverview\b/i.test(normalized) ||
    /\bhow\s+(?:is|are)\s+.+\s+doing\b/i.test(normalized) ||
    /\bwho\s+(?:owns?|handles?|manages?)\b/i.test(normalized) ||
    /\bwho\s+is\s+(?:the\s+)?(?:coe|apm|tl|team lead|atl)\s+(?:for|of)\b/i.test(normalized) ||
    /\bwho\s+.+\b(?:well|best|most|least|behind|falling|improving|help)\b/i.test(normalized) ||
    /\bhow\s+am\s+i\s+doing\b|\bwhere\s+(?:am\s+i|is\s+my\s+team|are\s+my\s+accounts?)\s+(?:struggling|weak|behind|doing\s+well)\b|\bwhere\s+do\s+i\s+rank\b|\b(?:my|our)\s+(?:dashboard|scorecard|performance|team)\b|\bhow(?:s|\s+is)\s+my\s+(?:team|portfolio|accounts?)\s+doing\b/i.test(normalized) ||
    /^(?:who|when|where|why)\b.*\b(?:account|sdr|qbos?|meetings?|rfqs?|ndas?|ratings?|owner|owned|show|no show)\b/i.test(normalized) ||
    /^[a-z0-9& .'-]{2,50}\s+(?:(?:this|last|previous)\s+(?:month|week)|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+20\d{2})?)$/i.test(normalized) ||
    looksLikeSlotTimeWindowSyntax(normalized);
}

export async function planBusinessQuestion(context, snapshot, memory = null) {
  const config = getQfrConfig(context.env);
  const text = context.text;
  // Entity resolution must consume the active canonical human instruction.
  // It still preserves real Slack mentions inside that instruction. Legacy
  // test contexts fall back to boundary sanitation of rawText.
  const hasCanonicalIngress = context.canonicalHumanText !== undefined || context.activeInstruction !== undefined || context.canonicalInput !== undefined;
  const entityText = hasCanonicalIngress
    ? (context.text || context.activeInstruction || context.canonicalInput || context.sanitizedRawText || "")
    : (sanitizeTransportMetadata(context.rawText || context.text || "") || context.text || "");

  const actorContext = resolveActorContext(snapshot, context.actorId || context.userId);

  const conversation = interpretConversationTurn({
    text,
    rawText: entityText,
    snapshot,
    memory
  });

  if (conversation?.partial) {
    return finalizeAndGuard(context, conversation.partial, text, entityText, snapshot, config, memory, actorContext);
  }

  // Side questions intentionally start a temporary business plan while the
  // previous ACTIVE_PLAN is retained on TOPIC_STACK for an explicit return.
  const sideQuestion = sideQuestionDirective(entityText, memory);
  const planningText = sideQuestion?.queryText || text;
  const planningEntityText = sideQuestion?.queryText || entityText;

  // 3.9.94ph1: Natural-language normalization is intentionally limited to
  // complete, read-only new questions. Conversation edits remain Part 2.
  const natural = sideQuestion
    ? { eligible: false, normalizedText: planningText, ambiguity: "", category: "", confidence: 0 }
    : resolveNaturalBusinessLanguage(planningText);

  if (!natural.eligible && natural.ambiguity === "business_object") {
    return finalizeAndGuard(context, {
      intent: "unknown",
      confidence: 0,
      originalQuestion: text,
      clarification: {
        field: "businessObject",
        message: "What should I look at — QBOs, meetings, ratings, accounts, or something else?"
      },
      conversationMeta: { operation: "new_query", source: "natural-language-clarification" }
    }, planningText, planningEntityText, snapshot, config, memory, actorContext);
  }

  const semanticPlanningText = natural.eligible ? natural.normalizedText : planningText;
  const semanticEntityText = natural.eligible ? natural.normalizedText : planningEntityText;
  const deterministic = deterministicIntent(semanticPlanningText, semanticEntityText, snapshot, actorContext);

  if (natural.eligible) {
    deterministic.originalQuestion = text;
    deterministic.semanticText = semanticPlanningText;
    deterministic.semanticEntityText = semanticEntityText;
    deterministic.conversationMeta = {
      operation: "new_query",
      source: "natural-language-normalizer",
      natural_category: natural.category,
      natural_confidence: natural.confidence
    };
  } else if (sideQuestion) {
    deterministic.conversationMeta = {
      operation: "side_query",
      source: sideQuestion.source,
      pushTopic: true
    };
    deterministic.questionFunction = classifyQuestionFunction(planningText);
  }

  if (deterministic.intent !== "unknown") {
    return finalizeAndGuard(context, deterministic, planningText, planningEntityText, snapshot, config, memory, actorContext);
  }

  if (config.aiEnabled && context.env.AI) {
    const semantic = await classifySemanticTurnWithAI({
      text: semanticPlanningText,
      rawText: semanticEntityText,
      snapshot,
      memory,
      env: context.env,
      model: config.aiModel
    }).catch(error => {
      console.warn("Chuck 3.3 semantic Conversation Engine failed:", error);
      return null;
    });

    if (semantic?.partial) {
      if (natural.eligible) {
        semantic.partial.originalQuestion = text;
        semantic.partial.semanticText = semanticPlanningText;
        semantic.partial.semanticEntityText = semanticEntityText;
        semantic.partial.conversationMeta = {
          operation: "new_query",
          source: "natural-language-normalizer",
          natural_category: natural.category,
          natural_confidence: natural.confidence,
          semantic_source: semantic.source || "workers-ai-semantic"
        };
      } else if (sideQuestion) {
        semantic.partial.conversationMeta = {
          operation: "side_query",
          source: sideQuestion.source,
          pushTopic: true
        };
      }
      return finalizeAndGuard(context, semantic.partial, planningText, planningEntityText, snapshot, config, memory, actorContext);
    }
  }

  if (!config.aiEnabled || !context.env.AI) {
    return finalizeAndGuard(context, deterministic, planningText, planningEntityText, snapshot, config, memory, actorContext);
  }

  const aiIntent = await classifyIntentWithAI(semanticPlanningText, snapshot, context.env, config)
    .catch(error => {
      console.warn("Chuck 3.3 fallback AI planner failed; using deterministic fallback:", error);
      return { intent: "unknown", confidence: 0 };
    });

  if (natural.eligible) {
    aiIntent.originalQuestion = text;
    aiIntent.semanticText = semanticPlanningText;
    aiIntent.semanticEntityText = semanticEntityText;
    aiIntent.conversationMeta = {
      operation: "new_query",
      source: "natural-language-normalizer",
      natural_category: natural.category,
      natural_confidence: natural.confidence,
      semantic_source: "fallback-ai"
    };
  } else if (sideQuestion) {
    aiIntent.conversationMeta = {
      operation: "side_query",
      source: sideQuestion.source,
      pushTopic: true
    };
  }
  return finalizeAndGuard(context, aiIntent, planningText, planningEntityText, snapshot, config, memory, actorContext);
}

function deterministicIntent(text, entityText, snapshot, actorContext) {
  const normalized = normalize(text);
  const rawEntityText = entityText || text;
  const entityResolutionText = isSignalLanguage(normalized)
    ? normalizePossessiveEntitySurface(rawEntityText)
    : rawEntityText;
  const entities = resolveEntities(entityResolutionText, snapshot);

  // 3.9.94ph1: broad natural person questions can place the person's name
  // inside conversational framing (for example, `How is Ojas doing this month?`).
  // Resolve only the extracted subject phrase; execution still uses the same
  // deterministic person/entity authority from the snapshot.
  if (!entities.people.length && !entities.accounts.length) {
    const broadPerson = String(entityResolutionText || '').match(/\bhow\s+(?:is|was)\s+(.+?)\s+doing\b/i);
    if (broadPerson?.[1]) {
      const person = resolvePersonPhrase(broadPerson[1].trim(), snapshot);
      if (person) entities.people.push(person);
    }
  }

  if (isSignalLanguage(normalized) && !entities.people.length) {
    for (const rawCandidate of possessiveEntityCandidates(rawEntityText)) {
      const person = resolvePersonPhrase(rawCandidate, snapshot);
      if (person && !entities.people.includes(person)) entities.people.push(person);
    }
  }
  const comparisonRequested = COMPARISON_LANGUAGE.test(normalized);
  const ratingType = parseRatingType(normalized);
  const ownerPortfolioMention = Boolean(extractPortfolioOwnerValue(entityText || text));
  const organizationMention = /\b(?:COE|APM|ATL|TL|team lead)(?:\s+owner)?\s*(?:is|=|:)\s*/i.test(entityText || text) || ownerPortfolioMention;
  const questionFunction = classifyQuestionFunction(text);

  // Missing/unmapped SDR is a deterministic business sentinel, not a person
  // name to resolve. Keep the scope explicit so blank SDR rows cannot broaden
  // into an organization-wide QBO query.
  if (isUnknownSdrRequest(normalized) && /\b(?:qbos?|ndas?|rfqs?)\b/i.test(normalized)) {
    return { intent: "qbo_summary", confidence: 1, questionFunction, people: [UNKNOWN_SDR], replacePeople: true };
  }

  // Deterministic organization/ownership lookup. Mapping owns this truth.
  if (/\bwho\s+(?:owns?|handles?|manages?)\b|\bwho\s+is\s+(?:the\s+)?(?:coe|apm)?\s*owner\b|\bwho\s+is\s+(?:the\s+)?(?:coe|apm)\s+(?:for|of)\b|\b(?:coe|apm)\s+owner\s+(?:for|of)\b|\bwho\s+is\s+(?:his|her|their)\s+(?:tl|team lead|atl)\b|\bwho\s+is\s+.+?s\s+(?:tl|team lead|atl)\b|\bwho\s+is\s+(?:the\s+)?(?:tl|team lead|atl)\s+(?:for|of)\b|\b(?:reports?|reporting)\s+to\s+who\b/i.test(normalized)) {
    return { intent: "organization_lookup", confidence: 1, questionFunction };
  }

  // Compact RFQ-history shorthand such as `find Equimin RFQ` means the most
  // recent matching RFQ in QFR history. It is not a Drive/document request.
  if (/^find\s+.+?\s+rfqs?$/i.test(normalized)) {
    return { intent: "temporal_lookup", confidence: 1, questionFunction: "time", temporal: parseTemporalSpec(text) };
  }

  // Deterministic WHEN lookup. It handles first/last/next QBO/RFQ/NDA and
  // meeting/outcome dates while preserving the frozen date-basis rules.
  if (questionFunction === "time" && /\b(?:qbos?|rfqs?|ndas?|meetings?|show|no\s*show|cancelled|calendar)\b/i.test(normalized)) {
    return { intent: "temporal_lookup", confidence: 1, questionFunction, temporal: parseTemporalSpec(text) };
  }

  // "Where are the QBOs/No Shows coming from?" means distribution by account
  // unless the user explicitly names another grouping dimension.
  if (questionFunction === "distribution" && /\b(?:qbos?|meetings?|no\s*shows?|shows?|ratings?|signals?)\b/i.test(normalized)) {
    return { intent: "universal_analysis", confidence: 1, questionFunction };
  }

  // Show rate is a complete metric request even without an explicit grouping.
  // Keep it on the typed Universal Analysis path so semantic-contract validation
  // sees an executable show_rate metric instead of falling through to period_brief.
  if (/\bshow\s+rate\b/i.test(normalized)) {
    return { intent: "universal_analysis", confidence: 1, questionFunction };
  }

  // Explicit meeting-status language is deterministic even when the user asks
  // only for a count (for example "How many No Shows were there?") and does
  // not repeat the word "meetings". Temporal/distribution questions above keep
  // their dedicated routes.
  const compiledMeetingStatus = compileStatusIntent(normalized);
  if (compiledMeetingStatus.filters.length) {
    return {
      intent: "meeting_search",
      confidence: 1,
      questionFunction,
      statusAggregation: compiledMeetingStatus.aggregation || null
    };
  }

  // Explicit "my QBOs vs <named SDR>" is a same-period person comparison,
  // not a period-vs-period QBO comparison. Resolve it as Universal Analysis by
  // SDR so both people remain visible with Meeting/NDA/RFQ breakdown.
  if (comparisonRequested && QBO_LANGUAGE.test(normalized) && hasSelfReference(normalized) && entities.people.length > 0 && actorContext?.sdrName) {
    return {
      intent: "universal_analysis",
      confidence: 1,
      disableComparison: true,
      analysisLocked: true,
      analysis: {
        groupBy: "sdr",
        metrics: ["qbo_total", "meeting_qbo", "nda", "rfq"],
        sortMetric: "qbo_total",
        sortDirection: "desc",
        limit: 50,
        includeZero: true,
        compare: false,
        ownerFilters: { coe: [], apm: [], tl: [], atl: [] }
      }
    };
  }

  // Availability is a dedicated operational intent and must outrank the
  // generic Universal Analysis grammar. Words such as "all" + "slots" can
  // otherwise look like a grouped-analysis request. Metric questions such as
  // "show rate by slot" remain Universal Analysis.
  const slotMetricQuestion = /\b(?:show\s+rate|ratings?|qbos?|meetings?)\s+by\s+slots?\b/i.test(normalized);
  const explicitSlotAvailability = !slotMetricQuestion && (
    /\b(?:slot|slots|availability|available\s+(?:slots?|time)|free\s+time|open\s+time)\b/i.test(normalized) ||
    looksLikeSlotTimeWindowSyntax(normalized)
  );
  if (explicitSlotAvailability) {
    return { intent: "slot_search", confidence: 1 };
  }

  // A request for the total/complete set of QBOs is still a QBO summary when
  // it does not name a grouping/ranking/threshold dimension. Words such as
  // `all` describe coverage, not automatically Universal Analysis.
  if (QBO_LANGUAGE.test(normalized) && !comparisonRequested && !ownerPortfolioMention && isPlainQboSummaryRequest(normalized)) {
    return { intent: "qbo_summary", confidence: 1 };
  }

  // Direct rating requests are a dedicated deterministic Phase-1 contract.
  // `SDR Ratings for August` / `TL Ratings for August` are valid global
  // requests and do not need a named person. Grouped, ranked, threshold, or
  // owner-dimensional rating questions still belong to Universal Analysis.
  if (ratingType && isDirectRatingRequest(normalized) && !isGenericGroupedRatingLanguage(normalized)) {
    return { intent: "rating_insight", confidence: 1, ratingType };
  }

  // Universal analysis owns grouped/ranked/threshold/owner/portfolio questions.
  if (looksLikeUniversalAnalysis(normalized) || organizationMention) {
    return { intent: "universal_analysis", confidence: 1 };
  }

  if (ratingType) {
    return { intent: "rating_insight", confidence: 1, ratingType };
  }

  // Help-advertised shorthand: a fully specified mixed-zone time window is
  // an availability/slot request even when the user omits the word "slots".
  if (looksLikeSlotTimeWindowSyntax(normalized)) {
    return { intent: "slot_search", confidence: 1 };
  }

  // Signal vocabulary is a complete Phase-1 business request and must beat a
  // generic `what do you want to know about <person>?` clarification. Entity
  // scope is resolved independently and retained in finalizePlan().
  if (
    /\bmeetings?\b/i.test(normalized) &&
    /\b(?:buying\s+signals?|commercial(?:ly)?\s+interesting|promising|worth\s+chasing|pricing|prices?|quotes?|quotation|drawings?|specifications?|technical\s+requirements?|volume|quantity|quantities|current\s+requirements?|supplier\s+signals?)\b/i.test(normalized)
  ) {
    return { intent: "meeting_signal_search", confidence: 1, people: entities.people, accounts: entities.accounts };
  }

  if (/\b(call\s+summary|call\s+summaries|promising\s+calls?|calls?\s+(?:look|seem)\s+promising|which\s+calls?|commercial\s+signals?|buying\s+signals?|call\s+signals?|interesting\s+calls?|calls?\s+mention|calls?\s+with)\b/i.test(normalized)) {
    return { intent: "call_insight", confidence: 1, people: entities.people, accounts: entities.accounts };
  }

  // Broad account-language is an orchestration request, not a vague social
  // prompt. Keep this after the dedicated signal/rating/slot routes so those
  // healthy engines retain precedence.
  if (entities.accounts.length > 0 && isBroadIntelligencePhrase(normalized, entities)) {
    return { intent: "account_insight", confidence: 0.99, questionFunction };
  }

  const vagueClarification = detectVagueBusinessScope(normalized, entities);

  if (vagueClarification) {
    return {
      intent: entities.accounts.length
        ? "account_insight"
        : entities.people.length
          ? "sdr_insight"
          : "period_brief",
      confidence: 0.98,
      clarification: vagueClarification
    };
  }

  if (/\b(qfr\s+(?:audit|quality)|data\s+quality|duplicate|overbook|wrong\s+data|reconcile|integrity)\b/i.test(normalized)) {
    return { intent: "data_quality", confidence: 1 };
  }

  if (/\b(slot|slots|availability|available\s+time|free\s+time|open\s+time)\b/i.test(normalized)) {
    return { intent: "slot_search", confidence: 1 };
  }

  // Explicit QBO comparison language wins even when an account/SDR entity is
  // present. The entity becomes a filter on the QBO comparison.
  if (comparisonRequested && QBO_LANGUAGE.test(normalized)) {
    return { intent: "qbo_compare", confidence: 1 };
  }

  // An entity + generic comparison is an entity intelligence comparison.
  if (comparisonRequested && entities.accounts.length > 0) {
    return { intent: "account_insight", confidence: 0.98 };
  }

  if (comparisonRequested && entities.people.length > 0) {
    return { intent: "sdr_insight", confidence: 0.98 };
  }

  if (
    comparisonRequested &&
    /\bperformance|target|month|week|pace|trend\b/i.test(normalized)
  ) {
    return { intent: "qbo_compare", confidence: 0.95 };
  }

  if (/\b(?:management|executive)\s+(?:brief|summary|report)|\bwho\s+(?:seems?\s+to\s+)?needs?\s+help\b|\bwho\s+is\s+doing\s+(?:well|badly)\b|\bwhich\s+account\b.*\bmanagement\s+attention\b|\btarget\s+risk\b|\bfunnel\b|\bforecast\b|\bqbo\s+pace\b/i.test(normalized)) {
    return { intent: "management_brief", confidence: 0.95 };
  }

  if (/\bwhat\s+happened\b|\banything\s+(?:important|interesting|worrying|concerning)\b|\b(?:give|tell)\s+me\s+(?:the\s+)?story\b|\bdaily\s+brief\b|\bperiod\s+brief\b/i.test(normalized)) {
    return { intent: "period_brief", confidence: 0.95 };
  }

  // Explicit account ranking by QBOs is a grouped analysis, not an overall
  // QBO summary. This protects "which account has the most QBOs" from losing
  // the requested Account dimension.
  if (QBO_LANGUAGE.test(normalized) && /\b(?:which|what|top|best|better|highest|most)\b.*\baccount(?:s)?\b|\baccount(?:s)?\b.*\b(?:most|top|best|better|highest|rank)\b/i.test(normalized)) {
    return {
      intent: "universal_analysis",
      confidence: 1,
      analysisLocked: true,
      analysis: {
        groupBy: "account",
        metrics: ["qbo_total", "meeting_qbo", "nda", "rfq"],
        sortMetric: "qbo_total",
        sortDirection: "desc",
        limit: /\b(?:all|every|each|complete\s+list|full\s+list|entire\s+list|rank(?:ing)?)\b/i.test(normalized) ? 50 : 1,
        includeZero: false,
        compare: false,
        ownerFilters: { coe: [], apm: [], tl: [], atl: [] }
      }
    };
  }

  if (QBO_LANGUAGE.test(normalized) || /\bnda(?:s)?\b|\brfq(?:s)?\b/i.test(normalized)) {
    return { intent: "qbo_summary", confidence: 0.98 };
  }

  if (/\bmeeting|meetings|aligned|schedule|scheduled|calendar\b/i.test(normalized)) {
    return { intent: "meeting_search", confidence: 0.95 };
  }

  if (entities.accounts.length > 0 && /\b(what|tell|how|going|happening|performance|activity|story|about|analyse|analyze|insight)\b/i.test(normalized)) {
    return { intent: "account_insight", confidence: 0.9 };
  }

  if (entities.people.length > 0 && /\b(what|tell|how|doing|performance|activity|story|about|analyse|analyze|insight)\b/i.test(normalized)) {
    return { intent: "sdr_insight", confidence: 0.9 };
  }

  return { intent: "unknown", confidence: 0 };
}

function finalizeAndGuard(context, partial, text, entityText, snapshot, config, memory, actorContext) {
  const plan = finalizePlan(partial, text, entityText, snapshot, config, memory, actorContext);
  return enforceRequestSafety(context, plan, snapshot);
}

function finalizePlan(partial, text, entityText, snapshot, config, memory, actorContext) {
  const fromMemory = partial?.fromMemory === true;
  const originalQuestion = String(partial?.originalQuestion || text || "");
  const semanticText = String(partial?.semanticText || text || "");
  const semanticEntityText = String(partial?.semanticEntityText || entityText || semanticText);
  const followUpDateText = partial?.followUpDateText || "";
  const planningText = followUpDateText || semanticText;

  let intent = ALLOWED_INTENTS.includes(partial?.intent) ? partial.intent : "unknown";

  // Resolve a complete new question only from its own text. Previous
  // entities are carried forward exclusively by the Conversation Engine.
  // The raw entity text is used so tagged Slack member IDs can map to SDRs.
  const entities = resolveEntities(
    partial?.followUpEntityText || semanticEntityText || semanticText,
    snapshot
  );

  if (intent === "unknown" && partial?.clarification?.field !== "businessObject") {
    if (entities.accounts.length) intent = "account_insight";
    else if (entities.people.length) intent = "sdr_insight";
    else intent = "period_brief";
  }

  const fallbackPeriod = ["meeting_search", "meeting_signal_search", "slot_search"].includes(intent)
    ? "today"
    : "this-month";

  const reuseTimeWindow =
    fromMemory &&
    partial?.timeWindow &&
    !hasTimeSignal(semanticText);

  const timeWindow = reuseTimeWindow
    ? partial.timeWindow
    : parseMixedTimeWindow(semanticText, {
        defaultTimeZone: config.timezone,
        defaultStartMinutes: ["meeting_search", "meeting_signal_search"].includes(intent) ? 0 : config.businessStartMinutes,
        defaultEndMinutes: ["meeting_search", "meeting_signal_search"].includes(intent) ? 24 * 60 : config.businessEndMinutes
      });

  // An explicit requested timezone defines "today", "tomorrow", and date
  // windows as well as output formatting. With no explicit zone, CT remains
  // the company default.
  const displayTimeZone = timeWindow.displayTimeZone || config.timezone;

  const reusePeriod =
    fromMemory &&
    partial?.period?.startDate &&
    !hasDateSignal(planningText);

  const supportsComparison = [
    "qbo_compare",
    "account_insight",
    "sdr_insight",
    "period_brief",
    "management_brief",
    "rating_insight",
    "universal_analysis"
  ].includes(intent);

  const explicitComparison =
    supportsComparison && !partial?.disableComparison && !reusePeriod && hasComparisonSignal(planningText)
      ? parseComparisonPeriods(planningText, displayTimeZone, Date.now())
      : null;

  const comparisonDimension = intent === "qbo_compare"
    ? (partial?.comparisonDimension || inferQboComparisonDimension(planningText, explicitComparison, entities))
    : "";

  const period = intent === "temporal_lookup" && !hasExplicitTemporalPeriodSignal(planningText)
    ? { kind: "all-history", label: "all available history", startDate: "1900-01-01", endDate: "9999-12-31" }
    : reusePeriod
      ? partial.period
      : partial?.period?.startDate && !followUpDateText && !fromMemory
        ? partial.period
        : explicitComparison?.period || parsePeriod(planningText, displayTimeZone, Date.now(), fallbackPeriod);

  const parsedDates = parseDateList(planningText, {
    timeZone: displayTimeZone,
    defaultToday: false
  });

  const dates = parsedDates.length
    ? parsedDates
    : fromMemory && Array.isArray(partial?.dates) && partial.dates.length && !hasDateSignal(planningText)
      ? partial.dates
      : ["meeting_search", "meeting_signal_search", "slot_search"].includes(intent) && period.kind === "day"
        ? [period.startDate]
        : period.kind === "date-list"
          ? period.dates || []
          : [];

  const parsedStatuses = parseStatuses(semanticText);
  const compiledStatusIntent = compileStatusIntent(semanticText);
  const parsedRawVerdictFamilies = compiledStatusIntent.filters
    .filter(item => item.field === "raw_verdict_family")
    .map(item => String(item.value || ""))
    .filter(Boolean);
  const canonicalParsedStatuses = [...new Set(parsedStatuses.map(status => status === "Cancelled" ? "No Show" : status))];
  const parsedTypes = parseQboTypes(semanticText);
  const dateBasis =
    fromMemory && partial?.dateBasis && !hasDateBasisSignal(semanticText)
      ? partial.dateBasis
      : partial?.dateBasis && !fromMemory
        ? partial.dateBasis
        : parseDateBasis(semanticText, intent);

  const comparisonPeriod = partial?.disableComparison || comparisonDimension === "entity"
    ? null
    : reusePeriod
      ? partial?.comparisonPeriod || null
      : partial?.comparisonPeriod && !fromMemory
        ? partial.comparisonPeriod
        : explicitComparison?.comparisonPeriod ||
          (intent === "qbo_compare" ? previousComparablePeriod(period, displayTimeZone, Date.now()) : null);

  const explicitSignalLanguage = /\b(?:call\s+summar(?:y|ies)|call\s+signals?|buying\s+signals?|commercial\s+signals?|signal(?:s)?|mentions?|pricing|quotation|quote|drawings?|specifications?|technical\s+interest|volume|quantity|supplier)\b/i.test(semanticText);
  const signalIntent = ["call_insight", "meeting_signal_search"].includes(intent);
  const retainCallSignals = signalIntent || explicitSignalLanguage;
  const parsedCallSignals = retainCallSignals ? parseCallSignalFilters(semanticText) : [];
  const clarification = detectClarification(semanticText, intent);
  const ratingType = partial?.ratingType || parseRatingType(semanticText);
  const annotateRescheduleHistory =
    partial?.annotateRescheduleHistory === true || asksToAnnotateRescheduleHistory(semanticText);
  const requirePositiveAndNegative =
    partial?.requirePositiveAndNegative === true || asksForPositiveAndNegativeSignals(semanticText);

  const effectiveStatuses = annotateRescheduleHistory
    ? canonicalParsedStatuses.filter(status => status !== "Rescheduled")
    : canonicalParsedStatuses;

  const correctionTurn = fromMemory && partial?.conversationMeta?.operation === "correction";
  const inferredActorScope = correctionTurn
    ? (partial?.actorScope || { kind: "none", accounts: [], people: [], label: "", clarification: null })
    : actorScopeForQuestion(semanticText, actorContext);
  const actorScope = correctionTurn
    ? inferredActorScope
    : fromMemory && partial?.actorScope?.kind && (
        partial?.pendingResolved === true || inferredActorScope?.kind === "none"
      )
      ? partial.actorScope
      : inferredActorScope;
  const analysisText = partial?.followUpAnalysisText || semanticText;
  const parsedAnalysis = intent === "universal_analysis"
    ? (partial?.analysisLocked === true
        ? { ...(partial?.analysis || {}) }
        : parseUniversalAnalysisSpec(
            analysisText,
            snapshot,
            actorContext,
            partial?.analysis || null
          ))
    : null;
  const analysis = intent === "universal_analysis"
    ? {
        ...parsedAnalysis,
        ...(partial?.disableComparison ? { compare: false } : {}),
        originalQuestion: originalQuestion
      }
    : partial?.analysis || null;

  const plan = {
    intent,
    confidence: Number(partial?.confidence || 0),
    question: originalQuestion,
    questionFunction: partial?.questionFunction || classifyQuestionFunction(semanticText),
    conversationMeta: partial?.conversationMeta || { operation: fromMemory ? "transform_active" : "new_query", source: "planner" },
    detail: partial?.detail || parseDetailMode(semanticText),
    dateBasis,
    period,
    comparisonPeriod,
    comparisonDimension,
    left: partial?.left || null,
    right: partial?.right || null,
    dates,
    accounts: partial?.replaceAccounts === true
      ? partial?.accounts || []
      : partial?.accounts?.length ? partial.accounts : entities.accounts,
    people: partial?.replacePeople === true
      ? partial?.people || []
      : partial?.people?.length ? partial.people : entities.people,
    statuses: partial?.replaceStatuses === true
      ? partial?.statuses || []
      : effectiveStatuses.length
        ? effectiveStatuses
        : fromMemory
          ? partial?.statuses || []
          : [],
    rawVerdictFamilies: partial?.replaceRawVerdictFamilies === true
      ? partial?.rawVerdictFamilies || []
      : parsedRawVerdictFamilies.length
        ? parsedRawVerdictFamilies
        : fromMemory
          ? partial?.rawVerdictFamilies || []
          : [],
    statusAggregation: partial?.replaceStatusAggregation === true
      ? partial?.statusAggregation || null
      : compiledStatusIntent.aggregation
        ? compiledStatusIntent.aggregation
        : fromMemory
          ? partial?.statusAggregation || null
          : null,
    qboTypes: partial?.replaceQboTypes === true
      ? partial?.qboTypes || []
      : parsedTypes.length
        ? parsedTypes
        : fromMemory
          ? partial?.qboTypes || []
          : [],
    callSignalKeys: retainCallSignals
      ? (parsedCallSignals.length
          ? parsedCallSignals
          : fromMemory
            ? partial?.callSignalKeys || []
            : [])
      : [],
    excludeCallSignalKeys: fromMemory ? partial?.excludeCallSignalKeys || [] : [],
    signalMatchMode: partial?.signalMatchMode || "any",
    timeWindow,
    displayTimeZone: timeWindow.displayTimeZone,
    originalIntent: partial?.originalIntent || "",
    ratingType,
    annotateRescheduleHistory,
    requirePositiveAndNegative,
    restrictToLastResult: partial?.restrictToLastResult === true,
    selectedRecordIds: Array.isArray(partial?.selectedRecordIds) ? partial.selectedRecordIds : [],
    temporal: partial?.temporal || (intent === "temporal_lookup" ? parseTemporalSpec(semanticText) : null),
    actorContext: compactActorContext(actorContext),
    actorScope,
    analysis,
    clarification: actorScope?.clarification || clarification || partial?.clarification || null
  };

  if (entities.ambiguousPeople?.length && !plan.clarification && !isUnknownSdrRequest(semanticText)) {
    const ambiguity = entities.ambiguousPeople[0];
    const candidates = [...new Set((ambiguity.candidates || []).filter(Boolean))];
    plan.people = [];
    if (plan.analysis?.ownerFilters) {
      plan.analysis = {
        ...plan.analysis,
        ownerFilters: { coe: [], apm: [], tl: [], atl: [] }
      };
    }
    plan.clarification = {
      field: "person",
      message: candidates.length === 1
        ? `I found a possible match: ${candidates[0]}. Did you mean ${candidates[0]}?`
        : `I found multiple possible matches for '${ambiguity.token}': ${candidates.join(" | ")}. Which one did you mean?`
    };
  }

  // "Top performing account" has no single business metric. Keep the Account
  // dimension but ask which performance measure instead of silently choosing
  // Overall or QBOs.
  if (/\btop\s+performing\s+account\b|\bbest\s+performing\s+account\b/i.test(semanticText) &&
      !/\b(?:qbos?|meetings?|ratings?|show\s+rate|no\s+show|calls?)\b/i.test(semanticText)) {
    plan.analysis = { ...(plan.analysis || {}), groupBy: "account" };
    plan.clarification = plan.clarification || {
      field: "performanceMetric",
      message: "By top-performing account, do you mean QBOs, meetings, ratings, show rate, or another metric? I did not silently choose one."
    };
  }

  // Role-relative language such as "my QBOs", "my accounts" and "my team"
  // is resolved from the Slack actor before deterministic execution.
  const explicitEntityCount = entities.accounts.length + entities.people.length;
  if (actorScope && actorScope.kind !== "none" && !actorScope.clarification && explicitEntityCount === 0) {
    if (actorScope.accounts?.length) plan.accounts = actorScope.accounts;
    if (actorScope.people?.length) plan.people = actorScope.people;
  } else if (actorScope?.kind === "self-sdr" && actorScope.people?.length && entities.people.length && /\b(?:compare|versus|vs\.?|against)\b/i.test(semanticText)) {
    plan.people = [...new Set([...actorScope.people, ...entities.people])];
    plan.accounts = [];
  }

  if (plan.intent === "qbo_compare" && plan.comparisonDimension === "entity") {
    const sides = buildEntityComparisonSides(semanticText, entities, actorContext, actorScope, plan);
    if (sides.left && sides.right) {
      plan.left = sides.left;
      plan.right = sides.right;
      plan.comparisonPeriod = null;
    } else if (!plan.clarification) {
      plan.clarification = {
        field: "comparisonEntities",
        message: "I can tell this is an entity comparison, but I couldn't safely identify both comparison sides. Please name both people/accounts or use an unambiguous 'my ... with <name>' form."
      };
    }
  }

  // A direct entity phrase supplied as a follow-up should replace old entities.
  if (partial?.followUpEntityText) {
    const account = resolveAccountPhrase(partial.followUpEntityText, snapshot);
    const person = resolvePersonPhrase(partial.followUpEntityText, snapshot);
    if (account) plan.accounts = [account];
    if (person) plan.people = [person];
  }

  return plan;
}


function inferQboComparisonDimension(text, explicitComparison, entities = {}) {
  const periodA = explicitComparison?.period;
  const periodB = explicitComparison?.comparisonPeriod;
  const distinctPeriods = Boolean(periodA?.startDate && periodB?.startDate &&
    (periodA.startDate !== periodB.startDate || periodA.endDate !== periodB.endDate));
  if (distinctPeriods) return "period";
  if (hasSelfReference(text) && ((entities.people || []).length || (entities.accounts || []).length)) return "entity";
  if ((entities.people || []).length + (entities.accounts || []).length >= 2) return "entity";
  return distinctPeriods ? "period" : "period";
}

function buildEntityComparisonSides(text, entities, actorContext, actorScope, plan) {
  const named = orderedNamedEntities(text, entities);
  if (hasSelfReference(text)) {
    const left = actorComparisonSide(actorContext, actorScope);
    const right = named[0] ? entityComparisonSide(named[0]) : null;
    return { left, right };
  }
  if (named.length >= 2) return { left: entityComparisonSide(named[0]), right: entityComparisonSide(named[1]) };
  return { left: plan?.left || null, right: plan?.right || null };
}

function actorComparisonSide(actorContext = {}, actorScope = {}) {
  const label = actorContext?.name || actorScope?.label || actorContext?.memberId || "Requester";
  if ((actorScope?.people || []).length) return { label, people: [...actorScope.people], accounts: [], actorScope: actorScope.kind || "" };
  if ((actorScope?.accounts || []).length) return { label, people: [], accounts: [...actorScope.accounts], actorScope: actorScope.kind || "" };
  if (actorContext?.sdrName) return { label: actorContext.sdrName || label, people: [actorContext.sdrName], accounts: [], actorScope: "self-sdr" };
  if ((actorContext?.ownedAccounts || actorContext?.coeAccounts || actorContext?.apmAccounts || []).length) {
    const accounts = actorContext.ownedAccounts || [...new Set([...(actorContext.coeAccounts || []), ...(actorContext.apmAccounts || [])])];
    return { label, people: [], accounts: [...accounts], actorScope: actorScope?.kind || "owned-accounts" };
  }
  return null;
}

function orderedNamedEntities(text, entities = {}) {
  const raw = normalize(text);
  const items = [
    ...(entities.people || []).map(value => ({ kind: "person", value })),
    ...(entities.accounts || []).map(value => ({ kind: "account", value }))
  ];
  return items.map(item => {
    const canonical = normalize(item.value);
    const tokens = canonical.split(" ").filter(token => token.length >= 3);
    const positions = [raw.indexOf(canonical), ...tokens.map(token => raw.indexOf(token))].filter(index => index >= 0);
    return { ...item, position: positions.length ? Math.min(...positions) : Number.MAX_SAFE_INTEGER };
  }).sort((a,b) => a.position - b.position);
}

function entityComparisonSide(item) {
  if (!item) return null;
  return item.kind === "account"
    ? { label: item.value, accounts: [item.value], people: [], actorScope: "" }
    : { label: item.value, accounts: [], people: [item.value], actorScope: "" };
}

function isPlainQboSummaryRequest(normalized) {
  const text = String(normalized || "");
  if (!QBO_LANGUAGE.test(text)) return false;
  if (/\b(?:rank|ranking|top|highest|lowest|most|least|best|worst|average|avg|show\s+rate|rating|threshold)\b/i.test(text)) return false;
  // Explicit ownership/role predicates require the Universal owner-filter
  // compiler. Treating them as a plain QBO total would retain the words in
  // validation while dropping the executable owner predicate.
  if (/\b(?:where\s+)?(?:coe|apm|atl|tl|sdr)\s+(?:is|=)\b|\b(?:unmapped\s+coe|without\s+(?:a\s+)?mapped\s+coe|no\s+coe\s+(?:mapped|mapping)|missing\s+coe(?:\s+mapping)?)\b/i.test(text)) return false;
  if (/\b(?:by|per|each|every)\s+(?:account|client|sdr|coe|apm|atl|tl|team\s+lead|owner|month|week|day)s?\b/i.test(text)) return false;
  if (/\b(?:which|what)\s+(?:account|client|sdr|coe|apm|atl|tl)s?\b/i.test(text)) return false;
  if (/[<>]=?|\b(?:below|above|under|over|at\s+least|at\s+most|less\s+than|greater\s+than)\b/i.test(text)) return false;
  return true;
}

function detectVagueBusinessScope(normalized, entities) {
  // These are deliberately broad intelligence requests, not ambiguity.
  if (isBroadIntelligencePhrase(normalized, entities)) return null;

  const hasBusinessNoun = /\b(?:qbos?|qualified\s+business\s+opportunit(?:y|ies)|meetings?|calls?|rfqs?|ndas?|slots?|availability|ratings?|performance|insight|analysis|pace|target|forecast|documents?|files?)\b/i.test(normalized);
  if (hasBusinessNoun) return null;

  const hasPeriod = /\b(?:this|last|previous)\s+(?:month|week)\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+20\d{2})?\b/i.test(normalized);
  const vagueNumbers = /\b(?:numbers?|figures?|stats?)\b/i.test(normalized);

  if (hasPeriod && entities.people.length) {
    return {
      field: "businessScope",
      message: `What do you want to know about ${entities.people[0]} for that period — QBOs achieved, meetings aligned, or overall SDR performance?`
    };
  }

  if (hasPeriod && entities.accounts.length) {
    return {
      field: "businessScope",
      message: `What do you want to know about ${entities.accounts[0]} for that period — QBOs achieved, meetings aligned, or overall account intelligence?`
    };
  }

  if (hasPeriod && vagueNumbers) {
    return {
      field: "businessScope",
      message: "Which numbers do you want for that period — QBOs achieved, meetings aligned, or the overall business brief?"
    };
  }

  if (hasPeriod && /\b(?:compare|comparison|versus|vs|compared)\b/i.test(normalized)) {
    return {
      field: "businessScope",
      message: "What should I compare for those periods — QBO achievement, meeting activity, or the overall business picture?"
    };
  }

  return null;
}

function isDirectRatingRequest(text) {
  const lower = normalize(text);
  if (!/\bratings?\b|\brating\s+(?:average|trend)\b/.test(lower)) return false;
  // Generic/grouped rating labels are analytical populations, not requests for
  // a single SDR. Explicit dimensions/thresholds also require Universal Analysis.
  if (isGenericGroupedRatingLanguage(lower)) return false;
  if (/\b(?:by|per|group(?:ed)?\s+by|break(?:\s+it|\s+that)?\s+down\s+by|rank|ranking|top|bottom|highest|lowest|every|each|all\s+(?:sdrs?|accounts?|clients?|coe|apm|atl|tl)|complete\s+list|include\s+zero|including\s+zero|at\s+least|at\s+most|above|below|under|over|less\s+than|greater\s+than|relationship|associated|association|correlat(?:e|ed|es|ion|ions|ing)?|caus(?:e|al|ality|ation))\b/.test(lower)) return false;
  if (/[<>]=?/.test(lower)) return false;
  return true;
}

function parseRatingType(text) {
  const lower = normalize(text);
  if (/\b(?:tl|team\s+lead)\s+ratings?\b|\btl\s+score(?:s)?\b|\bteam\s+lead\s+score(?:s)?\b/.test(lower)) {
    return "tl";
  }
  if (/\bsdr\s+ratings?\b|\bsdr\s+score(?:s)?\b/.test(lower)) {
    return "sdr";
  }
  if (/\bratings?\b|\brating\s+(?:average|trend)\b/.test(lower)) {
    return "unknown";
  }
  return "";
}

function isBroadIntelligencePhrase(normalized, entities) {
  if (!entities.accounts.length && !entities.people.length) return false;
  return /\b(?:what(?:s|\s+is|\s+has)?\s+(?:been\s+)?going\s+on\s+with|what(?:s|\s+is)?\s+happening\s+with|what\s+happened\s+with|what\s+do\s+you\s+see(?:\s+happening)?\s+with|what\s+do\s+you\s+think\s+about|how\s+(?:is|are|was|were)\s+.+\s+doing|how\s+did\s+.+\s+do|summari[sz]e\b|\boverview\s+of\b|\b.+\s+overview\b)\b/i.test(normalized);
}

function isSignalLanguage(text) {
  return /\b(?:buying\s+signals?|commercial\s+signals?|call\s+signals?|promising\s+calls?|calls?\s+(?:look|seem)\s+promising|which\s+calls?|call\s+summar(?:y|ies)|supplier\s+interest|current\s+requirements?|future\s+requirements?)\b/i.test(String(text || ""));
}

function normalizePossessiveEntitySurface(text) {
  return String(text || "").replace(/\b([A-Za-z][A-Za-z0-9.&-]{1,80})['’]s\b/g, "$1");
}

function possessiveEntityCandidates(text) {
  return [...String(text || "").matchAll(/\b([A-Za-z][A-Za-z0-9.&-]{1,80})['’]s\b/g)]
    .map(match => match[1])
    .filter(Boolean);
}

function asksToAnnotateRescheduleHistory(text) {
  const lower = normalize(text);
  return /\b(?:tell|show|indicate)\s+me\s+(?:which|whether|if)\b.*\b(?:previously|ever|before|earlier)\s+reschedul/i.test(lower) ||
    /\bfor\s+each\b.*\b(?:whether|if)\b.*\b(?:previously|ever|before|earlier)\s+reschedul/i.test(lower) ||
    /\bwhich\s+(?:of\s+those|ones|of\s+them)\b.*\b(?:previously|ever|before|earlier)\s+reschedul/i.test(lower) ||
    /\b(?:had|have|has)\s+been\s+reschedul(?:ed)?\s+(?:before|earlier|previously)\b/i.test(lower) ||
    /\bbeen\s+reschedul(?:ed)?\s+(?:before|earlier|previously)\b/i.test(lower);
}

function asksForPositiveAndNegativeSignals(text) {
  const lower = normalize(text);
  const positiveLanguage = /\bpositive\b|\bpromising\b|\bcommercial(?:ly)?\s+interesting\b|\bworth\s+chasing\b/.test(lower);
  const negativeLanguage = /\bnegative\b|\bnot\s+(?:(?:actively|currently)\s+)?looking\s+for\s+(?:suppliers?|vendors?)\b|\bnot\s+onboarding\b|\bno\s+(?:current|active|immediate)\s+(?:need|requirement|project)\b|\bnot\s+(?:changing|adding|replacing)\s+(?:suppliers?|vendors?)\b|\bnot\s+(?:making|planning)\s+(?:any\s+)?changes?\s+to\s+(?:the\s+|their\s+)?(?:supplier|vendor)\s+base\b/.test(lower);
  return positiveLanguage && negativeLanguage;
}

function detectClarification(text, intent) {
  const lower = normalize(text);

  const subjectiveRanking = detectSubjectiveRankingClarification(text);
  if (subjectiveRanking) return subjectiveRanking;

  // The team uses QBO to mean Qualified Business Opportunity. "QBOs
  // happened/happening" can mean either achievement (Booked Date) or the
  // execution of Meeting QBOs (Actual Date), so Chuck must not guess.
  if (
    QBO_LANGUAGE.test(lower) &&
    /\b(?:happened|happening|occurred|taking\s+place)\b/i.test(lower) &&
    !/\b(?:booked|achieved|achievement|received|generated|actual\s+date|scheduled|aligned)\b/i.test(lower)
  ) {
    return {
      field: "qboDateMeaning",
      message: "When you say QBOs ‘happened’, do you mean (1) Qualified Business Opportunities achieved/booked — Meeting + NDA + RFQ by Booked Date, or (2) Meeting QBOs whose meetings happened/aligned — by Actual Date?"
    };
  }

  return null;
}

function hasDateSignal(text) {
  const value = String(text || "");
  return /\b(?:today|tomorrow|yesterday|week|month|mtd|month-to-date|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|incentive)\b|\b20\d{2}\b|\b\d{1,2}(?:st|nd|rd|th)\b|\b\d{1,2}[\/.-]\d{1,2}(?:[\/.-](?:20)?\d{2})?\b/i.test(value);
}

// In a WHEN question, bare "last/first/next" describes which event to pick,
// not a reporting period. Only concrete calendar language constrains the
// temporal lookup. This keeps "When did Equimin last get an RFQ?" on all
// available history while "...in August 2026" remains August-only.
function hasExplicitTemporalPeriodSignal(text) {
  const value = String(text || "");
  return /\b(?:today|tomorrow|yesterday|mtd|month[- ]to[- ]date|this\s+(?:week|month|year)|last\s+(?:week|month|year)|previous\s+(?:week|month|year)|next\s+(?:week|month|year)|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|incentive)\b|\b20\d{2}\b|\b\d{1,2}(?:st|nd|rd|th)?(?:[\/.-]\d{1,2}(?:[\/.-]20?\d{2})?)\b/i.test(value);
}

function hasTimeSignal(text) {
  return /\b(?:after|before|between|from|until|till|at|time|timezone|time zone|et|est|edt|eastern|ct|cst|cdt|central|mt|mst|mdt|mountain|pt|pst|pdt|pacific|ist)\b|\b\d{1,2}(?::\d{1,2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/i.test(String(text || ""));
}

function hasDateBasisSignal(text) {
  return /\b(?:booked|booking|achieved|achievement|received|recieved|intake|generated|actual|happening|happened|scheduled|aligned|execution)\b/i.test(String(text || ""));
}

function hasComparisonSignal(text) {
  return /\b(?:compare|comparison|versus|vs\.?|compared\s+(?:with|to)|compare\s+.+\s+with\s+)\b/i.test(String(text || ""));
}

async function classifyIntentWithAI(text, snapshot, env, config) {
  const knownAccounts = (snapshot.accounts || []).slice(0, 120);
  const knownPeople = (snapshot.people || []).map(person => person.sdrName).filter(Boolean).slice(0, 80);

  const response = await runAuditedAI(env, config.aiModel, {
    messages: [
      {
        role: "system",
        content: [
          "You classify questions for Chuck, an InsideJobSales operating analyst.",
          "Do not answer the question. Select one intent only.",
          `Allowed intents: ${ALLOWED_INTENTS.join(", ")}.`,
          "QBO means Qualified Business Opportunity. QBO counts normally mean Meeting + NDA + RFQ achieved by Booked Date.",
          "Meeting questions normally mean scheduled/aligned meetings by Actual Date unless the user explicitly says meetings booked.",
          "qbo_summary=count/show/explain QBOs; qbo_compare=QBO change/comparison/pace; meeting_search=meeting records; slot_search=availability; account_insight=account story/comparison; sdr_insight=person story/comparison; universal_analysis=group/rank/filter metrics across SDR/account/COE/APM/TL/ATL/time; temporal_lookup=first/last/next QBO/RFQ/NDA/meeting/outcome date; organization_lookup=who owns/handles an account or SDR reporting line; period_brief=what happened/anything important; call_insight=call-summary commercial signals; meeting_signal_search=meetings filtered/ranked by Call Summary buying signals; rating_insight=single-scope SDR/TL rating averages/trends; data_quality=audit; management_brief=forecast/funnel/risk/who needs help.",
          `Known accounts: ${knownAccounts.join(" | ")}`,
          `Known SDRs: ${knownPeople.join(" | ")}`
        ].join("\n")
      },
      { role: "user", content: text }
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        type: "object",
        properties: {
          intent: { type: "string", enum: ALLOWED_INTENTS },
          confidence: { type: "number" }
        },
        required: ["intent", "confidence"]
      }
    },
    temperature: 0,
    max_tokens: 160
  }, 'intent-classification');

  const value = response?.response ?? response;
  if (value && typeof value === "object") return value;
  if (typeof value === "string") return JSON.parse(value);
  return { intent: "unknown", confidence: 0 };
}

function compactActorContext(actor) {
  if (!actor || !actor.known) return {
    memberId: actor?.memberId || "",
    known: false,
    name: "",
    roles: []
  };
  return {
    memberId: actor.memberId,
    known: true,
    name: actor.name || "",
    roles: actor.roles || [],
    primaryRole: actor.primaryRole || "",
    sdrName: actor.sdrName || "",
    coeAccounts: actor.coeAccounts || [],
    apmAccounts: actor.apmAccounts || [],
    teamSdrs: actor.teamSdrs || []
  };
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
