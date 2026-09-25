// ======================================================
// CHUCK 3.9.1 - PERSISTENT, REVERSIBLE LEARNING REGISTRY
// ======================================================
// Storage: existing SQLite-backed CONVERSATION_STATE Durable Object.
// No learning action writes QFR, Bridge, Master, Google Drive, or policy data.
//
// Four lanes:
// 1) safe language alias -> authorized human may activate;
// 2) entity alias -> candidate only;
// 3) machine observation/feedback -> evidence only;
// 4) business rule -> candidate only, human approval outside this registry.
// ======================================================

import {
  mutateLearningRegistry,
  readLearningRegistry
} from "../infrastructure/durableRuntimeState.js";
import { sanitizeLearningText } from "./textSanitizer.js";

const MUTATION_TERMS = /\b(?:coe[_ -]?cleaner|bridge[_ -]?upsert|admin|upload|delete|remove file|write workbook|edit workbook|modify workbook|pause cleaning|resume cleaning|car[_ -]?upsert|post qbo update)\b/i;
const UNSAFE_IDENTITY_PATTERN = /\b(?:is|=|means|owns?|owned\s+by|reports?\s+to)\b.*\b(?:karan|coe|apm|atl|tl|sdr|member\s*id|slack\s*id|owner|account)\b/i;
const AUTHORITATIVE_TRUTH_LANGUAGE = /\b(?:owns?|ownership|owned\s+by|allowed|permitted|may\s+target|policy|playbook|dnp|qbo\s+definition|approval\s+rule|meeting\s+limit|capacity\s+limit|bridge\s*(?:->|to)\s*car)\b/i;
const SAFE_NATURAL_COMMAND_LANGUAGE = /\b(?:qbos?|meetings?|slots?|availability|attendance|show\s*rate|no\s*show|ratings?|full\s+record|account\s+team|line\s+card|why\s+this\s+answer|call\s+insight|daily\s+qbo\s+post)\b/i;
// Raw meeting Verdict words are business-semantic inputs, not ordinary aliases.
// Legacy active aliases must never rewrite them before the status compiler sees them.
const PROTECTED_ALIAS_SOURCE_SEMANTICS = /\b(?:cancelled|canceled|no\s+shows?)\b/i;

const SAFE_LANGUAGE_TARGETS = [
  /^daily qbo post(?:\b|$)/i,
  /^qbo(?:s)? detail(?:\b|$)/i,
  /^qbo summary(?:\b|$)/i,
  /^attendance(?:\b|$)/i,
  /^show[\s/-]*no show(?:\b|$)/i,
  /^show rate(?:\b|$)/i,
  /^full record(?:\b|$)/i,
  /^account team(?:\b|$)/i,
  /^meeting search(?:\b|$)/i,
  /^slot search(?:\b|$)/i,
  /^availability(?:\b|$)/i,
  /^rating insight(?:\b|$)/i,
  /^call insight(?:\b|$)/i,
  /^line card(?:\b|$)/i,
  /^why this answer(?:\b|$)/i,
  /^learning status(?:\b|$)/i,
  /^help(?:\b|$)/i
];

export async function getLearningRegistry(env) {
  const registry = await readLearningRegistry(env);
  return sanitizeRegistryForRead(registry || emptyRegistry());
}

export async function observeTrustedAgentLearning(env, text, sourceAgent = "trusted-agent", {
  activateSafeAlias = false
} = {}) {
  const instruction = parseLearningInstruction(text);
  if (!instruction) return null;

  if (instruction.type === "alias") {
    const safety = validateSafeAlias(instruction.pattern, instruction.replacement);
    if (!safety.ok) {
      return {
        type: "alias-rejected",
        reason: safety.reason,
        pattern: instruction.pattern,
        replacement: instruction.replacement
      };
    }

    if (safety.kind === "entity-candidate") {
      const result = await mutateLearningRegistry(env, "entity_candidate", {
        pattern: instruction.pattern,
        replacement: instruction.replacement,
        sourceAgent
      });
      if (!result?.entry) throw new Error("Durable learning registry is unavailable; entity candidate was not persisted.");
      return { type: "entity-candidate-recorded", entry: result.entry, summary: result.registrySummary || null };
    }

    const result = await mutateLearningRegistry(env, "observe_alias", {
      pattern: instruction.pattern,
      replacement: instruction.replacement,
      sourceAgent,
      active: Boolean(activateSafeAlias)
    });
    if (!result?.entry) {
      throw new Error("Durable learning registry is unavailable; alias was not persisted.");
    }

    return {
      type: activateSafeAlias ? "alias-learned" : "alias-candidate-recorded",
      entry: result.entry,
      summary: result.registrySummary || null
    };
  }

  if (instruction.type === "candidate") {
    const result = await mutateLearningRegistry(env, "suggest_rule", {
      suggestion: instruction.suggestion,
      sourceAgent
    });
    if (!result?.entry) {
      throw new Error("Durable learning registry is unavailable; candidate was not persisted.");
    }
    return { type: "candidate-recorded", entry: result.entry, summary: result.registrySummary || null };
  }

  return null;
}

