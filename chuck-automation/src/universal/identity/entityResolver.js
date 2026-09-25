// ======================================================
// CHUCK 3.9.9 - CENTRAL TYPED ENTITY RESOLVER
// ======================================================
// One deterministic resolver boundary for people/accounts used by planning,
// filter safety and conversation follow-ups. It never broadens an unresolved
// explicit entity into an organization-wide query.
// ======================================================

import { normalizeName } from "../../brains/truth/mapping.js";
import {
  buildCanonicalPersonRegistry,
  resolvePersonIdentity,
  PERSON_STATUSES
} from "./personSemantics.js";
import {
  buildAccountRegistry,
  normalizeAccountKey,
  resolveAccountReference
} from "./accountRegistry.js";

export const ENTITY_TYPES = Object.freeze({
  SDR: "person:sdr",
  COE: "person:coe",
  ATL: "person:atl",
  TL: "person:tl",
  APM: "person:apm",
  PERSON: "person",
  ACCOUNT: "account",
  PROSPECT_COMPANY: "prospect_company"
});

const ROLE_TO_TYPE = Object.freeze({
  SDR: ENTITY_TYPES.SDR,
  COE: ENTITY_TYPES.COE,
  ATL: ENTITY_TYPES.ATL,
  TL: ENTITY_TYPES.TL,
  APM: ENTITY_TYPES.APM
});

const TYPE_TO_ROLE = Object.freeze({
  [ENTITY_TYPES.SDR]: "SDR",
  [ENTITY_TYPES.COE]: "COE",
  [ENTITY_TYPES.ATL]: "ATL",
  [ENTITY_TYPES.TL]: "TL",
  [ENTITY_TYPES.APM]: "APM"
});

export function normalizeEntityText(value, { stripCorporateSuffixes = false } = {}) {
  const raw = String(value ?? "")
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
  return stripCorporateSuffixes ? normalizeAccountKey(raw) : raw;
}

export function inferEntityTypeHints(text) {
  const raw = String(text || "");
  const roleMatch = raw.match(/\b(SDR|COE|ATL|TL|APM)(?:\s+owner)?\b/i);
  const role = roleMatch?.[1]?.toUpperCase() || "";
  const roleIsMetric = /\b(?:SDR|TL)\s+ratings?\b/i.test(raw);
  const roleIsPopulation = /\b(?:which|what|each|every|all|by|per)\s+(?:SDR|COE|ATL|TL|APM)s?(?:\s+owners?)?\b/i.test(raw);
  if (role && !roleIsMetric && !roleIsPopulation) return { types: [ROLE_TO_TYPE[role]], roleHint: role, reason: "explicit-role" };

  const accountDimensionOnly = /\b(?:by|per|group(?:ed)?\s+by|break(?:\s+it)?\s+down\s+by|breakdown\s+by|rank(?:ed|ing)?\s+(?:all\s+|every\s+|each\s+)?)accounts?\b/i.test(raw);
  const strongAccountContext = /\b(?:slots?|availability|clients?)\b/i.test(raw) ||
    /^who\s+(?:owns?|handles?|manages?)\b/i.test(raw) ||
    /\baccounts?\s+(?:performance|qbos?|meetings?|ratings?|slots?|availability)\b/i.test(raw) ||
    /\b(?:for|of)\s+(?:the\s+)?accounts?\s+/i.test(raw);
  if (strongAccountContext && !accountDimensionOnly) {
    return { types: [ENTITY_TYPES.ACCOUNT], roleHint: "", reason: "account-context" };
  }
  if (/\b(?:bring|brought|booked|generated|sourced)\b.{0,35}\bqbos?\b|\bqbos?\b.{0,35}\b(?:bring|brought|booked|generated|sourced)\b/i.test(raw)) {
    return { types: [ENTITY_TYPES.SDR], roleHint: "SDR", reason: "sdr-qbo-context" };
  }
  return {
    types: [ENTITY_TYPES.PERSON, ENTITY_TYPES.ACCOUNT],
    roleHint: "",
    reason: "mixed-business-entity-context"
  };
}

