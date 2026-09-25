// ======================================================
// CHUCK 3.9.8 - ACTIVE CLAUSE / NEGATION SAFETY
// ======================================================
// Classifies message clauses before business-action routing. Keyword mention is
// not permission to execute an action. Only positively actionable clauses may
// trigger business actions.
// ======================================================

export const CLAUSE_TYPES = Object.freeze({
  ACTIVE_REQUEST: "ACTIVE_REQUEST",
  CONSTRAINT: "CONSTRAINT",
  NEGATED_ACTION: "NEGATED_ACTION",
  QUOTED_TEXT: "QUOTED_TEXT",
  EXAMPLE: "EXAMPLE",
  EXPLANATION: "EXPLANATION",
  META_INSTRUCTION: "META_INSTRUCTION",
  TRANSPORT_METADATA: "TRANSPORT_METADATA"
});

const ACTION_VERBS = "give|show|send|fetch|get|find|open|list|run|post|delete|change|update|upload|download|create|check|tell|compare|rank|calculate|count|break|explain|audit|preview|confirm|schedule|reschedule|cancel|help";
const POSITIVE_REQUEST = new RegExp(
  `^(?:(?:please|now|only)\\s+)*(?:${ACTION_VERBS})\\b|` +
  `^(?:can|could|would|will)\\s+you\\s+(?:please\\s+)?(?:${ACTION_VERBS})\\b|` +
  `^(?:i(?:'d| would)\\s+like|i\\s+(?:want|need))\\s+(?:you\\s+to\\s+)?(?:${ACTION_VERBS})\\b|` +
  "^(?:what|which|who|when|where|how|are|do|does|did|is)\\b",
  "i"
);
const NEGATED = /^(?:please\s+)?(?:do\s+not|don't|dont|never|no\s+(?:production\s+)?(?:writes?|posts?|mutations?|commits?|deletes?|uploads?|changes?|fetch(?:es)?|lookups?))\b|\b(?:must\s+not|should\s+not|cannot|can't|without\s+(?:writing|posting|mutating|deleting))\b/i;
const CONSTRAINT = /^(?:only|read[- ]?only|no\s+production|keep|preserve|avoid|without|must|should|constraint\s*:|rule\s*:)/i;
const EXAMPLE = /^(?:for\s+example|example\s*:|e\.g\.|such\s+as)\b/i;
const META = /\b(?:fresh\s+read[- ]?only\s+qa|qa\b|testing\b|test\s+case|we(?:'re|\s+are)\s+testing|regression\s+(?:test|fixture)|instruction|context\s*:|safety\s+text|do\s+not\s+execute)\b/i;
const EXPLANATION = /^(?:because|this\s+means|that\s+means|the\s+reason|we\s+(?:looked|discussed|tested)|yesterday|earlier|previously)\b/i;

export function analyzeInstructionClauses(text = "") {
  const raw = String(text || "").trim();
  const clauses = splitClauses(raw).map(classifyClause);
  const active = clauses.filter(item => item.type === CLAUSE_TYPES.ACTIVE_REQUEST);
  const negated = clauses.filter(item => item.type === CLAUSE_TYPES.NEGATED_ACTION);
  const ignored = clauses.filter(item => item.type !== CLAUSE_TYPES.ACTIVE_REQUEST);
  return {
    clauses,
    active_request_text: active.map(item => item.text).join(" ").trim(),
    active_requests: active,
    ignored_context_clauses: ignored,
    negated_action_clauses: negated,
    has_active_request: active.length > 0,
    business_action_allowed: active.length > 0 || isBarePositiveBusinessPhrase(raw),
    action_routing_blocked: active.length === 0 && (negated.length > 0 || clauses.some(item => [CLAUSE_TYPES.CONSTRAINT, CLAUSE_TYPES.META_INSTRUCTION, CLAUSE_TYPES.EXAMPLE, CLAUSE_TYPES.QUOTED_TEXT].includes(item.type)))
  };
}

export function isPositiveBusinessActionRequest(contextOrText, conceptPattern = null) {
  const text = typeof contextOrText === "string"
    ? contextOrText
    : String(contextOrText?.text || contextOrText?.activeInstruction || contextOrText?.canonicalHumanText || "");
  const analysis = typeof contextOrText === "object" && contextOrText?.instructionSemantics
    ? contextOrText.instructionSemantics
    : analyzeInstructionClauses(text);
  if (conceptPattern) {
    const regex = conceptPattern instanceof RegExp ? conceptPattern : new RegExp(String(conceptPattern), "i");
    const positiveText = analysis.active_request_text || (analysis.business_action_allowed ? text : "");
    if (!regex.test(positiveText)) return false;
  }
  return analysis.business_action_allowed;
}

function classifyClause(text) {
  const value = stripLeading(text);
  if (!value) return { type: CLAUSE_TYPES.EXPLANATION, text: "" };
  if (isQuoted(value)) return { type: CLAUSE_TYPES.QUOTED_TEXT, text: value };
  if (EXAMPLE.test(value)) return { type: CLAUSE_TYPES.EXAMPLE, text: value };
  if (NEGATED.test(value)) return { type: CLAUSE_TYPES.NEGATED_ACTION, text: value };
  if (META.test(value) && !POSITIVE_REQUEST.test(value)) return { type: CLAUSE_TYPES.META_INSTRUCTION, text: value };
  if (CONSTRAINT.test(value) && !POSITIVE_REQUEST.test(value)) return { type: CLAUSE_TYPES.CONSTRAINT, text: value };
  if (EXPLANATION.test(value) && !POSITIVE_REQUEST.test(value)) return { type: CLAUSE_TYPES.EXPLANATION, text: value };
  if (POSITIVE_REQUEST.test(value) || isBarePositiveBusinessPhrase(value)) return { type: CLAUSE_TYPES.ACTIVE_REQUEST, text: value };
  return { type: CLAUSE_TYPES.EXPLANATION, text: value };
}

function splitClauses(text) {
  if (!text) return [];
  return String(text)
    .split(/\r?\n|(?<=[.!?])\s+(?=[A-Z0-9@])/)
    .flatMap(line => line.split(/\s*;\s*/))
    .map(item => item.trim())
    .filter(Boolean);
}

function isBarePositiveBusinessPhrase(value) {
  const text = String(value || "").trim();
  if (!text || NEGATED.test(text) || META.test(text)) return false;
  return /^(?:full\s+record\s+\S+|account\s+team\s+(?:for\s+)?\S+|accounts?\s+list|chuck\s+version|learning\s+status|show\s+rate\b|qbos?\b|meetings?\b|available\s+slots?\b|line[- ]?card\s+(?:readiness|inventory)|help\b)/i.test(text);
}

function isQuoted(value) {
  const text = String(value || "").trim();
  return (/^[`“"][\s\S]*[`”"]$/).test(text);
}
function stripLeading(value) { return String(value || "").replace(/^[\s•>*-]+/, "").trim(); }
