// ======================================================
// CHUCK 3.9.9 - BUSINESS ENTITY RESOLUTION FACADE
// ======================================================
// Planners use one central typed resolver. Feature-specific code no longer
// maintains an independent fuzzy-matching implementation.
// ======================================================

import {
  ENTITY_TYPES,
  resolveEntitiesInText,
  resolveEntityReference,
  resolveExplicitEntityFromRequest
} from "../identity/entityResolver.js";

export function resolveEntities(text, snapshot) {
  const peopleText = maskRoleQualifiedOwnerSpans(text);
  const resolved = resolveEntitiesInText(peopleText, snapshot);
  return {
    accounts: resolved.accounts || [],
    people: resolved.people || [],
    ambiguousPeople: resolved.ambiguousPeople || []
  };
}

export function resolveAccountPhrase(text, snapshot) {
  const result = resolveEntityReference(text, snapshot, {
    types: [ENTITY_TYPES.ACCOUNT],
    contextText: text
  });
  return result.status === "MATCHED" ? result.canonical : "";
}

export function resolvePersonPhrase(text, snapshot, roleHint = "") {
  const types = roleHint && ENTITY_TYPES[roleHint]
    ? [ENTITY_TYPES[roleHint]]
    : [ENTITY_TYPES.PERSON];
  const result = resolveEntityReference(text, snapshot, {
    types,
    roleHint,
    contextText: text
  });
  return result.status === "MATCHED" ? result.canonical : "";
}

export function findAmbiguousOrganizationPeople(text, snapshot) {
  const result = resolveExplicitEntityFromRequest(text, snapshot, {
    types: [ENTITY_TYPES.PERSON]
  });
  if (!result.explicit || result.resolution.status !== "AMBIGUOUS") return [];
  const candidates = (result.resolution.candidates || [])
    .map(item => typeof item === "string" ? item : item?.canonical_name || item?.canonical || "")
    .filter(Boolean);
  return candidates.length ? [{ token: result.extraction.raw, candidates }] : [];
}

function maskRoleQualifiedOwnerSpans(text) {
  return String(text || "").replace(
    /\b(?:COE|APM|ATL|TL)(?:\s+owner)?\s*(?:is|=|:)\s*([^,;?]+?)(?=\s+(?:in|for|during|this|last|previous|next|where|with|by|and\s+(?:COE|APM|ATL|TL|SDR)\b)\b|$)/gi,
    " "
  );
}
