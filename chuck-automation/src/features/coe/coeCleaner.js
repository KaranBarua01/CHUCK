// ======================================================
// CHUCK COE CLEANER - SLACK FEATURE
// ======================================================
// Command: COE_Cleaner
// Flow:
// RAW file -> AI Domain Mapping file -> run settings text -> process
// -> <CALL_DATA Tag>.xlsx (CALL_DATA + EMAIL_DATA)
// -> <CALL_DATA Tag>.csv  (CALL_DATA only)
// ======================================================

import {
  reply
} from "../../actions/slack/reply.js";

import {
  sendFile
} from "../../actions/slack/sendFile.js";

import {
  downloadSlackFile,
  postSlackMessage
} from "../../integrations/slack/client.js";

import {
  clearCleanerSession,
  getCleanerSession,
  isSupportedCleanerFile,
  pickSlackFileReference,
  saveCleanerSession,
  startCleanerSession
} from "./cleaner/session.js";

import {
  getCleanerGlobalControl,
  isCleanerPaused
} from "./cleaner/control.js";

import {
  getCleanerPreparationSnapshot,
  resolveCleanerD1Scope
} from "./cleaner/preparation.js";

export default {
  id: "coe-cleaner",
  label: "COE Cleaner",
  priority: 2940,
  agentAccess: "deny",
  exposeErrors: true,

  async match(context) {
    if (
      isStartCommand(context.text) ||
      isCancelCommand(context.text) ||
      isCleanerHelpCommand(context.text) ||
      isCleanerStatusCommand(context.text) ||
      isCleanerReviewTextCommand(context.text)
    ) {
      return true;
    }

    const session = await getCleanerSession(context, context.env);
    if (session?.mode === "coe_cleaner" && isActiveSessionStopCommand(context.text)) return true;
    return Boolean(session?.mode === "coe_cleaner" && doesMessageContinueCleaner(context, session));
  },

  async run(context) {
    if (isCleanerReviewTextCommand(context.text)) {
      const session = await getCleanerSession(context, context.env);
      const command = normalizeCommand(context.text);

      // Text commands are intentionally reserved so analytics cannot steal
      // them, but owner approval still requires the signed Slack review
      // interaction. A typed phrase must never bypass nonce/user/session checks.
      if (!session) {
        await reply(context, `There is no active Cleaner review waiting for *${command}*. Send \`COE_Cleaner\` to start a new run.`);
        return;
      }

      if (!["review_pending", "notification_pending", "database_pending"].includes(session.stage)) {
        await reply(context, `Cleaner is currently at *${session.stage || "unknown"}*. The *${command}* action is available only from the owner-review stage.`);
        return;
      }

      await reply(
        context,
        ["send notification", "add to database", "add to coe database"].includes(command)
          ? "Cleaner recognized the approval request. For safety, click *Send Notification to Team* on the latest owner-review message; Chuck will notify the team first, then start D1. Typed text cannot bypass the signed review action."
          : "Cleaner recognized `Clean again`. Click the *Clean again* button on the latest owner-review message so Chuck can verify the saved review nonce before resetting the run."
      );
      return;
    }

    if (isCleanerStatusCommand(context.text)) {
      const [control, session] = await Promise.all([
        getCleanerGlobalControl(context.env),
        getCleanerSession(context, context.env)
      ]);
      await reply(
        context,
        [
          "*COE Cleaner status*",
          `Global: *${control.paused ? "PAUSED" : "RUNNING"}*`,
          `Your session: *${session?.stage || "none"}*`,
          control.changedAt ? `Last global change: ${control.changedAt}` : ""
        ].filter(Boolean).join("\n")
      );
      return;
    }

    if (isCleanerHelpCommand(context.text)) {
      const session = await getCleanerSession(context, context.env);
      await reply(context, session ? cleanerHelpForStage(session.stage) : cleanerHelpForStage(""));
      return;
    }

    if (isCancelCommand(context.text)) {
      const active = await getCleanerSession(context, context.env);
      await clearCleanerSession(context);
      await reply(
        context,
        active
          ? "COE Cleaner cancelled. I discarded the pending cleaner session."
          : "There is no active COE Cleaner session to cancel."
      );
      return;
    }

    if (isStartCommand(context.text)) {
      if (await isCleanerPaused(context.env)) {
        await reply(context, "COE Cleaner is temporarily *PAUSED by admin*. No new Cleaner session was started.");
        return;
      }

      await startCleanerSession(context);
      await reply(
        context,
        [
          "COE Cleaner activated.",
          "Upload the RAW Seamless file first (.xlsx, .xls, .xlsm, .xlsb, .csv or .tsv).",
          "After I receive it, I will ask for the AI Domain Mapping file."
        ].join("\n")
      );
      return;
    }

    const session = await getCleanerSession(context, context.env);
    if (!session) return;

    // During an active cleaner session, short commands such as `stop` or
    // `cancel` must escape Cleaner mode instead of being interpreted as
    // missing run settings. Keep these generic aliases scoped to an active
    // session so they do not steal normal Chuck messages elsewhere.
    if (isActiveSessionStopCommand(context.text)) {
      await clearCleanerSession(context);
      await reply(
        context,
        "COE Cleaner cancelled. I discarded the pending cleaner session."
      );
      return;
    }

    if (isCleanerHelpCommand(context.text)) {
      await reply(context, cleanerHelpForStage(session.stage));
      return;
    }

    if (isClientListCommand(context.text)) {
      const preparation = await getCleanerPreparationSnapshot({ context });
      await reply(context, ["*Your QFR COE Accounts*", ...formatClientMenu(preparation.clients)].join("\n"));
      return;
    }

    if (await isCleanerPaused(context.env)) {
      await reply(
        context,
        "COE Cleaner is currently *PAUSED by admin*. I preserved your Cleaner session exactly where it is; continue after the admin runs `Resume Cleaning`."
      );
      return;
    }

    if (session.stage === "waiting_for_raw") {
      await handleRawUpload(context, session);
      return;
    }

    if (session.stage === "waiting_for_mapping") {
      await handleMappingUpload(context, session);
      return;
    }

    if (session.stage === "waiting_for_run_settings") {
      await handleRunSettings(context, session);
      return;
    }

    if (session.stage === "processing") {
      await reply(context, "COE Cleaner is already processing the uploaded files.");
      return;
    }

    if (session.stage === "review_pending") {
      await reply(context, "Your Cleaner files are waiting for owner review. Use *Send Notification to Team* or *Clean again* on the latest review message.");
      return;
    }

    if (session.stage === "notification_pending") {
      await reply(context, "This Cleaner review already passed the team-notification checkpoint and is waiting for its COE database sync. Click *Send Notification to Team* again to retry only the database step.");
      return;
    }

    if (session.stage === "review_committing") {
      await reply(context, "Chuck is processing your Cleaner approval now.");
      return;
    }

    await clearCleanerSession(context);
    await reply(context, "That COE Cleaner session was invalid or expired. Send `COE_Cleaner` to start again.");
  }
};