export async function applyLearnedAliases(env, text, { recordUsage = true } = {}) {
  const original = String(text || "");
  if (!original.trim()) return { text: original, applied: [] };

  const registry = await getLearningRegistry(env);
  const aliases = (registry.aliases || [])
    .filter(entry => entry?.active && entry?.pattern && entry?.replacement)
    .sort((a, b) => String(b.pattern).length - String(a.pattern).length)
    .slice(0, 100);

  let output = original;
  const applied = [];

  for (const entry of aliases) {
    if (applied.length >= 5) break;
    const pattern = String(entry.pattern || "").trim();
    const replacement = String(entry.replacement || "").trim();
    if (!pattern || !replacement) continue;
    if (PROTECTED_ALIAS_SOURCE_SEMANTICS.test(pattern)) continue;

    const regex = new RegExp(`(^|[^a-z0-9])(${escapeRegExp(pattern)})(?=$|[^a-z0-9])`, "ig");
    if (!regex.test(output)) continue;
    regex.lastIndex = 0;
    output = output.replace(regex, (match, prefix) => `${prefix}${replacement}`);
    applied.push({ id: entry.id, pattern, replacement });

    if (recordUsage) {
      mutateLearningRegistry(env, "alias_applied", { id: entry.id }).catch(error => {
        console.warn("Chuck learning alias usage counter failed:", error);
      });
    }
  }

  return { text: output, applied };
}

// Backward-compatible name used by the 3.10 router/tests.
export const applyTrustedAgentAliases = applyLearnedAliases;

export async function setLearnedAliasActive(env, id, active, sourceAgent = "authorized-human") {
  return mutateLearningRegistry(env, "set_alias_active", { id, active, sourceAgent });
}


export async function rollbackLearnedAlias(env, id, sourceAgent = "authorized-human") {
  return mutateLearningRegistry(env, "rollback_alias", { id, sourceAgent });
}

export async function recordLearningObservation(env, {
  type = "observation",
  message = "",
  requestId = "",
  phrase = "",
  canonicalIntent = "",
  confidence = null,
  result = "",
  evidence = null,
  sourceType = "machine",
  requesterRole = ""
} = {}) {
  if (!String(message || phrase || "").trim()) return null;
  return mutateLearningRegistry(env, "record_observation", {
    observationType: type,
    message: String(message || phrase || "").trim(),
    requestId,
    phrase,
    canonicalIntent,
    confidence,
    result,
    evidence,
    sourceType,
    requesterRole
  });
}

export async function recordLearningFeedback(env, event = {}) {
  return mutateLearningRegistry(env, "record_feedback", event);
}

export async function recordTrustedAgentCommand(env, {
  sourceAgent = "trusted-agent",
  command = "unknown",
  outcome = "observed"
} = {}) {
  try {
    return await mutateLearningRegistry(env, "record_command", { sourceAgent, command, outcome });
  } catch (error) {
    console.warn("Chuck trusted-agent command learning failed:", error);
    return null;
  }
}

