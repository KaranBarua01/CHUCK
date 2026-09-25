// ======================================================
// CHUCK 3.9.8.5 - RESULT-BOUND PROGRESSIVE DISCLOSURE
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { loadD1RecordsByIds } from "../qbo-d1/operationalReader.js";
import { classifyTurnType, TURN_TYPES } from "../../core/turnType.js";
import { writeRequestLifecycle } from "../../infrastructure/requestLifecycle.js";
import { enqueueBusinessReplay } from "../../infrastructure/requestPipeline.js";
import { loadConversationMemory, saveConversationMemory } from "../../memory/conversation.js";
import { buildGroupedExpansionReplayPlan, hasStoredGroupedRows, isExpandableAnalyticalResult, recordIdsForDrilldown, renderStoredBusinessExpansion } from "../../intelligence/resultContext.js";
import { pageEvidenceIds, renderEvidencePage } from "../../intelligence/evidencePagination.js";
import { resolveCurrentAnswerEnvelope } from "../../memory/answerEnvelope.js";
import { buildAnswerMessageBlocks } from "../../integrations/slack/responseActions.js";

export default {
  id: "result-followup",
  label: "result followup",
  priority: 2965,
  agentAccess: "read",
  exposeErrors: true,

  async match(context) {
    const turnType = classifyTurnType(context.text);
    if (![TURN_TYPES.RESULT_EXPANSION, TURN_TYPES.RECORD_DRILLDOWN].includes(turnType)) return false;
    const memory = await loadConversationMemory(context);
    // Intelligence Core owns its native structured result. This feature closes
    // the same-result contract for deterministic/Jarvis analytical results.
    if (memory?.activePlan?.intent === "ad_hoc_analysis") return false;
    const hasEvidenceIds = Array.isArray(memory?.lastResult?.recordIds) && memory.lastResult.recordIds.length > 0;
    if (turnType === TURN_TYPES.RECORD_DRILLDOWN && !hasEvidenceIds) return false;
    if (turnType === TURN_TYPES.RESULT_EXPANSION) {
      context.__resultFollowupMemory = memory;
      context.turnType = turnType;
      return true;
    }
    context.__resultFollowupMemory = memory;
    context.turnType = turnType;
    return true;
  },

  async run(context) {
    const memory = context.__resultFollowupMemory || await loadConversationMemory(context);
    const resultId = String(memory?.lastResult?.resultId || "");
    const shape = String(memory?.lastResult?.resultShape || "AGGREGATE_GROUPED");
    if (context.turnType === TURN_TYPES.RESULT_EXPANSION) {
      if (isExpandableAnalyticalResult(memory) && hasStoredGroupedRows(memory)) {
        await writeRequestLifecycle(context, { turn_type: context.turnType, base_result_id: resultId, result_id: resultId, result_shape: shape, delivery_state: "RESULT_EXPANDED" });
        await reply(context, renderStoredBusinessExpansion(memory));
        return { status: "completed", resultId };
      }

      const replayPlan = buildGroupedExpansionReplayPlan(memory);
      if (replayPlan) {
        const queued = await enqueueBusinessReplay(context, replayPlan);
        if (queued?.queued) {
          context.__responseDeferred = true;
          context.__deferredRequestId = String(queued.requestId || context.requestId || "");
          return { deferred: true, requestId: queued.requestId };
        }
      }

      await reply(context, "I don't have a complete grouped result to expand from that turn. Run the grouped analysis again, then use `show all`.");
      return { status: "completed", safeFailure: true };
    }
    const ids = recordIdsForDrilldown(context.text, memory);
    const pageOffset = evidencePageOffset(context.text, memory.lastResponse);
    const page = pageEvidenceIds(ids, pageOffset);
    const snapshot = await loadD1RecordsByIds(context.env, page.ids);
    await writeRequestLifecycle(context, { turn_type: context.turnType, base_result_id: resultId, result_id: resultId, result_shape: "RECORD_EVIDENCE", underlying_record_count: ids.length, displayed_record_count: page.ids.length, delivery_state: "RECORD_DRILLDOWN" });

    const envelope = await resolveCurrentAnswerEnvelope(context, memory).catch(() => null);
    const descriptors = [];
    if (page.hasPrevious) descriptors.push({ kind:"page_previous", label:"Previous 20", instruction:"previous evidence page", readOnly:true, params:{ offset:Math.max(0,page.offset-page.pageSize), pageSize:page.pageSize } });
    if (page.hasNext) descriptors.push({ kind:"page_next", label:"Next 20", instruction:"next evidence page", readOnly:true, params:{ offset:page.offset+page.pageSize, pageSize:page.pageSize } });
    const text = renderEvidencePage(snapshot, page, { title:`Records behind: ${memory?.lastResult?.title || "result"}` });
    const blocks = envelope && descriptors.length
      ? await buildAnswerMessageBlocks(context, envelope, text, descriptors).catch(() => [])
      : [];
    await reply(context, text, blocks.length ? { blocks } : {});

    if (/^(?:next|previous|prev)\s+20$/i.test(String(context.text || "").trim())) {
      await saveConversationMemory(context, {
        previousMemory: memory,
        activePlan: memory.activePlan || memory.lastPlan,
        lastResult: memory.lastResult,
        lastResponse: text,
        responseBase: memory.responseBase || memory.lastResponse,
        responseMode: "record-drilldown",
        pendingClarification: memory.pendingClarification || memory.pending,
        pendingDialogue: memory.pendingDialogue,
        referenceFrame: memory.referenceFrame,
        topicStack: memory.topicStack,
        recentTurns: memory.recentTurns
      }).catch(error => console.warn("Chuck typed evidence-page state update failed without blocking the answer:", error));
    }
  }
};

function evidencePageOffset(text, lastResponse) {
  const raw = String(text || "").trim();
  if (!/^(?:next|previous|prev)\s+20$/i.test(raw)) return 0;
  const range = String(lastResponse || "").match(/showing\s+(\d+)[\u2013-](\d+)/i);
  const currentOffset = range ? Math.max(0, Number(range[1]) - 1) : 0;
  if (/^next\s+20$/i.test(raw)) return currentOffset + 20;
  return Math.max(0, currentOffset - 20);
}
