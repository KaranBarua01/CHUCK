// ======================================================
// CHUCK 3.3.0-alpha.2.5 - CONVERSATION UNDERSTANDING CORE
// ======================================================
// Purpose:
// - understand WHAT/WHO/WHICH/WHEN/WHERE/WHY/HOW language;
// - apply natural corrections to ACTIVE_PLAN;
// - resolve pronouns and ordinal references from conversation memory;
// - recognize side questions and explicit returns to an earlier topic;
// - build a small, safe reference frame from deterministic results.
//
// This module never performs business arithmetic. It only structures meaning.
// ======================================================

import {
  resolveAccountPhrase,
  resolveEntities,
  resolvePersonPhrase
} from "../../brains/analysis/entities.js";
import { resolveEntityReference } from "../../identity/entityResolver.js";

export const QUESTION_FUNCTIONS = Object.freeze([
  "count",
  "identity",
  "selection",
  "time",
  "distribution",
  "cause",
  "methodology",
  "performance",
  "comparison",
  "summary",
  "fact",
  "recommendation",
  "correction",
  "control",
  "unknown"
]);

const ORDINALS = Object.freeze({
  first: 0,
  1: 0,
  second: 1,
  2: 1,
  third: 2,
  3: 2,
  fourth: 3,
  4: 3,
  fifth: 4,
  5: 4,
  sixth: 5,
  6: 5,
  seventh: 6,
  7: 6,
  eighth: 7,
  8: 7,
  ninth: 8,
  9: 8,
  tenth: 9,
  10: 9
});

export function classifyQuestionFunction(text) {
  const lower = normalize(text);
  if (!lower) return "unknown";

  if (isCorrectionLanguage(lower)) return "correction";
  if (isConversationControl(lower)) return "control";
  if (/\bhow\s+(?:did|do)\s+you\s+(?:get|calculate|derive|work\s+out|reach|arrive\s+at)\b|\bhow\s+was\s+(?:that|this|it)\s+calculated\b|\bwhat\s+(?:formula|logic|rules?|basis|filters?)\b|\bwhat\s+date\s+basis\b|\bwhich\s+filters?\b/.test(lower)) return "methodology";
  if (/^(?:why\b|what\s+(?:caused|drove|made)\b|what\s+is\s+driving\b|what\s+was\s+behind\b)/.test(lower)) return "cause";
  if (/^how\s+many\b|^what\s+(?:is|was|are|were)\s+the\s+(?:count|number|total)\b/.test(lower)) return "count";
  if (/^who\b/.test(lower)) return "identity";
  if (/^which\b/.test(lower)) return "selection";
  if (/^when\b|\bwhat\s+date\b|\bwhat\s+day\b|\b(?:first|last|next|most recent|earliest|upcoming)\b.{0,28}\b(?:qbo|rfq|nda|meeting|show|no show)\b.{0,16}\b(?:date|day|time)\b|\b(?:qbo|rfq|nda|meeting)\s+date\b/.test(lower)) return "time";
  if (/^where\b|\bwhere\s+(?:is|are|was|were|did|do)\b/.test(lower)) return "distribution";
  if (/\b(?:compare|versus|vs|difference|changed?|improv(?:e|ed|ing)|declin(?:e|ed|ing)|increas(?:e|ed|ing)|decreas(?:e|ed|ing)|fell|dropped|grew|growth|better|worse)\b/.test(lower)) return "comparison";
  if (/^how\s+(?:is|are|was|were|am|did)\b|\bhow\s+(?:is|are)\s+.+\s+doing\b/.test(lower)) return "performance";
  if (/\bwhat\s+(?:happened|is\s+happening|was\s+happening)\b|\bwhat(?:s|\s+is)\s+(?:going\s+on|up)\b|\bgive\s+me\s+(?:the\s+)?story\b|\bsummar(?:y|ize)\b/.test(lower)) return "summary";
  if (/\bwhat\s+should\s+(?:we|i)\s+do\b|\bwhat\s+do\s+you\s+recommend\b|\bwhat\s+next\b/.test(lower)) return "recommendation";
  if (/^what\b|^tell\s+me\b|^show\s+me\b|^give\s+me\b|^list\b/.test(lower)) return "fact";
  return "unknown";
}

