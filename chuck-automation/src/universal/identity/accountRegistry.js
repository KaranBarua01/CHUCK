// ======================================================
// CHUCK 3.9.6 - CANONICAL QFR ACCOUNT RESOLVER
// ======================================================
// QFR active Account values are authoritative. User input and canonical names
// pass through the same deterministic normalization function. Unresolved or
// ambiguous constraints never broaden into a global query.
// ======================================================

import { normalizeName } from "../../brains/truth/mapping.js";
import { activeAccountMasterAliases } from "./accountMaster.js";
import { resolvePersonIdentity } from "./personSemantics.js";

const LEGAL_SUFFIXES = new Set([
  "inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation",
  "co", "company", "plc", "lp", "llp"
]);
const SHORT_ALIAS_LENGTH = 4;
const APPROVED_OPERATIONAL_ALIASES = Object.freeze({
  "tennessee tool and engineering": "TTE",
  "tennessee tool & engineering": "TTE",
  "machine tek": "Machinetek"
});
const REGISTRY_CACHE = new WeakMap();
const ENTITY_NOISE = new Set([
  "chuck", "give", "show", "find", "tell", "me", "my", "the", "a", "an",
  "available", "availability", "slots", "slot", "time", "times", "meetings", "meeting", "qbos", "qbo",
  "after", "before", "between", "from", "to", "on", "for", "today", "tomorrow", "yesterday",
  "this", "last", "previous", "next", "week", "weeks", "month", "months", "days", "day",
  "please", "what", "when", "which", "are", "is", "do", "does", "have", "has", "achieved",
  "booked", "actual", "date", "report", "why", "how", "about", "in", "of", "all",
  "sdr", "account", "accounts", "client", "clients", "management", "brief", "story", "happened", "happening", "performance",
  "break", "breakdown", "into", "used", "field", "fields", "rating", "ratings", "average", "avg",
  "coe", "apm", "atl", "tl", "owner", "owners", "team", "lead", "top", "bottom", "rank", "ranking"
]);