async function handleRawUpload(context, session) {
  const slackFile = firstSupportedFile(context.event?.files);

  if (!slackFile) {
    await reply(
      context,
      "COE Cleaner is waiting for the RAW Seamless spreadsheet/CSV. Upload the RAW file, or send `Cancel Cleaner`."
    );
    return;
  }

  const rawFile = pickSlackFileReference(slackFile);
  await saveCleanerSession(context, {
    ...session,
    stage: "waiting_for_mapping",
    rawFile
  });

  await reply(
    context,
    [
      `RAW file received: *${rawFile.name}*`,
      "Now upload the AI Domain Mapping file separately.",
      "Expected mapping: Domain/Website | Industry | Product/What they make | Campaign. Email columns, if present, are ignored for mapping; RAW Website is authoritative."
    ].join("\n")
  );
}

async function handleMappingUpload(context, session) {
  const mappingSlackFile = firstSupportedFile(context.event?.files);

  if (!mappingSlackFile) {
    await reply(
      context,
      "RAW is already stored for this session. I am waiting for the AI Domain Mapping spreadsheet/CSV."
    );
    return;
  }

  if (!session.rawFile?.id) {
    await clearCleanerSession(context);
    throw new Error("RAW file reference was lost. Send COE_Cleaner and upload the RAW file again.");
  }

  const mappingFile = pickSlackFileReference(mappingSlackFile);
  const preparation = await getCleanerPreparationSnapshot({ context });

  if (!preparation.clients.length) {
    throw new Error("Chuck could not find any active clients assigned to you in the Client Registry. Cleaner will not accept a free-text Client.");
  }

  await saveCleanerSession(context, {
    ...session,
    stage: "waiting_for_run_settings",
    mappingFile,
    approvedClients: preparation.clients,
    approvedClientOptions: preparation.clientOptions || [],
    requesterUserId: preparation.requesterUserId ?? null,
    requesterName: preparation.requesterName,
    existingWorkbookNames: preparation.workbookNames
  });

  await reply(
    context,
    [
      "Both files received.",
      "",
      "*Choose Client from your assigned client list:*",
      ...formatClientMenu(preparation.clients),
      "",
      "Then send:",
      "Client: <number or exact approved Client>",
      "Email Percentage: 60%",
      "Manufacturing Process: Investment Casting, CNC Machining",
      "",
      "Only clients assigned to you in the Client Registry are allowed."
    ].join("\n")
  );
}