export function extractExplicitEntityCandidate(text) {
  const raw = String(text || "").replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
  if (!raw) return { explicit: false, raw: "", ...inferEntityTypeHints(raw) };

  const patterns = [
    { re: /\bhow\s+many\s+qbos?\s+did\s+(.+?)\s+(?:bring\s+in|bring|brought\s+in|have|get|achieve|generate|book)(?=\s+(?:in|during|this|last|previous|next|today|yesterday|for)\b|[?.!,]|$)/i },
    { re: /^(.+?)\s+qbos?\b/i },
    { re: /\bqbos?\s+(?:for|of|by)\s+(.+?)(?=\s+(?:in|during|this|last|previous|next|today|yesterday|for|by|grouped|break|including)\b|[?.!,]|$)/i },
    { re: /^(.+?)\s+(?:meetings?|ratings?)\b/i },
    { re: /\b(?:meetings?|ratings?)\s+(?:for|of|by)\s+(.+?)(?=\s+(?:in|during|this|last|previous|next|today|yesterday|for|by|grouped|break|including)\b|[?.!,]|$)/i },
    { re: /\b(?:available\s+)?(?:time\s+)?slots?\b.*?\bfor\s+(.+?)(?=\s+(?:on|at|after|before|between|from|today|tomorrow|this|last|next|in|by|et|ct|mt|pt|est|cst|mst|pst)\b|[?.!,]|$)/i },
    { re: /^(.+?)\s+(?:available\s+)?(?:time\s+)?slots?\b/i },
    { re: /^who\s+(?:owns?|handles?|manages?)\s+(.+?)(?:[?.!,]|$)/i },
    { re: /\b(?:account|client)\s*(?:is|=|:)\s*(.+?)(?=\s+(?:on|at|after|before|between|from|today|tomorrow|this|last|next|in|with|where|by)\b|[?.!,]|$)/i },
    { re: /\b(?:SDR|COE|APM|ATL|TL)(?!\s+ratings?\b)(?:\s+owner)?\s*(?:is|=|:)?\s+(.+?)(?=\s+(?:in|during|this|last|previous|next|today|yesterday|for|by|with|grouped|break)\b|[?.!,]|$)/i }
  ];

  for (const { re } of patterns) {
    const match = raw.match(re);
    if (!match?.[1]) continue;
    const candidate = cleanCandidate(match[1]);
    if (!candidate || candidate.length > 120 || isGeneric(candidate) || isAnalyticalUniversePhrase(candidate) || isProtectedBusinessGrammarCandidate(candidate)) continue;
    return { explicit: true, raw: candidate, ...inferEntityTypeHints(raw) };
  }
  return { explicit: false, raw: "", ...inferEntityTypeHints(raw) };
}

