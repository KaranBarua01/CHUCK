import { runAuditedAI } from '../../ai/usageAudit.js';
// ======================================================
// CHUCK 3.3.0-alpha.2.5 - RESPONSE INTELLIGENCE
// ======================================================
// Transforms what Chuck just said without silently rebuilding business truth.
// LAST_RESPONSE is the visible conversational object; LAST_RESULT remains the
// deterministic business object. AI may rewrite/summarize supplied text, but
// may not add facts, counts, dates, entities, calculations or record IDs.
// ======================================================

import {
  getQfrConfig
} from "../../config.js";

import { formatResolvedPeriod } from "../../presentation/formatters.js";

const MODES = Object.freeze([
  "repeat",
  "summary",
  "shorter",
  "three_lines",
  "three_points",
  "top_n",
  "numbers_only",
  "problems_only",
  "positives_only",
  "management",
  "simple",
  "deeper",
  "explain",
  "meaning",
  "why_matters",
  "recommendation"
]);

export function detectResponseTransformation(text, memory = {}) {
  const lower = normalize(text);
  if (!lower || !(memory?.lastResponse || memory?.responseBase)) return null;

  if (memory?.lastTurnKind === "business" && /^(?:again|repeat that|say that again|repeat it)\.?$/.test(lower)) {
    return request("repeat");
  }

  if (/^(?:summari[sz]e(?: that| this| it)?|summary|quick summary|give me (?:a )?summary|tldr|tl dr|too long(?: chuck)?|what(?:s| is) the summary)\??$/.test(lower)) {
    return request("summary");
  }

  if (/^(?:shorter|make (?:that|it|this) shorter|keep it short|make it brief|brief version|condense (?:that|it|this)|less detail|too much detail)\??$/.test(lower)) {
    return request("shorter");
  }

  const management = lower.match(/^(?:give me\s+(?:the\s+)?)?(?:management|executive|leadership)\s+(?:version|summary|brief)(?:\s+in\s+(\d{1,2})\s+lines?)?\.?$/);
  if (management) return management[1]
    ? request("management", { limit: clamp(Number(management[1]), 1, 10) })
    : request("management");

  const lines = lower.match(/(?:in|give me|make it)\s+(\d{1,2})\s+lines?\b/);
  if (lines) return request("three_lines", { limit: clamp(Number(lines[1]), 1, 10) });

  const points = lower.match(/(?:in|give me|make it|just)\s+(\d{1,2})\s+(?:points?|bullets?)\b/);
  if (points) return request("three_points", { limit: clamp(Number(points[1]), 1, 10) });

  const topN = lower.match(/^(?:give me |show me |just )?(?:the )?top\s+(\d{1,2})(?:\s+(?:only|points?|items?))?\??$/);
  if (topN) return request("top_n", { limit: clamp(Number(topN[1]), 1, 20) });

  if (/^(?:just|only)\s+(?:the\s+)?numbers?\b|^numbers?\s+only\b|^give me just the figures\b|^figures only\b/.test(lower)) {
    return request("numbers_only");
  }

  if (/^(?:only|just|show me|give me)\s+(?:the\s+)?(?:problems?|issues?|risks?|bad news|negatives?|concerns?)\b|^what(?:s| is) wrong\??$/.test(lower)) {
    return request("problems_only");
  }

  if (/^(?:only|just|show me|give me)\s+(?:the\s+)?(?:positives?|good news|wins?|strengths?)\b|^what(?:s| is) good\??$/.test(lower)) {
    return request("positives_only");
  }

  if (/^(?:explain|say|put) (?:that|this|it) (?:simply|in simple language|like im five|like i am five)|^simple version\b|^make it simple\b|^what does that mean in simple language\b/.test(lower)) {
    return request("simple");
  }

  // Response depth model:
  // LEVEL 1 = more detail / detailed / tell me more
  // LEVEL 2 = Explain / go deeper (human reasoning, not methodology)
  if (/^(?:more detail|give me more detail|detailed|detail|expand(?: on that| that| this)?|tell me more|more please)\??$/.test(lower)) {
    return request("deeper", { depthLevel: 1 });
  }

  if (/^(?:explain|go deeper|deep dive(?: on that)?)\??$/.test(lower)) {
    return request("explain", { depthLevel: 2 });
  }

  if (/^(?:what does (?:that|this|it) mean|so what does (?:that|this) mean|what am i supposed to take from that|what(?:s| is) the takeaway)\??$/.test(lower)) {
    return request("meaning");
  }

  if (/^(?:why does (?:that|this|it) matter|why is (?:that|this) important|so what|why should (?:i|we) care)\??$/.test(lower)) {
    return request("why_matters");
  }

  if (/^(?:what should (?:i|we) do(?: about it| next)?|what do you recommend|what(?:s| is) next|what should happen next|give me (?:a )?recommendation|recommended action)\??$/.test(lower)) {
    return request("recommendation");
  }

  return null;
}

