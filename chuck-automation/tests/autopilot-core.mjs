import assert from "node:assert/strict";
import { createAutopilotState } from "../src/core/autopilotContract.js";
import { runAutopilotStep } from "../src/core/autopilotRunner.js";

let calls = 0;
const messages = [];
const initial = createAutopilotState({ task: "Upgrade Chuck safely" });

const first = await runAutopilotStep(initial, async ({ step }) => {
  calls += 1;
  assert.equal(step.id, 1);
  return { changed: "Added foundations", checks: "PASS" };
}, { onReport: async message => messages.push(message) });

assert.equal(calls, 1);
assert.equal(first.state.currentStep, 2);
assert.equal(first.state.steps[0].status, "completed");
assert.equal(first.state.steps[1].status, "pending");
assert.equal(first.nextInstruction, "GO NEXT IF COMPLETED → Step 2");
assert.match(messages[0], /Step 1\/5 complete/);
assert.match(messages[0], /GO NEXT IF COMPLETED → Step 2/);

const second = await runAutopilotStep(first.state, async ({ step }) => {
  calls += 1;
  assert.equal(step.id, 2);
  return { changed: "Updated core logic", checks: "PASS" };
});
assert.equal(calls, 2);
assert.equal(second.state.currentStep, 3);
assert.equal(second.state.steps[1].status, "completed");
assert.equal(second.state.steps[2].status, "pending");

const blocked = await runAutopilotStep(createAutopilotState({ task: "Blocked task" }), async () => {
  throw new Error("unsafe dependency");
});
assert.equal(blocked.state.status, "blocked");
assert.equal(blocked.state.currentStep, 1);
assert.equal(blocked.state.steps[0].status, "blocked");
assert.match(blocked.message, /unsafe dependency/);
assert.match(blocked.nextInstruction, /STOP/);

let completion = createAutopilotState({ task: "Complete all steps" });
for (let stepId = 1; stepId <= 5; stepId += 1) {
  const out = await runAutopilotStep(completion, async ({ step }) => {
    assert.equal(step.id, stepId);
    return { changed: `step ${stepId}`, checks: "PASS" };
  });
  completion = out.state;
  assert.equal(out.nextInstruction, stepId < 5 ? `GO NEXT IF COMPLETED → Step ${stepId + 1}` : "AUTOPILOT COMPLETE");
}
assert.equal(completion.status, "completed");
assert.equal(completion.currentStep, 6);

console.log("PASS autopilot one-step runner");
