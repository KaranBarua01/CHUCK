// ======================================================
// CHUCK 3.9.7.5 - CANONICAL PERSON + BUSINESS ROLE SEMANTICS
// ======================================================
// Resolve a human identity first. Resolve the business role second. A known
// person can never become a generic non-executable `person` filter that silently
// returns zero. Stable Slack/member identity is the anchor wherever available.
// ======================================================

import { normalizeName } from "../../brains/truth/mapping.js";
import { APPROVED_PERSON_ALIASES } from "./approvedPersonAliases.js";

export const PERSON_STATUSES = Object.freeze({
  MATCHED: "MATCHED",
  AMBIGUOUS: "AMBIGUOUS",
  NOT_FOUND: "NOT_FOUND",
  ROLE_AMBIGUOUS: "ROLE_AMBIGUOUS",
  INVALID: "INVALID",
  NONE: "NONE"
});

export const BUSINESS_PERSON_ROLE_FIELDS = Object.freeze({
  COE: "coe_owner",
  APM: "apm_owner",
  ATL: "atl_owner",
  TL: "tl_owner",
  SDR: "sdr"
});

const ROLE_ORDER = Object.freeze(["COE", "SDR", "ATL", "TL", "APM"]);
const REGISTRY_CACHE = new WeakMap();
const CONTROL_WORDS = new Set([
  "chuck", "qbo", "qbos", "meeting", "meetings", "show", "no", "rate", "rating", "ratings",
  "account", "accounts", "client", "clients", "group", "grouped", "by", "for", "where", "is", "are",
  "in", "on", "during", "this", "last", "next", "today", "tomorrow", "yesterday", "month", "week",
  "september", "august", "july", "june", "may", "april", "march", "february", "january", "october",
  "november", "december", "how", "many", "count", "which", "what", "who", "performance", "detail"
]);