export function isResponseTransformation(text, memory = {}) {
  return Boolean(detectResponseTransformation(text, memory));
}

export async function transformLastResponse({ request: transform, memory, env, snapshot = null }) {
  const mode = MODES.includes(transform?.mode) ? transform.mode : "summary";
  const source = String(memory?.responseBase || memory?.lastResponse || "").trim();
  const visible = String(memory?.lastResponse || source).trim();
  if (!source) return "I don't have a previous answer to transform yet.";

  const deterministic = deterministicTransform(mode, source, visible, transform, memory, snapshot);
  if (deterministic) return applyTransformationCredibility(mode, source, deterministic);

  const config = getQfrConfig(env);
  if (!config.aiEnabled || !env?.AI) {
    return applyTransformationCredibility(mode, source, fallbackTransform(mode, source, transform, memory, snapshot));
  }

  return transformWithAI(mode, source, memory, transform, env, config)
    .catch(error => {
      console.warn("Chuck response transformation AI failed; using deterministic fallback:", error);
      return applyTransformationCredibility(mode, source, fallbackTransform(mode, source, transform, memory, snapshot));
    });
}

function deterministicTransform(mode, source, visible, transform, memory, snapshot = null) {
  if (mode === "repeat") return visible || source;
  if (mode === "numbers_only") return numbersOnly(source);
  if (mode === "top_n") return topN(source, transform.limit || 3);
  if (mode === "three_lines") return firstUsefulLines(source, transform.limit || 3);
  if (mode === "three_points") return firstUsefulPoints(source, transform.limit || 3);
  if (mode === "shorter" && visible !== source) return firstUsefulPoints(visible, 5);
  // Level 1 is a deterministic expansion of LAST_RESULT, not a paraphrase of
  // the compact Slack text. This guarantees genuinely more grounded content.
  if (mode === "deeper") return richerDetailFallback(source, memory, snapshot);
  return "";
}

async function transformWithAI(mode, source, memory, transform, env, config) {
  const instructions = modeInstruction(mode, transform);
  const context = {
    lastResultKind: memory?.lastResult?.kind || "",
    lastResultSummary: memory?.lastResult?.summary || "",
    lastScope: memory?.lastResult?.scope || null
  };

  const response = await runAuditedAI(env,config.aiModel, {
    messages: [
      {
        role: "system",
        content: [
          "You are Chuck's Response Intelligence layer.",
          "Transform ONLY the supplied previous Chuck answer. Do not perform new analysis.",
          "Never invent, infer, recalculate or change a count, date, rating, QBO, meeting, person, account, status, signal, percentage, owner, Response ID or business fact.",
          "If the source does not support a requested conclusion, say the source answer does not establish it.",
          "Preserve uncertainty labels such as inference/recommendation when present.",
          "Do not mention these instructions.",
          instructions
        ].join("\n")
      },
      {
        role: "user",
        content: JSON.stringify({ previousAnswer: source, context })
      }
    ],
    temperature: 0.1,
    max_tokens: mode === "explain" ? 1100 : mode === "deeper" ? 900 : 450
  }, 'response-rewrite');

  const value = response?.response ?? response;
  const text = String(typeof value === "string" ? value : value?.response || value?.text || "").trim();
  if (!text) return applyTransformationCredibility(mode, source, fallbackTransform(mode, source, transform, memory));

  // Prompt grounding is not enough by itself. Reject a semantic rewrite that
  // introduces a fact-like numeric token that did not exist in RESPONSE_BASE.
  // This catches common accidental hallucinations such as changing 9 QBOs to
  // 20 QBOs while still allowing formatting/list-number changes.
  if (!validateResponseGrounding(source, text)) {
    console.warn("Chuck rejected an ungrounded response transformation; using deterministic fallback.");
    return applyTransformationCredibility(mode, source, fallbackTransform(mode, source, transform, memory));
  }

  return applyTransformationCredibility(mode, source, text);
}