export function resolveEntityReference(input, snapshot = {}, options = {}) {
  const raw = cleanCandidate(input);
  const hint = options.types?.length
    ? { types: options.types, roleHint: options.roleHint || "", reason: "caller" }
    : inferEntityTypeHints(options.contextText || raw);
  const types = new Set(hint.types || []);
  const allowPerson = [...types].some(type => type === ENTITY_TYPES.PERSON || type.startsWith("person:"));
  const allowAccount = types.has(ENTITY_TYPES.ACCOUNT);
  const personRole = options.roleHint || hint.roleHint || onlyRoleFromTypes(types);
  const candidates = [];
  let personIssue = null;
  let accountIssue = null;

  if (allowPerson) {
    const person = resolvePersonIdentity(raw, snapshot, {
      roleHint: personRole,
      allowFuzzy: options.allowFuzzy !== false,
      threshold: options.threshold ?? 0.70,
      gapThreshold: options.gapThreshold ?? 0.10
    });
    if (person.status === PERSON_STATUSES.MATCHED) {
      candidates.push({
        kind: "person",
        entity_type: person.selected_role ? ROLE_TO_TYPE[person.selected_role] || ENTITY_TYPES.PERSON : (personRole ? ROLE_TO_TYPE[personRole] : ENTITY_TYPES.PERSON),
        canonical: person.canonical_name,
        id: person.person_id,
        role: personRole || "",
        confidence: Number(person.confidence || 0),
        method: person.resolution_method || "person",
        raw,
        resolution: person
      });
    } else if (person.status === PERSON_STATUSES.AMBIGUOUS) {
      personIssue = unresolvedResult(raw, "AMBIGUOUS", person.candidates || [], person.confidence || 0, person.resolution_method || "person_ambiguous", person.suggested_candidate || null);
    }
  }

  if (allowAccount) {
    const account = resolveAccountReference(raw, snapshot, {
      allowFuzzy: options.allowFuzzy !== false,
      threshold: options.threshold ?? 0.70,
      gapThreshold: options.gapThreshold ?? 0.10
    });
    if (account.matched) {
      candidates.push({
        kind: "account",
        entity_type: ENTITY_TYPES.ACCOUNT,
        canonical: account.account,
        id: `account:${normalizeAccountKey(account.account)}`,
        role: "",
        confidence: Number(account.confidence || 0),
        method: account.method || account.matchType || "account",
        raw,
        resolution: account
      });
    } else if (account.status === "ambiguous") {
      accountIssue = unresolvedResult(raw, "AMBIGUOUS", account.candidates || [], account.confidence || 0, account.method || "account_ambiguous");
    } else if ((account.suggestions || []).length) {
      const suggested = account.suggestions.length === 1 ? { canonical: account.suggestions[0], entity_type: ENTITY_TYPES.ACCOUNT } : null;
      accountIssue = unresolvedResult(raw, "NOT_FOUND", account.suggestions || [], account.confidence || 0, "account_clarification", suggested);
    }
  }

  if (candidates.length === 1) {
    const winner = candidates[0];
    const competing = winner.kind === "account" ? personIssue : accountIssue;
    // Exact/approved resolution in one namespace must not be vetoed by weak
    // fuzzy noise in another. Genuine close cross-type ambiguity still asks.
    if (competing && hint.reason === "mixed-business-entity-context" && Number(competing.confidence || 0) >= winner.confidence - 0.10) {
      const issueCandidates = (competing.candidates || []).map(item => ({
        canonical: typeof item === "string" ? item : (item.canonical_name || item.canonical || ""),
        entity_type: winner.kind === "account" ? ENTITY_TYPES.PERSON : ENTITY_TYPES.ACCOUNT
      })).filter(item => item.canonical);
      return unresolvedResult(raw, "AMBIGUOUS", [{ canonical: winner.canonical, entity_type: winner.entity_type }, ...issueCandidates], Math.max(winner.confidence, Number(competing.confidence || 0)), "cross_type_ambiguity");
    }
    return matchedResult(winner);
  }
  if (candidates.length > 1) {
    // Same raw text matching both a person and account changes business scope;
    // never choose across namespaces without strong context.
    const ordered = [...candidates].sort((a, b) => b.confidence - a.confidence);
    if (hint.reason !== "mixed-business-entity-context" && ordered[0].confidence - ordered[1].confidence >= 0.10) return matchedResult(ordered[0]);
    return unresolvedResult(raw, "AMBIGUOUS", candidates.map(item => ({ canonical: item.canonical, entity_type: item.entity_type })), ordered[0]?.confidence || 0, "cross_type_ambiguity");
  }
  if (personIssue && accountIssue) {
    const p = Number(personIssue.confidence || 0);
    const a = Number(accountIssue.confidence || 0);
    return p >= a ? personIssue : accountIssue;
  }
  if (personIssue) return personIssue;
  if (accountIssue) return accountIssue;
  return unresolvedResult(raw, "NOT_FOUND", [], 0, "no_match");
}

export function resolveExplicitEntityFromRequest(text, snapshot = {}, options = {}) {
  const extracted = extractExplicitEntityCandidate(text);
  if (!extracted.explicit) return { explicit: false, extraction: extracted, resolution: unresolvedResult("", "NONE", [], 0, "no_explicit_entity") };
  return {
    explicit: true,
    extraction: extracted,
    resolution: resolveEntityReference(extracted.raw, snapshot, {
      types: options.types || extracted.types,
      roleHint: options.roleHint || extracted.roleHint,
      contextText: text,
      allowFuzzy: options.allowFuzzy !== false
    })
  };
}

