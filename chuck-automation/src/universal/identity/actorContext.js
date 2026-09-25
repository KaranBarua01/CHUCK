// ======================================================
// CHUCK 3.3.0-alpha.2.5 - ACTOR / ROLE CONTEXT
// ======================================================
// Turns the Slack actor into deterministic organizational scope.
// Mapping/QFR owns identity; the AI model never decides who the user is.
// ======================================================

import {
  normalizeName
} from "../../brains/truth/mapping.js";

export function resolveActorContext(snapshot, actorId = "") {
  const id = String(actorId || "").trim();
  // Production snapshots normally expose byMemberId. Fall back to the same
  // canonical actor collection for older/test snapshots so live and diagnostic
  // identity semantics cannot diverge merely because one derived index is stale.
  const actor = snapshot?.organization?.byMemberId?.[id] ||
    (snapshot?.organization?.actors || []).find(item => String(item?.memberId || "").trim() === id) ||
    null;

  if (!actor) {
    return {
      memberId: id,
      known: false,
      name: "",
      roles: [],
      primaryRole: "",
      sdrName: "",
      email: "",
      coeAccounts: [],
      apmAccounts: [],
      tlSdrs: [],
      atlSdrs: [],
      teamSdrs: [],
      ownedAccounts: [],
      identityConflict: false,
      identityConflictDetail: null
    };
  }

  const roles = unique(actor.roles || []);
  const teamSdrs = unique([...(actor.tlSdrs || []), ...(actor.atlSdrs || [])]);
  const ownedAccounts = unique([...(actor.ownedAccounts || []), ...(actor.coeAccounts || []), ...(actor.apmAccounts || [])]);

  return {
    ...actor,
    known: true,
    roles,
    primaryRole: choosePrimaryRole(roles),
    teamSdrs,
    ownedAccounts
  };
}

export function hasSelfReference(text) {
  const raw = String(text || "");
  // "show me", "give me" and "tell me" are request grammar, not ownership.
  // Treat first-person language as actor-relative only when it actually scopes
  // the business subject (my/mine/I) or explicitly compares/ranks the actor.
  if (/\b(?:my|mine|myself)\b/i.test(raw)) return true;
  return /\b(?:compare|rank|rate|score|evaluate|analy[sz]e)\s+me\b|\b(?:against|versus|vs\.?)\s+me\b|\bhow\s+am\s+i\b|\bwhere\s+am\s+i\b|\bwhere\s+do\s+i\s+rank\b/i.test(raw);
}

export function hasTeamReference(text) {
  return /\b(?:my|our)\s+(?:team|sdrs?|people|reps?)\b|\bmy\s+(?:tl|atl)\s+team\b/i.test(String(text || ""));
}

export function hasAccountPortfolioReference(text) {
  return /\b(?:my|our)\s+(?:accounts?|portfolio|clients?)\b/i.test(String(text || ""));
}