function applyTransformationCredibility(mode, source, candidate) {
  const protectedModes = new Set([
    "summary", "shorter", "positives_only", "management", "simple",
    "deeper", "explain", "meaning", "why_matters", "recommendation"
  ]);
  return protectedModes.has(String(mode || ""))
    ? preserveCredibilityCaveats(source, candidate, { compact: mode === "shorter" })
    : String(candidate || "");
}

export function preserveCredibilityCaveats(source, candidate, { compact = false } = {}) {
  const src = String(source || "");
  let out = String(candidate || "").trim();
  if (!out) return out;

  if (compact) {
    const smallSample = /very small sample|small sample/i.test(src);
    const coverage = /coverage(?:=| is limited)|eligible meetings? (?:has|have) a final outcome/i.test(src);
    const cautions = [];
    if (smallSample) cautions.push("small samples");
    if (coverage) cautions.push("coverage varies by slot");
    if (cautions.length) {
      const warning = `Caution: ${cautions.join("; ")}.`;
      if (!out.toLowerCase().includes(warning.toLowerCase())) out += `\n${warning}`;
    }
    return out;
  }

  const caveats = src
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .filter(line => /very small sample|coverage is limited|eligible meetings? has a final outcome|eligible meetings? have a final outcome|recorded outcomes?/i.test(line));
  for (const caveat of caveats) {
    if (!out.toLowerCase().includes(caveat.toLowerCase())) out += `\n${caveat}`;
  }
  return out;
}

export function validateResponseGrounding(source, candidate) {
  const allowed = new Set(factNumberTokens(source));
  if (!factNumberTokens(candidate).every(token => allowed.has(token))) return false;

  const sourceLower = String(source || "").toLowerCase();
  const candidateLower = String(candidate || "").toLowerCase();
  const sensitiveTerms = [
    "show", "no show", "cancelled", "rescheduled", "accepted", "not accepted",
    "pending", "nda", "rfq", "meeting", "high signal", "medium signal"
  ];
  for (const term of sensitiveTerms) {
    if (candidateLower.includes(term) && !sourceLower.includes(term)) return false;
  }

  // Reject newly introduced proper-name phrases (common shape for accounts
  // and people) unless they already exist in RESPONSE_BASE.
  for (const phrase of properNamePhrases(candidate)) {
    if (!sourceLower.includes(phrase.toLowerCase())) return false;
  }

  // Single-word accounts/people (for example Orion, Equimin, Steve) need the
  // same protection. Ignore ordinary presentation/sentence-starter words, but
  // reject any other capitalized token that the grounded source never used.
  for (const token of capitalizedEntityTokens(candidate)) {
    if (!sourceLower.includes(token.toLowerCase())) return false;
  }
  return true;
}

function properNamePhrases(value) {
  const ignored = new Set(["Management Summary", "Executive Summary", "Recommended Action", "Chuck Read"]);
  const matches = String(value || "").match(/\b[A-Z][a-z]+(?:\s+[A-Z][A-Za-z&.-]+)+\b/g) || [];
  return [...new Set(matches.filter(item => !ignored.has(item)))];
}

function capitalizedEntityTokens(value) {
  const ignored = new Set([
    "A", "An", "The", "This", "That", "These", "Those", "It", "They", "We", "I",
    "Overall", "However", "Based", "Because", "So", "While", "With", "Without",
    "Management", "Executive", "Summary", "Brief", "Recommendation", "Recommended",
    "Action", "Inference", "Opportunity", "Risk", "Focus", "Key", "Current", "Previous",
    "Selected", "Period", "Source", "Facts", "Calculations", "Patterns", "Evidence",
    "Chuck", "QBOs", "Meetings", "Meeting", "RFQs", "NDAs", "High", "Medium", "Low"
  ]);
  const matches = String(value || "").match(/\b[A-Z][a-z][A-Za-z&.-]*\b/g) || [];
  return [...new Set(matches.filter(token => !ignored.has(token)))];
}

