// ======================================================
// CHUCK AUTOPILOT - FIVE STEP EXECUTION CONTRACT
// ======================================================
// Foundation only: canonical step names, run state shape, and validation.
// Runtime execution/continuation is implemented separately.
// ======================================================

export const AUTOPILOT_VERSION = 1;
export const AUTOPILOT_STEP_COUNT = 5;

export const AUTOPILOT_STEPS = Object.freeze([
  Object.freeze({ id: 1, key: "foundations", label: "Context & Foundations" }),
  Object.freeze({ id: 2, key: "core_logic", label: "Core Chuck Logic" }),
  Object.freeze({ id: 3, key: "integrations", label: "Integrations" }),
  Object.freeze({ id: 4, key: "user_experience", label: "User Experience" }),
  Object.freeze({ id: 5, key: "verification", label: "Verification & Cleanup" })
]);

export const AUTOPILOT_RUN_STATUS = Object.freeze({
  READY: "ready",
  RUNNING: "running",
  BLOCKED: "blocked",
  COMPLETED: "completed"
});

export const AUTOPILOT_STEP_STATUS = Object.freeze({
  PENDING: "pending",
  RUNNING: "running",
  BLOCKED: "blocked",
  COMPLETED: "completed"
});

export function createAutopilotState({ runId = "", task = "", metadata = {} } = {}) {
  const normalizedTask = clean(task);
  if (!normalizedTask) throw new Error("Autopilot task is required.");

  return {
    version: AUTOPILOT_VERSION,
    runId: clean(runId),
    task: normalizedTask,
    status: AUTOPILOT_RUN_STATUS.READY,
    currentStep: 1,
    steps: AUTOPILOT_STEPS.map(step => ({
      id: step.id,
      key: step.key,
      label: step.label,
      status: AUTOPILOT_STEP_STATUS.PENDING,
      report: null
    })),
    reports: [],
    metadata: clonePlain(metadata)
  };
}

export function assertAutopilotState(state) {
  if (!state || typeof state !== "object") throw new Error("Autopilot state is required.");
  if (Number(state.version) !== AUTOPILOT_VERSION) throw new Error(`Unsupported autopilot state version: ${state.version}`);
  if (!clean(state.task)) throw new Error("Autopilot state is missing its task.");
  if (!Array.isArray(state.steps) || state.steps.length !== AUTOPILOT_STEP_COUNT) {
    throw new Error(`Autopilot state must contain exactly ${AUTOPILOT_STEP_COUNT} steps.`);
  }

  const currentStep = Number(state.currentStep);
  if (!Number.isInteger(currentStep) || currentStep < 1 || currentStep > AUTOPILOT_STEP_COUNT + 1) {
    throw new Error("Autopilot currentStep is out of range.");
  }

  for (let index = 0; index < AUTOPILOT_STEPS.length; index += 1) {
    const expected = AUTOPILOT_STEPS[index];
    const actual = state.steps[index] || {};
    if (Number(actual.id) !== expected.id || clean(actual.key) !== expected.key) {
      throw new Error(`Autopilot step ${index + 1} does not match the canonical contract.`);
    }
  }

  return state;
}

export function getAutopilotStep(state) {
  assertAutopilotState(state);
  if (Number(state.currentStep) > AUTOPILOT_STEP_COUNT) return null;
  return AUTOPILOT_STEPS[Number(state.currentStep) - 1] || null;
}

export function isAutopilotComplete(state) {
  assertAutopilotState(state);
  return state.status === AUTOPILOT_RUN_STATUS.COMPLETED || Number(state.currentStep) > AUTOPILOT_STEP_COUNT;
}

function clonePlain(value) {
  if (!value || typeof value !== "object") return {};
  try { return structuredClone(value); }
  catch {
    try { return JSON.parse(JSON.stringify(value)); }
    catch { return {}; }
  }
}

function clean(value) {
  return String(value || "").trim();
}