export function actorScopeForQuestion(text, actorContext) {
  const actor = actorContext || { known: false, roles: [] };
  const raw = String(text || "");
  const self = hasSelfReference(raw);
  const team = hasTeamReference(raw);
  const accounts = hasAccountPortfolioReference(raw);

  if (!self && !team && !accounts) {
    return { kind: "none", accounts: [], people: [], label: "", clarification: null };
  }

  if (!actor.known) {
    return {
      kind: "unknown-actor",
      accounts: [],
      people: [],
      label: "",
      clarification: {
        field: "actorIdentity",
        message: "I can see that you're referring to your own scope, but your Slack Member ID is not mapped to an SDR/COE/APM/TL/ATL identity yet."
      }
    };
  }

  if (team) {
    if (actor.teamSdrs?.length) {
      return {
        kind: "team",
        accounts: [],
        people: actor.teamSdrs,
        label: `${actor.name || actor.memberId} team`,
        clarification: null
      };
    }
    return {
      kind: "team",
      accounts: [],
      people: [],
      label: "",
      clarification: {
        field: "actorTeam",
        message: `I know you as ${actor.name || actor.memberId}, but Mapping does not currently give you a TL/ATL SDR team.`
      }
    };
  }

  if (accounts) {
    if (actor.ownedAccounts?.length) {
      return {
        kind: "owned-accounts",
        accounts: actor.ownedAccounts,
        people: [],
        label: `${actor.name || actor.memberId} owned accounts`,
        clarification: null
      };
    }

    // For an SDR, "my accounts" means accounts where that SDR has activity;
    // filtering by the SDR and grouping by Account lets the analytical engine
    // derive those accounts for the selected period without inventing an owner
    // relationship that does not exist in Mapping.
    if (actor.sdrName) {
      return {
        kind: "sdr-activity-accounts",
        accounts: [],
        people: [actor.sdrName],
        label: `${actor.sdrName} activity accounts`,
        clarification: null
      };
    }
  }

  const ownershipRoles = actor.roles.filter(role => role === "COE" || role === "APM");

  // In an explicit person-vs-person comparison, "my" means the actor's own
  // SDR production. Example: "Compare my QBOs with Sunil's QBOs". The named
  // comparison subject establishes a personal-SDR dimension, so asking COE vs
  // SDR again would be unnecessary. Plain "my QBOs" stays ambiguous below.
  const personalComparison = actor.sdrName && /\b(?:compare|versus|vs\.?|against)\b/i.test(raw) &&
    /\b(?:my|mine|me|i)\b/i.test(raw) &&
    /\b(?:qbos?|ratings?|meetings?|performance|results?)\b/i.test(raw);
  if (personalComparison) {
    return {
      kind: "self-sdr",
      accounts: [],
      people: [actor.sdrName],
      label: actor.sdrName,
      clarification: null
    };
  }

  // Plain "my/me/I" is unambiguous for an SDR who only also supervises
  // (TL/ATL): it means the actor's own SDR record. But an SDR who is ALSO a
  // COE/APM account owner has two legitimate QBO scopes. Do not silently pick
  // one; ask whether they mean personal SDR production or owned-account
  // portfolio production. Explicit "my accounts" / "my team" never reaches
  // this branch and remains deterministic.
  if (actor.sdrName && ownershipRoles.length) {
    return {
      kind: "ambiguous-person-vs-owner",
      accounts: [],
      people: [],
      label: actor.name || actor.memberId,
      clarification: {
        field: "actorScope",
        message: `You are mapped as both SDR and ${ownershipRoles.join(" + ")}. Do you mean your personal SDR results or results across your ${ownershipRoles.join("/")} accounts?`
      }
    };
  }

  if (actor.sdrName) {
    return {
      kind: "self-sdr",
      accounts: [],
      people: [actor.sdrName],
      label: actor.sdrName,
      clarification: null
    };
  }
  if (actor.ownedAccounts?.length && ownershipRoles.length === 1) {
    return {
      kind: ownershipRoles[0] === "COE" ? "coe-portfolio" : "apm-portfolio",
      accounts: actor.ownedAccounts,
      people: [],
      label: `${actor.name || actor.memberId} ${ownershipRoles[0]} portfolio`,
      clarification: null
    };
  }

  if (actor.teamSdrs?.length && actor.roles.some(role => role === "TL" || role === "ATL")) {
    return {
      kind: "team",
      accounts: [],
      people: actor.teamSdrs,
      label: `${actor.name || actor.memberId} team`,
      clarification: null
    };
  }

  if (actor.ownedAccounts?.length && ownershipRoles.length > 1) {
    return {
      kind: "ambiguous-owner",
      accounts: [],
      people: [],
      label: "",
      clarification: {
        field: "actorScope",
        message: `You are mapped to more than one ownership role (${ownershipRoles.join(" + ")}). Do you mean your COE accounts or your APM accounts?`
      }
    };
  }

  return {
    kind: "known-no-scope",
    accounts: [],
    people: [],
    label: actor.name || actor.memberId,
    clarification: {
      field: "actorScope",
      message: `I know you as ${actor.name || actor.memberId}, but Mapping does not currently give me a business scope for “my”.`
    }
  };
}