function factNumberTokens(value) {
  return String(value || "")
    .split(/\r?\n/)
    .flatMap(line => {
      // Ignore list ordinals such as "1." or "2)" at the beginning of a line;
      // they are presentation, not a business fact.
      const withoutOrdinal = line.replace(/^\s*(?:[-*]\s*)?\d{1,2}[.)]\s+/, "");
      return withoutOrdinal.match(/\b\d+(?:[.,]\d+)*(?:%|x)?\b/gi) || [];
    })
    .map(token => token.toLowerCase().replace(/,/g, ""));
}

function modeInstruction(mode, transform) {
  if (mode === "summary") return "Return a concise summary containing only the most decision-relevant facts from the source.";
  if (mode === "shorter") return "Rewrite the source substantially shorter while preserving the important facts.";
  if (mode === "three_lines") return `Return at most ${transform.limit || 3} short lines.`;
  if (mode === "three_points") return `Return exactly up to ${transform.limit || 3} concise bullet points, fewer only if the source has fewer supported points.`;
  if (mode === "problems_only") return "Return only problems, risks, declines, weak points, warnings or negative outcomes explicitly supported by the source. If none are stated, say so.";
  if (mode === "positives_only") return "Return only positive outcomes, improvements, strengths or wins explicitly supported by the source. If none are stated, say so.";
  if (mode === "management") return `Return a compact management brief${transform.limit ? ` in at most ${transform.limit} lines` : ""}: what matters, risk/opportunity, and supported next focus. Do not invent recommendations unsupported by the source.`;
  if (mode === "simple") return "Explain the same answer in plain, simple language without changing its facts.";
  if (mode === "deeper") return "Return a richer human version of the same answer. Preserve all useful supported detail from the source, add structure where helpful, and do not invent facts.";
  if (mode === "explain") return "Explain the answer for a human decision-maker. Cover what happened, what stands out, why it matters, risks/caveats, the evidence that matters, and any recommendation already supported by the source. Clearly label inference or recommendation when it is not source fact. Do not discuss internal query methodology unless the source itself is about methodology.";
  if (mode === "meaning") return "Explain the practical takeaway of the supplied answer, grounded only in what it says.";
  if (mode === "why_matters") return "Explain why the supplied findings matter operationally. Clearly label any interpretation as an inference and do not add new factual claims.";
  if (mode === "recommendation") return "Give cautious next actions supported by the supplied answer. Label them as recommendations, not facts. If evidence is insufficient, say what cannot be concluded.";
  return "Summarize the source without adding facts.";
}

function fallbackTransform(mode, source, transform, memory, snapshot = null) {
  if (mode === "repeat") return source;
  if (mode === "summary" || mode === "shorter") return firstUsefulPoints(source, mode === "summary" ? 5 : 3);
  if (mode === "three_lines") return firstUsefulLines(source, transform.limit || 3);
  if (mode === "three_points") return firstUsefulPoints(source, transform.limit || 3);
  if (mode === "numbers_only") return numbersOnly(source);
  if (mode === "top_n") return topN(source, transform.limit || 3);
  if (mode === "problems_only") return polarityFilteredLines(source, "negative", "I don't see an explicit problem in the previous answer.");
  if (mode === "positives_only") return polarityFilteredLines(source, "positive", "I don't see an explicit positive finding in the previous answer.");
  if (mode === "management") return managementFallback(source, transform.limit || 4);
  if (mode === "simple") return firstUsefulPoints(source, 5);
  if (mode === "deeper") return richerDetailFallback(source, memory, snapshot);
  if (mode === "explain") return humanExplanationFallback(source, memory);
  if (mode === "meaning") return `The previous answer says:\n${firstUsefulPoints(source, 4)}`;
  if (mode === "why_matters") return `I can explain the operational implication, but without the AI rewrite layer I won't add interpretation beyond the previous answer:\n${firstUsefulPoints(source, 4)}`;
  if (mode === "recommendation") return "The previous answer does not contain enough deterministic recommendation logic for me to add a new action safely. Ask me a specific business question and I'll analyse it from QFR.";
  return firstUsefulPoints(source, 5);
}

