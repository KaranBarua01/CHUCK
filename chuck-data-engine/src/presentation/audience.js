// ======================================================
// CHUCK 3.9.8 - AUDIENCE / PRESENTATION MODE
// ======================================================
// Audience is derived from Slack actor metadata, never conversational text.
// Presentation mode changes rendering only; computation stays shared.
// ======================================================

import { isBotEvent, isTrustedBotEvent, getTrustedAgentName } from "../integrations/slack/trustedBots.js";

export const AUDIENCE_MODES = Object.freeze({
  HUMAN_DEFAULT: "HUMAN_DEFAULT",
  HUMAN_DETAILED: "HUMAN_DETAILED",
  HUMAN_EXPLANATION: "HUMAN_EXPLANATION",
  AGENT_MACHINE: "AGENT_MACHINE"
});

export function detectAudience(event = {}, env = {}) {
  const bot = isBotEvent(event);
  const trustedAgent = bot && isTrustedBotEvent(event, env);
  const actorId = clean(event?.user || event?.bot_id || event?.app_id);
  return {
    actor_id: actorId,
    actor_type: bot ? (trustedAgent ? "TRUSTED_AGENT" : "UNTRUSTED_BOT") : "HUMAN",
    bot_id: clean(event?.bot_id),
    app_id: clean(event?.app_id),
    trusted_agent: trustedAgent,
    trusted_agent_name: trustedAgent ? getTrustedAgentName(event) : "",
    preferred_output_mode: trustedAgent ? AUDIENCE_MODES.AGENT_MACHINE : AUDIENCE_MODES.HUMAN_DEFAULT
  };
}

export function resolvePresentationMode(text = "", audience = {}) {
  if (audience?.trusted_agent) return AUDIENCE_MODES.AGENT_MACHINE;
  const value = String(text || "").trim();
  if (/\b(?:audit(?:\s+this\s+answer)?|full\s+audit|machine\s+payload|raw\s+json|agent\s+view|bot\s+view|debug\s+details?)\b/i.test(value)) {
    return AUDIENCE_MODES.HUMAN_DETAILED;
  }
  if (/\b(?:why\s+this\s+answer|explain|how\s+did\s+you\s+calculate|methodology|method)\b/i.test(value) || /^why\??$/i.test(value)) {
    return AUDIENCE_MODES.HUMAN_EXPLANATION;
  }
  if (/\b(?:more\s+detail|details?|show\s+records?|list\s+them|show\s+all|full\s+breakdown|show\s+everything|raw\s+data)\b/i.test(value)) {
    return AUDIENCE_MODES.HUMAN_DETAILED;
  }
  return AUDIENCE_MODES.HUMAN_DEFAULT;
}

function clean(value) { return String(value ?? "").trim(); }