export function parseCorrectionDirective(text, activePlan, snapshot) {
  if (!activePlan) return null;
  const raw = String(text || "").trim();
  const lower = normalize(raw);
  if (!isCorrectionLanguage(lower)) return null;

  const patch = {
    ...activePlan,
    fromMemory: true,
    questionFunction: "correction",
    clarification: null,
    conversationMeta: {
      operation: "correction",
      source: "deterministic-correction"
    }
  };
  let changed = false;

  // "Don't compare it" / "no comparison" is a plan-level correction.
  if (/\b(?:dont|do not|stop)\s+(?:the\s+)?compar(?:e|ing|ison)\b|\bno\s+comparison\b|\bwithout\s+comparison\b/.test(lower)) {
    patch.comparisonPeriod = null;
    patch.disableComparison = true;
    patch.analysis = patch.analysis ? { ...patch.analysis, compare: false } : patch.analysis;
    changed = true;
  }

  // Explicit exclusions can remove an entity from a multi-entity scope.
  const exclusionText = extractAfter(raw, /\b(?:ignore|exclude|remove|drop)\s+/i);
  if (exclusionText) {
    const excluded = resolveEntities(exclusionText, snapshot);
    if (excluded.accounts.length) {
      patch.accounts = (activePlan.accounts || []).filter(value => !excluded.accounts.includes(value));
      patch.replaceAccounts = true;
      changed = true;
    }
    if (excluded.people.length) {
      patch.people = (activePlan.people || []).filter(value => !excluded.people.includes(value));
      patch.replacePeople = true;
      changed = true;
    }
  }

  // "Not Sunil, Somnath" / "not Phillips, Equimin" replacement grammar.
  const notReplacement = raw.match(/\bnot\s+(.+?)[,;]\s*(?:i\s+meant\s+|use\s+|make\s+it\s+)?(.+)$/i);
  const replacementFirst = raw.match(/^(.+?)[,;]\s*not\s+(.+)$/i);
  if (notReplacement) {
    const replacement = isPureTemporalCorrectionTarget(notReplacement[2])
      ? { accounts: [], people: [], ambiguous: [] }
      : resolveCorrectionEntities(notReplacement[2], snapshot);
    if (replacement.accounts.length) {
      patch.accounts = replacement.accounts;
      patch.people = [];
      patch.replaceAccounts = true;
      patch.replacePeople = true;
      changed = true;
    } else if (replacement.people.length) {
      patch.people = replacement.people;
      patch.accounts = [];
      patch.replacePeople = true;
      patch.replaceAccounts = true;
      changed = true;
    }
    if (hasDateSignal(notReplacement[2])) {
      patch.followUpDateText = notReplacement[2].trim();
      changed = true;
    }
  }

  // Strong "I meant / actually / instead" replacement target.
  const intendedText = extractIntendedText(raw);
  if (intendedText) {
    const entities = isPureTemporalCorrectionTarget(intendedText)
      ? { accounts: [], people: [], ambiguous: [] }
      : resolveCorrectionEntities(intendedText, snapshot);
    if (entities.accounts.length) {
      patch.accounts = entities.accounts;
      patch.people = [];
      patch.replaceAccounts = true;
      patch.replacePeople = true;
      changed = true;
    } else if (entities.people.length) {
      patch.people = entities.people;
      patch.accounts = [];
      patch.replacePeople = true;
      patch.replaceAccounts = true;
      changed = true;
    } else if (entities.ambiguous?.length) {
      patch.clarification = {
        field: "entity",
        message: `Which one did you mean — ${entities.ambiguous.join(" / ")}?`
      };
      changed = true;
    }

    if (hasDateSignal(intendedText)) {
      patch.followUpDateText = intendedText;
      changed = true;
    }
  }

  // Any correction containing a clear date expression should replace period.
  if (!patch.followUpDateText && hasDateSignal(raw) && /\b(?:actually|meant|instead|rather|sorry|no[, ]|change|make that|use)\b/i.test(raw)) {
    patch.followUpDateText = raw;
    changed = true;
  }

  // Metric/status/type correction should be read from the intended half when
  // the user says "Not X, Y" or "I meant Y". This prevents the rejected term
  // from stealing the correction (for example "Not TL, SDR").
  const semanticCorrectionText = normalize(intendedText || notReplacement?.[2] || replacementFirst?.[1] || raw)
    .replace(/[.,;:!?]+$/g, "")
    .trim();

  // Metric/intent correction. Use explicit language rather than guessing.
  const correctedIntent = inferCorrectedIntent(semanticCorrectionText, activePlan);
  if (correctedIntent) {
    patch.intent = correctedIntent.intent;
    if (correctedIntent.dateBasis) patch.dateBasis = correctedIntent.dateBasis;
    if (correctedIntent.ratingType) patch.ratingType = correctedIntent.ratingType;
    if (correctedIntent.clearStatuses) patch.statuses = [];
    if (correctedIntent.clearSignals) patch.callSignalKeys = [];
    if (correctedIntent.intent === "meeting_search") {
      patch.qboTypes = [];
      patch.replaceQboTypes = true;
    }
    changed = true;
  }

  // Status corrections such as "only Show meetings" or "no, No Show".
  const status = parseCorrectionStatus(semanticCorrectionText);
  if (status) {
    const cancelledSubset = status === "Cancelled";
    patch.intent = "meeting_search";
    patch.dateBasis = "execution";
    patch.statuses = [cancelledSubset ? "No Show" : status];
    patch.rawVerdictFamilies = cancelledSubset ? ["CANCELLED"] : [];
    patch.replaceStatuses = true;
    patch.replaceRawVerdictFamilies = true;
    changed = true;
  }

  // QBO type add/replace/remove corrections.
  const qboChange = parseQboTypeCorrection(
    semanticCorrectionText,
    activePlan.qboTypes || [],
    Boolean(intendedText || notReplacement)
  );
  if (qboChange) {
    patch.intent = activePlan.intent === "universal_analysis" ? activePlan.intent : "qbo_summary";
    patch.dateBasis = "achievement";
    patch.qboTypes = qboChange.types;
    patch.replaceQboTypes = true;
    changed = true;
  }

  return changed ? patch : null;
}