function richerDetailFallback(source, memory = {}, snapshot = null) {
  const lines = usefulLines(source);
  if (!lines.length) return source;
  const result = memory?.lastResult || {};
  const metadata = result?.businessMetadata || result?.metadata || {};
  const frame = result?.referenceFrame || memory?.referenceFrame || {};
  const ids = [...new Set([...(result?.recordIds || []), ...(frame?.responseIds || [])].map(String).filter(Boolean))];
  const evidenceRecords = recordsForIds(snapshot, ids);
  const out = ["*More detail*", ...lines];

  const period = result?.basis?.period || memory?.activePlan?.period || null;
  const dateBasis = result?.basis?.dateBasisLabel || result?.basis?.dateBasis || memory?.activePlan?.dateBasis || "";
  if (period?.startDate || period?.label || dateBasis) {
    out.push("", "*Scope*");
    const periodLabel = formatResolvedPeriod(period);
    if (periodLabel) out.push(`Period: ${periodLabel}`);
    else if (period?.startDate && period?.endDate) out.push(`Period: ${period.startDate} to ${period.endDate}`);
    const accounts = result?.scope?.accounts || memory?.activePlan?.accounts || [];
    const people = result?.scope?.people || memory?.activePlan?.people || [];
    if (accounts.length) out.push(`Accounts: ${accounts.join(", ")}`);
    if (people.length) out.push(`People: ${people.join(", ")}`);
    if (dateBasis) out.push(`Date basis: ${humanDateBasis(dateBasis)}`);
  }

  const byType = Array.isArray(metadata?.byType) ? metadata.byType : [];
  const hasTypeCounts = byType.length || [metadata?.meeting, metadata?.nda, metadata?.rfq].some(value => Number(value) > 0);
  if (hasTypeCounts) {
    const typeRows = byType.length
      ? byType
      : [
          { name: "Meeting", count: Number(metadata?.meeting || 0) },
          { name: "NDA", count: Number(metadata?.nda || 0) },
          { name: "RFQ", count: Number(metadata?.rfq || 0) }
        ];
    out.push("", "*QBO type breakdown*", ...typeRows.map(item => `${item.name} — ${Number(item.count || 0)}`));
  }

  const byAccount = Array.isArray(metadata?.byAccount) ? metadata.byAccount : [];
  if (byAccount.length) {
    out.push("", "*Top accounts*", ...byAccount.slice(0, 10).map(item => `${item.name} — ${Number(item.count || 0)}`));
    if (byAccount.length > 10) out.push(`${byAccount.length - 10} more account${byAccount.length - 10 === 1 ? "" : "s"}.`);
  }

  const bySdr = Array.isArray(metadata?.bySdr) ? metadata.bySdr : [];
  if (bySdr.length) {
    out.push("", "*Top SDR contributors*", ...bySdr.slice(0, 10).map(item => `${item.name} — ${Number(item.count || 0)}`));
  }

  const coeBreakdown = countEvidenceBy(evidenceRecords, row => row.coeName || row?.canonical?.ownership?.coe?.name || row?.canonical?.ownership?.coe?.canonical_name || "Unmapped COE");
  if (coeBreakdown.length) {
    out.push("", "*COE groups*", ...coeBreakdown.slice(0, 8).map(item => `${item.name} — ${item.count}`));
  }

  const fullRows = Array.isArray(result?.fullResultRows) ? result.fullResultRows : [];
  if (!byAccount.length && !bySdr.length && fullRows.length) {
    out.push("", "*Breakdown*", ...fullRows.slice(0, 12).map(row => `${row.group_label || Object.values(row.group || {})[0] || "Result"} — ${compactMetricText(row.metrics)}`));
  }

  if (evidenceRecords.length) {
    out.push("", "*Notable records*", ...evidenceRecords.slice(0, 8).map(detailRecordLine));
    if (evidenceRecords.length > 8) out.push(`${evidenceRecords.length - 8} more retained evidence record${evidenceRecords.length - 8 === 1 ? "" : "s"}.`);
  } else if (ids.length === 0) {
    out.push("", "*Record detail*", "No retained records matched this result, so Account, Company, QBO type, Booked Date, Actual Date, and Response ID details are not available for this result.");
  }

  if (ids.length) {
    out.push("", "*Evidence*", `Retained evidence: ${ids.length} Response ID${ids.length === 1 ? "" : "s"}. Preview: ${ids.slice(0, 12).join(", ")}${ids.length > 12 ? ` … +${ids.length - 12} more` : ""}`);
  }

  return out.join("\n");
}

