// ======================================================
// COE CLEANER - OWNER REVIEW / APPROVAL BUTTONS
// ======================================================
// Generated files are sent to the owner first.
// Owner approval restores the #new_sheet team-notification checkpoint.
// Only after that notification succeeds does Chuck enqueue the D1 import.
// Bridge.xlsx remains removed. "Clean again" still reuses RAW + Mapping.
// ======================================================

import {
  postSlackEphemeral,
  postSlackMessage,
  updateSlackMessage
} from "../../../integrations/slack/client.js";

import {
  clearCleanerSession,
  getCleanerSession,
  resolveCleanerReviewSession,
  saveCleanerSession
} from "./session.js";

import { queueCleanerDatabaseImportRemote } from "../../../infrastructure/dataEngineClient.js";
import { buildQueueReceiptText } from "../data/jobPresentation.js";
import { sendApprovedNewSheetNotification } from "./notification.js";

export const CLEANER_ACTION_APPROVE = "coe_cleaner_send_notification";
export const CLEANER_ACTION_AGAIN = "coe_cleaner_clean_again";

export function buildCleanerReviewBlocks(summary = {}, nonce = "") {
  const statsText = [
    `*CALL_DATA:* ${Number(summary.callRows || 0)}`,
    `*EMAIL_DATA:* ${Number(summary.emailRows || 0)}`,
    `*QBOs Removed:* ${Number(summary.qboRemoved || 0)}`,
    `*Wrong Numbers Removed:* ${Number(summary.wrongNumbersRemoved || 0)}`,
    `*Undelivered Emails Removed:* ${Number(summary.undeliveredEmailsRemoved || 0)}`,
    `*Unmapped preserved:* ${Number(summary.unmappedRowsPreserved || 0)}`
  ].join("   |   ");
  const timezoneText = summary.timezoneQa
    ? `*Timezone:* EST ${Number(summary.timezoneQa.finalEst || 0)} | CST ${Number(summary.timezoneQa.finalCst || 0)} | PST ${Number(summary.timezoneQa.finalPst || 0)} | Defaulted CST ${Number(summary.timezoneQa.defaultedToCst || 0)}`
    : "";

  return [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: [
          "*Files are ready for owner review.*",
          "Nothing has been written to the COE database yet.",
          "",
          statsText,
          ...(timezoneText ? [timezoneText] : [])
        ].join("\n")
      }
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          action_id: CLEANER_ACTION_APPROVE,
          text: { type: "plain_text", text: "Send Notification to Team", emoji: true },
          style: "primary",
          value: nonce || "approve"
        },
        {
          type: "button",
          action_id: CLEANER_ACTION_AGAIN,
          text: { type: "plain_text", text: "Clean again", emoji: true },
          value: nonce || "again"
        }
      ]
    }
  ];
}

export async function handleCleanerInteraction(payload, env) {
  const action = payload?.actions?.[0];
  if (!action || ![CLEANER_ACTION_APPROVE, CLEANER_ACTION_AGAIN].includes(action.action_id)) {
    return false;
  }

  const userId = String(payload?.user?.id || "").trim();
  const channelId = String(payload?.channel?.id || payload?.container?.channel_id || "").trim();
  const messageTs = String(payload?.message?.ts || payload?.container?.message_ts || "").trim();
  const teamId = String(payload?.team?.id || payload?.team?.team_id || "").trim();
  const actionNonce = String(action.value || "").trim();
  if (!userId || !channelId) throw new Error("Cleaner button payload is missing user/channel identity.");

  const resolved = await resolveCleanerReviewSession(actionNonce, env);
  const resolvedSession = resolved?.session || null;
  const context = {
    env,
    teamId: teamId || resolvedSession?.teamId || "",
    userId,
    actorId: userId,
    channelId,
    threadTs: String(payload?.message?.thread_ts || payload?.container?.thread_ts || resolvedSession?.threadTs || "").trim(),
    threadRootTs: String(resolvedSession?.stateScope?.threadRootTs || "").trim(),
    cleanerSessionKey: String(resolved?.sessionKey || "").trim()
  };

  const session = resolvedSession || await getCleanerSession(context, env);
  if (!session || session.mode !== "coe_cleaner" || (session.channelId && session.channelId !== channelId)) {
    await safeEphemeral(env, channelId, userId, "This Cleaner review session expired. Run `COE_Cleaner` again if you still need it.");
    return true;
  }

  if (session.userId !== userId) {
    await safeEphemeral(env, channelId, userId, "Only the Cleaner owner can approve or rerun this sheet.");
    return true;
  }

  if (session.reviewNonce && actionNonce !== String(session.reviewNonce)) {
    await safeEphemeral(env, channelId, userId, "That review button belongs to an older Cleaner result. Use the latest review message.");
    return true;
  }

  if (action.action_id === CLEANER_ACTION_AGAIN) {
    await cleanAgain({ context, session, messageTs });
    return true;
  }

  await approveAndNotify({ context, session, messageTs });
  return true;
}

