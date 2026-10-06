import assert from "node:assert/strict";
import {
  AUTOPILOT_RUN_STATUS,
  AUTOPILOT_STEP_COUNT,
  AUTOPILOT_STEP_STATUS,
  AUTOPILOT_STEPS,
  assertAutopilotState,
  createAutopilotState,
  getAutopilotStep,
  isAutopilotComplete
} from "../src/core/autopilotContract.js";

assert.equal(AUTOPILOT_STEP_COUNT, 5);
assert.deepEqual(
  AUTOPILOT_STEPS.map(step => step.key),
  ["foundations", "core_logic", "integrations", "user_experience", "verification"]
);

const state = createAutopilotState({
  runId: "run-1",
  task: "Consolidate Chuck updates",
  metadata: { source: "chat" }
});

assert.equal(state.status, AUTOPILOT_RUN_STATUS.READY);
assert.equal(state.currentStep, 1);
assert.equal(state.steps.length, 5);
assert.ok(state.steps.every(step => step.status === AUTOPILOT_STEP_STATUS.PENDING));
assert.deepEqual(getAutopilotStep(state), AUTOPILOT_STEPS[0]);
assert.equal(isAutopilotComplete(state), false);
assert.equal(assertAutopilotState(state), state);
assert.throws(() => createAutopilotState({ task: " " }), /task is required/i);
assert.throws(
  () => assertAutopilotState({ ...state, steps: state.steps.slice(0, 4) }),
  /exactly 5 steps/i
);

console.log("PASS autopilot five-step contract");