export function findRoleNamesInText(text, snapshot, role) {
  const normalizedText = normalizeName(text);
  if (!normalizedText) return [];
  const aliases = snapshot?.organization?.roleAliases?.[role] || {};
  const names = snapshot?.organization?.roleMembers?.[role] || [];

  // When the user writes an explicit role-qualified owner filter, resolve the
  // value inside that role only. This prevents "COE is Karan P" from falling
  // back to the unique COE first-name alias "Karan" (Karan B), and prevents
  // the same bare name from simultaneously becoming an ATL filter.
  const explicitRoles = [...String(text || "").matchAll(/\b(COE|APM|ATL|TL)(?:\s+owner)?\s*(?:is|=|:)\s*/gi)]
    .map(match => match[1].toUpperCase());
  if (explicitRoles.length) {
    if (!explicitRoles.includes(String(role || "").toUpperCase())) return [];
    const resolution = resolveRolePersonReference(text, snapshot, role);
    return resolution.status === "MATCHED" ? [resolution.canonical] : [];
  }
  const candidates = Object.entries(aliases).length
    ? Object.entries(aliases).map(([alias, canonical]) => ({ alias, canonical }))
    : names.map(name => ({ alias: normalizeName(name), canonical: name }));
  const matches = [];

  // Longest aliases first so a full role/name phrase wins before a shorter
  // alias. The returned value is the role-specific canonical label used by
  // the ownership/team filter, e.g. actor "Karan Barua" can map to COE owner
  // label "Karan B" if that is what Mapping stores in Account Owner.
  for (const candidate of candidates.sort((a, b) => b.alias.length - a.alias.length)) {
    if (!candidate.alias) continue;
    const pattern = new RegExp(`(^|\\s)${escapeRegex(candidate.alias).replace(/\\ /g, "\\s+")}(?=$|\\s)`);
    if (pattern.test(normalizedText)) matches.push(candidate.canonical);
  }

  return unique(matches);
}

