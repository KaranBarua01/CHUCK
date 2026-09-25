import { CHUCK_SLACK_DEFAULT_USER_ID } from "../../config.js";
// ======================================================
// CHUCK 3.3.0-alpha.2.5.2.3.10 - TRUSTED AGENT ROUTING
// ======================================================
// Chuck normally ignores bot-authored Slack events to avoid loops.
// Claude and Viktor are explicitly trusted read-only agents and may talk to
// Chuck only when they explicitly mention him.
//
// Per-thread conversational limits are disabled by default in 3.10. Runaway
// protection is instead enforced with per-agent minute/hour budgets plus the
// existing Slack message de-duplication layer.
// ======================================================

export const DEFAULT_SLACK_IDENTITIES = Object.freeze({
  // Chuck in the InsideJobSales workspace.
  chuckBotId: "B0BQ47ZB58T",
  chuckUserId: CHUCK_SLACK_DEFAULT_USER_ID,

  // Claude in the InsideJobSales workspace.
  claudeBotId: "B0BHBQPHM33",
  claudeUserId: "U0BH7T7Q7K8",

  // Viktor in the InsideJobSales workspace.
  viktorBotId: "B0BVAHNA1C7",
  viktorUserId: "U0C0FJBDRGC"
});

// 0 means no normal per-thread cap. Safety is handled by rate budgets.
export const DEFAULT_TRUSTED_BOT_MAX_THREAD_TURNS = 0;
export const DEFAULT_TRUSTED_BOT_MAX_PER_MINUTE = 30;
export const DEFAULT_TRUSTED_BOT_MAX_PER_HOUR = 300;

export function evaluateBotEvent(event = {}, env = {}) {
  if (!isBotEvent(event)) {
    return { process: true, reason: "human-event" };
  }

  if (isSelfBotEvent(event, env)) {
    return { process: false, reason: "self-bot" };
  }

  if (!isTrustedBotEvent(event, env)) {
    return { process: false, reason: "untrusted-bot" };
  }

  if (!hasExplicitChuckMention(event, env)) {
    return { process: false, reason: "trusted-bot-without-chuck-mention" };
  }

  const acceptMessageEvents = shouldAcceptTrustedBotMessageEvent(event, env);

  if (event.type !== "app_mention" && !acceptMessageEvents) {
    return { process: false, reason: "prefer-app-mention" };
  }

  return { process: true, reason: "trusted-bot-explicit-mention" };
}

export function isBotEvent(event = {}) {
  return Boolean(
    event?.bot_id ||
    event?.subtype === "bot_message"
  );
}

export function getChuckSlackIdentity(env = {}) {
  return {
    botId: clean(env.CHUCK_SLACK_BOT_ID) || DEFAULT_SLACK_IDENTITIES.chuckBotId,
    userId: clean(env.CHUCK_SLACK_BOT_USER_ID) || DEFAULT_SLACK_IDENTITIES.chuckUserId
  };
}

export function getTrustedBotIds(env = {}) {
  return new Set([
    DEFAULT_SLACK_IDENTITIES.claudeBotId,
    DEFAULT_SLACK_IDENTITIES.claudeUserId,
    DEFAULT_SLACK_IDENTITIES.viktorBotId,
    DEFAULT_SLACK_IDENTITIES.viktorUserId,
    ...parseIdList(env.CHUCK_TRUSTED_BOT_IDS)
  ]);
}

export function shouldAcceptTrustedBotMessageEvent(event = {}, env = {}) {
  // Global escape hatch for future trusted integrations.
  if (parseBoolean(env.CHUCK_TRUSTED_BOT_ACCEPT_MESSAGE_EVENTS, false)) {
    return true;
  }

  // Both current agents may arrive as bot_message events rather than canonical
  // app_mention events. Explicit @Chuck remains mandatory, so this does not
  // open ordinary bot-authored channel noise.
  const messageEventIds = new Set([
    DEFAULT_SLACK_IDENTITIES.viktorBotId,
    DEFAULT_SLACK_IDENTITIES.viktorUserId,
    DEFAULT_SLACK_IDENTITIES.claudeBotId,
    DEFAULT_SLACK_IDENTITIES.claudeUserId,
    ...parseIdList(env.CHUCK_TRUSTED_BOT_MESSAGE_EVENT_IDS)
  ]);

  const botId = clean(event?.bot_id);
  const userId = clean(event?.user);

  return Boolean(
    (botId && messageEventIds.has(botId)) ||
    (userId && messageEventIds.has(userId))
  );
}