export function parseLearningInstruction(text) {
  const value = String(text || "").trim();
  if (!value) return null;

  let match = value.match(/^(?:learn|teach\s+chuck|correction)\s*:\s*["“”']?(.+?)["“”']?\s*(?:->|=>|means)\s*["“”']?(.+?)["“”']?\s*$/i);
  if (match) {
    return { type: "alias", pattern: cleanPhrase(match[1]), replacement: cleanPhrase(match[2]) };
  }

  match = value.match(/^when\s+i\s+say\s+["“”']?(.+?)["“”']?\s*,?\s*(?:i\s+mean|use|treat\s+(?:it|that)\s+as)\s+["“”']?(.+?)["“”']?\s*$/i);
  if (match) {
    return { type: "alias", pattern: cleanPhrase(match[1]), replacement: cleanPhrase(match[2]) };
  }

  match = value.match(/^(?:suggest\s+rule|learning\s+suggestion|propose\s+rule)\s*:\s*(.+)$/i);
  if (match) return { type: "candidate", suggestion: cleanPhrase(match[1]).slice(0, 600) };

  return null;
}

export function parseLearningControl(text) {
  const value = String(text || "").trim();
  let match = value.match(/^disable\s+learned\s+alias\s+([a-z0-9_-]+)$/i);
  if (match) return { action: "disable", id: match[1] };
  match = value.match(/^rollback\s+learning\s+version\s+([a-z0-9_-]+)$/i);
  if (match) return { action: "rollback", id: match[1] };
  match = value.match(/^show\s+learned\s+alias\s+([a-z0-9_-]+)$/i);
  if (match) return { action: "show", id: match[1] };
  match = value.match(/^learning\s+audit\s+([a-z0-9_-]+)$/i);
  if (match) return { action: "audit", id: match[1] };
  return null;
}

export function validateSafeAlias(pattern, replacement) {
  const left = cleanPhrase(pattern);
  const right = cleanPhrase(replacement);

  if (left.length < 2 || right.length < 2) return { ok: false, reason: "Alias terms are too short." };
  if (left.length > 160 || right.length > 220) return { ok: false, reason: "Alias terms are too long." };
  if (left.toLowerCase() === right.toLowerCase()) return { ok: false, reason: "Alias and replacement are identical." };
  if (PROTECTED_ALIAS_SOURCE_SEMANTICS.test(left)) {
    return { ok: true, kind: "entity-candidate", reason: "Explicit meeting Verdict semantics cannot be auto-activated as a language alias." };
  }
  if (MUTATION_TERMS.test(right)) {
    return { ok: false, reason: "Learning cannot route into external-write, post, delete or admin actions." };
  }
  if (AUTHORITATIVE_TRUTH_LANGUAGE.test(`${left} ${right}`) || UNSAFE_IDENTITY_PATTERN.test(`${left} means ${right}`)) {
    return { ok: true, kind: "entity-candidate", reason: "Identity, ownership, policy and business truth require authoritative approval." };
  }
  if (SAFE_LANGUAGE_TARGETS.some(patternRule => patternRule.test(right)) || SAFE_NATURAL_COMMAND_LANGUAGE.test(right)) {
    return { ok: true, kind: "safe-language" };
  }

  // Anything that does not clearly target an approved language/intent surface
  // is treated as an entity/business candidate instead of auto-activating.
  return { ok: true, kind: "entity-candidate", reason: "Not a recognized safe-language target." };
}

export function learningSummary(registry = {}) {
  const candidates = Array.isArray(registry.candidates) ? registry.candidates : [];
  const aliases = Array.isArray(registry.aliases) ? registry.aliases : [];
  return {
    version: Number(registry.version || 2),
    aliases: aliases.length,
    activeAliases: aliases.filter(item => item?.active).length,
    aliasCandidates: aliases.filter(item => !item?.active).length,
    candidates: candidates.length,
    routingCandidates: candidates.filter(item => item?.candidateType === "routing" || item?.type === "routingCandidate").length,
    rejectedCandidates: candidates.filter(item => String(item?.status || "").toLowerCase() === "rejected").length,
    entityCandidates: Array.isArray(registry.entityCandidates) ? registry.entityCandidates.length : 0,
    observations: Array.isArray(registry.observations) ? registry.observations.length : 0,
    feedbackEvents: Array.isArray(registry.feedbackEvents) ? registry.feedbackEvents.length : 0,
    auditEvents: Array.isArray(registry.audit) ? registry.audit.length : 0,
    commandPatterns: Array.isArray(registry.commandPatterns) ? registry.commandPatterns.length : 0,
    updatedAt: Number(registry.updatedAt || 0)
  };
}

function emptyRegistry() {
  return {
    version: 2,
    updatedAt: 0,
    aliases: [],
    candidates: [],
    entityCandidates: [],
    observations: [],
    feedbackEvents: [],
    regressionFixtures: [],
    audit: [],
    intentFailures: [],
    commandPatterns: []
  };
}

function cleanPhrase(value) {
  return sanitizeLearningText(value, 600);
}

function sanitizeRegistryForRead(registry = {}) {
  const cleanEntry = entry => ({
    ...entry,
    pattern: sanitizeLearningText(entry?.pattern, 160),
    replacement: sanitizeLearningText(entry?.replacement, 220)
  });
  return {
    ...registry,
    aliases: Array.isArray(registry.aliases) ? registry.aliases.map(cleanEntry) : [],
    entityCandidates: Array.isArray(registry.entityCandidates) ? registry.entityCandidates.map(cleanEntry) : []
  };
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
