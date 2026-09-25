// ======================================================
// COE CLEANER - APPROVED #new_sheet NOTIFICATION
// Chuck 3.9.3 exact business-message contract.
// ======================================================

import { postSlackMessage } from "../../../integrations/slack/client.js";

export function buildApprovedNewSheetNotification(summary = {}) {
  return {
    client: clean(summary.client) || "Unknown",
    campaign: clean(summary.campaign) || "Unknown",
    tag: clean(summary.tag) || "Unknown",
    callDataCount: count(summary.callDataCount ?? summary.callRows),
    emailDataCount: count(summary.emailDataCount ?? summary.emailRows),
    qboRemoved: count(summary.qboRemoved),
    wrongNumbersRemoved: count(summary.wrongNumbersRemoved),
    undeliveredEmailsRemoved: count(summary.undeliveredEmailsRemoved),
    hasRemovalStats: ["qboRemoved","wrongNumbersRemoved","undeliveredEmailsRemoved"].some(key => Object.prototype.hasOwnProperty.call(summary, key)),
    status: clean(summary.status) || "Complete"
  };
}

export function renderApprovedNewSheetNotification(payload = {}) {
  const canonical = buildApprovedNewSheetNotification(payload);
  if (canonical.status !== "Complete") {
    throw new Error("#new_sheet Complete notification requires status=Complete.");
  }

  // IMPORTANT: this is the complete business message. Do not add owner,
  // requester, creator, Slack user mention/member ID, or a literal #new_sheet
  // line. The channel itself is already #new_sheet.
  return [
    "Chuck just finished a new COE sheet.",
    "",
    `Client: ${canonical.client}`,
    `Campaign: ${canonical.campaign}`,
    `Tag: ${canonical.tag}`,
    "",
    `CALL_DATA: ${canonical.callDataCount}`,
    `EMAIL_DATA: ${canonical.emailDataCount}`,
    ...(canonical.hasRemovalStats ? [
      "",
      `QBOs Removed: ${canonical.qboRemoved}`,
      `Wrong Numbers Removed: ${canonical.wrongNumbersRemoved}`,
      `Undelivered Emails Removed: ${canonical.undeliveredEmailsRemoved}`
    ] : []),
    "",
    "Status: Complete"
  ].join("\n");
}

export async function sendApprovedNewSheetNotification(env, summary = {}) {
  const channelId = String(env?.CLEANER_NEW_SHEET_CHANNEL_ID || "C0BH3BWNQE9").trim();
  if (!channelId) throw new Error("CLEANER_NEW_SHEET_CHANNEL_ID is blank.");

  const payload = buildApprovedNewSheetNotification(summary);
  const text = renderApprovedNewSheetNotification(payload);
  return postSlackMessage(env.SLACK_BOT_TOKEN, channelId, text);
}

function clean(value) {
  return String(value ?? "").trim();
}

function count(value) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : 0;
}
