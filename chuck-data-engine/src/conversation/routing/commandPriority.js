// ======================================================
// CHUCK 3.9.6 - EXPLICIT COMMAND OWNERSHIP
// ======================================================

import { classifyControlCommand } from "./controlCommandRegistry.js";

export function isReservedStandaloneCommand(text) {
  const value = normalize(text);
  if (!value) return false;

  if (classifyControlCommand(text)) return true;

  // Dedicated deterministic business/agent commands.
  if (/^(?:account\s+team\s+for|show\s*\/\s*no\s*show\s+for)\b/.test(value)) return true;
  if (/^daily\s+qbo\s+post\b/.test(value)) return true;
  if (/^meeting\s+status\s+check\b/.test(value)) return true;
  if (/^(?:check|validate)\b(?=[\s\S]*\bmeetings?\b)(?=[\s\S]*\bstatus(?:es)?\b)/.test(value)) return true;

  return false;
}

export function isPendingClarificationOverrideCommand(text) {
  const value = normalize(text);
  if (!value) return false;
  if (isReservedStandaloneCommand(text)) return true;

  // A stale clarification must never consume a new, strongly formed query.
  if (/^(?:qbos?\s+(?:in|for|where|by|this|last|today|yesterday|on)\b|meetings?\s+(?:in|for|where|by|this|last|today|tomorrow|yesterday|on)\b|show\s+rate\b|available\s+slots?\b|give\s+me\s+.*slots?\b|which\s+account\b|how\s+many\b|compare\b|rank\b|show\s+me\s+all\s+sdrs?\b)/.test(value)) return true;
  return false;
}


export function hasExplicitQboIntent(text) {
  const value = normalize(text);
  if (!value) return false;
  return /\bqbos?\b/.test(value) || /\b(?:nda|rfq)s?\b/.test(value) && /\b(?:count|detail|report|this|last|today|yesterday|month|week|account|coe|sdr)\b/.test(value);
}

export function hasExplicitMeetingOpsIntent(text) {
  const value = normalize(text);
  if (!value) return false;
  return /\b(?:confirm(?:ed|ation)?|confirmation|reminder|need(?:s)? confirmation|not confirmed|invite accepted|calendar invite|meeting status|status of (?:the )?meeting)\b/.test(value) ||
    /\bshow\s*\/\s*no\s*show\s+for\b/.test(value);
}

export function selectedControlRoute(text) {
  return classifyControlCommand(text)?.route || "";
}

function normalize(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}
