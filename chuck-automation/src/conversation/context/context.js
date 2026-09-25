import { CHUCK_SLACK_DEFAULT_USER_ID } from "../../config.js";
import { extractActiveUserInstruction } from "../../core/activeInstruction.js";
import { analyzeInstructionClauses } from "../../core/instructionSemantics.js";
import { detectAudience, resolvePresentationMode } from "../../presentation/audience.js";

// ======================================================
// CHUCK 3.9.6.5 - CANONICAL SLACK HUMAN CONTEXT
// ======================================================

export function createSlackContext(event, env, envelope = {}) {
  const rawText = String(event?.text || "");
  const transport = sanitizeSlackHumanText(rawText, { event, envelope });
  const sanitizedRawText = transport.sanitizedText;
  const canonicalHumanLayout = stripChuckMentionLayout(sanitizedRawText, env, event);
  const active = extractActiveUserInstruction(canonicalHumanLayout);
  const canonicalHumanText = normalizeSemanticText(canonicalHumanLayout);
  const cleanText = normalizeSemanticText(active.activeText || canonicalHumanLayout);
  const botId = String(event?.bot_id || "");
  const userId = String(event?.user || botId || "");
  const teamId = String(envelope?.team_id || event?.team || event?.team_id || "");
  const instructionSemantics = analyzeInstructionClauses(cleanText);
  const audience = detectAudience(event, env);
  const presentationMode = resolvePresentationMode(cleanText, audience);

  return {
    event,
    env,
    rawText,
    rawTextHash: transport.rawTextHash,
    transportMetadata: transport.removed,
    transportRemoved: transport.removed.length > 0,
    sanitizedRawText,
    canonicalHumanText,
    activeInstruction: cleanText,
    discardedContext: active.discardedContext,
    activeInstructionReason: active.reason,
    canonicalInput: cleanText,
    text: cleanText,
    lowerText: cleanText.toLowerCase(),
    instructionSemantics,
    ignoredContextClauses: instructionSemantics.ignored_context_clauses,
    negatedActionClauses: instructionSemantics.negated_action_clauses,
    businessActionAllowed: instructionSemantics.business_action_allowed,
    actionRoutingBlocked: instructionSemantics.action_routing_blocked,
    audience,
    actorType: audience.actor_type,
    trustedAgent: audience.trusted_agent,
    presentationMode,

    teamId,
    userId,
    botId,
    actorId: userId || botId,
    channelId: String(event?.channel || ""),
    channelType: String(event?.channel_type || ""),

    isDM:
      event?.channel_type === "im" ||
      String(event?.channel || "").startsWith("D"),

    isMention: event?.type === "app_mention",
    timestamp: String(event?.ts || ""),
    messageTs: String(event?.ts || ""),
    threadTs: String(event?.thread_ts || ""),
    threadRootTs: String(event?.thread_ts || event?.ts || ""),
    isThreadReply: Boolean(event?.thread_ts)
  };
}

// Remove only Chuck's own leading mention when the event is an app_mention.
// Real user mentions inside the human message are preserved for person/action
// semantics. Downstream modules that do not need mentions may normalize them
// independently after entity extraction.
export function stripChuckMentionOnly(text, env = {}) {
  return normalizeSemanticText(stripChuckMentionLayout(text, env, { type: "app_mention" }));
}

function stripChuckMentionLayout(text, env = {}, event = {}) {
  let value = String(text || "");
  const botUserId = String(env?.SLACK_BOT_USER_ID || env?.CHUCK_SLACK_USER_ID || env?.CHUCK_SLACK_BOT_USER_ID || CHUCK_SLACK_DEFAULT_USER_ID || "").trim();
  if (botUserId) {
    const escaped = escapeRegExp(botUserId);
    value = value.replace(new RegExp(`^\\s*<@${escaped}(?:\\|[^>]+)?>[ \\t]*`, "i"), "");
  } else if (String(event?.type || "").toLowerCase() === "app_mention") {
    // Without the configured Chuck user ID, only app_mention events are safe
    // to trim generically. In DMs, a leading mention can be the ATL/TL/person
    // the user is supplying to a workflow and must be preserved verbatim.
    value = value.replace(/^\s*<@[A-Z0-9]+(?:\|[^>]+)?>[ \t]*/i, "");
  }
  return decodeSlackEntities(value).replace(/\r\n?/g, "\n").trim();
}

function normalizeSemanticText(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\t \n]+/g, " ")
    .trim();
}

// Backwards-compatible helper retained for callers/tests. It intentionally
// removes all mentions and should not be used at the semantic ingress boundary.
export function stripSlackMentions(text) {
  return decodeSlackEntities(String(text || ""))
    .replace(/<@[A-Z0-9]+(?:\|[^>]+)?>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeSlackHumanText(rawText, eventMetadata = {}) {
  const raw = String(rawText || "");
  let sanitized = raw;
  const removed = [];
  const trustedPlainFooter = isTrustedChatGptTransport(eventMetadata);

  // Explicit Slack mention footer is trusted by the stable ChatGPT Slack ID.
  // The rendered plain-text footer is removable only when envelope/event
  // identity independently proves it came from the trusted ChatGPT connector.
  const trustedFooterPatterns = [
    /(?:\s|^)(\*?Sent\s+using\*?\s*<@U0BHURGRXLL(?:\|ChatGPT)?>)\s*$/i,
    ...(trustedPlainFooter ? [/(?:\s|^)(Sent\s+using\s+ChatGPT)\s*$/i] : [])
  ];

  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of trustedFooterPatterns) {
      const match = sanitized.match(pattern);
      if (!match) continue;
      removed.unshift(String(match[1] || match[0]).trim());
      sanitized = sanitized.slice(0, match.index).trimEnd();
      changed = true;
      break;
    }
  }

  return {
    sanitizedText: sanitized.trim(),
    canonicalInput: sanitized.trim(),
    removed,
    metadata: removed,
    rawTextHash: fnv1a(raw),
    eventMetadata: {
      eventId: String(eventMetadata?.envelope?.event_id || eventMetadata?.event_id || ""),
      teamId: String(eventMetadata?.envelope?.team_id || eventMetadata?.team_id || eventMetadata?.event?.team || ""),
      trustedChatGptTransport: trustedPlainFooter
    }
  };
}

export function isTrustedChatGptTransport(eventMetadata = {}) {
  if (eventMetadata?.trustedChatGptTransport === true) return true;
  const event = eventMetadata?.event || eventMetadata?.envelope?.event || {};
  const envelope = eventMetadata?.envelope || eventMetadata || {};
  const identities = [
    event?.user,
    event?.bot_id,
    event?.app_id,
    envelope?.authorizations?.[0]?.user_id,
    envelope?.authorizations?.[0]?.app_id
  ].map(value => String(value || "").trim()).filter(Boolean);
  if (identities.includes("U0BHURGRXLL")) return true;

  // Name alone is insufficient for a human-authored message. Accept it only
  // for a Slack bot/app event carrying bot/app identity metadata.
  const botName = String(event?.bot_profile?.name || event?.username || "").trim().toLowerCase();
  return Boolean((event?.bot_id || event?.app_id) && botName === "chatgpt");
}

export function extractTransportMetadata(text) {
  const result = sanitizeSlackHumanText(text);
  return { canonicalInput: result.sanitizedText, metadata: result.removed };
}

export function sanitizeTransportMetadata(text) {
  return sanitizeSlackHumanText(text).sanitizedText;
}

function decodeSlackEntities(text) {
  return String(text || "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function fnv1a(value) {
  let hash = 0x811c9dc5;
  for (const char of String(value || "")) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
