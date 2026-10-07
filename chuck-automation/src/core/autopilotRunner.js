// ======================================================
// CHUCK AUTOPILOT - ONE STEP PER INVOCATION
// ======================================================
// Executes exactly one canonical step, reports it, and returns the next
// instruction. It intentionally never loops across multiple steps.
// ======================================================

import {
  AUTOPILOT_RUN_STATUS,
  AUTOPILOT_STEP_COUNT,
  AUTOPILOT_STEP_STATUS,
  assertAutopilotState,
  getAutopilotStep
} from "./autopilotContract.js";

export async function runAutopilotStep(state, executeStep, options = {}) {
  assertAutopilotState(state);
  if (typeof executeStep !== "function") throw new Error("Autopilot executeStep callback is required.");

  if (state.status === AUTOPILOT_RUN_STATUS.COMPLETED || Number(state.currentStep) > AUTOPILOT_STEP_COUNT) {
    return { state: clone(state), report: null, message: "AUTOPILOT COMPLETE", nextInstruction: "AUTOPILOT COMPLETE" };
  }

  const step = getAutopilotStep(state);
  if (!step) {
    const completed = clone(state);
    completed.status = AUTOPILOT_RUN_STATUS.COMPLETED;
    completed.currentStep = AUTOPILOT_STEP_COUNT + 1;
    return { state: completed, report: null, message: "AUTOPILOT COMPLETE", nextInstruction: "AUTOPILOT COMPLETE" };
  }

  const working = clone(state);
  working.status = AUTOPILOT_RUN_STATUS.RUNNING;
  working.steps[step.id - 1] = { ...working.steps[step.id - 1], status: AUTOPILOT_STEP_STATUS.RUNNING, report: null };

  let outcome;
  try {
    outcome = normalizeOutcome(await executeStep({ step, state: clone(working) }));
  } catch (error) {
    outcome = { status: "blocked", changed: "", checks: "", issue: error instanceof Error ? error.message : String(error || "Unknown autopilot error") };
  }

  if (outcome.status === "blocked") {
    const report = {
      step: step.id,
      key: step.key,
      label: step.label,
      status: "blocked",
      changed: outcome.changed,
      checks: outcome.checks,
      issue: outcome.issue || "Step could not be completed safely."
    };
    working.status = AUTOPILOT_RUN_STATUS.BLOCKED;
    working.steps[step.id - 1] = { ...working.steps[step.id - 1], status: AUTOPILOT_STEP_STATUS.BLOCKED, report };
    working.reports = [...(working.reports || []), report];
    const message = formatAutopilotReport(report);
    await emitReport(options.onReport, message, report, working);
    return { state: working, report, message, nextInstruction: "STOP — resolve the blocker before continuing." };
  }

  const nextStep = step.id + 1;
  const finished = nextStep > AUTOPILOT_STEP_COUNT;
  const report = {
    step: step.id,
    key: step.key,
    label: step.label,
    status: "completed",
    changed: outcome.changed || "Step completed.",
    checks: outcome.checks || "Completed."
  };

  working.steps[step.id - 1] = { ...working.steps[step.id - 1], status: AUTOPILOT_STEP_STATUS.COMPLETED, report };
  working.reports = [...(working.reports || []), report];

  const nextInstruction = finished ? "AUTOPILOT COMPLETE" : `GO NEXT IF COMPLETED → Step ${nextStep}`;
  const message = formatAutopilotReport(report, nextStep, nextInstruction);

  // The visible checkpoint is emitted before state advances to the next task.
  await emitReport(options.onReport, message, report, working);

  working.currentStep = finished ? AUTOPILOT_STEP_COUNT + 1 : nextStep;
  working.status = finished ? AUTOPILOT_RUN_STATUS.COMPLETED : AUTOPILOT_RUN_STATUS.READY;

  return { state: working, report, message, nextInstruction };
}

export function formatAutopilotReport(report, nextStep = null, nextInstruction = "") {
  if (!report || typeof report !== "object") return "";
  if (report.status === "blocked") {
    return [
      `Step ${report.step}/${AUTOPILOT_STEP_COUNT} blocked — ${report.label}`,
      report.changed ? `Changed: ${report.changed}` : "",
      report.checks ? `Checks: ${report.checks}` : "",
      `Issue: ${report.issue || "Unknown blocker."}`
    ].filter(Boolean).join("\n");
  }

  const continuation = nextInstruction || (nextStep ? `GO NEXT IF COMPLETED → Step ${nextStep}` : "AUTOPILOT COMPLETE");
  return [
    `Step ${report.step}/${AUTOPILOT_STEP_COUNT} complete — ${report.label}`,
    `Changed: ${report.changed || "Step completed."}`,
    `Checks: ${report.checks || "Completed."}`,
    continuation
  ].join("\n");
}

function normalizeOutcome(value) {
  if (value === undefined || value === null || value === true) return { status: "completed", changed: "Step completed.", checks: "Completed.", issue: "" };
  if (value === false) return { status: "blocked", changed: "", checks: "", issue: "Step callback returned false." };
  if (typeof value === "string") return { status: "completed", changed: bound(value), checks: "Completed.", issue: "" };

  const status = String(value.status || (value.completed === false ? "blocked" : "completed")).toLowerCase();
  return {
    status: ["blocked", "failed", "error"].includes(status) ? "blocked" : "completed",
    changed: bound(value.changed || value.summary || ""),
    checks: bound(value.checks || ""),
    issue: bound(value.issue || value.error || "")
  };
}

async function emitReport(onReport, message, report, state) {
  if (typeof onReport !== "function") return;
  await onReport(message, { report: clone(report), state: clone(state) });
}

function clone(value) {
  try { return structuredClone(value); }
  catch { return JSON.parse(JSON.stringify(value)); }
}

function bound(value, max = 1000) {
  return String(value || "").trim().slice(0, max);
}
