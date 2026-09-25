// ======================================================
// CHUCK 3.3.0-alpha.2.5 - RESPONSE INTELLIGENCE FEATURE
// ======================================================

import {
  getQfrConfig
} from "../../config.js";

import {
  reply
} from "../../actions/slack/reply.js";

import {
  detectResponseTransformation,
  transformLastResponse
} from "../../conversation/responseIntelligence.js";

import {
  resolveDialogueAnswer
} from "../../conversation/dialogue.js";

import {
  loadConversationMemory,
  saveConversationMemory
} from "../../memory/conversation.js";

import {
  loadD1RecordsByIds
} from "../qbo-d1/operationalReader.js";

export default {
  id: "response-intelligence",
  label: "response intelligence",
  priority: 2150,
  agentAccess: "read",
  exposeErrors: true,

  async match(context) {
    const memory = await loadConversationMemory(context);
    const dialogue = resolveDialogueAnswer(
      context.text,
      memory.pendingDialogue,
      memory.activePlan || memory.lastPlan
    );

    // "No" always belongs here so Chuck can dismiss the optional prompt
    // without re-running the previous analysis. "Yes" belongs here only when
    // the stored action is a response transformation; plan-patch yes replies
    // intentionally fall through to Jarvis/Conversation Engine.
    if (dialogue?.dismiss) return true;
    if (dialogue?.accepted && dialogue.actionType === "response_transform") return true;

    return Boolean(detectResponseTransformation(context.text, memory));
  },

  async run(context) {
    const config = getQfrConfig(context.env);
    const memory = await loadConversationMemory(context);
    const dialogue = resolveDialogueAnswer(
      context.text,
      memory.pendingDialogue,
      memory.activePlan || memory.lastPlan
    );

    if (dialogue?.dismiss) {
      const response = dialogue.response || "Got it.";
      await saveConversationMemory(context, {
        previousMemory: memory,
        activePlan: memory.activePlan || memory.lastPlan,
        lastResult: memory.lastResult,
        lastResponse: response,
        responseBase: memory.responseBase || memory.lastResponse,
        responseMode: "dialogue-dismissed",
        pendingClarification: memory.pendingClarification || memory.pending,
        pendingDialogue: null,
        referenceFrame: memory.referenceFrame,
        topicStack: memory.topicStack,
        recentTurns: memory.recentTurns
      }, config.conversationTtlSeconds);
      await reply(context, response);
      return;
    }

    const transform = dialogue?.accepted && dialogue.actionType === "response_transform"
      ? dialogue.request
      : detectResponseTransformation(context.text, memory);

    if (!transform) {
      await reply(context, "I don't have a previous answer to transform yet.");
      return;
    }

    // More-detail is the only continuation that needs record-level enrichment.
    // p0.7 reads only retained Response IDs from D1; no QFR/Truth snapshot load.
    const retainedIds = memory?.lastResult?.recordIds || memory?.lastResult?.record_ids || [];
    const snapshot = transform.mode === "deeper" && retainedIds.length
      ? await loadD1RecordsByIds(context.env, retainedIds).catch(() => null)
      : null;

    const response = await transformLastResponse({
      request: transform,
      memory,
      env: context.env,
      snapshot
    });

    await saveConversationMemory(context, {
      previousMemory: memory,
      activePlan: memory.activePlan || memory.lastPlan,
      lastResult: memory.lastResult,
      answerValidation: memory.lastResult?.businessMetadata?.validation
        ? { ...memory.lastResult.businessMetadata.validation, validationSource: "parent_answer_reuse" }
        : null,
      lastResponse: response,
      responseBase: memory.responseBase || memory.lastResponse,
      responseMode: transform.mode,
      pendingClarification: memory.pendingClarification || memory.pending,
      pendingDialogue: null,
      referenceFrame: memory.referenceFrame,
      topicStack: memory.topicStack,
      recentTurns: memory.recentTurns
    }, config.conversationTtlSeconds);

    await reply(context, response);
  }
};