export function resolveReferenceDirective(text, state, snapshot) {
  const raw = String(text || "").trim();
  const lower = normalize(raw);
  const activePlan = state?.activePlan || null;
  const frame = state?.referenceFrame || state?.lastResult?.referenceFrame || null;
  if (!activePlan && !frame) return null;

  // Ordinal references: "the second one", "number 3", "the first account".
  // If the noun names a type (record/account/SDR), ordinal position is within
  // that visible type rather than the mixed reference frame.
  const ordinalIndex = extractOrdinalIndex(lower);
  const ordinalItems = ordinalReferenceItems(lower, frame);
  if (ordinalIndex !== null && ordinalItems?.[ordinalIndex]) {
    return patchForReference(activePlan, ordinalItems[ordinalIndex], raw, "ordinal-reference");
  }

  // "the last account/record/one" means the final visible item in the named
  // deterministic reference collection. Keep it separate from temporal
  // "last RFQ/meeting" semantics.
  if (/\b(?:the\s+)?last\s+(?:one|account|client|sdr|person|record|result|item)\b/.test(lower) && ordinalItems?.length) {
    return patchForReference(activePlan, ordinalItems.at(-1), raw, "last-visible-reference");
  }

  // "the 4 you mentioned" / "those 3 accounts" means the first N visible
  // entities from the deterministic previous result. When a noun names a
  // type, filter to that type before applying N so mixed frames cannot leak a
  // record into an account selection (or vice versa).
  const countMatch = lower.match(/\b(?:the|those|these|top)\s+(\d{1,2})\s+(you\s+mentioned|accounts?|clients?|sdrs?|people|persons?|reps?|records?|rows?|ones?)\b/);
  if (countMatch && frame?.items?.length) {
    const count = Math.min(Math.max(Number(countMatch[1]), 1), 25);
    const noun = countMatch[2] || "";
    let candidates = frame.items;
    if (/accounts?|clients?/.test(noun)) candidates = frameItemsOfType(frame, "account");
    else if (/sdrs?|people|persons?|reps?/.test(noun)) candidates = frameItemsOfType(frame, "sdr");
    else if (/records?|rows?/.test(noun)) candidates = frameItemsOfType(frame, "record");
    const items = candidates.slice(0, count);
    if (items.length) return patchForReferenceSet(activePlan, items, raw, "counted-reference");
  }

  if (/\b(?:those|these|the)\s+accounts?\b|\bthose\s+clients?\b/.test(lower)) {
    const items = frameItemsOfType(frame, "account");
    if (items.length) return patchForReferenceSet(activePlan, items, raw, "account-set-reference");
  }

  if (/\b(?:those|these|the)\s+(?:sdrs?|people|reps?)\b/.test(lower)) {
    const items = frameItemsOfType(frame, "sdr");
    if (items.length) return patchForReferenceSet(activePlan, items, raw, "person-set-reference");
  }

  // Role-deictic ownership follow-ups keep the one active account.
  // Example: `who handles Acro?` -> `who is that COE?`. `that COE` is a role
  // reference inside the existing ownership topic, not a request for a new entity.
  if (activePlan?.intent === "organization_lookup" && activePlan?.accounts?.length === 1 &&
      /\b(?:who\s+is\s+)?(?:that|this|the)\s+(?:coe|apm|owner)\b/.test(lower)) {
    return patchForReference(activePlan, { type: "account", value: activePlan.accounts[0], label: activePlan.accounts[0] }, raw, "organization-role-reference");
  }

  // Singular account pronouns preserve the active account when one exists.
  if (/\b(?:it|its|that account|this account|same account|the account above)\b/.test(lower) && activePlan?.accounts?.length === 1) {
    return patchForReference(activePlan, { type: "account", value: activePlan.accounts[0], label: activePlan.accounts[0] }, raw, "account-pronoun");
  }

  // Person pronouns preserve a single active person. Chuck does not infer
  // gender; he/she/him/her all simply refer to the single person in scope.
  if (/\b(?:he|him|his|she|her|hers|that sdr|this sdr|same person|that person)\b/.test(lower) && activePlan?.people?.length === 1) {
    return patchForReference(activePlan, { type: "sdr", value: activePlan.people[0], label: activePlan.people[0] }, raw, "person-pronoun");
  }

  // Plural pronouns retain an already-unambiguous active set. Do not invent a
  // set from vague language when multiple entity types are in play.
  if (/\b(?:they|them|their|those|these|the ones)\b/.test(lower)) {
    if (activePlan?.accounts?.length && !activePlan?.people?.length) {
      return patchForReferenceSet(activePlan, activePlan.accounts.map(value => ({ type: "account", value, label: value })), raw, "plural-account-pronoun");
    }
    if (activePlan?.people?.length && !activePlan?.accounts?.length) {
      return patchForReferenceSet(activePlan, activePlan.people.map(value => ({ type: "sdr", value, label: value })), raw, "plural-person-pronoun");
    }
  }

  return null;
}