function recordsForIds(snapshot, ids) {
  if (!snapshot || !ids.length) return [];
  const all = Array.isArray(snapshot.allRecords)
    ? snapshot.allRecords
    : [...(snapshot.meetings || []), ...(snapshot.nonMeetingQbos || [])];
  const wanted = new Set(ids.map(String));
  const byId = new Map();
  for (const row of all) {
    const id = String(row?.responseId || row?.id || "");
    if (wanted.has(id) && !byId.has(id)) byId.set(id, row);
  }
  return ids.map(id => byId.get(String(id))).filter(Boolean);
}

function detailRecordLine(row = {}) {
  const id = row.responseId || row.id || row?.canonical?.identity?.response_id || "NA";
  const account = row.account || row?.canonical?.account?.client_account || "Unmapped account";
  const company = row.company || row?.canonical?.account?.prospect_company || "NA";
  const qboType = row.qboType || row.kind || row?.canonical?.identity?.qbo_type || "NA";
  const booked = row.bookedDate || row.qboAchievementDate || row?.canonical?.meeting?.booked_date || "NA";
  const actual = row.actualDate || row.qboExecutionDate || row?.canonical?.meeting?.actual_date || "";
  return `• Account: ${account} · Company: ${company} · QBO type: ${qboType} · Booked: ${booked}${actual ? ` · Actual: ${actual}` : ""} · Response ID: ${id}`;
}