async function handleRunSettings(context, session) {
  const replacementMappingSlackFile = firstSupportedFile(context.event?.files);

  if (replacementMappingSlackFile) {
    const replacementMappingFile = pickSlackFileReference(replacementMappingSlackFile);

    const preparation = await getCleanerPreparationSnapshot({ context });

    await saveCleanerSession(context, {
      ...session,
      stage: "waiting_for_run_settings",
      mappingFile: replacementMappingFile,
      runSettings: null,
      approvedClients: preparation.clients,
    approvedClientOptions: preparation.clientOptions || [],
    requesterUserId: preparation.requesterUserId ?? null,
      requesterName: preparation.requesterName,
      existingWorkbookNames: preparation.workbookNames
    });

    await reply(
      context,
      [
        `Replacement AI Domain Mapping file received: *${replacementMappingFile.name}*`,
        "I kept the RAW file already stored for this Cleaner session.",
        "",
        "*Choose Client from your assigned client list:*",
        ...formatClientMenu(preparation.clients),
        "",
        "Then send:",
        "Client: <number or exact approved Client>",
        "Email Percentage: 60%",
        "Manufacturing Process: ..."
      ].join("\n")
    );
    return;
  }

  // rawText preserves Slack line breaks while context.text intentionally
  // collapses whitespace for normal intent matching. parseRunSettings also
  // supports the collapsed one-line form, so either representation works.
  const parsed = parseRunSettings(context.text || context.sanitizedRawText);

  if (!parsed.client || parsed.emailPercentage === null || !parsed.manufacturingProcess) {
    const missing = [];
    if (!parsed.client) missing.push("Client");
    if (parsed.emailPercentage === null) missing.push("Email Percentage");
    if (!parsed.manufacturingProcess) missing.push("Manufacturing Process");

    await reply(
      context,
      [
        `I still need: ${missing.join(", ")}.`,
        "Send them like this:",
        "Client: <approved Client number/name>",
        "Email Percentage: 60%",
        "Manufacturing Process: ...",
        "Send `Client List` to see the approved Clients again."
      ].join("\n")
    );
    return;
  }

  const approvedClient = resolveApprovedClient(parsed.client, session.approvedClients);
  if (!approvedClient) {
    await reply(
      context,
      [
        `Client *${parsed.client}* is not an approved Client selection.`,
        "Choose one of the Clients below:",
        ...formatClientMenu(session.approvedClients || []),
        "",
        "Use `Client: <number>` or the exact approved Client name."
      ].join("\n")
    );
    return;
  }

  if (parsed.emailPercentage < 0 || parsed.emailPercentage > 100) {
    await reply(context, "Email Percentage must be between 0% and 100%.");
    return;
  }

  if (!session.rawFile?.id || !session.mappingFile?.id) {
    await clearCleanerSession(context);
    throw new Error("One of the cleaner file references was lost. Send COE_Cleaner and upload both files again.");
  }

  // Recheck the mapping when settings arrive; an account can be reassigned
  // during a Cleaner session. Numeric IDs are internal, never shown to staff.
  const numericMode = String(context.env?.CHUCK_NUMERIC_ID_CLEANER_ENABLED || "").toLowerCase() === "true";
  let verified = null;
  let verifiedUserId = null;
  if (numericMode) {
    const scope = await resolveCleanerD1Scope(context.env, context.userId || context.actorId);
    verified = scope?.clientOptions?.find(item => item.name === approvedClient) || null;
    verifiedUserId = Number(scope?.requesterUserId);
    const original=session.approvedClientOptions?.find(item=>item.name===approvedClient);
    if ((original && Number(original.clientId)!==Number(verified?.clientId)) ||
        (session.requesterUserId!=null && Number(session.requesterUserId)!==verifiedUserId)) {
      throw new Error("Cleaner client identity changed. Restart Cleaner to refresh your client list.");
    }
    if (!verified || !Number.isSafeInteger(verified.clientId) || verified.clientId <= 0 ||
        !Number.isSafeInteger(verifiedUserId) || verifiedUserId <= 0) {
      throw new Error("Cleaner client assignment changed. Restart Cleaner to select a verified account.");
    }
  }

  const runSettings = {
    client: approvedClient,
    ...(verified ? { clientId: verified.clientId, requesterUserId: verifiedUserId } : {}),
    emailPercentage: `${parsed.emailPercentage}%`,
    manufacturingProcess: parsed.manufacturingProcess
  };

  if (await isCleanerPaused(context.env)) {
    await reply(
      context,
      "COE Cleaner was paused before processing began. I preserved the RAW file, mapping file and session; send the settings again after `Resume Cleaning`."
    );
    return;
  }

  await saveCleanerSession(context, {
    ...session,
    stage: "processing",
    runSettings
  });

  try {
    await reply(
      context,
      [
        "Settings received. Cleaner job queued for background processing...",
        `Client: *${runSettings.client}*`,
        `Email Percentage: *${runSettings.emailPercentage}*`,
        `Manufacturing Process: *${runSettings.manufacturingProcess}*`
      ].join("\n")
    );

    // Heavy XLSX parsing/cleaning is intentionally moved out of the Slack
    // request pipeline. chuck-data-engine receives a tiny service-binding
    // request and puts the real transform onto the Cleaner Queue consumer,
    // which has the CPU budget intended for long-running queue work.
    const { queueCleanerTransformRemote } = await import("../../infrastructure/dataEngineClient.js");
    const queued = await queueCleanerTransformRemote({
      context,
      session: { ...session, runSettings },
      runSettings
    });
    if (queued?.queued === false) throw new Error(queued?.reason || "Cleaner background job could not be queued.");
  } catch (error) {
    // Preserve both file references so corrected run settings can be retried.
    await saveCleanerSession(context, {
      ...session,
      stage: "waiting_for_run_settings",
      runSettings: null
    });
    throw error;
  }
}

