import assert from "node:assert/strict";
import {
  handleRequestPipelineMessage
} from "../src/infrastructure/requestPipeline.js";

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

  console.log("Phase 1 latency collapse regressions: PASS");
}

await main();