// 3.9.9.5: resolve explicit entity lists before individual feature routing.
// The whole phrase gets first refusal so canonical aliases containing "and"
// or ampersands (for example E & M) remain a single account. Only when the
// whole phrase is not one canonical entity do we split deterministic list
// delimiters and resolve each item independently.
export function resolveExplicitEntitiesFromRequest(text, snapshot = {}, options = {}) {
  const extracted = extractExplicitEntityCandidate(text);
  if (!extracted.explicit) {
    return { explicit: false, extraction: extracted, raw: "", parts: [], resolutions: [], allMatched: true };
  }

  const whole = resolveEntityReference(extracted.raw, snapshot, {
    types: options.types || extracted.types,
    roleHint: options.roleHint || extracted.roleHint,
    contextText: text,
    allowFuzzy: options.allowFuzzy !== false
  });
  if (whole.status === "MATCHED") {
    return { explicit: true, extraction: extracted, raw: extracted.raw, parts: [extracted.raw], resolutions: [whole], allMatched: true };
  }

  const parts = splitEntityListCandidate(extracted.raw);
  if (parts.length <= 1) {
    return { explicit: true, extraction: extracted, raw: extracted.raw, parts: [extracted.raw], resolutions: [whole], allMatched: false };
  }

  const resolutions = parts.map(part => resolveEntityReference(part, snapshot, {
    types: options.types || extracted.types,
    roleHint: options.roleHint || extracted.roleHint,
    contextText: text,
    allowFuzzy: options.allowFuzzy !== false
  }));
  return {
    explicit: true,
    extraction: extracted,
    raw: extracted.raw,
    parts,
    resolutions,
    allMatched: resolutions.every(item => item.status === "MATCHED")
  };
}

export function splitEntityListCandidate(value) {
  const raw = cleanCandidate(value);
  if (!raw) return [];
  // Commas/semicolons and explicit comparison/list conjunctions are safe
  // separators after whole-entity resolution has already failed.
  return raw
    .split(/\s*(?:,|;)\s*|\s+(?:and|versus|vs\.?|compared\s+with)\s+|\s+&\s+/i)
    .map(cleanCandidate)
    .filter(Boolean);
}

export function resolveEntitiesInText(text, snapshot = {}) {
  const people = [];
  const accounts = [];
  const ambiguousPeople = [];
  const personRegistry = buildCanonicalPersonRegistry(snapshot);
  const accountRegistry = buildAccountRegistry(snapshot);
  // Remove analytical universe/grouping scaffolding before scanning for known
  // names. Without this, phrases such as `including zero-QBO accounts` can
  // accidentally match a real account named `Zero Account`.
  const entitySearchText = maskNonEntityAnalysisPhrases(text);
  const normalizedText = normalizeEntityText(entitySearchText);

  // Full canonical names first. Protecting full names before aliases prevents
  // a middle token such as "Sunil" inside another employee's full name from
  // leaking a second person into scope.
  const canonicalPersonSpans = [];
  for (const identity of personRegistry.identities || []) {
    const canonical = normalizeEntityText(identity.canonical_name);
    if (!canonical) continue;
    for (const span of phraseSpans(normalizedText, canonical)) {
      canonicalPersonSpans.push({ ...span, id: identity.person_id });
      pushUnique(people, identity.canonical_name);
    }
  }

  for (const identity of personRegistry.identities || []) {
    for (const aliasRaw of identity.aliases || []) {
      const alias = normalizeEntityText(aliasRaw);
      if (!alias || alias.length < 3) continue;
      for (const span of phraseSpans(normalizedText, alias)) {
        const shadowed = canonicalPersonSpans.some(hit => hit.id !== identity.person_id && span.start >= hit.start && span.end <= hit.end);
        if (!shadowed) pushUnique(people, identity.canonical_name);
      }
    }
  }

  const normalizedAccountSearchText = normalizeAccountKey(entitySearchText);
  for (const account of accountRegistry.accounts || []) {
    const canonical = normalizeAccountKey(account);
    if (containsPhrase(normalizedAccountSearchText, canonical)) pushUnique(accounts, account);
  }
  for (const [alias, entries] of accountRegistry.aliasIndex || []) {
    if (!containsPhrase(normalizedAccountSearchText, alias)) continue;
    const uniqueAccounts = [...new Set((entries || []).map(item => item.canonical).filter(Boolean))];
    if (uniqueAccounts.length === 1) pushUnique(accounts, uniqueAccounts[0]);
  }

  const explicitList = resolveExplicitEntitiesFromRequest(text, snapshot);
  if (explicitList.explicit && explicitList.parts.length > 1) {
    for (const resolution of explicitList.resolutions) {
      if (resolution.status === "MATCHED" && resolution.kind === "person") pushUnique(people, resolution.canonical);
      if (resolution.status === "MATCHED" && resolution.kind === "account") pushUnique(accounts, resolution.canonical);
      if (resolution.status === "AMBIGUOUS") {
        const candidates = (resolution.candidates || []).map(item => typeof item === "string" ? item : item?.canonical_name || item?.canonical || "").filter(Boolean);
        if (candidates.length) ambiguousPeople.push({ token: resolution.raw, candidates });
      }
    }
  }

  if (!people.length && !accounts.length) {
    const explicit = resolveExplicitEntityFromRequest(text, snapshot);
    if (explicit.explicit && explicit.resolution.status === "MATCHED") {
      if (explicit.resolution.kind === "person") people.push(explicit.resolution.canonical);
      if (explicit.resolution.kind === "account") accounts.push(explicit.resolution.canonical);
    } else if (explicit.explicit && explicit.resolution.status === "AMBIGUOUS") {
      const personCandidates = (explicit.resolution.candidates || []).filter(item => typeof item === "object" && (item.canonical_name || String(item.entity_type || "").startsWith("person")));
      if (personCandidates.length) ambiguousPeople.push({ token: explicit.extraction.raw, candidates: personCandidates.map(item => item.canonical_name || item.canonical).filter(Boolean) });
    }
  }

  return { people, accounts, ambiguousPeople };
}