async function cleanAgain({ context, session, messageTs }) {
  if (session.databaseQueued) {
    await safeEphemeral(context.env, context.channelId, context.userId, "This result was already queued to the COE database. Start a new `COE_Cleaner` session instead.");
    return;
  }

  await saveCleanerSession(context, {
    ...session,
    stage: "waiting_for_run_settings",
    runSettings: null,
    reviewWorkbookFile: null,
    reviewCsvFile: null,
    reviewSummary: null,
    reviewNonce: "",
    reviewMessageTs: "",
    reviewThreadTs: session.reviewThreadTs || context.threadTs || "",
    databaseQueued: false,
    notificationSent: false,
    notificationSentAt: ""
  });

  if (messageTs) {
    await updateSlackMessage(
      context.env.SLACK_BOT_TOKEN,
      context.channelId,
      messageTs,
      "Clean again selected. The previous result was not added to the COE database.",
      { blocks: [] }
    ).catch(() => {});
  }

  const approvedClients = Array.isArray(session.approvedClients)
    ? session.approvedClients.filter(Boolean)
    : [];
  const clientMenu = approvedClients.length
    ? approvedClients.map((client, index) => `${index + 1}. ${client}`)
    : ["• No approved Clients are currently available in this saved session."];
  const replyThreadTs = session.reviewThreadTs || context.threadTs || "";

  await postSlackMessage(
    context.env.SLACK_BOT_TOKEN,
    context.channelId,
    [
      "Clean again selected. I kept your RAW file and AI Domain Mapping file.",
      "The previous output was *not* added to the COE database.",
      "",
      "*Choose Client from your QFR COE account list:*",
      ...clientMenu,
      "",
      "Answer the Cleaner questions again:",
      "Client: <approved Client number/name>",
      "Email Percentage: 60%",
      "Manufacturing Process: ...",
      "",
      "You can also upload a replacement AI Domain Mapping file before sending the settings."
    ].join("\n"),
    replyThreadTs ? { threadTs: replyThreadTs } : {}
  );
}

async function approveAndNotify({ context, session, messageTs }) {
  if (!["review_pending", "notification_pending", "database_pending"].includes(session.stage)) {
    await safeEphemeral(context.env, context.channelId, context.userId, "Chuck is not waiting for approval on this Cleaner result.");
    return;
  }

  if (!session.reviewCsvFile?.id) {
    await safeEphemeral(context.env, context.channelId, context.userId, "The generated CALL_DATA CSV reference is missing. Use `Clean again` and rerun the Cleaner output.");
    return;
  }

  let current = session;

  // Keep the historical CPU-splitting checkpoint: notify the team first.
  // D1 must never begin when this notification fails. Once the notification
  // succeeds, persist that fact so a Queue-start retry cannot notify twice.
  if (!current.notificationSent) {
    try {
      await sendApprovedNewSheetNotification(context.env, {
        ...(current.reviewSummary || {}),
        status: "Complete"
      });
      current = await saveCleanerSession(context, {
        ...current,
        stage: "database_pending",
        notificationSent: true,
        notificationSentAt: new Date().toISOString()
      });
    } catch (error) {
      await saveCleanerSession(context, {
        ...current,
        stage: "review_pending",
        notificationSent: false,
        notificationSentAt: "",
        databaseQueued: false
      });
      await safeEphemeral(
        context.env,
        context.channelId,
        context.userId,
        `Team notification could not be sent: ${safeMessage(error)}. D1 was not started. Click *Send Notification to Team* again or choose *Clean again*.`
      );
      return;
    }
  }

  try {
    current = await saveCleanerSession(context, { ...current, stage: "database_committing" });
    const databaseResult = await queueCleanerDatabaseImportRemote({ context, session: current });
    if (databaseResult?.legacySkipped) {
      throw new Error("CALL_DATA CSV is required for the DB-direct Cleaner flow.");
    }

    current = await saveCleanerSession(context, {
      ...current,
      stage: "database_pending",
      databaseQueued: Boolean(databaseResult?.queued || databaseResult?.alreadyQueued || databaseResult?.alreadyCompleted),
      databaseResult
    });

    if (messageTs) {
      await updateSlackMessage(
        context.env.SLACK_BOT_TOKEN,
        context.channelId,
        messageTs,
        [
          "Notification sent to the team.",
          databaseResult?.alreadyCompleted
            ? "COE database sync already completed."
            : buildQueueReceiptText(databaseResult,{
                title:'COE database sync accepted',
                command:'CLEANER_DB_IMPORT',
                rows:Number(current.reviewSummary?.callRows||0)
              }),
          "Bridge.xlsx is not used."
        ].join("\n"),
        { blocks: [] }
      ).catch(() => {});
    }

    await clearCleanerSession(context, current);
  } catch (error) {
    await saveCleanerSession(context, {
      ...current,
      stage: "database_pending",
      databaseQueued: false,
      notificationSent: true
    });
    await safeEphemeral(
      context.env,
      context.channelId,
      context.userId,
      `Team notification was sent, but COE database sync could not start: ${safeMessage(error)}. Click *Send Notification to Team* again to retry only the database step, or choose *Clean again*.`
    );
  }
}

async function safeEphemeral(env, channelId, userId, text) {
  try {
    await postSlackEphemeral(env.SLACK_BOT_TOKEN, channelId, userId, text);
  } catch {
    await postSlackMessage(env.SLACK_BOT_TOKEN, channelId, text).catch(() => {});
  }
}

function safeMessage(error) {
  return String(error instanceof Error ? error.message : error || "Unknown error")
    .replace(/\s+/g, " ")
    .slice(0, 360);
}