export function detectSideQuestion(text, hasActiveTopic = false) {
  if (!hasActiveTopic) return null;
  const raw = String(text || "").trim();
  // raw Slack text may still begin with a bot mention. Preserve the remainder
  // exactly so a side question can itself contain another Slack member ID.
  const match = raw.match(/^(?:<@[A-Z0-9]+>\s*)?(?:wait(?:\s+a\s+sec(?:ond)?)?|hold\s+on|quick\s+question|by\s+the\s+way|btw|before\s+that|one\s+thing)[,:;\s-]+(.+)$/i);
  if (!match?.[1]) return null;
  return {
    queryText: match[1].trim(),
    pushTopic: true,
    source: "side-question"
  };
}

export function detectTopicReturn(text, topicStack = []) {
  if (!Array.isArray(topicStack) || topicStack.length === 0) return null;
  const raw = String(text || "").trim();
  const lower = normalize(raw);
  if (!/^(?:anyway|anyways|back\s+to\s+(?:that|it|the\s+previous\s+(?:thing|question|analysis|topic))|going\s+back|return\s+to\s+(?:that|it|the\s+previous\s+(?:thing|analysis|topic))|where\s+were\s+we)\b/.test(lower)) return null;

  const top = topicStack.at(-1);
  const remainder = raw
    .replace(/^(?:anyway|anyways)[,:;\s-]*/i, "")
    .replace(/^back\s+to\s+(?:that|it|the\s+previous\s+(?:thing|question|analysis|topic))[,:;\s-]*/i, "")
    .replace(/^going\s+back(?:\s+to\s+(?:that|it))?[,:;\s-]*/i, "")
    .replace(/^return\s+to\s+(?:that|it|the\s+previous\s+(?:thing|analysis|topic))[,:;\s-]*/i, "")
    .replace(/^where\s+were\s+we[?\s,:;-]*/i, "")
    .trim();

  return {
    plan: top,
    remainder,
    popTopic: true,
    source: "topic-return"
  };
}

