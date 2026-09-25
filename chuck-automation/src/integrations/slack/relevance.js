// ======================================================
// CHUCK 3.3.0-alpha.2.5 - CHEAP SLACK RELEVANCE FILTER
// ======================================================
// Runs before de-duplication so channel noise never reaches persistent state.
// ======================================================

import {
  BRIDGE_CHANNEL_ID
} from "../../config.js";

import {
  hasExplicitChuckMention
} from "./trustedBots.js";

export function classifySlackEventRelevance(event, env = {}) {
  const explicitChuckMention = hasExplicitChuckMention(event, env);
  const isMention = event?.type === "app_mention" || explicitChuckMention;
  const isDm =
    event?.type === "message" &&
    Boolean(event?.user || event?.bot_id) &&
    (
      event?.channel_type === "im" ||
      String(event?.channel || "").startsWith("D")
    );

  const bridgeChannel = env.BRIDGE_CHANNEL_ID || BRIDGE_CHANNEL_ID;

  if (
    event?.type === "message" &&
    event?.channel === bridgeChannel &&
    !isDm &&
    !explicitChuckMention
  ) {
    return { process: false, reason: "automation-bridge", isMention, isDm };
  }

  if (!isMention && !isDm) {
    return { process: false, reason: "not-mention-or-dm", isMention, isDm };
  }

  return { process: true, reason: isDm ? "dm" : "mention", isMention, isDm };
}
