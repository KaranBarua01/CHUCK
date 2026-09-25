// ======================================================
// CHUCK 3.3.0-alpha.2.5.2.3.10 - MANUAL QBO POST
// ======================================================
// Human command surface:
//   Preview QBO Update [date]
//   Post QBO Update [date]
//
// This feature never writes QFR. It uses QFR SlackUpdate as source history and
// a Durable Object posted-ID registry for Chuck-command idempotency.
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { postSlackMessage } from "../../integrations/slack/client.js";
import { parsePeriod } from "../../brains/analysis/query.js";
import { getQfrConfig, parseBoolean } from "../../config.js";
import {
  claimRuntimeKey,
  hasDurableRuntimeState,
  readRuntimeValue,
  writeRuntimeValue
} from "../../infrastructure/durableRuntimeState.js";
import {
  buildDailyQboMachinePayload,
  buildDailyQboPost
} from "./qbo-post/engine.js";
import {
  DEFAULT_SLACK_IDENTITIES
} from "../../integrations/slack/trustedBots.js";

import {
  auditDailyQboReport
} from "../../learning/auditor.js";

const POST_REGISTRY_KEY = "qbo-post-registry:v1";
const POST_REGISTRY_TTL_SECONDS = 45 * 24 * 60 * 60;

export default {
  id: "qbo-manual-post",
  label: "QBO manual post",
  priority: 2910,
  agentAccess: "deny",
  exposeErrors: true,

  match(context) {
    if (context.isTrustedBot) return false;
    return Boolean(parseCommand(context.text));
  },

  async run(context) {
    const command = parseCommand(context.text);
    if (!command) return;

    const config = getQfrConfig(context.env);
    const period = parsePeriod(command.dateText || "today", config.timezone, Date.now(), "today");
    if (period.invalid) {
      await reply(context, `${period.error} I did not widen the QBO report period.`);
      return;
    }
    if (period.startDate !== period.endDate) {
      await reply(context, "QBO Preview/Post needs one report date. Example: `Post QBO Update 9/4/26`.");
      return;
    }

    const { getTruthSnapshot } = await import("../../brains/truth/reader.js");
    const snapshot = await getTruthSnapshot(context.env);
    const registry = await readPostRegistry(context.env);
    const built = buildDailyQboPost(snapshot, period.startDate);

    const reportAnomalies = auditDailyQboReport(built);
    if (reportAnomalies.length) {
      await reply(context, `QBO report safety check failed: ${reportAnomalies.map(item => item.message).join(" | ")} Nothing was posted.`);
      return;
    }

    if (command.action === "preview") {
      await replyChunked(context, `*PREVIEW — nothing has been posted or marked by Chuck*\n\n${built.text}`);
      return;
    }

    if (!hasDurableRuntimeState(context.env)) {
      await reply(
        context,
        "Official QBO posting is disabled because `CONVERSATION_STATE` is unavailable. Chuck will not post without durable idempotency protection. `Preview QBO Update` is still safe to use."
      );
      return;
    }

    const channelId = String(context.env.QBO_POST_CHANNEL_ID || "").trim() || fallbackPostChannel(context);
    if (!channelId) {
      await reply(context, "Set `QBO_POST_CHANNEL_ID`, or run `Post QBO Update <date>` from the destination Slack channel. Chuck will not guess the official QBO channel from a DM.");
      return;
    }

    if (!built.detailedRecords.length) {
      await reply(context, `No qualifying QBO records were found for ${period.startDate}.`);
      return;
    }

    const recordIds = built.detailedRecords.map(record => String(record.responseId || record.id || "").trim()).filter(Boolean);
    const batchKey = `${period.startDate}|${[...recordIds].sort().join(",")}`;
    if (registry.batches?.[batchKey]) {
      await reply(context, `That exact QBO batch was already posted by Chuck at ${new Date(registry.batches[batchKey].postedAt).toISOString()}.`);
      return;
    }

    // Atomic pre-claim prevents two simultaneous Post commands from both
    // publishing before the durable batch registry is updated.
    const claim = await claimRuntimeKey(context.env, `qbo-post:${batchKey}`, 15 * 60);
    if (claim?.duplicate) {
      await reply(context, "That exact QBO batch is already being posted or was just posted. I did not send a duplicate.");
      return;
    }

    const posted = await postSlackMessage(context.env.SLACK_BOT_TOKEN, channelId, built.text);
    const now = Date.now();
    registry.records = registry.records || {};
    registry.batches = registry.batches || {};
    for (const id of recordIds) registry.records[id] = now;
    registry.batches[batchKey] = {
      postedAt: now,
      reportDate: period.startDate,
      channelId,
      ts: String(posted?.ts || ""),
      recordIds
    };
    prunePostRegistry(registry, now);
    const registryWritten = await writeRuntimeValue(
      context.env,
      POST_REGISTRY_KEY,
      registry,
      POST_REGISTRY_TTL_SECONDS
    );
    if (!registryWritten) {
      throw new Error("QBO post succeeded but durable idempotency registry could not be persisted.");
    }

    if (parseBoolean(context.env.CHUCK_AGENT_PUSH_ON_QBO_POST, false) && posted?.ts) {
      await pushAgentPayload(context.env, channelId, posted.ts, built);
    }

    await reply(
      context,
      [
        "QBO update posted.",
        `Report Date: ${period.startDate}`,
        `QBOs posted: ${built.reportRecords.length}`,
        `Destination: ${channelId}`,
        "QFR workbook was not modified; Chuck-command idempotency is stored in Durable Object state."
      ].join("\n")
    );
  }
};