export function buildReferenceFrame(result) {
  if (!result || typeof result !== "object") return emptyReferenceFrame();
  const items = [];
  const push = item => {
    if (!item?.value) return;
    const key = `${item.type}:${String(item.value).toLowerCase()}:${item.responseId || ""}`;
    if (items.some(existing => `${existing.type}:${String(existing.value).toLowerCase()}:${existing.responseId || ""}` === key)) return;
    items.push({ ...item, position: items.length + 1 });
  };

  if (result.kind === "universal-analysis") {
    const type = groupType(result.metadata?.groupBy || "");
    for (const row of result.rows || []) {
      push({
        type,
        value: row.group,
        label: row.group,
        responseIds: unique(row.recordIds || [])
      });
    }
  }

  // Comparisons expose their visible entity sides before underlying evidence
  // records. Ordinals such as "second account" must resolve against what the
  // user actually saw (left, then right), not against Response-ID rows.
  if (result.kind === "qbo-comparison" && result.metadata?.comparisonDimension === "entity") {
    const sides = Array.isArray(result.metadata?.comparisonSides)
      ? result.metadata.comparisonSides
      : [result.metadata?.left, result.metadata?.right].filter(Boolean);
    for (const side of sides) {
      for (const account of side?.accounts || []) {
        push({ type: "account", value: account, label: side?.label || account, responseIds: unique(side?.recordIds || []) });
      }
      for (const person of side?.people || []) {
        push({ type: "sdr", value: person, label: side?.label || person, responseIds: unique(side?.recordIds || []) });
      }
    }
  }

  if (result.metadata?.account) push({ type: "account", value: result.metadata.account, label: result.metadata.account });
  if (result.metadata?.person) push({ type: "sdr", value: result.metadata.person, label: result.metadata.person });

  // Record lists retain exact Response IDs. This makes "the second record" a
  // deterministic selection rather than a reconstruction of the old query.
  for (const row of result.rows || []) {
    const responseId = row?.responseId || row?.id || "";
    if (!responseId) continue;
    const label = [row.account, row.company, row.sdrName].filter(Boolean).join(" · ") || `Response ID ${responseId}`;
    push({ type: "record", value: responseId, responseId, label });
  }

  return {
    items: items.slice(0, 50),
    accounts: unique(items.filter(item => item.type === "account").map(item => item.value)),
    people: unique(items.filter(item => item.type === "sdr").map(item => item.value)),
    responseIds: unique(items.filter(item => item.type === "record").map(item => item.responseId))
  };
}

export function isCorrectionLanguage(text) {
  const lower = normalize(text);
  return /^(?:no\b|nope\b|not\b|actually\b|sorry\b|correction\b|wait\b.*\bi\s+meant\b|(?:only|just)\s+(?:(?:show|no\s*show|cancelled|declined|rescheduled|reschedule\s+pending|accepted|not\s+accepted|confirmed\s+on\s+call)(?:\s+meetings?)?|meetings?|qbos?|ratings?|meeting\s+qbos?|ndas?|rfqs?)\b)|\b(?:i\s+meant|instead\s+of|rather\s+than|use\s+.+\s+instead|change\s+.+\s+to|make\s+that|ignore\s+|exclude\s+|remove\s+|without\s+|dont\s+include\s+|do\s+not\s+include\s+|include\s+.+\s+too|dont\s+compare|do\s+not\s+compare|no\s+comparison)\b|^.+\s+instead[.]*$/.test(lower) || /^.+[,;]\s*not\s+.+$/.test(lower);
}

export function hasDateSignal(text) {
  const value = String(text || "");
  return /\b(?:today|tomorrow|yesterday|week|month|mtd|month[- ]to[- ]date|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|last|previous|next|this)\b|\b20\d{2}\b|\b\d{1,2}(?:st|nd|rd|th)\b|\b\d{1,2}[\/.-]\d{1,2}(?:[\/.-](?:20)?\d{2})?\b/i.test(value);
}

