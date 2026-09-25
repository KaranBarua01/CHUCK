// ======================================================
// CHUCK 3.9.3 - HUMAN SLACK OUTPUT RELIABILITY GUARD
// ======================================================
// Semantic feature responses are validated immediately before Slack delivery.
// Deterministic trusted-agent machine payloads may contain legitimate JSON and
// therefore bypass the human serialization heuristics.
// ======================================================

export const SAFE_OUTPUT_FALLBACK = "Chuck couldn't produce a reliable answer for that request. Nothing was changed. Try the command again or run `why this answer`.";

export function validateSlackOutput(text, { trustedAgent = false } = {}) {
  const value = String(text ?? "");
  const trimmed = value.trim();

  if (!trimmed) return fail("blank-output");
  if (trustedAgent) return { ok: true, reason: "trusted-agent-machine-output" };

  if (/\[object Object\]/i.test(trimmed) || /\[Circular\]/i.test(trimmed)) {
    return fail("internal-object-representation");
  }

  const escapedQuoteCount = countMatches(trimmed, /\\["']/g);
  if (escapedQuoteCount >= 10) return fail("repeated-escaped-quotes");

  // A response that looks like a raw object/array should either be valid JSON
  // or stay inside a fenced code block. Broken structural dumps are unsafe for
  // humans because they can expose partial internal state.
  if (!trimmed.startsWith("```") && /^[\[{]/.test(trimmed)) {
    const structuralCount = countMatches(trimmed, /[{}\[\]:,]/g);
    if (structuralCount >= 6) {
      try {
        JSON.parse(trimmed);
      } catch {
        return fail("broken-json-fragment");
      }
    }
  }

  const nullishCount = countMatches(trimmed, /\b(?:undefined|null)\b/gi);
  if (nullishCount >= 6) return fail("nullish-structural-garbage");

  // Detect runaway repeated serialization/token loops without rejecting normal
  // bullets or scoreboards. Ten identical substantial lines is not a valid
  // Chuck human response.
  const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(line => line.length >= 12);
  const frequencies = new Map();
  for (const line of lines) frequencies.set(line, (frequencies.get(line) || 0) + 1);
  if ([...frequencies.values()].some(count => count >= 10)) {
    return fail("repeated-token-output");
  }

  return { ok: true, reason: "valid" };
}

export function guardSlackOutput(text, options = {}) {
  const source = String(text ?? "");
  const safeText = options?.trustedAgent ? source : sanitizeUnresolvedTemplateTokens(source);
  const validation = validateSlackOutput(safeText, options);
  return {
    ...validation,
    text: validation.ok ? safeText : SAFE_OUTPUT_FALLBACK
  };
}

export function sanitizeUnresolvedTemplateTokens(text) {
  return String(text ?? "")
    // Common Power Automate Slack-mention leak. This belongs to the upstream
    // automation when emitted there, but Chuck must never display it as a real ID.
    .replace(/<@\{[^>\n]*\}>/gi, "ATL mapping missing")
    .replace(/@\{[^}\n]*\}/g, "mapping missing")
    .replace(/\$\{[^}\n]*\}/g, "mapping missing")
    .replace(/\{\{[^}\n]*\}\}/g, "mapping missing")
    .replace(/\b(?:items|outputs)\s*\([^\n)]*\)(?:\?\[[^\]\n]*\])?/gi, "mapping missing");
}

function fail(reason) {
  return { ok: false, reason };
}

function countMatches(text, regex) {
  return [...String(text || "").matchAll(regex)].length;
}