function matchedResult(item) {
  return {
    status: "MATCHED",
    matched: true,
    raw: item.raw,
    normalized: normalizeEntityText(item.raw),
    kind: item.kind,
    entity_type: item.entity_type,
    canonical: item.canonical,
    id: item.id,
    role: item.role || "",
    confidence: item.confidence,
    second_candidate_confidence: 0,
    method: item.method,
    clarification_required: false,
    candidates: [item.kind === "person" ? { canonical_name: item.canonical, person_id: item.id, roles: item.resolution?.valid_roles || [] } : item.canonical],
    source_resolution: item.resolution
  };
}

function unresolvedResult(raw, status, candidates = [], confidence = 0, method = "", suggestedCandidate = null) {
  return {
    status,
    matched: false,
    raw,
    normalized: normalizeEntityText(raw),
    kind: "",
    entity_type: "",
    canonical: "",
    id: "",
    role: "",
    confidence: Number(confidence || 0),
    second_candidate_confidence: 0,
    method,
    clarification_required: !["NONE"].includes(status),
    candidates,
    suggested_candidate: suggestedCandidate
  };
}

function onlyRoleFromTypes(types) {
  const roles = [...types].map(type => TYPE_TO_ROLE[type]).filter(Boolean);
  return roles.length === 1 ? roles[0] : "";
}