export async function handleRemoteCleanerTransformResult(body = {}, env = {}) {
  const result = body?.result || {};
  const context = remoteCleanerContext(result, env);
  const session = await getCleanerSession(context, env);
  if (!session || session.mode !== "coe_cleaner") {
    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      context.channelId,
      "Cleaner finished, but the original Cleaner session is no longer available. The generated files were uploaded above; run `COE_Cleaner` again before adding them to the database.",
      context.threadTs ? { threadTs: context.threadTs } : {}
    ).catch(() => {});
    return { status: "session-missing" };
  }

  const reviewSummary = result.reviewSummary || {};
  const reviewNonce = crypto.randomUUID();
  const { buildCleanerReviewBlocks } = await import("./cleaner/review.js");
  const timezoneQa = reviewSummary.timezoneQa || {};
  const warnings = Array.isArray(reviewSummary.warnings) ? reviewSummary.warnings : [];
  const reviewText = [
    "COE Cleaner files are ready for review.",
    `Date: ${reviewSummary.runDateText || ""} CT`,
    `CALL_DATA: ${Number(reviewSummary.callRows || 0)}`,
    `EMAIL_DATA: ${Number(reviewSummary.emailRows || 0)}`,
    `QBOs Removed: ${Number(reviewSummary.qboRemoved || 0)}`,
    `Wrong Numbers Removed: ${Number(reviewSummary.wrongNumbersRemoved || 0)}`,
    `Undelivered Emails Removed: ${Number(reviewSummary.undeliveredEmailsRemoved || 0)}`,
    `Unmapped rows preserved: ${Number(reviewSummary.unmappedRowsPreserved || 0)}`,
    `Rows removed due mapping failure: ${Number(reviewSummary.rowsRemovedDueMappingFailure || 0)}`,
    `CALL Timezone: EST ${Number(timezoneQa.finalEst || 0)} | CST ${Number(timezoneQa.finalCst || 0)} | PST ${Number(timezoneQa.finalPst || 0)} | CST default ${Number(timezoneQa.defaultedToCst || 0)}`,
    `Blank/invalid CALL timezone: ${Number(timezoneQa.blank || 0)}/${Number(timezoneQa.invalid || 0)}`,
    `Timezone authority: ${result.timezoneMappingSource || "bundled"}`,
    "",
    "Nothing has been written to the COE database yet.",
    "Review the files, then choose Send Notification to Team or Clean again.",
    ...(warnings.length ? ["", "Warnings:", ...warnings.map(item => `• ${item}`)] : [])
  ].join("\n");

  const reviewMessage = await postSlackMessage(
    env.SLACK_BOT_TOKEN,
    context.channelId,
    reviewText,
    {
      ...(context.threadTs ? { threadTs: context.threadTs } : {}),
      blocks: buildCleanerReviewBlocks(reviewSummary, reviewNonce)
    }
  );

  await saveCleanerSession(context, {
    ...session,
    stage: "review_pending",
    runSettings: result.runSettings || session.runSettings || null,
    reviewWorkbookFile: result.reviewWorkbookFile || null,
    reviewCsvFile: result.reviewCsvFile || null,
    reviewSummary,
    reviewNonce,
    reviewMessageTs: String(reviewMessage?.ts || ""),
    reviewThreadTs: String(context.threadTs || ""),
    notificationSent: false,
    notificationSentAt: "",
    databaseQueued: false,
    databaseResult: null,
    timezoneMappingSource: result.timezoneMappingSource || "bundled"
  });
  return { status: "review-ready" };
}