function inferCorrectedIntent(lower, activePlan) {
  // This helper is called only after parseCorrectionDirective has already
  // established that the user is correcting the active plan. Do not require
  // correction words a second time because the semantic target may be only
  // the replacement phrase (for example: "Not QBOs, meetings" -> "meetings").
  if (/^(?:tl|team lead)$/.test(lower) && activePlan?.intent === "rating_insight") {
    return { intent: "rating_insight", ratingType: "tl" };
  }
  if (/^sdr$/.test(lower) && activePlan?.intent === "rating_insight") {
    return { intent: "rating_insight", ratingType: "sdr" };
  }
  if (/^both$/.test(lower) && activePlan?.intent === "rating_insight") {
    return { intent: "rating_insight", ratingType: "both" };
  }
  if (/\b(?:tl|team lead)\s+ratings?\b/.test(lower)) return { intent: "rating_insight", ratingType: "tl" };
  if (/\bsdr\s+ratings?\b/.test(lower)) return { intent: "rating_insight", ratingType: "sdr" };
  if (/\bboth\s+ratings?\b|\bsdr\s+(?:and|&)\s+tl\s+ratings?\b/.test(lower)) return { intent: "rating_insight", ratingType: "both" };
  if (/\bratings?\b/.test(lower)) return { intent: "rating_insight", ratingType: activePlan?.ratingType || "unknown" };
  if (/\bmeetings?\b/.test(lower) && !/\bmeeting\s+qbos?\b/.test(lower)) return { intent: "meeting_search", dateBasis: "execution", clearSignals: true };
  if (/\bqbos?\b|\bqualified\s+business\s+opportunit/.test(lower)) return { intent: "qbo_summary", dateBasis: "achievement", clearStatuses: true };
  if (/\b(?:calls?|call summaries?|buying signals?)\b/.test(lower)) return { intent: "call_insight", dateBasis: "execution" };
  return null;
}

function parseCorrectionStatus(lower) {
  // Called only from parseCorrectionDirective after the turn is known to be a
  // correction. The semantic target may therefore be only "No Show" after a
  // phrase like "Not Show, No Show".
  if (/\bno\s*show\b|\bnoshow\b/.test(lower)) return "No Show";
  if (/\bshow\b/.test(lower) && !/\bshow\s+me\b/.test(lower)) return "Show";
  if (/\bcancel(?:led|ed)?\b/.test(lower)) return "Cancelled";
  if (/\bdeclin(?:e|ed)\b/.test(lower)) return "Declined";
  if (/\breschedul(?:e|ed)\s+pending\b/.test(lower)) return "Reschedule pending";
  if (/\breschedul(?:e|ed)\b/.test(lower)) return "Rescheduled";
  if (/\bconfirmed\s+on\s+call\b/.test(lower)) return "Confirmed on Call";
  if (/\bnot\s+accepted\b/.test(lower)) return "Not Accepted";
  if (/\baccepted\b/.test(lower)) return "Accepted";
  return "";
}

function parseQboTypeCorrection(lower, existing, replacementTarget = false) {
  const mentioned = [];
  if (/\bmeeting\s+qbos?\b|\binclude\s+meetings?\s+too\b/.test(lower)) mentioned.push("Meeting");
  if (/\bndas?\b/.test(lower)) mentioned.push("NDA");
  if (/\brfqs?\b/.test(lower)) mentioned.push("RFQ");
  if (!mentioned.length) return null;

  if (/\b(?:exclude|remove|without|dont\s+include|do\s+not\s+include)\b/.test(lower)) {
    return { types: (existing || []).filter(type => !mentioned.includes(type)) };
  }
  if (replacementTarget || /\b(?:only|just|meant|instead)\b/.test(lower)) return { types: unique(mentioned) };
  if (/\binclude\b|\btoo\b|\balso\b/.test(lower)) return { types: unique([...(existing || []), ...mentioned]) };
  return null;
}

