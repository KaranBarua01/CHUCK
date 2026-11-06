// ======================================================
// CHUCK AUTOMATION 3.2 / CONVERSATION ENGINE - CLOUDFLARE ENTRYPOINT
// ======================================================

import {
  handleRequest
} from "./app.js";


import { handleRequestPipelineQueue } from "./infrastructure/requestPipeline.js";
import { runScheduledQfrRefresh } from "./scheduling/qfrReconciliation.js";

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

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduledQfrRefresh(event, env));
  },

  async queue(batch, env, ctx) {
    try {
      await handleRequestPipelineQueue(batch, env, ctx);
    } catch (error) {
      console.error("Chuck Request Queue Error:", error);
      throw error;
    }
  }
};