export async function handleRemoteCleanerTransformFailure(body = {}, env = {}) {
  const result = body?.result || {};
  const context = remoteCleanerContext(result, env);
  const session = await getCleanerSession(context, env);
  if (session?.mode === "coe_cleaner") {
    await saveCleanerSession(context, { ...session, stage: "waiting_for_run_settings", runSettings: null });
  }
  await postSlackMessage(
    env.SLACK_BOT_TOKEN,
    context.channelId,
    `Cleaner background processing failed: ${String(result.error || "Unknown error").slice(0, 500)}\nYour RAW and Mapping file references were preserved. Send the Cleaner settings again to retry.`,
    context.threadTs ? { threadTs: context.threadTs } : {}
  );
  return { status: "failed-notified" };
}

function remoteCleanerContext(result = {}, env = {}) {
  const userId = String(result.userId || "").trim();
  const channelId = String(result.channelId || "").trim();
  if (!userId || !channelId) throw new Error("Cleaner callback is missing Slack user/channel identity.");
  return {
    env,
    userId,
    actorId: userId,
    channelId,
    threadTs: String(result.threadTs || "").trim()
  };
}


export function doesMessageContinueCleaner(context, session) {
  if (!session?.mode) return false;
  const text = String(context?.text || "").trim();
  const files = Array.isArray(context?.event?.files) ? context.event.files : [];
  const hasSupportedFile = files.some(isSupportedCleanerFile);

  if (isClientListCommand(text)) return true;
  if (["waiting_for_raw", "waiting_for_mapping"].includes(session.stage)) return hasSupportedFile;
  if (session.stage === "waiting_for_run_settings") {
    return hasSupportedFile || isClientListCommand(text) || /\b(?:client|email\s+percentage|manufacturing\s+process)\s*:/i.test(text);
  }
  // Processing/review states are controlled by explicit Cleaner commands and
  // interactive callbacks, not by arbitrary subsequent business questions.
  return false;
}

