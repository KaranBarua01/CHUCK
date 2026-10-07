// ======================================================
// CHUCK AUTOPILOT - USER-FACING CONTROL SURFACE
// ======================================================
// Human-only Slack controls for a scoped five-step autopilot run.
// The feature never marks a step complete unless an execution adapter
// actually runs that step.
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { AUTOPILOT_STEP_COUNT, AUTOPILOT_STEPS } from "../../core/autopilotContract.js";
import {
  clearAutopilotRun,
  loadAutopilotRun,
  runPersistedAutopilotStep,
  startAutopilotRun
} from "../../infrastructure/autopilotRuntime.js";

export default {
  id: "autopilot",
  label: "autopilot",
  priority: 2990,

  match(context) {
    return Boolean(parseAutopilotCommand(context?.text));
  },

  async run(context) {
    const command = parseAutopilotCommand(context?.text);
    if (!command) return false;

    const hooks = context?.__autopilotRuntimeHooks || {};
    const send = async (text, options = {}) => {
      if (typeof context?.__autopilotReply === "function") {
        return context.__autopilotReply(text, options);
      }
      return reply(context, text, options);
    };

    if (command.action === "start") {
      const state = await startAutopilotRun(
        context.env,
        context,
        { task: command.task },
        hooks
      );
      await send(buildAutopilotStartMessage(state), { responseType: "autopilot-control" });
      return true;
    }

    if (command.action === "status") {
      const state = await loadAutopilotRun(context.env, context, hooks);
      await send(formatAutopilotStatus(state), { responseType: "autopilot-control" });
      return true;
    }

    if (command.action === "cancel") {
      const existing = await loadAutopilotRun(context.env, context, hooks);
      if (!existing) {
        await send("No active autopilot run exists in this conversation.", { responseType: "autopilot-control" });
        return true;
      }
      await clearAutopilotRun(context.env, context, hooks);
      await send("Autopilot cancelled. No additional step was executed.", { responseType: "autopilot-control" });
      return true;
    }

    if (command.action === "next") {
      const state = await loadAutopilotRun(context.env, context, hooks);
      if (!state) {
        await send("No active autopilot run exists here. Start one with `autopilot start <task>`.", { responseType: "autopilot-control" });
        return true;
      }

      const executeStep = context?.__autopilotExecuteStep;
      if (typeof executeStep !== "function") {
        await send(
          [
            `Autopilot is ready at Step ${Math.min(Number(state.currentStep || 1), AUTOPILOT_STEP_COUNT)}/${AUTOPILOT_STEP_COUNT}, but this workflow has no execution adapter attached.`,
            "No step was marked complete."
          ].join("\n"),
          { responseType: "autopilot-control" }
        );
        return true;
      }

      await runPersistedAutopilotStep(
        context.env,
        context,
        executeStep,
        {},
        {
          ...hooks,
          postSlackMessage: async (_token, _channelId, text) =>
            send(text, { responseType: "autopilot-progress" })
        }
      );
      return true;
    }

    return false;
  }
};

export function parseAutopilotCommand(text) {
  const source = String(text || "").trim().replace(/\s+/g, " ");
  if (!source) return null;

  if (/^go\s+next(?:\s+if\s+completed)?$/i.test(source)) {
    return { action: "next", task: "" };
  }
  if (/^autopilot\s+status$/i.test(source) || /^autopilot$/i.test(source)) {
    return { action: "status", task: "" };
  }
  if (/^(?:cancel|stop)\s+autopilot$/i.test(source) || /^autopilot\s+(?:cancel|stop)$/i.test(source)) {
    return { action: "cancel", task: "" };
  }

  const start = source.match(/^autopilot(?:\s+start)?\s+(.+)$/i);
  if (start?.[1]?.trim()) {
    return { action: "start", task: start[1].trim() };
  }

  return null;
}

export function buildAutopilotStartMessage(state) {
  const step = AUTOPILOT_STEPS[0];
  return [
    `Autopilot started — ${AUTOPILOT_STEP_COUNT} steps.`,
    `Task: ${String(state?.task || "").trim()}`,
    `Step 1/${AUTOPILOT_STEP_COUNT} ready — ${step.label}`,
    "Send `Go next` to execute exactly this step."
  ].join("\n");
}

export function formatAutopilotStatus(state) {
  if (!state) return "No active autopilot run exists in this conversation.";

  const completed = Array.isArray(state.steps)
    ? state.steps.filter(step => step?.status === "completed").length
    : 0;
  const current = Number(state.currentStep || 1);
  const finished = state.status === "completed" || current > AUTOPILOT_STEP_COUNT;
  const step = finished ? null : AUTOPILOT_STEPS[Math.max(0, current - 1)];

  return [
    `Autopilot status: ${finished ? "COMPLETE" : String(state.status || "ready").toUpperCase()}`,
    `Task: ${String(state.task || "").trim()}`,
    `Completed: ${completed}/${AUTOPILOT_STEP_COUNT}`,
    finished
      ? "Next: AUTOPILOT COMPLETE"
      : `Next: Step ${current}/${AUTOPILOT_STEP_COUNT} — ${step?.label || "Unknown"}`
  ].join("\n");
}