export function normalizeAccountKey(value) {
  let text = String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/\+/g, " and ")
    .replace(/&/g, " and ")
    .replace(/[._,/\\()\[\]{}:;!?"']/g, " ")
    .replace(/[-–—]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let tokens = text.split(" ").filter(Boolean);
  // Strip legal organization suffixes only from the tail. "Group" is
  // deliberately not a generic suffix.
  while (tokens.length > 1 && LEGAL_SUFFIXES.has(tokens.at(-1))) tokens.pop();
  text = tokens.join(" ")
    .replace(/\band\b/g, "and")
    .replace(/\s+/g, " ")
    .trim();
  return text;
}

export function buildAccountRegistry(snapshot = {}) {
  if (snapshot && typeof snapshot === "object" && REGISTRY_CACHE.has(snapshot)) return REGISTRY_CACHE.get(snapshot);
  const accounts = unique((snapshot.accounts || []).map(clean).filter(Boolean));
  const canonicalExact = new Map(accounts.map(account => [account.toLowerCase(), account]));
  const normalizedIndex = new Map();
  const aliasIndex = new Map();

  const addNormalized = (key, canonical) => {
    if (!key || !canonical) return;
    if (!normalizedIndex.has(key)) normalizedIndex.set(key, []);
    const list = normalizedIndex.get(key);
    if (!list.includes(canonical)) list.push(canonical);
  };
  for (const account of accounts) addNormalized(normalizeAccountKey(account), account);

  const addAlias = (alias, canonical, source = "approved_alias") => {
    const canonicalMatch = accounts.find(item => item.toLowerCase() === String(canonical || "").trim().toLowerCase());
    if (!canonicalMatch) return;
    const key = normalizeAccountKey(alias);
    if (!key) return;
    if (!aliasIndex.has(key)) aliasIndex.set(key, []);
    const values = aliasIndex.get(key);
    if (!values.some(item => item.canonical === canonicalMatch)) values.push({ canonical: canonicalMatch, source });
  };

  for (const [alias, canonical] of Object.entries(snapshot.accountAliases || {})) addAlias(alias, canonical, "approved_alias");
  for (const [alias, canonical] of Object.entries(APPROVED_OPERATIONAL_ALIASES)) addAlias(alias, canonical, "approved_alias");
  for (const item of activeAccountMasterAliases(snapshot)) addAlias(item.alias, item.canonical_account, "account_master_active");

  // Generate safe aliases from the live account universe. Generated aliases
  // are accepted only when they identify exactly one current account.
  const generated = new Map();
  const propose = (alias, canonical) => {
    const key = normalizeAccountKey(alias);
    if (!key || key.length < 3) return;
    if (!generated.has(key)) generated.set(key, new Set());
    generated.get(key).add(canonical);
  };
  for (const account of accounts) {
    const key = normalizeAccountKey(account);
    const tokens = key.split(" ").filter(Boolean);
    if (tokens.length > 1) {
      propose(tokens[0], account);
      propose(tokens.join(""), account);
      if (tokens.length > 2) propose(`${tokens[0]} ${tokens.slice(1).map(token => token[0]).join("")}`, account);
    }
  }
  for (const [aliasKey, canonicals] of generated.entries()) {
    if (canonicals.size === 1) addAlias(aliasKey, [...canonicals][0], "generated_safe_alias");
  }

  const registry = { accounts, canonicalExact, normalizedIndex, aliasIndex, shortAliasLength: SHORT_ALIAS_LENGTH };
  if (snapshot && typeof snapshot === "object") REGISTRY_CACHE.set(snapshot, registry);
  return registry;
}

export function resolveAccountReference(text, snapshot = {}, options = {}) {
  const registry = buildAccountRegistry(snapshot);
  const raw = cleanCandidate(text);
  if (!raw) return notFound(raw);

  // A. Exact canonical string.
  const exact = registry.canonicalExact.get(raw.toLowerCase());
  if (exact) return matchedResult(raw, normalizeAccountKey(raw), exact, "exact", 1);

  // B/C. Exact normalized key, with collision-aware ambiguity.
  const normalized = normalizeAccountKey(raw);
  const normalizedMatches = registry.normalizedIndex.get(normalized) || [];
  if (normalizedMatches.length === 1) return matchedResult(raw, normalized, normalizedMatches[0], "normalized_exact", 1);
  if (normalizedMatches.length > 1) return ambiguousResult(raw, normalized, normalizedMatches, "normalized_exact");

  // Approved alias registry only; never infer account identity from email,
  // domain, prospect company, documents or unrelated context.
  const aliasMatches = (registry.aliasIndex.get(normalized) || []).map(item => item.canonical);
  const aliasUnique = unique(aliasMatches);
  if (aliasUnique.length === 1) return matchedResult(raw, normalized, aliasUnique[0], "approved_alias", 1);
  if (aliasUnique.length > 1) return ambiguousResult(raw, normalized, aliasUnique, "approved_alias");

  // If a complete business sentence was supplied, find canonical/normalized
  // phrase evidence inside it before considering typo recovery.
  const phraseHits = exactAccountHits(raw, registry);
  if (phraseHits.length === 1) return matchedResult(raw, normalizeAccountKey(phraseHits[0]), phraseHits[0], "normalized_exact", 1);
  if (phraseHits.length > 1) return ambiguousResult(raw, normalized, phraseHits, "normalized_exact");

  // Backwards-compatible typo repair is restricted to explicit, sufficiently
  // long entity phrases and requires a unique margin. It is disabled when
  // allowFuzzy=false and is never used for short tokens such as DPI/TTE.
  const allowFuzzy = options.allowFuzzy !== false;
  const threshold = Number(options.threshold ?? 0.70);
  const gapThreshold = Number(options.gapThreshold ?? 0.10);
  const phrase = likelyEntityPhrase(normalizeName(raw));
  const compactPhrase = compact(phrase);
  if (allowFuzzy && compactPhrase.length >= 4 && isLikelyAccountSpan(phrase)) {
    const scored = registry.accounts
      .map(account => ({ account, score: similarity(compactPhrase, compact(normalizeAccountKey(account))) }))
      .sort((a, b) => b.score - a.score);
    const best = scored[0];
    const second = scored[1];
    if (best && best.score >= threshold && best.score - (second?.score || 0) >= gapThreshold) {
      return matchedResult(raw, normalized, best.account, "fuzzy", best.score);
    }
    const suggestions = scored.filter(item => item.score >= 0.50).slice(0, 3).map(item => item.account);
    return { ...notFound(raw), suggestions, confidence: Number(best?.score || 0), second_candidate_confidence: Number(second?.score || 0), clarification_required: suggestions.length > 0 };
  }

  return notFound(raw);
}

export function resolveAccountReferences(text, snapshot = {}, { allowMultiple = true } = {}) {
  const registry = buildAccountRegistry(snapshot);
  const hits = exactAccountHits(String(text || ""), registry);
  if (!hits.length) {
    const explicit = extractExplicitAccountCandidate(text, snapshot);
    if (explicit.explicit && explicit.resolution.matched) hits.push(explicit.resolution.account);
  }
  return allowMultiple ? unique(hits) : unique(hits).slice(0, 1);
}

export function extractExplicitAccountCandidate(text, snapshot = {}) {
  const raw = String(text || "").trim();
  if (!raw) return { explicit: false, phrase: "", resolution: notFound("") };

  // Entire text itself may be an account reference, including legal suffixes,
  // but only when the turn is actually account-like. Analytical scaffolding
  // such as `including zero-QBO accounts` must never become a fake filter just
  // because a similarly named canonical account exists.
  if (looksLikeStandaloneAccountReference(raw)) {
    const whole = resolveAccountReference(raw, snapshot, { allowFuzzy: false });
    if (whole.status !== "not_found") return { explicit: true, phrase: raw, resolution: whole };
  }

  const patterns = [
    // "slots available for DPI", "time slots for DPI", "available slots for DPI".
    { re: /\b(?:available\s+)?(?:time\s+)?slots?\b.*?\bfor\s+(.+?)(?=\s+(?:on|at|after|before|between|from|today|tomorrow|yesterday|this|last|next|in|by|et|ct|mt|pt|est|cst|mst|pst)\b|[?.!]|$)/i, unresolved: true },
    // "DPI slots September 15".
    { re: /^(.+?)\s+(?:available\s+)?(?:time\s+)?slots?\b/i, unresolved: true },
    // "meetings tomorrow for DPI".
    { re: /\bmeetings?\b.*?\bfor\s+(.+?)(?=\s+(?:on|at|after|before|between|from|today|tomorrow|yesterday|this|last|next|in|by)\b|[?.!]|$)/i, unresolved: true },
    // Explicit account/client assignment.
    { re: /\b(?:account|client)\s*(?:is|=|:)\s*(.+?)(?=\s+(?:on|at|after|before|between|from|today|tomorrow|yesterday|this|last|next|in|with|where|by)\b|[?.!]|$)/i, unresolved: true },
    { re: /\b(?:what(?:'s| is)?\s+(?:going\s+on\s+with|about)|how\s+is|how\s+are)\s+(.+?)(?=\s+(?:doing|performing|on|in|this|last|next|during|for)\b|[?.!]|$)/i, unresolved: false },
    { re: /\b(?:qbos?|performance|ratings?|calls?|rfqs?|ndas?)\b[^?.!\n]*?\b(?:for|of)\s+(.+?)(?=\s+(?:on|at|after|before|between|from|today|tomorrow|yesterday|this|last|next|in|with|where|by)\b|[?.!]|$)/i, unresolved: true }
  ];

  for (const candidate of patterns) {
    const match = raw.match(candidate.re);
    if (!match) continue;
    const phrase = cleanCandidate(match[1]);
    // Meeting-status language can syntactically contain "for <phrase>"
    // without naming an account (for example "waiting for a new reschedule
    // date"). Keep that grammar out of account resolution so an operational
    // status constraint cannot become a fake required account filter.
    if (isMeetingStatusGrammarSpan(phrase, raw)) continue;
    if (!isLikelyAccountSpan(phrase)) continue;
    const resolution = resolveAccountReference(phrase, snapshot, { allowFuzzy: true });
    if (resolution.matched || resolution.status === "ambiguous") return { explicit: true, phrase, resolution };
    if (matchesKnownPerson(phrase, snapshot)) continue;
    if (candidate.unresolved) return { explicit: true, phrase, resolution };
  }
  return { explicit: false, phrase: "", resolution: notFound("") };
}

function exactAccountHits(text, registry) {
  const raw = String(text || "");
  const normalizedSentence = normalizeAccountKey(raw);
  const hits = [];
  const push = value => { if (value && !hits.includes(value)) hits.push(value); };

  for (const account of registry.accounts) {
    const rawCanonical = normalizeName(account);
    const key = normalizeAccountKey(account);
    if (containsPhrase(normalizeName(raw), rawCanonical) || containsPhrase(normalizedSentence, key)) push(account);
  }
  for (const [aliasKey, entries] of registry.aliasIndex.entries()) {
    if (!containsPhrase(normalizedSentence, aliasKey)) continue;
    for (const entry of entries) push(entry.canonical);
  }
  return hits;
}

function matchedResult(input, normalized, canonical, method, confidence) {
  return {
    input_text: input,
    normalized_input: normalized,
    status: "matched",
    canonical_account: canonical,
    candidates: [canonical],
    method,
    confidence,
    // Backwards-compatible fields.
    matched: true,
    account: canonical,
    matchedSpan: input,
    matchType: method,
    suggestions: []
  };
}
function ambiguousResult(input, normalized, candidates, method) {
  const uniqueCandidates = unique(candidates);
  return {
    input_text: input,
    normalized_input: normalized,
    status: "ambiguous",
    canonical_account: "",
    candidates: uniqueCandidates,
    method,
    confidence: 0,
    matched: false,
    account: "",
    matchedSpan: input,
    matchType: "ambiguous",
    suggestions: uniqueCandidates
  };
}
function notFound(input) {
  return {
    input_text: input,
    normalized_input: normalizeAccountKey(input),
    status: "not_found",
    canonical_account: "",
    candidates: [],
    method: "",
    confidence: 0,
    matched: false,
    account: "",
    matchedSpan: input,
    matchType: "no-match",
    suggestions: []
  };
}

function matchesKnownPerson(value, snapshot = {}) {
  const normalized = normalizeName(value);
  if (!normalized) return false;
  for (const person of snapshot.people || []) {
    if (normalizeName(person?.sdrName || person?.name || "") === normalized) return true;
  }
  for (const [alias, canonical] of Object.entries(snapshot.personAliases || {})) {
    if (normalizeName(alias) === normalized || normalizeName(canonical) === normalized) return true;
  }
  for (const values of Object.values(snapshot?.organization?.roleMembers || {})) {
    if ((values || []).some(name => normalizeName(name) === normalized)) return true;
  }
  for (const aliases of Object.values(snapshot?.organization?.roleAliases || {})) {
    for (const [alias, canonical] of Object.entries(aliases || {})) {
      if (normalizeName(alias) === normalized || normalizeName(canonical) === normalized) return true;
    }
  }
  const resolution = resolvePersonIdentity(value, snapshot);
  return ["MATCHED", "AMBIGUOUS", "ROLE_AMBIGUOUS"].includes(String(resolution?.status || ""));
}

function isMeetingStatusGrammarSpan(value, fullText = "") {
  const phrase = normalizeName(value);
  const text = normalizeName(fullText);
  if (!/\bmeetings?\b/.test(text)) return false;
  if (!/\b(?:reschedul|verdict|status)\w*\b/.test(text)) return false;
  return /^(?:a|the)?\s*(?:new|different|another|replacement)?\s*(?:reschedul(?:e|ed|ing)?\s+)?(?:meeting\s+)?date$/i.test(phrase) ||
    /^(?:a|the)?\s*(?:verdict|status)\s+update$/i.test(phrase);
}

function looksLikeStandaloneAccountReference(value) {
  const normalized = normalizeName(value);
  if (!normalized || normalized.length > 100) return false;
  return !/\b(?:qbos?|meetings?|ratings?|calls?|rfqs?|ndas?|slots?|availability|performance|rank|show|list|every|each|all|including|include|group(?:ed)?|breakdown|this\s+month|last\s+month|next\s+month|this\s+week|last\s+week|today|tomorrow|yesterday|20\d{2})\b/i.test(normalized);
}

function isLikelyAccountSpan(value) {
  const normalized = normalizeName(value);
  if (!normalized || looksTemporalOrGeneric(normalized)) return false;
  const tokens = normalized.split(" ").filter(Boolean);
  if (!tokens.length) return false;
  const genericTokens = new Set([
    ...ENTITY_NOISE, "each", "every", "period", "periods", "lowest", "highest", "better", "best", "worst",
    "performing", "performed", "overall", "comparison", "compare", "pace", "rate", "rates", "total", "totals",
    "exact", "range", "ranges", "complete", "full", "list", "lists", "using", "sent", "chatgpt",
    "eastern", "central", "mountain", "pacific"
  ]);
  const semantic = tokens.filter(token => !genericTokens.has(token) && !isMonth(token) && !isZone(token) && !/^20\d{2}$/.test(token) && !/^\d+$/.test(token));
  if (!semantic.length) return false;
  if (/^(?:give|show|tell|find|get|list|please|can|could|would|what|which|where|when|how)\b/.test(normalized)) return false;
  return true;
}
function containsPhrase(text, phrase) {
  if (!text || !phrase) return false;
  const escaped = escapeRegExp(phrase).replace(/\\ /g, "\\s+");
  return new RegExp(`(?:^|\\s)${escaped}(?=$|\\s)`, "i").test(text);
}
function likelyEntityPhrase(query) {
  return String(query || "").split(" ").filter(token => token && !ENTITY_NOISE.has(token) && !/^\d/.test(token) && !isMonth(token) && !isZone(token)).join(" ").trim();
}
function cleanCandidate(value) {
  return String(value || "").replace(/[?.,;:]+$/g, "").replace(/\s+/g, " ").trim();
}
function looksTemporalOrGeneric(value) {
  const normalized = normalizeName(value);
  if (!normalized) return true;
  return /^(?:today|tomorrow|yesterday|this week|last week|next week|this month|last month|next month|all|everyone|team|company|companies|account|accounts|client|clients)$/.test(normalized) || /^(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+20\d{2})?$/.test(normalized) || /^20\d{2}(?:\s|$)/.test(normalized);
}
function compact(value) { return normalizeAccountKey(value).replace(/\band\b/g, "").replace(/\s+/g, ""); }
function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const distance = levenshtein(a, b);
  return Math.max(0, 1 - distance / Math.max(a.length, b.length));
}
function levenshtein(a, b) {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  const current = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) previous[j] = current[j];
  }
  return previous[b.length];
}
function isMonth(token) { return /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/.test(token); }
function isZone(token) { return /^(?:et|est|edt|ct|cst|cdt|mt|mst|mdt|pt|pst|pdt|ist|eastern|central|mountain|pacific)$/.test(token); }
function escapeRegExp(value) { return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function clean(value) { return String(value ?? "").trim(); }
function unique(values) { return [...new Set((values || []).filter(Boolean))]; }