function countEvidenceBy(rows, keyFn) {
  const counts = new Map();
  for (const row of rows || []) {
    const key = String(keyFn(row) || "").trim();
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function humanDateBasis(value) {
  const text = String(value || "");
  if (/achievement|booked/i.test(text)) return "Booked Date / QBO achievement";
  if (/execution|actual/i.test(text)) return "Actual Date / meeting execution";
  return text;
}

function compactMetricText(metrics = {}) {
  const values = [];
  for (const [key, raw] of Object.entries(metrics || {})) {
    const value = raw && typeof raw === "object" && "value" in raw ? raw.value : raw;
    if (value === null || value === undefined || value === "") continue;
    values.push(`${key.replace(/_/g, " ")}: ${value}`);
  }
  return values.join(" · ") || "result";
}

function humanExplanationFallback(source, memory = {}) {
  const lines = usefulLines(source);
  if (!lines.length) return source;
  const result = memory?.lastResult || {};
  const metadata = result?.businessMetadata || result?.metadata || {};
  const ids = Array.isArray(result?.recordIds) ? [...new Set(result.recordIds.map(String).filter(Boolean))] : [];
  const byAccount = Array.isArray(metadata?.byAccount) ? metadata.byAccount : [];
  const bySdr = Array.isArray(metadata?.bySdr) ? metadata.bySdr : [];
  const byType = Array.isArray(metadata?.byType) ? metadata.byType : [];
  const period = result?.basis?.period || memory?.activePlan?.period || null;
  const dateBasis = result?.basis?.dateBasisLabel || result?.basis?.dateBasis || memory?.activePlan?.dateBasis || "";

  const out = ["*Explanation*", "", "*What happened*", ...lines.slice(0, 6)];

  const standouts = [];
  if (byType.length) standouts.push(`QBO mix: ${byType.slice(0, 4).map(item => `${item.name} ${Number(item.count || 0)}`).join(" · ")}.`);
  if (byAccount.length) standouts.push(`Top account concentration: ${byAccount.slice(0, 3).map(item => `${item.name} ${Number(item.count || 0)}`).join(" · ")}.`);
  if (bySdr.length) standouts.push(`Top SDR contributors: ${bySdr.slice(0, 3).map(item => `${item.name} ${Number(item.count || 0)}`).join(" · ")}.`);
  if (!standouts.length) standouts.push("The retained result does not contain a deeper breakdown beyond the facts shown above.");
  out.push("", "*What stands out*", ...standouts);

  out.push("", "*What it means*", "This describes the observed business activity in the selected scope. It does not by itself prove why the activity happened or establish causation.");
  out.push("", "*What to focus on*", byAccount.length || bySdr.length
    ? "Use the largest retained contributors and the underlying evidence records as the first places to review; that is a review priority, not a new factual claim."
    : "Use the retained facts and Response IDs for follow-up; the result does not support a stronger recommendation without additional evidence.");

  out.push("", "*Evidence*");
  if (period?.label) out.push(`Period: ${period.label}.`);
  else if (period?.startDate && period?.endDate) out.push(`Period: ${period.startDate} to ${period.endDate}.`);
  if (dateBasis) out.push(`Date basis: ${humanDateBasis(dateBasis)}.`);
  out.push(ids.length
    ? `${ids.length} canonical Response ID${ids.length === 1 ? "" : "s"} are retained for audit.`
    : "No individual Response IDs were retained for this aggregate result.");
  return out.join("\n");
}

function managementFallback(source, limit) {
  const candidates = usefulLines(source).filter(line =>
    !/^\*\*?(?:facts|calculations|patterns|evidence|recommended action|chucks read)/i.test(line) &&
    /\b(?:qbos?|meetings?|change|pace|status|signal|risk|accepted|pending|recommended|priorit|owner)\b/i.test(stripMarkdown(line))
  );
  const selected = (candidates.length ? candidates : usefulLines(source).filter(line => !/^\*\*/.test(line))).slice(0, Math.max(1, limit));
  return selected.join("\n") || firstUsefulPoints(source, Math.max(1, limit));
}

function firstUsefulLines(source, limit) {
  const lines = usefulLines(source).slice(0, limit);
  return lines.length ? lines.join("\n") : source.slice(0, 600);
}

function firstUsefulPoints(source, limit) {
  const lines = usefulLines(source)
    .filter(line => !/^\*[^*]+\*$/.test(line))
    .slice(0, limit)
    .map(line => line.replace(/^[-•]\s*/, ""));
  return lines.length ? lines.map(line => `• ${line}`).join("\n") : source.slice(0, 600);
}

function topN(source, limit) {
  const ranked = usefulLines(source).filter(line => /^\*?\d+\.|^\d+\.|^[-•]\s/.test(line));
  const lines = (ranked.length ? ranked : usefulLines(source)).slice(0, limit);
  return lines.join("\n") || source.slice(0, 600);
}

function numbersOnly(source) {
  const lines = usefulLines(source).filter(line => /\d/.test(line));
  return lines.length ? lines.slice(0, 30).join("\n") : "The previous answer did not contain any numeric lines.";
}

function polarityFilteredLines(source, wanted, empty) {
  const lines = usefulLines(source).filter(line => classifyLinePolarity(stripMarkdown(line)) === wanted);
  return lines.length ? lines.slice(0, 20).join("\n") : empty;
}

function classifyLinePolarity(value) {
  const text = String(value || "").toLowerCase();
  if (!text.trim()) return "neutral";

  // Adverse business metrics need direction-aware handling. A higher No Show
  // rate is bad even though generic lexical matching sees both "show" and
  // "increase"; conversely, fewer cancellations is an improvement.
  const adverseSubject = /\b(?:no\s+shows?|cancelled|canceled|declines?|rejections?|not\s+accepted|risks?|problems?|issues?|warnings?|concerns?|failures?|errors?)\b/.test(text);
  const improvingDirection = /\b(?:decreas(?:e|ed|ing)|reduc(?:e|ed|ing)|fell|falling|dropped?|lower(?:ed)?|down|improv(?:e|ed|ing)|better)\b/.test(text);
  const worseningDirection = /\b(?:increas(?:e|ed|ing)|rose|rising|grew|growth|higher|up|wors(?:e|ened|ening)|more)\b/.test(text);

  if (adverseSubject) {
    if (improvingDirection && !worseningDirection) return "positive";
    return "negative";
  }

  const explicitNegative = /\b(?:down|declin(?:e|ed|ing)|drop(?:ped|ping)?|fall|fell|lower|weak|risk|problem|issue|warning|negative|below|worst|concern|not accepted|no current requirement|rejected|failed|failure)\b/.test(text);
  if (explicitNegative) return "negative";

  const explicitPositive = /\b(?:improv(?:e|ed|ing)|increase(?:d|ing)?|growth|strong|positive|high signal|best|above|win|good|accepted|rfq|nda|success(?:ful)?|show rate)\b/.test(text);
  return explicitPositive ? "positive" : "neutral";
}

function filteredLines(source, regex, empty) {
  const lines = usefulLines(source).filter(line => regex.test(stripMarkdown(line)));
  return lines.length ? lines.slice(0, 20).join("\n") : empty;
}

function usefulLines(source) {
  return String(source || "")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !/^_Source:/.test(line));
}

function stripMarkdown(value) {
  return String(value || "").replace(/[*_`~]/g, "");
}

function request(mode, extra = {}) {
  return { mode, ...extra };
}

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number(value || min)));
}