function patchForReference(activePlan, item, raw, source) {
  if (item.type === "record") {
    return {
      operation: "drilldown_last",
      partial: {
        ...(activePlan || {}),
        fromMemory: true,
        intent: "drilldown_last",
        detail: "drilldown",
        selectedRecordIds: [item.responseId || item.value],
        questionFunction: classifyQuestionFunction(raw),
        conversationMeta: { operation: "reference", source, reference: item }
      }
    };
  }

  const patch = {
    ...(activePlan || {}),
    fromMemory: true,
    questionFunction: classifyQuestionFunction(raw),
    clarification: null,
    conversationMeta: { operation: "reference", source, reference: item }
  };

  const lower = normalize(raw);
  if (/\bwho\s+(?:owns?|handles?|manages?)\b|\bwho\s+is\s+(?:the\s+)?(?:coe|apm)?\s*owner\b|\bwho\s+is\s+(?:his|her|their)\s+(?:tl|team lead|atl)\b/.test(lower)) {
    patch.intent = "organization_lookup";
  } else if (classifyQuestionFunction(raw) === "time" && /\b(?:qbos?|rfqs?|ndas?|meetings?|show|no\s*show|cancelled|calendar)\b/.test(lower)) {
    patch.intent = "temporal_lookup";
  }

  const questionFunction = classifyQuestionFunction(raw);

  // The current wording can intentionally change the metric while keeping the
  // referenced entity. Pronoun resolution happens before the older metric
  // follow-up rules, so capture the common business nouns here explicitly.
  if (!["organization_lookup", "temporal_lookup"].includes(patch.intent)) {
    if (/\bratings?\b|\bscores?\b/.test(lower)) {
      patch.intent = "rating_insight";
      patch.analysis = null;
    } else if (/\bmeetings?\b/.test(lower) && !/\bmeeting\s+qbos?\b/.test(lower)) {
      patch.intent = "meeting_search";
      patch.dateBasis = "execution";
      patch.analysis = null;
    } else if (/\bqbos?\b|\bqualified\s+business\s+opportunit/.test(lower)) {
      patch.intent = ["cause", "comparison"].includes(questionFunction) || /\b(?:down|up|fall|fell|drop|dropped|increase|decrease|change|trend|pace)\b/.test(lower)
        ? "qbo_compare"
        : "qbo_summary";
      patch.dateBasis = "achievement";
      patch.analysis = null;
    } else if (/\b(?:calls?|call summaries?|buying signals?|commercial signals?)\b/.test(lower)) {
      patch.intent = "call_insight";
      patch.dateBasis = "execution";
      patch.analysis = null;
    }
  }

  const singularNarrativeQuestion = ["cause", "performance", "summary", "fact", "recommendation"].includes(questionFunction) ||
    /\b(?:doing|performance|why|what about|how about|tell me about|what is going on|whats going on)\b/.test(lower);

  if (item.type === "account") {
    patch.accounts = [item.value];
    patch.people = [];
    patch.replaceAccounts = true;
    patch.replacePeople = true;
    if (!["organization_lookup", "temporal_lookup", "rating_insight", "meeting_search", "qbo_summary", "qbo_compare", "call_insight"].includes(patch.intent) && singularNarrativeQuestion) {
      patch.intent = "account_insight";
      patch.analysis = null;
    }
  } else if (item.type === "sdr") {
    patch.people = [item.value];
    patch.accounts = [];
    patch.replacePeople = true;
    patch.replaceAccounts = true;
    if (!["organization_lookup", "temporal_lookup", "rating_insight", "meeting_search", "qbo_summary", "qbo_compare", "call_insight"].includes(patch.intent) && singularNarrativeQuestion) {
      patch.intent = "sdr_insight";
      patch.analysis = null;
    }
  }

  // A bare ordinal selection after a two-sided QBO comparison means "focus on
  // that visible side", not "repeat the comparison with hidden left/right
  // metadata". Keep the QBO metric/period but collapse comparison state.
  if (patch.intent === "qbo_compare" && ["account", "sdr"].includes(item.type) && isBareVisibleReferenceSelection(lower)) {
    patch.intent = "qbo_summary";
    patch.dateBasis = "achievement";
    patch.comparisonDimension = null;
    patch.comparisonPeriod = null;
    patch.left = null;
    patch.right = null;
    patch.analysis = null;
  }

  if (hasDateSignal(raw)) patch.followUpDateText = raw;
  return { operation: "transform_active", partial: patch };
}

function patchForReferenceSet(activePlan, items, raw, source) {
  const accounts = unique(items.filter(item => item.type === "account").map(item => item.value));
  const people = unique(items.filter(item => item.type === "sdr").map(item => item.value));
  if (!accounts.length && !people.length) return null;

  const patch = {
    ...(activePlan || {}),
    fromMemory: true,
    accounts,
    people,
    replaceAccounts: true,
    replacePeople: true,
    questionFunction: classifyQuestionFunction(raw),
    clarification: null,
    conversationMeta: { operation: "reference-set", source, count: items.length }
  };
  const lower = normalize(raw);
  if (/\bwho\s+(?:owns?|handles?|manages?)\b|\bwho\s+is\s+(?:the\s+)?(?:coe|apm)?\s*owner\b|\bwho\s+is\s+(?:his|her|their)\s+(?:tl|team lead|atl)\b/.test(lower)) {
    patch.intent = "organization_lookup";
    patch.period = null;
  }
  if (hasDateSignal(raw)) patch.followUpDateText = raw;
  return { operation: "transform_active", partial: patch };
}

function frameItemsOfType(frame, type) {
  return (frame?.items || []).filter(item => item.type === type).slice(0, 25);
}