export function parseCommand(text) {
  const value = String(text || "").trim();
  let match = value.match(/^preview\s+qbo\s+update(?:\s+(.+))?$/i);
  if (match) return { action: "preview", dateText: String(match[1] || "").trim() };

  match = value.match(/^post\s+qbo\s+update(?:\s+(.+))?$/i);
  if (match) return { action: "post", dateText: String(match[1] || "").trim() };

  // Trusted agents use this wording through agentContract.js. For a human,
  // the same phrase is deliberately read-only and aliases to Preview.
  match = value.match(/^daily\s+qbo\s+post(?:\s+for)?\s+(.+)$/i);
  if (match) return { action: "preview", dateText: String(match[1] || "").trim(), alias: "daily-qbo-post" };

  return null;
}

async function readPostRegistry(env) {
  try {
    const existing = await readRuntimeValue(env, POST_REGISTRY_KEY);
    if (existing && typeof existing === "object") {
      return {
        version: 1,
        records: existing.records && typeof existing.records === "object" ? existing.records : {},
        batches: existing.batches && typeof existing.batches === "object" ? existing.batches : {}
      };
    }
  } catch (error) {
    console.warn("QBO post registry read failed; using empty registry:", error);
  }

  return { version: 1, records: {}, batches: {} };
}

function prunePostRegistry(registry, now) {
  const cutoff = now - POST_REGISTRY_TTL_SECONDS * 1000;
  for (const [id, timestamp] of Object.entries(registry.records || {})) {
    if (Number(timestamp || 0) < cutoff) delete registry.records[id];
  }
  for (const [key, batch] of Object.entries(registry.batches || {})) {
    if (Number(batch?.postedAt || 0) < cutoff) delete registry.batches[key];
  }
}

function fallbackPostChannel(context) {
  const channel = String(context.channelId || "").trim();
  if (context.isDM || channel.startsWith("D")) return "";
  return channel;
}

async function pushAgentPayload(env, channelId, threadTs, built) {
  const payload = buildDailyQboMachinePayload(built);

  const mention = `<@${DEFAULT_SLACK_IDENTITIES.viktorUserId}> <@${DEFAULT_SLACK_IDENTITIES.claudeUserId}>`;
  const text = `${mention} — Chuck read-only QBO payload\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``;
  await postSlackMessage(env.SLACK_BOT_TOKEN, channelId, text, { threadTs });
}

async function replyChunked(context, text, maxChars = 30000) {
  const value = String(text || "");
  if (value.length <= maxChars) {
    await reply(context, value);
    return;
  }

  const lines = value.split("\n");
  let buffer = "";
  for (const line of lines) {
    const next = buffer ? `${buffer}\n${line}` : line;
    if (next.length > maxChars && buffer) {
      await reply(context, buffer);
      buffer = line;
    } else {
      buffer = next;
    }
  }
  if (buffer) await reply(context, buffer);
}
