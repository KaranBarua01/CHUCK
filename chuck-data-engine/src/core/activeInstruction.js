// ======================================================
// CHUCK 3.9.6.5 - ACTIVE HUMAN INSTRUCTION EXTRACTION
// ======================================================
// Humans often paste prior commands/results before stating a new request.
// This module conservatively separates historical/quoted context from the
// current instruction. It only shortens a message when there is positive
// evidence that an earlier segment is context and a later segment is the
// present directive. It is NOT a general command regex router.
// ======================================================

const HISTORICAL_CUE = /\b(?:yesterday|earlier|previously|before|last\s+time|we\s+(?:looked|asked|ran|checked|discussed)|i\s+(?:asked|ran|said|used)|chuck\s+(?:gave|returned|said|showed)|previous\s+(?:answer|result|query|command)|earlier\s+(?:answer|result|query|command)|ignore\s+(?:the\s+)?(?:earlier|previous)|example|for\s+context|context\s*:)/i;
const CURRENT_MARKER = /^(?:now\b|today\b|this\s+time\b|instead\b|actually\b|please\b|can\s+you\b|could\s+you\b|would\s+you\b|give\s+me\b|show\s+me\b|show\b|tell\s+me\b|run\b|check\b|find\b|list\b|compare\b|rank\b|which\b|what\b|when\b|where\b|how\b|full\s+record\b|help\b|chuck\s+version\b|learning\s+status\b|coe[_\s-]*cleaner\b|cleaner\b|accounts?\s+list\b|qbos?\b|meetings?\b|show\s+rate\b|available\s+slots?\b)/i;

export function extractActiveUserInstruction(text) {
  const original = normalizeWhitespacePreservingLines(text);
  if (!original) return result("", "", "empty");

  const segments = segmentMessage(original);
  if (segments.length < 2) return result(original, "", "single-segment");

  let selected = -1;
  for (let index = 1; index < segments.length; index += 1) {
    const previous = segments.slice(0, index).map(item => item.text).join("\n");
    const current = segments[index].text.trim();
    if (!CURRENT_MARKER.test(stripLeadingPunctuation(current))) continue;
    if (!hasContextEvidence(previous)) continue;
    selected = index;
  }

  if (selected < 0) return result(original, "", "no-context-boundary");

  const activeText = segments.slice(selected).map(item => item.text.trim()).filter(Boolean).join(" ").trim();
  const discardedContext = segments.slice(0, selected).map(item => item.text.trim()).filter(Boolean).join("\n").trim();
  if (!activeText) return result(original, "", "empty-active-candidate");

  return result(activeText, discardedContext, "context-then-current-instruction");
}

function segmentMessage(text) {
  const lines = String(text || "").split(/\r?\n/).map(item => item.trim()).filter(Boolean);
  const segments = [];

  for (const line of lines) {
    // A line may itself contain prose followed by the current directive.
    // Sentence splitting is deliberately conservative around dates/initials.
    const sentenceParts = line.split(/(?<=[.!?])\s+(?=(?:Now|Instead|Actually|Please|Can|Could|Would|Give|Show|Tell|Run|Check|Find|List|Compare|Rank|Which|What|When|Where|How|Full|Help|Chuck|Learning|COE|Cleaner|Accounts?|QBOs?|Meetings?|Available)\b)/i);
    for (const part of sentenceParts) {
      const value = part.trim();
      if (value) segments.push({ text: value });
    }
  }
  return segments;
}

function hasContextEvidence(value) {
  const text = String(value || "");
  if (HISTORICAL_CUE.test(text)) return true;
  // Backtick/quote-wrapped command-like material is contextual only when it is
  // followed by a later explicit directive; quoted human prose alone is kept.
  return /[`“”"](?:[^`“”"]{1,200})(?:qbos?|full\s+record|accounts?\s+list|show\s+rate|help|meetings?)(?:[^`“”"]{0,200})[`“”"]/i.test(text);
}

function normalizeWhitespacePreservingLines(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(line => line.replace(/[\t ]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

function stripLeadingPunctuation(value) {
  return String(value || "").replace(/^[\s:;,\-–—]+/, "").trim();
}

function result(activeText, discardedContext, reason) {
  return {
    activeText: String(activeText || "").trim(),
    discardedContext: String(discardedContext || "").trim(),
    changed: Boolean(discardedContext),
    reason
  };
}