function ordinalReferenceItems(lower, frame) {
  const items = frame?.items || [];
  if (/\brecords?|rows?\b/.test(lower)) return items.filter(item => item.type === "record");
  if (/\baccounts?|clients?\b/.test(lower)) return items.filter(item => item.type === "account");
  if (/\b(?:sdrs?|people|persons?|reps?)\b/.test(lower)) return items.filter(item => item.type === "sdr");
  return items;
}

function isBareVisibleReferenceSelection(lower) {
  return /^(?:(?:what|how)\s+about\s+)?(?:the\s+)?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last)\s+(?:one|account|client|sdr|person|rep|result|item)?[?.!]*$/.test(String(lower || "").trim());
}

function extractOrdinalIndex(lower) {
  const word = lower.match(/\b(?:the\s+)?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+(?:one|account|sdr|person|record|result|item)?\b/);
  if (word) return ORDINALS[word[1]];
  const numeric = lower.match(/\b(?:number|no|#)\s*(\d{1,2})\b/);
  if (numeric) return Number(numeric[1]) - 1;
  return null;
}

function groupType(groupBy) {
  const map = {
    account: "account",
    sdr: "sdr",
    coe_owner: "coe_owner",
    apm_owner: "apm_owner",
    team_lead: "tl",
    atl: "atl",
    company: "company",
    day: "date",
    week: "date",
    month: "date"
  };
  return map[groupBy] || "group";
}

function isPureTemporalCorrectionTarget(text) {
  const value = normalize(text).replace(/[.!?]+$/g, "").trim();
  if (!value || !hasDateSignal(value)) return false;

  const month = "(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)";
  const weekday = "(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
  return new RegExp(
    String.raw`^(?:today|tomorrow|yesterday|${weekday}|(?:this|last|previous|next)\s+(?:day|week|month|year)|${month}(?:\s+20\d{2})?|${month}\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+20\d{2})?|\d{1,2}(?:st|nd|rd|th)?\s+${month}(?:\s+20\d{2})?|20\d{2}|\d{1,2}[\/.\-]\d{1,2}(?:[\/.\-](?:20)?\d{2})?)$`,
    "i"
  ).test(value);
}

function resolveCorrectionEntities(text, snapshot) {
  const legacy = resolveEntities(text, snapshot);
  if (legacy.accounts?.length || legacy.people?.length || legacy.ambiguousPeople?.length) {
    return {
      accounts: legacy.accounts || [],
      people: legacy.people || [],
      ambiguous: (legacy.ambiguousPeople || []).flatMap(item => item?.candidates || [])
    };
  }

  const central = resolveEntityReference(text, snapshot, { contextText: text });
  if (central.status === "MATCHED" && central.kind === "account") return { accounts: [central.canonical], people: [], ambiguous: [] };
  if (central.status === "MATCHED" && central.kind === "person") return { accounts: [], people: [central.canonical], ambiguous: [] };
  if (central.status === "AMBIGUOUS") {
    const candidates = (central.candidates || []).map(item => typeof item === "string" ? item : item?.canonical_name || item?.canonical || "").filter(Boolean);
    return { accounts: [], people: [], ambiguous: candidates };
  }
  return { accounts: [], people: [], ambiguous: [] };
}

function extractIntendedText(raw) {
  const patterns = [
    /\bi\s+meant\s+(.+)$/i,
    /\bmake\s+that\s+(.+)$/i,
    /\buse\s+(.+?)\s+instead[.!?]*$/i,
    /^\s*(?:no|nope|nah)\s*[,;:-]+\s*(.+?)[.!?]*$/i,
    /\bactually[,\s:-]+(.+?)[.!?]*$/i,
    /^\s*(.+?)\s+instead[.!?]*$/i,
    /\brather\s+(?:than\s+.+?[,;]\s*)?(.+)$/i
  ];
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return "";
}

function extractAfter(raw, pattern) {
  const match = raw.match(pattern);
  if (!match) return "";
  const index = (match.index || 0) + match[0].length;
  return raw.slice(index).trim();
}

function isConversationControl(lower) {
  return /^(?:start over|new question|clear context|forget that|reset context|reset conversation|anyway|back to|going back|where were we)\b/.test(lower);
}

function emptyReferenceFrame() {
  return { items: [], accounts: [], people: [], responseIds: [] };
}

function unique(values) {
  return [...new Set((values || []).filter(Boolean))];
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9@&\s.>=<,-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