export function isSelfBotEvent(event = {}, env = {}) {
  const identity = getChuckSlackIdentity(env);

  return Boolean(
    (identity.botId && String(event?.bot_id || "") === identity.botId) ||
    (identity.userId && String(event?.user || "") === identity.userId)
  );
}

export function isTrustedBotEvent(event = {}, env = {}) {
  if (!isBotEvent(event)) return false;

  const trustedIds = getTrustedBotIds(env);
  const botId = String(event?.bot_id || "").trim();
  const userId = String(event?.user || "").trim();

  return Boolean(
    (botId && trustedIds.has(botId)) ||
    (userId && trustedIds.has(userId))
  );
}

export function getTrustedAgentName(event = {}) {
  const botId = clean(event?.bot_id);
  const userId = clean(event?.user);

  if (
    botId === DEFAULT_SLACK_IDENTITIES.viktorBotId ||
    userId === DEFAULT_SLACK_IDENTITIES.viktorUserId
  ) return "Viktor";

  if (
    botId === DEFAULT_SLACK_IDENTITIES.claudeBotId ||
    userId === DEFAULT_SLACK_IDENTITIES.claudeUserId
  ) return "Claude";

  return "Trusted Agent";
}

export function hasExplicitChuckMention(event = {}, env = {}) {
  // Slack's app_mention event is already an explicit @Chuck mention.
  if (event?.type === "app_mention") return true;

  const { userId } = getChuckSlackIdentity(env);
  if (!userId) return false;

  const text = String(event?.text || "");
  const mentionPattern = new RegExp(`<@${escapeRegExp(userId)}(?:\\|[^>]+)?>`, "i");

  return mentionPattern.test(text);
}

export function getReplyThreadTs(event = {}) {
  return clean(event?.thread_ts);
}

export function getTrustedBotTurnLimit(env = {}) {
  const raw = clean(env.CHUCK_TRUSTED_BOT_MAX_THREAD_TURNS);
  if (!raw) return DEFAULT_TRUSTED_BOT_MAX_THREAD_TURNS;

  if (["0", "off", "none", "unlimited", "infinite", "infinity"].includes(raw.toLowerCase())) {
    return 0;
  }

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : DEFAULT_TRUSTED_BOT_MAX_THREAD_TURNS;
}

export function getTrustedBotRateLimits(env = {}) {
  return {
    perMinute: positiveInteger(
      env.CHUCK_TRUSTED_BOT_MAX_PER_MINUTE,
      DEFAULT_TRUSTED_BOT_MAX_PER_MINUTE
    ),
    perHour: positiveInteger(
      env.CHUCK_TRUSTED_BOT_MAX_PER_HOUR,
      DEFAULT_TRUSTED_BOT_MAX_PER_HOUR
    )
  };
}

export function getTrustedBotConversationKey(event = {}) {
  const channel = clean(event?.channel) || "unknown-channel";
  const rootTs = clean(event?.thread_ts) || clean(event?.ts) || "unknown-thread";
  const bot = clean(event?.bot_id) || clean(event?.user) || "unknown-bot";

  return `${channel}:${rootTs}:${bot}`;
}

export function getTrustedBotIdentityKey(event = {}) {
  return clean(event?.bot_id) || clean(event?.user) || "unknown-bot";
}

function parseIdList(value) {
  return String(value || "")
    .split(/[\s,;]+/)
    .map(clean)
    .filter(Boolean);
}

function clean(value) {
  return String(value ?? "").trim();
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "y", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "n", "off"].includes(normalized)) return false;
  return fallback;
}

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
