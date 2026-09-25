// ======================================================
// CHUCK AUTOMATION 3.2 / CONVERSATION ENGINE - CLOUDFLARE ENTRYPOINT
// ======================================================

import {
  handleRequest
} from "./app.js";

import {
  handleCleanerDatabaseQueue
} from "./features/coe-cleaner/d1Pipeline.js";

import { handleRequestPipelineQueue } from "./infrastructure/requestPipeline.js";

export {
  ConversationStateDO
} from "./memory/conversationStateDO.js";

export default {
  async fetch(request, env, ctx) {
    try {
      return await handleRequest(
        request,
        env,
        ctx
      );
    } catch (error) {
      console.error(
        "Chuck Worker Error:",
        error
      );

      return new Response(
        JSON.stringify({
          success: false,
          error:
            error instanceof Error
              ? error.message
              : String(error || "Unknown error")
        }),
        {
          status: 500,
          headers: {
            "Content-Type":
              "application/json; charset=utf-8"
          }
        }
      );
    }
  },

  async queue(batch, env, ctx) {
    try {
      const queueName = String(batch?.queue || "");
      const firstType = String(batch?.messages?.[0]?.body?.type || "");
      const requestPipeline = queueName === "chuck-request-pipeline" || /^(?:SLACK_EVENT_ROUTE|SLACK_INTERACTION_ROUTE|BUSINESS_PLAN|BUSINESS_ANALYZE|BUSINESS_PRESENT)$/.test(firstType);
      if (requestPipeline) {
        await handleRequestPipelineQueue(batch, env, ctx);
        return;
      }
      await handleCleanerDatabaseQueue(batch, env, ctx);
    } catch (error) {
      console.error("Chuck Queue Error:", error);
      throw error;
    }
  }
};