export function resolveRolePersonReference(text, snapshot, role) {
  const roleKey = String(role || "").trim().toUpperCase();
  const extracted = extractExplicitRoleValue(text, roleKey);
  const rawValue = extracted || String(text || "").trim();
  const value = normalizeName(rawValue);
  if (!roleKey || !value) return { status: "INVALID_INPUT", role: roleKey, value: rawValue, canonical: "", candidates: [] };
  if (roleKey === "COE" && /^(?:unmapped\s+coe|unmapped|missing\s+coe(?:\s+mapping)?|no\s+coe(?:\s+mapping)?)$/i.test(rawValue.trim())) {
    return { status: "MATCHED", role: "COE", value: rawValue, canonical: "Unmapped COE", candidates: ["Unmapped COE"], sentinel: true };
  }
  if (rawValue.length > 120 || /<@|sent\s+using\s+chatgpt|```|\{\s*"/i.test(rawValue)) {
    return { status: "INVALID_INPUT", role: roleKey, value: rawValue, canonical: "", candidates: [] };
  }

  const aliases = snapshot?.organization?.roleAliases?.[roleKey] || {};
  const names = snapshot?.organization?.roleMembers?.[roleKey] || [];
  const candidates = new Set();

  if (aliases[value]) candidates.add(aliases[value]);
  for (const name of names) {
    const normalized = normalizeName(name);
    if (normalized === value) candidates.add(name);
    if (!value.includes(" ") && normalized.split(" ")[0] === value) candidates.add(name);
  }

  const list = [...candidates];
  if (list.length === 1) {
    const canonical = list[0];
    const conflictingActors = (snapshot?.organization?.actors || []).filter(actor => {
      if (!actor?.identityConflict || !(actor?.roles || []).includes(roleKey)) return false;
      const labels = actor?.roleNames?.[roleKey] || [];
      return labels.some(label => normalizeName(label) === normalizeName(canonical)) || normalizeName(actor?.name) === normalizeName(canonical);
    });
    if (conflictingActors.length) {
      return {
        status: "IDENTITY_CONFLICT", role: roleKey, value: rawValue, canonical: "", candidates: list,
        conflicts: conflictingActors.map(actor => ({ memberId: actor.memberId, observedIdentities: actor.observedIdentities || [], roles: actor.roles || [] }))
      };
    }
    return { status: "MATCHED", role: roleKey, value: rawValue, canonical, candidates: list };
  }
  if (list.length > 1) return { status: "AMBIGUOUS", role: roleKey, value: rawValue, canonical: "", candidates: list.sort() };
  return { status: "NOT_FOUND", role: roleKey, value: rawValue, canonical: "", candidates: [] };
}

export function extractExplicitRoleValue(text, role) {
  const roleKey = String(role || "").trim().toUpperCase();
  if (!roleKey) return "";
  const boundary = String.raw`(?=\s+(?:in|for|during|this|last|previous|next|where|with|by(?:\s+(?:account|sdr|coe|apm|atl|tl|slot|month|week|day))?|group(?:ed)?\s+by|on|from|between|after|before|including|excluding|having|whose|and\s+(?:COE|APM|ATL|TL|SDR)\b)\b|[,;?.]|$)`;
  const pattern = new RegExp(`\\b${escapeRegex(roleKey)}(?:\\s+owner)?\\s*(?:is|=|:)\\s*([^,;?]+?)${boundary}`, "i");
  const match = String(text || "").match(pattern);
  return match ? String(match[1] || "").trim() : "";
}


export function extractPortfolioOwnerValue(text) {
  const raw = String(text || "");

  // Possessive portfolio language is authoritative ownership grammar, not an
  // account/entity phrase. Example: "show Steve's accounts with zero QBOs".
  // Strip request verbs so only the owner name enters role resolution.
  const possessive = raw.match(/\b([A-Za-z][A-Za-z .'-]{0,80})['’]s\s+(?:accounts?|portfolio|clients?)\b/i);
  if (possessive) {
    const owner = String(possessive[1] || "")
      .replace(/^(?:show|list|give|get)(?:\s+me)?\s+/i, "")
      .trim();
    if (owner) return owner;
  }

  const boundary = String.raw`(?=\s+(?:including|excluding|with|where|in|for|during|this|last|previous|next|by|group(?:ed)?\s+by|on|from|between|after|before|having|whose)\b|[,;?.]|$)`;
  const pattern = new RegExp(`\\b(?:accounts?|portfolio|clients?)\\s+(?:owned|handled|managed)\\s+by\\s+([^,;?]+?)${boundary}`, "i");
  const match = raw.match(pattern);
  return match ? String(match[1] || "").trim() : "";
}

export function resolvePortfolioOwnerReference(text, snapshot) {
  const rawValue = extractPortfolioOwnerValue(text);
  if (!rawValue) return { status: "NONE", value: "", role: "", canonical: "", candidates: [] };
  if (rawValue.length > 120 || /<@|sent\s+using\s+chatgpt|```|\{\s*"/i.test(rawValue)) {
    return { status: "INVALID_INPUT", value: rawValue, role: "", canonical: "", candidates: [] };
  }

  const matches = [];
  for (const role of ["COE", "APM"]) {
    const resolution = resolveRolePersonReference(rawValue, snapshot, role);
    if (resolution.status === "MATCHED") matches.push({ role, canonical: resolution.canonical });
    else if (resolution.status === "AMBIGUOUS") {
      for (const canonical of resolution.candidates || []) matches.push({ role, canonical });
    }
  }

  const uniqueMatches = [...new Map(matches.map(item => [`${item.role}:${item.canonical}`, item])).values()];
  if (uniqueMatches.length === 1) {
    return { status: "MATCHED", value: rawValue, role: uniqueMatches[0].role, canonical: uniqueMatches[0].canonical, candidates: uniqueMatches };
  }
  if (uniqueMatches.length > 1) {
    return {
      status: "AMBIGUOUS", value: rawValue, role: "", canonical: "",
      candidates: uniqueMatches.map(item => `${item.role}: ${item.canonical}`).sort()
    };
  }
  return { status: "NOT_FOUND", value: rawValue, role: "", canonical: "", candidates: [] };
}

export function ownershipForAccount(snapshot, account) {
  return snapshot?.organization?.accountOwnership?.[normalizeName(account)] || {
    account,
    coe: null,
    apm: null
  };
}

function choosePrimaryRole(roles) {
  for (const role of ["SDR", "COE", "APM", "TL", "ATL"]) {
    if (roles.includes(role)) return role;
  }
  return roles[0] || "";
}

function unique(values) {
  return [...new Set((values || []).filter(Boolean))];
}

function escapeRegex(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