function cleanCandidate(value) {
  let compact = String(value || "").replace(/[?.,;:]+$/g, "").replace(/\s+/g, " ").trim();
  if (!compact) return "";
  // Remove ordinary request scaffolding and English possessive suffixes before
  // identity resolution. This turns `Show me Ojas's QBOs` into the identity
  // candidate `Ojas`, while global wording such as `our QBOs` remains grammar.
  compact = compact
    .replace(/^(?:please\s+)?(?:show|give|tell)\s+me\s+/i, "")
    .replace(/^(?:please\s+)?(?:show|give|tell)\s+/i, "")
    .replace(/['’]s$/i, "")
    .trim();

  // Entity extraction owns only the identity phrase. Dates/timezones belong to
  // the temporal parser and must not lower fuzzy confidence or pollute
  // diagnostics (e.g. `Energlinkage September 19 CST`).
  return compact
    .replace(/\s+(?:(?:on|in|during|for)\s+)?(?:today|tomorrow|yesterday|this\s+(?:week|month|year)|last\s+(?:week|month|year)|next\s+(?:week|month|year))\b.*$/i, "")
    .replace(/\s+(?:(?:on|in|during|for)\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b.*$/i, "")
    .replace(/\s+(?:20\d{2})(?:\b.*)?$/i, "")
    .replace(/\s+(?:ET|EST|EDT|CT|CST|CDT|MT|MST|MDT|PT|PST|PDT|IST)\b.*$/i, "")
    .replace(/[?.,;:]+$/g, "")
    .trim();
}
function isGeneric(value) {
  return /^(?:all|everyone|team|company|companies|account|accounts|client|clients|sdr|sdrs|coe|coes|apm|apms|atl|atls|tl|tls|today|tomorrow|this month|last month)$/i.test(String(value || "").trim());
}

// Business grammar is consumed before fuzzy identity. If an extracted span is
// made entirely of request grammar, dates/periods, analytical dimensions or
// business nouns, it is absence-of-entity rather than an unresolved entity.
// This is deliberately token based so we do not hard-code whole user phrases.
export function isProtectedBusinessGrammarCandidate(value) {
  const normalized = normalizeEntityText(value);
  if (!normalized) return true;
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  const protectedTokens = new Set([
    'i','me','my','our','want','to','see','show','give','get','tell','please','based','on','using','use','the','a','an','of','for','in','during','from','through','with','without','and','or',
    'how','many','much','what','which','who','when','where','why','did','do','does','were','was','are','is','have','has','had','bring','brought','generate','generated','achieve','achieved','book','booked',
    'today','tomorrow','yesterday','this','last','previous','next','week','month','year','mtd','january','february','march','april','may','june','july','august','september','october','november','december','jan','feb','mar','apr','jun','jul','aug','sep','sept','oct','nov','dec',
    'qbo','qbos','qualified','business','opportunity','opportunities','meeting','meetings','nda','ndas','rfq','rfqs','rating','ratings','rated','signal','signals','buying','call','calls','summary','summaries','slot','slots','availability',
    'all','every','each','overall','total','complete','list','rank','compare','comparison','average','avg','by','break','down','breakdown','group','grouped','sort','including','include','zero','even','if','none','no',
    'sdr','sdrs','coe','coes','apm','apms','atl','atls','tl','tls','owner','owners','account','accounts','client','clients','team','lead','leads',
    'actual','date','scheduled','aligned','happening','happened','received','pace','at','least','most','below','above','under','over','less','greater','than'
  ]);
  return tokens.every(token => protectedTokens.has(token) || /^20\d{2}$/.test(token) || /^\d{1,4}$/.test(token));
}
function isAnalyticalUniversePhrase(value) {
  const normalized = normalizeEntityText(value);
  if (!normalized) return true;
  return /^(?:rank|show|list|compare|group|grouped|break|breakdown)\b/i.test(normalized) ||
    /\b(?:all|every|each|complete|full|entire|mapped)\s+(?:qbos?\s+)?(?:sdrs?|accounts?|clients?|coes?|apms?|atls?|tls?)\b/i.test(normalized) ||
    /\b(?:by|per)\s+(?:sdrs?|accounts?|clients?|coes?|apms?|atls?|tls?)\b/i.test(normalized);
}
function maskNonEntityAnalysisPhrases(value) {
  return String(value || "")
    .replace(/\b(?:including?|include)\s+(?:all\s+)?(?:zero|no)(?:[-\s]*qbos?)?(?:\s+(?:sdrs?|accounts?|clients?))?\b/gi, " ")
    .replace(/\b(?:rank|show|list|compare)\s+(?:all|every|each|complete|full|entire)\s+(?:mapped\s+)?(?:sdrs?|accounts?|clients?|coes?|apms?|atls?|tls?)(?:\s+by)?\b/gi, " ")
    .replace(/\b(?:all|every|each|complete|full|entire)\s+(?:mapped\s+)?(?:sdrs?|accounts?|clients?|coes?|apms?|atls?|tls?)\b/gi, " ")
    .replace(/\b(?:group(?:ed)?\s+by|break(?:\s+it)?\s+down\s+by|breakdown\s+by|by|per)\s+(?:sdrs?|accounts?|clients?|coes?|apms?|atls?|tls?)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function containsPhrase(text, phrase) {
  if (!text || !phrase) return false;
  const body = escapeRegex(phrase).replace(/\\ /g, "\\s+");
  return new RegExp(`(?:^|\\s)${body}(?=$|\\s)`, "i").test(text);
}
function phraseSpans(text, phrase) {
  if (!text || !phrase) return [];
  const body = escapeRegex(phrase).replace(/\\ /g, "\\s+");
  const regex = new RegExp(`(^|\\s)(${body})(?=$|\\s)`, "gi");
  const spans = [];
  let match;
  while ((match = regex.exec(text)) !== null) {
    const start = match.index + match[1].length;
    spans.push({ start, end: start + match[2].length });
    if (regex.lastIndex === match.index) regex.lastIndex += 1;
  }
  return spans;
}
function pushUnique(array, value) { if (value && !array.includes(value)) array.push(value); }
function escapeRegex(value) { return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
