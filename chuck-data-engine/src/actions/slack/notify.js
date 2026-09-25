// ======================================================
// CHUCK V3 - NOTIFICATION ACTION
// ======================================================
// One place for future scheduled meeting/QBO notifications.
// ======================================================

import {
  postSlackMessage
} from "../../integrations/slack/client.js";

export async function notifyChannel(env, channelId, message) {
  if (!channelId) {
    throw new Error("Notification channel is missing.");
  }

  return postSlackMessage(
    env.SLACK_BOT_TOKEN,
    channelId,
    message
  );
}
