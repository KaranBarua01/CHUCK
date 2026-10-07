import assert from "node:assert/strict";
import autopilot, {
  buildAutopilotStartMessage,
  formatAutopilotStatus,
  parseAutopilotCommand
} from "../src/features/shared/autopilot.js";
import { classifyControlCommand } from "../src/conversation/routing/controlCommandRegistry.js";

assert.deepEqual(parseAutopilotCommand("Go next"), { action: "next", task: "" });
assert.deepEqual(parseAutopilotCommand("Go Next If Completed"), { action: "next", task: "" });
assert.deepEqual(parseAutopilotCommand("autopilot status"), { action: "status", task: "" });
assert.deepEqual(parseAutopilotCommand("cancel autopilot"), { action: "cancel", task: "" });
assert.deepEqual(parseAutopilotCommand("autopilot start Upgrade Chuck safely"), {
  action: "start",
  task: "Upgrade Chuck safely"
});
assert.equal(parseAutopilotCommand("what is next?"), null);
assert.equal(classifyControlCommand("Go next")?.route, "autopilot");
assert.equal(classifyControlCommand("autopilot start Upgrade Chuck")?.route, "autopilot");
assert.equal(autopilot.match({ text: "Go next" }), true);

const values = new Map();
const replies = [];
const context = {
  env: { SLACK_BOT_TOKEN: "test-token" },
  teamId: "T1",
  channelId: "C1",
  channelType: "channel",
  userId: "U1",
  actorId: "U1",
  messageTs: "100.1",
  threadTs: "100.1",
  requestId: "req-ux",
  text: "autopilot start Upgrade Chuck",
  __autopilotRuntimeHooks: {
    readRuntimeValue: async (_env, key) => values.get(key) || null,
    writeRuntimeValue: async (_env, key, value) => {
      values.set(key, structuredClone(value));
      return true;
    },
    deleteRuntimeValue: async (_env, key) => values.delete(key)
  },
  __autopilotReply: async text => {
    replies.push(String(text));
    return { ok: true };
  }
};

await autopilot.run(context);
assert.match(replies.at(-1), /Autopilot started/);
assert.match(replies.at(-1), /Step 1\/5 ready/);

context.text = "autopilot status";
await autopilot.run(context);
assert.match(replies.at(-1), /Completed: 0\/5/);

context.text = "Go next";
context.__autopilotExecuteStep = async ({ step }) => ({
  changed: `Completed ${step.label}`,
  checks: "PASS"
});
await autopilot.run(context);
assert.match(replies.at(-1), /Step 1\/5 complete/);
assert.match(replies.at(-1), /GO NEXT IF COMPLETED → Step 2/);

context.__autopilotExecuteStep = null;
await autopilot.run(context);
assert.match(replies.at(-1), /no execution adapter attached/i);
assert.match(replies.at(-1), /No step was marked complete/);

context.text = "cancel autopilot";
await autopilot.run(context);
assert.match(replies.at(-1), /Autopilot cancelled/);

const startMessage = buildAutopilotStartMessage({ task: "Test task" });
assert.match(startMessage, /Task: Test task/);
assert.match(formatAutopilotStatus(null), /No active autopilot/);

console.log("PASS autopilot user experience");
