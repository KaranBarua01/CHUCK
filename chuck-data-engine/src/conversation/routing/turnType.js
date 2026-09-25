// ======================================================
// CHUCK 3.9.8.5 - TURN TYPE CLASSIFICATION
// ======================================================
// Conversation state is advisory. The current turn is classified before
// stale analytical state is allowed to influence planning or execution.
// ======================================================

import { classifyControlCommand } from './controlCommandRegistry.js';
import { analyzeInstructionClauses } from '../../core/instructionSemantics.js';

export const TURN_TYPES = Object.freeze({
  NEW_QUERY: 'NEW_QUERY',
  FOLLOWUP_PLAN_EDIT: 'FOLLOWUP_PLAN_EDIT',
  RESULT_EXPANSION: 'RESULT_EXPANSION',
  RECORD_DRILLDOWN: 'RECORD_DRILLDOWN',
  EXPLANATION_REQUEST: 'EXPLANATION_REQUEST',
  AUDIT_REQUEST: 'AUDIT_REQUEST',
  CONTROL_COMMAND: 'CONTROL_COMMAND',
  CLARIFICATION_RESPONSE: 'CLARIFICATION_RESPONSE',
  META_CONTEXT: 'META_CONTEXT',
  CONVERSATION: 'CONVERSATION'
});

export function classifyTurnType(text, state = {}) {
  const raw = String(text || '').trim();
  const value = normalize(raw);
  if (!value) return TURN_TYPES.CONVERSATION;

  if (/^(?:audit\s+this\s+answer|full\s+audit|show\s+the\s+audit|machine\s+payload|raw\s+json|agent\s+view|bot\s+view|debug\s+details?)$/i.test(raw)) {
    return TURN_TYPES.AUDIT_REQUEST;
  }
  if (/^(?:why(?:\s+this\s+answer)?\??|explain\s+this\s+answer|how\s+did\s+you\s+calculate\s+(?:that|this)\??|method(?:ology)?|source)$/i.test(raw)) {
    return TURN_TYPES.EXPLANATION_REQUEST;
  }
  if (classifyControlCommand(raw)) return TURN_TYPES.CONTROL_COMMAND;
  if (/^(?:show\s+all|show\s+everything|full\s+list|complete\s+list)$/i.test(raw)) {
    return TURN_TYPES.RESULT_EXPANSION;
  }
  if (/^(?:next|previous|prev)\s+20$/i.test(raw)) {
    return TURN_TYPES.RECORD_DRILLDOWN;
  }
  // A sentence-initial "Show meetings ..." with its own date/period is a
  // complete display request, not a drill-down into LAST_RESULT.
  if (/^show\s+(?:all\s+)?meetings?\b/.test(value) && hasExplicitMeetingPeriod(value)) {
    return TURN_TYPES.NEW_QUERY;
  }
  if (isRecordDrilldown(value)) return TURN_TYPES.RECORD_DRILLDOWN;
  if (isPlanEdit(value)) return TURN_TYPES.FOLLOWUP_PLAN_EDIT;

  // Previous-answer transformations are conversational follow-ups, not
  // meta/no-action statements. Keep this check before instruction semantics
  // so phrases such as "only the problems" cannot be swallowed by the
  // generic META_CONTEXT gate.
  if (isExplicitResponseTransformation(value)) return TURN_TYPES.CONVERSATION;

  const semantics = analyzeInstructionClauses(raw);
  if (isMetaOnly(raw, semantics)) return TURN_TYPES.META_CONTEXT;

  // Role-deictic ownership questions are contextual when an active business
  // plan exists. Example: `who handles Acro?` -> `who is that COE?`. Treating
  // the second turn as NEW_QUERY discards the account before the conversation
  // resolver can bind `that COE` to the active ownership topic.
  if (state?.hasActivePlan && /^(?:who\s+is\s+)?(?:that|this|the)\s+(?:coe|apm|owner|tl|team\s+lead|atl)\b/.test(value)) {
    return TURN_TYPES.CONVERSATION;
  }

  // Strong, complete current-turn questions always outrank prior state.
  if (isStandaloneBusinessQuestion(value)) return TURN_TYPES.NEW_QUERY;

  if (state?.hasPending && isShortClarification(value)) return TURN_TYPES.CLARIFICATION_RESPONSE;
  return TURN_TYPES.CONVERSATION;
}

