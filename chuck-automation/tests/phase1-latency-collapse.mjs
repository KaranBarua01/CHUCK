import assert from "node:assert/strict";
import {
  handleRequestPipelineMessage
} from "../src/infrastructure/requestPipeline.js";
import {
  initializeRequestLifecycle,
  markRequestProcessing
} from "../src/infrastructure/requestLifecycle.js";

async function main() {
  {
    const executionCtx = { waitUntil() {} };
    let captured = null;
    const outcome = await handleRequestPipelineMessage(
      {
        schema: "chuck-request-pipeline-v1",
        type: "SLACK_EVENT_ROUTE",
        requestId: "latency-collapse-test",
        payload: {
          team_id: "T_TEST",
          event_id: "Ev_TEST",
          event: {
            type: "app_mention",
            channel: "C_TEST",
            user: "U_TEST",
            ts: "1.000",
            text: "<@U_BOT> QBOs this month"
          }
        }
      },
      { CHUCK_REQUEST_PIPELINE: { send: async () => {} } },
      executionCtx,
      {
        handleSlackEvent: async (payload, env, testHooks, runtime) => {
          captured = { payload, env, testHooks, runtime };
        }
      }
    );

    assert.equal(outcome.status, "routed");
    assert.ok(captured, "Slack event route should invoke the router");
    assert.equal(captured.testHooks, null, "production queue execution must not be mistaken for test mode");
    assert.equal(captured.runtime.requestPipelineExecution, true);
    assert.equal(captured.runtime.executionCtx, executionCtx);
  }

  {
    let writes = 0;
    const context = {
      env: {
        CONVERSATION_STATE: {
          getByName() {
            return {
              async fetch(_url, options = {}) {
                if (String(options.method || "GET").toUpperCase() === "PUT") writes += 1;
                return new Response("{}", {
                  status: 200,
                  headers: { "Content-Type": "application/json" }
                });
              }
            };
          }
        }
      },
      eventId: "Ev-local-processing",
      requestId: "slack-event:Ev-local-processing",
      executionIdentity: "C:1:U:top",
      channelId: "C",
      userId: "U",
      actorId: "U",
      messageTs: "1.0",
      text: "QBOs this month"
    };
    initializeRequestLifecycle(context, { event_id: context.eventId });
    await markRequestProcessing(context, { persist: false });
    assert.equal(context.__requestLifecycleState.status, "PROCESSING");
    assert.equal(writes, 0, "queue critical path should not persist the nonessential PROCESSING transition");
  }

  console.log("Phase 1 latency collapse regressions: PASS");
}

await main();