export function parseRunSettings(text) {
  const source = normalizeRunSettingsText(text);

  const client = extractLabelValue(source, ["client"]);
  const manufacturingProcess = extractLabelValue(source, [
    "manufacturing process",
    "manufacturing processes",
    "process"
  ]);

  // Parse the numeric percentage independently from the generic label parser.
  // Slack can normalize spacing/punctuation in rich-text messages, so accept:
  // Email Percentage: 60%, Email Percentage:60%, Email Percentage 60,
  // Email Percent=60 and Email Threshold - 60.
  const emailPercentage = extractEmailPercentage(source);

  return {
    client,
    emailPercentage,
    manufacturingProcess
  };
}

function normalizeRunSettingsText(text) {
  return String(text || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[：﹕]/g, ":")
    .replace(/[％]/g, "%")
    .trim();
}

function extractEmailPercentage(text) {
  const source = String(text || "");
  const patterns = [
    /(?:^|\s)email\s*percentage\s*(?::|=|-)?\s*([0-9]+(?:\.[0-9]+)?)\s*%?/i,
    /(?:^|\s)email\s*percent\s*(?::|=|-)?\s*([0-9]+(?:\.[0-9]+)?)\s*%?/i,
    /(?:^|\s)email\s*threshold\s*(?::|=|-)?\s*([0-9]+(?:\.[0-9]+)?)\s*%?/i,
    /(?:^|\s)email\s*%\s*(?::|=|-)?\s*([0-9]+(?:\.[0-9]+)?)\s*%?/i
  ];

  for (const pattern of patterns) {
    const match = source.match(pattern);
    if (match?.[1]) return parsePercent(match[1]);
  }

  // Keep the old label-value path as a final compatibility fallback.
  const fallback = extractLabelValue(source, [
    "email percentage",
    "email percent",
    "email %",
    "email threshold"
  ]);
  return parsePercent(fallback);
}

const RUN_SETTING_LABELS = Object.freeze([
  "manufacturing processes",
  "manufacturing process",
  "email percentage",
  "email threshold",
  "email percent",
  "email %",
  "client",
  "process"
]);

function extractLabelValue(text, labels) {
  const source = String(text || "").trim();
  if (!source) return "";

  // src/core/context.js deliberately collapses all whitespace in context.text.
  // Therefore a Slack message typed on three lines can arrive here as:
  // Client: DPI Email Percentage: 60 Manufacturing Process: Investment Casting
  // Capture each value only until the next known cleaner label, not until a
  // newline. This works for both the original multi-line Slack text and the
  // normalized single-line context.text.
  const allLabels = RUN_SETTING_LABELS
    .map(escapeRegex)
    .join("|");

  for (const label of labels) {
    const escaped = escapeRegex(label);
    const pattern = new RegExp(
      `(?:^|\\s)${escaped}\\s*:\\s*(.*?)(?=\\s+(?:${allLabels})\\s*:|$)`,
      "i"
    );
    const match = source.match(pattern);
    if (match?.[1]) return cleanRunSettingValue(match[1]);
  }

  return "";
}

function cleanRunSettingValue(value) {
  return String(value || "")
    .trim()
    .replace(/[;,]+\s*$/, "")
    .trim();
}