export function buildCanonicalPersonRegistry(snapshot = {}) {
  if (snapshot && typeof snapshot === "object" && REGISTRY_CACHE.has(snapshot)) return REGISTRY_CACHE.get(snapshot);
  const byIdentity = new Map();
  const org = snapshot?.organization || {};

  const ensure = ({ memberId = "", canonicalName = "", roles = [], roleNames = {}, identityConflict = false } = {}) => {
    const member = clean(memberId);
    const canonical = clean(canonicalName);
    const nameKey = canonical ? `name:${normalizeName(canonical)}` : "";
    const slackKey = member ? `slack:${member}` : "";
    const key = slackKey || nameKey;
    if (!key) return null;

    // Merge the same exact canonical human into one identity when richer
    // stable Slack/member identity arrives after a name-only role entry (or
    // vice versa). This prevents one real person from becoming two candidates
    // merely because QFR organization rows and SDR rows expose different
    // identity richness.
    let item = byIdentity.get(key);
    if (!item && member && nameKey) {
      const nameOnly = byIdentity.get(nameKey);
      if (nameOnly && !nameOnly.slack_id && normalizeName(nameOnly.canonical_name) === normalizeName(canonical)) {
        byIdentity.delete(nameKey);
        nameOnly.slack_id = member;
        nameOnly.person_id = member;
        byIdentity.set(slackKey, nameOnly);
        item = nameOnly;
      }
    }
    if (!item && !member && canonical) {
      item = [...byIdentity.values()].find(candidate =>
        candidate.slack_id && normalizeName(candidate.canonical_name) === normalizeName(canonical)
      ) || null;
    }
    if (!item) {
      item = {
        person_id: member || `name:${normalizeName(canonical)}`,
        slack_id: member,
        canonical_name: canonical,
        aliases: new Set(),
        valid_roles: new Set(),
        role_names: {},
        identity_conflict: Boolean(identityConflict),
        approved_aliases: new Set()
      };
      byIdentity.set(key, item);
    }
    if (!item.canonical_name && canonical) item.canonical_name = canonical;
    item.identity_conflict = item.identity_conflict || Boolean(identityConflict);
    for (const role of roles || []) item.valid_roles.add(String(role || "").toUpperCase());
    for (const [role, names] of Object.entries(roleNames || {})) {
      const keyRole = String(role || "").toUpperCase();
      const list = unique((Array.isArray(names) ? names : [names]).map(clean).filter(Boolean));
      item.role_names[keyRole] = unique([...(item.role_names[keyRole] || []), ...list]);
      if (list.length) item.valid_roles.add(keyRole);
      for (const name of list) item.aliases.add(name);
    }
    if (canonical) item.aliases.add(canonical);
    if (member) item.aliases.add(member);
    return item;
  };

  for (const actor of org.actors || []) {
    const item = ensure({
      memberId: actor?.memberId,
      canonicalName: actor?.name || actor?.sdrName,
      roles: actor?.roles || [],
      roleNames: actor?.roleNames || {},
      identityConflict: actor?.identityConflict
    });
    if (!item) continue;
    for (const alias of [actor?.name, actor?.sdrName]) if (clean(alias)) item.aliases.add(clean(alias));
  }

  // Some fixture/minimal snapshots expose role members without actor objects.
  for (const [role, names] of Object.entries(org.roleMembers || {})) {
    for (const name of names || []) {
      const existing = findIdentityByRoleName(byIdentity, role, name);
      const item = existing || ensure({ canonicalName: name, roles: [role], roleNames: { [role]: [name] } });
      if (item) item.aliases.add(clean(name));
    }
  }

  // Role aliases are evidence about identity spellings, not authorization to
  // guess a role in a role-free query. They enrich the identity registry only.
  for (const [role, aliases] of Object.entries(org.roleAliases || {})) {
    for (const [alias, canonical] of Object.entries(aliases || {})) {
      if (!canonical) continue;
      const item = findIdentityByRoleName(byIdentity, role, canonical) || ensure({ canonicalName: canonical, roles: [role], roleNames: { [role]: [canonical] } });
      if (item) item.aliases.add(alias);
    }
  }

  for (const person of snapshot?.people || []) {
    const item = findIdentityByMember(byIdentity, person?.memberId) || ensure({
      memberId: person?.memberId,
      canonicalName: person?.sdrName || person?.name,
      roles: ["SDR"],
      roleNames: { SDR: [person?.sdrName || person?.name].filter(Boolean) }
    });
    if (!item) continue;
    for (const alias of [person?.sdrName, person?.name, person?.slackName, person?.memberId]) if (clean(alias)) item.aliases.add(clean(alias));
  }

  for (const [alias, canonical] of Object.entries(snapshot?.personAliases || {})) {
    if (!canonical) continue;
    const item = findIdentityByRoleName(byIdentity, "SDR", canonical) || findIdentityByCanonical(byIdentity, canonical) || ensure({ canonicalName: canonical, roles: ["SDR"], roleNames: { SDR: [canonical] } });
    if (item) item.aliases.add(alias);
  }

  const approvedAliases = [
    ...(Array.isArray(snapshot?.organization?.approvedPersonAliases) ? snapshot.organization.approvedPersonAliases : []),
    ...APPROVED_PERSON_ALIASES
  ].filter(item => String(item?.status || "ACTIVE").toUpperCase() === "ACTIVE");

  for (const approved of approvedAliases) {
    const member = clean(approved?.slack_id || approved?.memberId);
    const canonical = clean(approved?.canonical_name || approved?.canonicalName);
    const item = findIdentityByMember(byIdentity, member) || findIdentityByCanonical(byIdentity, canonical) || ensure({ memberId: member, canonicalName: canonical });
    if (!item) continue;
    if (member && !item.slack_id) {
      item.slack_id = member;
      item.person_id = member;
    }
    if (canonical) item.canonical_name = canonical;
    if (clean(approved?.alias)) {
      item.aliases.add(clean(approved.alias));
      item.approved_aliases.add(clean(approved.alias));
    }
  }

  const identities = [...byIdentity.values()].map(item => ({
    ...item,
    aliases: unique([...item.aliases].map(clean).filter(Boolean)),
    approved_aliases: unique([...item.approved_aliases].map(clean).filter(Boolean)),
    valid_roles: ROLE_ORDER.filter(role => item.valid_roles.has(role)).concat([...item.valid_roles].filter(role => !ROLE_ORDER.includes(role)).sort()),
    role_names: Object.fromEntries(Object.entries(item.role_names).map(([role, names]) => [role, unique(names)]))
  }));

  const registry = { identities, alias_index: buildAliasIndex(identities) };
  if (snapshot && typeof snapshot === "object") REGISTRY_CACHE.set(snapshot, registry);
  return registry;
}

