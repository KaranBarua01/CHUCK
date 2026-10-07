import assert from "node:assert/strict";
import {
  autopilotRuntimeKey,
  clearAutopilotRun,
  loadAutopilotRun,
  runPersistedAutopilotStep,
  startAutopilotRun
} from "../src/infrastructure/autopilotRuntime.js";

const env = { SLACK_BOT_TOKEN: "test-token" };
const context = {
  teamId: "T1",
  channelId: "C1",
  channelType: "channel",
  userId: "U1",
  actorId: "U1",
  messageTs: "100.1",
  threadTs: "100.1",
  requestId: "req-1"
};

const values = new Map();
const writes = [];
const posts = [];
const hooks = {
  readRuntimeValue: async (_env, key) => values.get(key) || null,
  writeRuntimeValue: async (_env, key, value, ttl) => {
    values.set(key, structuredClone(value));
    writes.push({ key, value: structuredClone(value), ttl });
    return true;
  },
  deleteRuntimeValue: async (_env, key) => values.delete(key),
  postSlackMessage: async (token, channelId, text, options) => {
    posts.push({ token, channelId, text, options });
    return { ok: true };
  }
};

assert.match(autopilotRuntimeKey(context), /^autopilot:T1:C1:thread:100\.1:U1:autopilot$/);

const started = await startAutopilotRun(env, context, { task: "Upgrade Chuck" }, hooks);
assert.equal(started.currentStep, 1);
assert.equal((await loadAutopilotRun(env, context, hooks)).task, "Upgrade Chuck");

let executions = 0;
const result = await runPersistedAutopilotStep(
  env,
  context,
  async ({ step }) => {
    executions += 1;
    assert.equal(step.id, 1);
    return { changed: "Foundations complete", checks: "PASS" };
  },
  {},
  hooks
);

assert.equal(executions, 1, "integration must execute only one step per invocation");
assert.equal(result.state.currentStep, 2);
assert.equal(posts.length, 1, "one completed task must emit one visible message");
assert.equal(posts[0].channelId, "C1");
assert.equal(posts[0].options.threadTs, "100.1");
assert.match(posts[0].text, /Step 1\/5 complete/);
assert.match(posts[0].text, /GO NEXT IF COMPLETED → Step 2/);
assert.ok(writes.length >= 3, "start, checkpoint, and advanced cursor should be durable");
assert.equal((await loadAutopilotRun(env, context, hooks)).currentStep, 2);

await clearAutopilotRun(env, context, hooks);
assert.equal(await loadAutopilotRun(env, context, hooks), null);

console.log("PASS autopilot runtime integration");