function escapeRegex(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parsePercent(value) {
  const text = String(value || "").trim();
  if (!text) return null;

  const number = Number(text.replace(/%/g, "").replace(/,/g, "").trim());
  if (!Number.isFinite(number)) return null;

  // "0.6" is interpreted as 60%, matching the cleaner engine's accepted
  // decimal percentage form. Normal whole-number input such as 60 remains 60%.
  if (number > 0 && number <= 1 && !text.includes("%")) {
    return number * 100;
  }

  return number;
}

function firstSupportedFile(files) {
  if (!Array.isArray(files)) return null;
  return files.find(isSupportedCleanerFile) || null;
}

export function isStartCommand(text) {
  const normalized = normalizeCommand(text);
  return ["coe cleaner", "coecleaner", "cleaner"].includes(normalized);
}

export function isCancelCommand(text) {
  const normalized = normalizeCommand(text);
  return [
    "cancel cleaner",
    "cancel coe cleaner",
    "coe cleaner cancel",
    "coecleaner cancel",
    "stop cleaner",
    "stop coe cleaner",
    "coe cleaner stop",
    "coecleaner stop"
  ].includes(normalized);
}

export function isCleanerReviewTextCommand(text) {
  const normalized = normalizeCommand(text);
  return ["clean again", "send notification", "add to database", "add to coe database"].includes(normalized);
}

function isCleanerStatusCommand(text) {
  const normalized = normalizeCommand(text);
  return ["cleaner status", "coe cleaner status", "coecleaner status"].includes(normalized);
}

function isActiveSessionStopCommand(text) {
  const normalized = normalizeCommand(text);
  return [
    "stop",
    "cancel",
    "exit",
    "stop cleaner",
    "exit cleaner",
    "stop coe cleaner",
    "exit coe cleaner"
  ].includes(normalized) || isCancelCommand(text);
}

function isCleanerHelpCommand(text) {
  const normalized = normalizeCommand(text);
  return [
    "cleaner help",
    "coe cleaner help",
    "coecleaner help"
  ].includes(normalized);
}

function cleanerHelpForStage(stage) {
  if (stage === "waiting_for_raw") {
    return [
      "COE Cleaner is active and waiting for the RAW Seamless file.",
      "Upload the RAW spreadsheet/CSV, or send `stop` to exit Cleaner mode."
    ].join("\n");
  }

  if (stage === "waiting_for_mapping") {
    return [
      "COE Cleaner already has the RAW file and is waiting for the AI Domain Mapping file.",
      "Upload the mapping spreadsheet/CSV, or send `stop` to exit Cleaner mode."
    ].join("\n");
  }

  if (stage === "waiting_for_run_settings") {
    return [
      "COE Cleaner has both files. Send:",
      "Client: <approved Client number/name>",
      "Email Percentage: 60%",
      "Manufacturing Process: ...",
      "Send `Client List` to see approved Clients again.",
      "Send `stop` to exit Cleaner mode."
    ].join("\n");
  }

  return [
    "*COE Cleaner help*",
    "Start: `COE_Cleaner` or `Cleaner`",
    "Status: `Cleaner status`",
    "Cancel: `Cancel Cleaner`",
    "Admin controls: `Pause Cleaner` / `Resume Cleaner`",
    "Flow: RAW Seamless -> AI Domain Mapping -> Client / Email Percentage / Manufacturing Process -> owner review -> COE database.",
    "After review, *Send Notification to Team* posts the team notification first; only after that succeeds does Chuck start the D1 append/dedupe pipeline. Bridge.xlsx is not used.",
    "Historical already-cleaned workbooks use `DB_Upsert` and do not rerun Cleaner.",
    "3.9.5 integrity: RAW Website stays authoritative; timezone resolution uses the validated/bundled InsideJob chart before CST fallback, with per-row trace and CALL_DATA QA."
  ].join("\n");
}

function formatClientMenu(clients) {
  const values = Array.isArray(clients) ? clients.filter(Boolean) : [];
  if (!values.length) return ["• No approved Clients found."];
  return values.map((client, index) => `${index + 1}. ${client}`);
}

function resolveApprovedClient(value, clients) {
  const options = Array.isArray(clients) ? clients.filter(Boolean) : [];
  const text = String(value || "").trim();
  if (!text) return "";

  if (/^\d+$/.test(text)) {
    const index = Number.parseInt(text, 10) - 1;
    return options[index] || "";
  }

  const normalized = text.toLowerCase();
  return options.find(client => String(client).trim().toLowerCase() === normalized) || "";
}

function isClientListCommand(text) {
  return ["client list", "clients", "show clients", "approved clients"].includes(normalizeCommand(text));
}


function normalizeCommand(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
