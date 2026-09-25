// ======================================================
// CHUCK 3.9.6.5 - CORRELATED SLACK REPLY ACTIONS
// ======================================================
// Request execution is claimed before routing. Outbound idempotency is per
// logical response PART, not per event, so deliberate multi-part responses
// (diagnostics, full records, trusted-agent machine payloads) remain possible
// while a duplicate execution cannot emit a second copy of the same sequence.
// ======================================================

import {
  postSlackMessage,
  openSlackDM
} from "../../integrations/slack/client.js";

import { guardSlackOutput } from "./outputGuard.js";
import { claimRuntimeKey } from "../../infrastructure/durableRuntimeState.js";
import { persistPreparedAnswer } from "../../memory/answerEnvelope.js";
import { commitConversationAnswerPointer } from "../../memory/conversation.js";
import {
  logicalReplyPartKey,
  recordLifecycleReply
} from "../../infrastructure/requestLifecycle.js";

export async function reply(context, text, options = {}) {
  const explicitMachinePayload = options?.responseType === "machine-payload";
  const guarded = guardSlackOutput(text, {
    // Machine payloads are deliberately serialized by logicalResponse.js and
    // explicitly requested by audit/full-record flows. They must not be run
    // through human-output serialization heuristics that can replace a valid
    // payload with the generic reliability fallback.
    trustedAgent: Boolean(context?.isTrustedBot) || explicitMachinePayload
  });

  if (!guarded.ok) {
    console.error("Chuck blocked unreliable Slack output", {
      reason: guarded.reason,
      requestId: context?.requestId || "",
      featureTextLength: String(text ?? "").length
    });
  }

  const eventId = String(context?.eventId || "").trim();
  const partIndex = Number(context?.__replyPartCounter || 0) + 1;
  context.__replyPartCounter = partIndex;
  const partKey = logicalReplyPartKey(context, partIndex, options?.partKey || "");

  if (eventId && partKey) {
    const claim = await claimRuntimeKey(context.env, partKey, 10 * 60);
    if (!claim) throw new Error("Slack reply idempotency requires CONVERSATION_STATE.");
    if (claim.duplicate) {
      return {
        ok: true,
        duplicateSuppressed: true,
        eventId,
        logicalResponseId: context?.logicalResponseId || "",
        partIndex
      };
    }
  }

  try {
    const threadOverrideProvided = Object.prototype.hasOwnProperty.call(options || {}, "threadTs");
    const targetThreadTs = threadOverrideProvided ? String(options.threadTs || "").trim() : String(context.threadTs || "").trim();
    const send = typeof context?.__testPostSlackMessage === "function"
      ? context.__testPostSlackMessage
      : postSlackMessage;
    const sendOptions = {};
    if (targetThreadTs) sendOptions.threadTs = targetThreadTs;
    if (Array.isArray(options?.blocks) && options.blocks.length) sendOptions.blocks = options.blocks;
    context.slackPostStarted = Date.now();
    let result;
    try {
      result = await sendWithRetry(send, [
        context.env.SLACK_BOT_TOKEN,
        context.channelId,
        guarded.text,
        sendOptions
      ], context);
    } catch (error) {
      if (!sendOptions.blocks || !isInvalidBlocksError(error)) throw error;
      const fallbackOptions = { ...sendOptions };
      delete fallbackOptions.blocks;
      console.warn("Chuck Slack blocks were rejected; falling back to the same text answer without blocks", {
        requestId: context?.requestId || "",
        slackError: String(error?.slackError || "invalid_blocks")
      });
      result = await sendWithRetry(send, [
        context.env.SLACK_BOT_TOKEN,
        context.channelId,
        guarded.text,
        fallbackOptions
      ], context);
      context.p0BlocksDropped = true;
    }
    context.slackPostCompleted = Date.now();

    await recordLifecycleReply(context, {
      replyTs: result?.ts || "",
      responseType: options?.responseType || inferResponseType(guarded.text),
      partIndex,
      chunkIndex: Number(options?.chunkIndex || 0),
      chunkCount: Number(options?.chunkCount || 0)
    });

    // 3.9.16 answer provenance is committed only after the human-visible Slack
    // message exists. Machine/detail chunks cannot replace the canonical
    // business answer for Why/Audit/thread inheritance.
    if (context?.__pendingAnswerEnvelope && !context?.__answerEnvelopeCommitted && !explicitMachinePayload) {
      try {
        const envelope = await persistPreparedAnswer(
          context,
          context.__pendingAnswerEnvelope,
          result?.ts || ""
        );
        await commitConversationAnswerPointer(context, envelope);
        context.__answerEnvelopeCommitted = true;
        context.previousAnswerId = envelope?.answerId || context.previousAnswerId || "";
      } catch (error) {
        context.errorStage = "answer_provenance";
        console.error("Chuck posted the answer but failed to bind immutable answer provenance", {
          requestId: context?.requestId || "",
          error: error instanceof Error ? error.message : String(error)
        });
        throw error;
      }
    }

    return {
      ...result,
      logicalResponseId: context?.logicalResponseId || "",
      partIndex
    };
  } catch (error) {
    context.slackPostCompleted = Date.now();
    context.errorStage = context.errorStage || "slack_post";
    console.error("Chuck Slack reply failed", {
      eventId,
      requestId: context?.requestId || "",
      logicalResponseId: context?.logicalResponseId || "",
      partIndex,
      error: error instanceof Error ? error.message : String(error)
    });
    throw error;
  }
}

export async function sendDirectMessage(env, userId, text) {
  const channelId = await openSlackDM(
    env.SLACK_BOT_TOKEN,
    userId
  );

  const guarded = guardSlackOutput(text);
  if (!guarded.ok) {
    console.error("Chuck blocked unreliable direct-message output", { reason: guarded.reason });
  }

  await postSlackMessage(
    env.SLACK_BOT_TOKEN,
    channelId,
    guarded.text
  );

  return channelId;
}

function inferResponseType(value) {
  const text = String(value || "");
  if (/```json/i.test(text)) return "machine-payload";
  if (/\bPREVIEW\b/i.test(text)) return "preview";
  if (/diagnostic|system test/i.test(text)) return "diagnostic";
  return "human-text";
}

async function sendWithRetry(send, args, context) {
  const maxAttempts = 3;
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await send(...args);
    } catch (error) {
      lastError = error;
      if (!isTransientSlackError(error) || attempt >= maxAttempts) break;
      const retryAfterMs = Number(error?.retryAfterMs ?? (Number(error?.retryAfter || 0) * 1000));
      const delayMs = Number.isFinite(retryAfterMs) && retryAfterMs > 0
        ? retryAfterMs
        : 125 * (2 ** (attempt - 1));
      console.warn("Chuck transient Slack post failed; retrying", {
        requestId: context?.requestId || "",
        attempt,
        nextAttempt: attempt + 1,
        delayMs,
        status: Number(error?.status || 0) || undefined
      });
      await sleep(delayMs);
    }
  }
  throw lastError || new Error("Slack post failed.");
}

function isInvalidBlocksError(error) {
  return String(error?.slackError || "").toLowerCase() === "invalid_blocks" ||
    /\binvalid_blocks\b/i.test(String(error?.message || ""));
}

function isTransientSlackError(error) {
  const status = Number(error?.status || 0);
  if (status === 429 || status >= 500) return true;
  const code = String(error?.code || "").toUpperCase();
  if (["ETIMEDOUT", "ECONNRESET", "EAI_AGAIN", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"].includes(code)) return true;
  return status === 0 && /fetch failed|network|timeout|timed out|socket/i.test(String(error?.message || ""));
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms || 0))));
}