export function isStandaloneBusinessQuestion(text) {
  const value = normalize(text);
  const domain = /\b(?:qbos?|qualified business opportunit(?:y|ies)|meetings?|ratings?|show\s*rate|no\s*shows?|outcomes?|accounts?|sdrs?|coe|apm|atl|team\s+leads?|tls?|rfqs?|ndas?|slots?|availability|call summaries?|data quality)\b/.test(value);
  if (!domain) return false;

  // Explicit deictic/contextual follow-ups do not become a new query.
  if (/^(?:what|how)\s+about\b|^and\b|^same\s+(?:thing\s+)?for\b|^do\s+the\s+same\b|^(?:just|only)\b/.test(value)) return false;
  if (/^(?:show|give|list)\s+(?:me\s+)?(?:those|them|the\s+ones|that)\b|^which\s+ones\b/.test(value)) return false;
  if (/\b(?:those|these|them|that result|that number|same result|same account|same person)\b/.test(value) && !hasExplicitIndependentSubject(value)) return false;

  if (/^(?:qbos?|meetings?|ratings?|show\s*rate|no\s*shows?|outcomes?|account\s+team|accounts?|availability|slots?)\b/.test(value)) return true;

  return /^(?:how\s+many|how\s+(?:is|are|was|were|did)|what\s+(?:is|are|was|were|did)|which\b|who\b|when\b|where\b|are\b|does\b|do\b|did\b|show\b|give\b|list\b|compare\b|rank\b|tell\s+me\b|analy[sz]e\b|for\s+all\b|across\b)/.test(value) || value.endsWith('?');
}


function isExplicitResponseTransformation(value) {
  return /^(?:(?:only|just|show me|give me)\s+(?:the\s+)?(?:problems?|issues?|risks?|bad news|negatives?|concerns?|positives?|good news|wins?|strengths?)|what(?:s| is)\s+(?:wrong|good)\??)$/.test(value);
}

function isPlanEdit(value) {
  return /^(?:break\s+(?:that|it)\s+down|group\s+(?:that|it|them)|sort\s+(?:that|it|them)|rank\s+(?:that|it|them)|by\s+(?:account|sdr|coe|apm|atl|tl|day|week|month|year)|use\s+(?:booked|actual)\s+date|same\s+(?:thing\s+)?by)\b/.test(value);
}

function isRecordDrilldown(value) {
  return /^(?:show|give|list)\s+(?:me\s+)?(?:the\s+)?(?:underlying|source|exact)?\s*(?:records?|rows?|meetings?)\b/.test(value) ||
    /^(?:which|what)\s+(?:exact\s+)?records?\b/.test(value) ||
    /^(?:give|show)\s+(?:me\s+)?(?:the\s+)?evidence\b/.test(value) ||
    /\b(?:records?|rows?)\s+(?:behind|made|supporting)\s+(?:that|this|the)\b/.test(value);
}

function hasExplicitMeetingPeriod(value) {
  return /\b(?:today|tomorrow|yesterday|this\s+(?:day|week|month)|last\s+(?:day|week|month)|next\s+(?:day|week|month)|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|20\d{2}[-/]\d{1,2}[-/]\d{1,2})\b/.test(value);
}

function isMetaOnly(raw, semantics) {
  const value = normalize(raw);
  if (/\b(?:no business action (?:is )?requested|do not execute|context only|qa context only|for context only|example only|do not run (?:a|any) business)\b/.test(value)) return true;
  if (semantics?.has_active_request) return false;
  return Boolean(semantics?.action_routing_blocked && (semantics?.ignored_context_clauses?.length || semantics?.negated_action_clauses?.length));
}

function isShortClarification(value) {
  return value.split(/\s+/).length <= 12 && !/[?]/.test(value);
}

function hasExplicitIndependentSubject(value) {
  return /\b(?:for|where|of)\s+[a-z0-9&.' -]{2,60}\b/.test(value);
}

function normalize(value) {
  return String(value || '').trim().toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ');
}