export function resolvePersonIdentity(text, snapshot = {}, options = {}) {
  const raw = clean(text);
  if (!raw || raw.length > 1000) return result(PERSON_STATUSES.INVALID, raw);
  const registry = buildCanonicalPersonRegistry(snapshot);
  const explicitRole = String(options.roleHint || roleHintFromText(raw) || "").toUpperCase();
  const identities = explicitRole
    ? registry.identities.filter(item => (item.valid_roles || []).includes(explicitRole))
    : registry.identities;

  const mention = raw.match(/<@([A-Z0-9]+)>/i);
  if (mention) {
    const identity = identities.find(item => item.slack_id === mention[1]);
    if (identity) return matched(identity, mention[0], "slack_id", 1);
  }

  // 3.9.10 ambiguity safety: an explicitly named one-token human subject is
  // ambiguous when multiple canonical people share that first token. Approved
  // legacy aliases do not override a real collision. A role hint may narrow the
  // candidate registry first, and full names remain exact as before.
  const directToken = normalizeName(raw);
  if (directToken && !directToken.includes(" ") && !CONTROL_WORDS.has(directToken)) {
    const firstNameMatches = identities.filter(item => firstToken(item.canonical_name) === directToken);
    if (firstNameMatches.length > 1) return ambiguousPeople(raw, firstNameMatches, "explicit_first_name_collision", 1);
  }

  // Existing approved identity mappings remain stronger than generated
  // shorthand. This preserves already-confirmed Chuck identity semantics.
  const approvedHits = collectHits(raw, identities, true);
  const mappedHits = collectHits(raw, identities, false);
  if (approvedHits.length) {
    const approvedBest = bestSpecificity(approvedHits);
    const mappedBest = bestSpecificity(mappedHits);
    if (mappedBest.tokens > approvedBest.tokens || (mappedBest.tokens === approvedBest.tokens && mappedBest.length > approvedBest.length)) {
      return resolveHits(mappedHits, "canonical_or_mapped_alias");
    }
    return resolveHits(approvedHits, "approved_alias");
  }
  if (mappedHits.length) return resolveHits(mappedHits, "canonical_or_mapped_alias");

  // Resolve only the entity phrase, never the whole analytical sentence.
  const candidateText = extractLikelyPersonText(raw);
  const normalizedCandidate = normalizeName(candidateText);
  if (!normalizedCandidate || looksLikePersonNoise(normalizedCandidate)) return result(PERSON_STATUSES.NONE, candidateText || raw);

  // Unique first-name semantics are deterministic. A middle-name occurrence
  // does not collide with somebody else's first name.
  if (!normalizedCandidate.includes(" ")) {
    const firstNameMatches = identities.filter(item => firstToken(item.canonical_name) === normalizedCandidate);
    if (firstNameMatches.length === 1) return matched(firstNameMatches[0], candidateText, "unique_first_name", 1);
    if (firstNameMatches.length > 1) return ambiguousPeople(candidateText, firstNameMatches, "first_name_collision", 1);
  }

  const allowFuzzy = options.allowFuzzy !== false;
  if (!allowFuzzy || normalizedCandidate.length < 3) return result(PERSON_STATUSES.NONE, candidateText);

  const threshold = Number(options.threshold ?? 0.70);
  const gapThreshold = Number(options.gapThreshold ?? 0.10);
  const scored = identities
    .map(identity => ({ identity, score: personIdentityScore(normalizedCandidate, identity) }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || String(a.identity.canonical_name).localeCompare(String(b.identity.canonical_name)));
  const best = scored[0];
  const second = scored[1];
  const gap = best ? best.score - (second?.score || 0) : 0;

  if (best && best.score >= threshold && gap >= gapThreshold) {
    return matched(best.identity, candidateText, best.score >= 0.97 ? "normalized_exact" : "fuzzy_alias", best.score);
  }

  // A plausible best candidate below the auto-resolution threshold is a
  // clarification candidate, never an executable identity.
  if (best && best.score >= 0.50) {
    const near = scored.filter(item => item.score >= Math.max(0.50, best.score - gapThreshold)).slice(0, 4);
    const resolution = ambiguousPeople(candidateText, near.map(item => item.identity), "fuzzy_clarification", best.score);
    resolution.second_candidate_confidence = Number(second?.score || 0);
    resolution.clarification_required = true;
    resolution.suggested_candidate = near.length === 1 ? toCandidate(best.identity) : null;
    return resolution;
  }

  return result(PERSON_STATUSES.NONE, candidateText);
}

export function resolveRoleForBusinessContext(personResolution, plan = {}, text = "") {
  if (!personResolution || personResolution.status !== PERSON_STATUSES.MATCHED) return personResolution;
  const valid = unique(personResolution.candidate_roles || personResolution.valid_roles || []);
  const relevant = relevantRolesForBusinessContext(plan, text);
  const candidates = valid.filter(role => relevant.includes(role));

  if (candidates.length === 1) {
    return { ...personResolution, selected_role: candidates[0], candidate_roles: candidates, status: PERSON_STATUSES.MATCHED };
  }
  if (candidates.length > 1) {
    return { ...personResolution, selected_role: "", candidate_roles: candidates, status: PERSON_STATUSES.ROLE_AMBIGUOUS, confidence: 0 };
  }
  return { ...personResolution, selected_role: "", candidate_roles: valid, status: PERSON_STATUSES.NOT_FOUND, confidence: 0 };
}

// 3.9.8 public semantic name: identity resolution happens first, then the
// relevant executable role is resolved from the current business context.
export const resolveRelevantRole = resolveRoleForBusinessContext;

export function compileRoleFreePersonConstraint(plan = {}, text = "", snapshot = {}) {
  if (hasExplicitRoleQualifier(text)) return { plan, resolution: null, applied: false };
  // A plan that already contains multiple people (for example "my QBOs vs
  // Sunil") has already resolved a comparison population. Role-free inference
  // is for one unresolved human subject and must not collapse that multi-person
  // population to the one name that happens to appear literally in the text.
  if (Array.isArray(plan?.people) && plan.people.length > 1) {
    return { plan, resolution: null, applied: false };
  }
  const identity = resolvePersonIdentity(text, snapshot);
  if (![PERSON_STATUSES.MATCHED, PERSON_STATUSES.AMBIGUOUS].includes(identity.status)) return { plan, resolution: identity, applied: false };
  if (identity.status === PERSON_STATUSES.AMBIGUOUS) {
    return {
      plan: withClarification(plan, `I found more than one person matching '${identity.input_text}': ${(identity.candidates || []).map(item => item.canonical_name).join(" | ")}. Which person do you mean? I did not guess.`),
      resolution: identity,
      applied: false
    };
  }

  const resolved = resolveRoleForBusinessContext(identity, plan, text);
  if (resolved.status === PERSON_STATUSES.ROLE_AMBIGUOUS) {
    return {
      plan: withClarification(plan, `I found ${resolved.canonical_name} in more than one relevant role: ${(resolved.candidate_roles || []).join(" | ")}. Which role should I use? I did not guess or return a fake zero.`),
      resolution: resolved,
      applied: false
    };
  }
  if (resolved.status !== PERSON_STATUSES.MATCHED || !resolved.selected_role) return { plan, resolution: resolved, applied: false };

  const next = {
    ...plan,
    // A legacy generic-person resolver may have produced an ambiguity before
    // the approved person-identity registry ran. Once the canonical identity
    // and one executable business role are both resolved, that stale person
    // ambiguity no longer applies and must not block the valid request.
    clarification: plan?.clarification?.field === "person" ? null : plan?.clarification || null,
    personResolution: resolved,
    analysis: {
      ...(plan.analysis || {}),
      ownerFilters: {
        coe: [], apm: [], tl: [], atl: [],
        ...(plan.analysis?.ownerFilters || {})
      }
    }
  };
  const canonicalForRole = canonicalRoleName(resolved, resolved.selected_role);
  if (resolved.selected_role === "SDR") {
    next.people = [canonicalForRole];
  } else {
    next.people = [];
    const key = resolved.selected_role.toLowerCase();
    next.analysis.ownerFilters[key] = [canonicalForRole];
  }
  return { plan: next, resolution: { ...resolved, canonical_role_name: canonicalForRole }, applied: true };
}

export function canonicalDisplayName(snapshot = {}, value = {}, role = "") {
  const memberId = clean(value?.slack_id || value?.memberId || value?.slackId);
  // Never stringify an unresolved identity object. That would turn an absent
  // person into the literal display name "[object Object]" and then pollute
  // canonical ownership / audit buckets.
  const rawName = clean(
    typeof value === "string" || typeof value === "number"
      ? value
      : value?.name || value?.owner || ""
  );
  const registry = buildCanonicalPersonRegistry(snapshot);
  const identity = memberId
    ? registry.identities.find(item => item.slack_id === memberId)
    : registry.identities.find(item => normalizeName(item.canonical_name) === normalizeName(rawName));
  if (!identity) return rawName;
  return canonicalRoleName(identity, role) || identity.canonical_name || rawName;
}

function relevantRolesForBusinessContext(plan, text) {
  const raw = `${plan?.intent || ""} ${plan?.question || ""} ${text || ""}`;
  const explicit = roleHintFromText(raw);
  if (explicit) return [explicit];
  const value = normalizeName(raw);
  if (/\b(?:bring|brought|booked|generated|sourced)\b.{0,30}\bqbos?\b|\bqbos?\b.{0,30}\b(?:bring|brought|booked|generated|sourced)\b/.test(value)) return ["SDR"];
  return ["COE", "SDR", "ATL", "TL", "APM"];
}

function hasExplicitRoleQualifier(text) {
  return /\b(?:COE|APM|ATL|TL|SDR)(?:\s+owner)?\s*(?:(?:is|=|:)\s*|(?:for|named)\s+|(?=[A-Z][A-Za-z'-]+))/i.test(String(text || ""));
}

function roleHintFromText(text) {
  const match = String(text || "").match(/\b(COE|APM|ATL|TL|SDR)(?:\s+owner)?\b/i);
  return match ? match[1].toUpperCase() : "";
}

function extractLikelyPersonText(text) {
  const raw = clean(String(text || "").replace(/[’]/g, "'"));
  const patterns = [
    /\bhow\s+many\s+qbos?\s+did\s+(.+?)\s+(?:bring\s+in|bring|brought\s+in|have|get|achieve|generate|book)(?=\s+(?:in|during|this|last|previous|next|today|yesterday|for)\b|[?.!,]|$)/i,
    /^(.+?)\s+qbos?\b/i,
    /\bqbos?\s+(?:for|by)\s+(.+?)(?=\s+(?:in|during|this|last|previous|next|today|yesterday|for|by|grouped|broken|break)\b|[?.!,]|$)/i,
    /\b(?:meetings?|ratings?)\s+(?:for|by)\s+(.+?)(?=\s+(?:in|during|this|last|previous|next|today|yesterday|for|by)\b|[?.!,]|$)/i,
    /\b(?:SDR|COE|APM|ATL|TL)(?:\s+owner)?\s*(?:is|=|:)?\s+(.+?)(?=\s+(?:in|during|this|last|previous|next|today|yesterday|for|by|with|grouped)\b|[?.!,]|$)/i
  ];
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match?.[1]) return cleanCandidatePerson(match[1]);
  }
  if (raw.split(/\s+/).length <= 5 && !/\b(?:qbos?|meetings?|ratings?|slots?|account|client|performance|show|rate|month|week|today|tomorrow)\b/i.test(raw)) return cleanCandidatePerson(raw);
  return raw
    .split(/\s+/)
    .filter(token => {
      const normalized = normalizeName(token);
      return normalized && !CONTROL_WORDS.has(normalized) && !/^(?:20\d{2}|\d{1,2})$/.test(normalized) && !isMonthWord(normalized);
    })
    .join(" ")
    .trim();
}

function personIdentityScore(candidate, identity) {
  const values = unique([
    identity?.canonical_name,
    ...(identity?.aliases || []),
    firstToken(identity?.canonical_name)
  ].map(normalizeName).filter(Boolean));
  let best = 0;
  for (const value of values) {
    if (candidate === value) return 1;
    if (candidate.length >= 3 && value.startsWith(candidate)) best = Math.max(best, 0.90);
    const a = compactPerson(candidate);
    const b = compactPerson(value);
    if (!a || !b) continue;
    best = Math.max(best, similarityPerson(a, b));
  }
  return best;
}

function ambiguousPeople(input, identities, method, confidence = 0) {
  const distinct = uniqueBy(identities || [], item => item.person_id || normalizeName(item.canonical_name));
  return {
    ...result(PERSON_STATUSES.AMBIGUOUS, input),
    candidates: distinct.map(toCandidate),
    resolution_method: method,
    confidence,
    clarification_required: true
  };
}

function firstToken(value) { return normalizeName(value).split(" ").filter(Boolean)[0] || ""; }
function cleanCandidatePerson(value) {
  return clean(String(value || "")
    .replace(/[?.,;:]+$/g, "")
    .replace(/^(?:please\s+)?(?:show|give|tell)\s+me\s+/i, "")
    .replace(/^(?:please\s+)?(?:show|give|tell)\s+/i, "")
    .replace(/['’]s$/i, ""));
}
function compactPerson(value) { return normalizeName(value).replace(/[^a-z0-9]+/g, ""); }
function similarityPerson(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const distance = levenshteinPerson(a, b);
  return Math.max(0, 1 - distance / Math.max(a.length, b.length));
}
function levenshteinPerson(a, b) {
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
function looksLikePersonNoise(value) {
  return !value || /^(?:all|everyone|team|company|account|accounts|client|clients|sdr|sdrs|coe|apm|atl|tl)$/.test(value);
}
function isMonthWord(value) {
  return /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/.test(value);
}

function withClarification(plan, message) {
  return {
    ...plan,
    people: [],
    clarification: plan?.clarification || { field: "personRole", message }
  };
}

function canonicalRoleName(identity, role) {
  const names = identity?.role_names?.[String(role || "").toUpperCase()] || [];
  return clean(names[0]) || clean(identity?.canonical_name);
}

function collectHits(rawText, identities, approvedOnly) {
  const normalizedText = normalizeName(rawText);
  const hits = [];
  for (const identity of identities) {
    const aliases = approvedOnly ? identity.approved_aliases || [] : identity.aliases || [];
    for (const aliasRaw of aliases) {
      const alias = normalizeName(aliasRaw);
      if (!alias || alias.length < 3) continue;
      if (approvedOnly === false && isUnsafeSingleTokenAlias(alias, rawText)) continue;
      const match = phraseMatch(normalizedText, alias);
      if (!match) continue;
      hits.push({ identity, alias: clean(aliasRaw), normalized_alias: alias, length: alias.length, tokens: alias.split(" ").length });
    }
  }
  return hits;
}

function bestSpecificity(hits = []) {
  const ordered = [...hits].sort((a, b) => b.tokens - a.tokens || b.length - a.length);
  return ordered[0] || { tokens: 0, length: 0 };
}

function resolveHits(hits, method) {
  const ordered = [...hits].sort((a, b) => b.tokens - a.tokens || b.length - a.length);
  const best = ordered[0];
  const strongest = ordered.filter(item => item.tokens === best.tokens && item.length === best.length);
  const identities = uniqueBy(strongest.map(item => item.identity), item => item.person_id || normalizeName(item.canonical_name));
  if (identities.length > 1) {
    return {
      ...result(PERSON_STATUSES.AMBIGUOUS, best.alias),
      candidates: identities.map(toCandidate),
      resolution_method: method
    };
  }
  return matched(identities[0], best.alias, method, method === "approved_alias" ? 1 : 0.98);
}

function matched(identity, input, method, confidence) {
  return {
    input_text: clean(input),
    person_id: identity.person_id,
    canonical_name: identity.canonical_name,
    slack_id: identity.slack_id,
    status: PERSON_STATUSES.MATCHED,
    candidate_roles: [...(identity.valid_roles || [])],
    valid_roles: [...(identity.valid_roles || [])],
    selected_role: "",
    role_names: identity.role_names || {},
    resolution_method: method,
    confidence,
    identity_conflict: Boolean(identity.identity_conflict),
    candidates: [toCandidate(identity)]
  };
}

function result(status, input) {
  return {
    input_text: clean(input), person_id: "", canonical_name: "", slack_id: "", status,
    candidate_roles: [], valid_roles: [], selected_role: "", role_names: {}, resolution_method: "", confidence: 0, candidates: []
  };
}

function toCandidate(identity) {
  return { person_id: identity.person_id, canonical_name: identity.canonical_name, slack_id: identity.slack_id, roles: identity.valid_roles || [] };
}

function buildAliasIndex(identities) {
  const index = {};
  for (const identity of identities) {
    for (const alias of identity.aliases || []) {
      const key = normalizeName(alias);
      if (!key) continue;
      if (!index[key]) index[key] = [];
      index[key].push(identity.person_id);
    }
  }
  return index;
}

function findIdentityByMember(map, memberId) {
  const wanted = clean(memberId);
  if (!wanted) return null;
  return [...map.values()].find(item => item.slack_id === wanted) || null;
}
function findIdentityByCanonical(map, name) {
  const wanted = normalizeName(name);
  if (!wanted) return null;
  return [...map.values()].find(item => normalizeName(item.canonical_name) === wanted || Object.values(item.role_names || {}).flat().some(value => normalizeName(value) === wanted)) || null;
}
function findIdentityByRoleName(map, role, name) {
  const wanted = normalizeName(name);
  const key = String(role || "").toUpperCase();
  return [...map.values()].find(item => (item.role_names?.[key] || []).some(value => normalizeName(value) === wanted) || (item.valid_roles.has?.(key) && normalizeName(item.canonical_name) === wanted)) || null;
}
function phraseMatch(text, phrase) {
  const escaped = escapeRegex(phrase).replace(/\\ /g, "\\s+");
  return new RegExp(`(?:^|\\s)${escaped}(?=$|\\s)`, "i").test(text);
}
function isUnsafeSingleTokenAlias(alias, rawText) {
  if (alias.includes(" ")) return false;
  if (CONTROL_WORDS.has(alias)) return true;
  if (alias.length < 4) return true;
  // Single-token aliases are permitted only as complete words, never as fuzzy
  // substrings. phraseMatch enforces the boundary; this guard blocks generic
  // business words from accidentally becoming people.
  return !new RegExp(`(?:^|[^a-z0-9])${escapeRegex(alias)}(?=$|[^a-z0-9])`, "i").test(String(rawText || ""));
}
function escapeRegex(value) { return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function clean(value) { return String(value ?? "").replace(/\s+/g, " ").trim(); }
function unique(values) { return [...new Set((values || []).filter(Boolean))]; }
function uniqueBy(values, keyFn) { const map = new Map(); for (const value of values || []) map.set(keyFn(value), value); return [...map.values()]; }
