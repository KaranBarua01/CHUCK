// ======================================================
// CHUCK AUTOPILOT - RUNTIME INTEGRATION
// ======================================================
// Connects the one-step core runner to Chuck's existing scoped state,
// Durable Object runtime storage, and Slack progress reporting.
// ======================================================

import { createAutopilotState, assertAutopilotState } from "../core/autopilotContract.js";
import { runAutopilotStep } from "../core/autopilotRunner.js";
import { scopedStateKey } from "../conversation/state/scopedState.js";
import {
  deleteRuntimeValue,
  readRuntimeValue,
  writeRuntimeValue
} from "./durableRuntimeState.js";
import { postSlackMessage } from "../integrations/slack/client.js";

const DEFAULT_TTL_SECONDS = 86400;

export function autopilotRuntimeKey(context = {}) {
  const scoped = scopedStateKey(context, "autopilot", "autopilot");
  if (scoped) return scoped;
  const requestId = clean(context?.requestId || context?.eventId);
  if (requestId) return `autopilot:request:${requestId}`;
  throw new Error("Autopilot requires a scoped conversation or request identity.");
}

export async function startAutopilotRun(env, context, options = {}, hooks = {}) {
  const state = createAutopilotState({
    runId: clean(options.runId || context?.requestId || context?.eventId),
    task: options.task,
    metadata: {
      channelId: clean(context?.channelId),
      userId: clean(context?.userId || context?.actorId),
      threadTs: clean(context?.threadTs),
      ...(options.metadata || {})
    }
  });
  await persistAutopilotState(env, context, state, options.ttlSeconds, hooks);
  return state;
}

export async function loadAutopilotRun(env, context, hooks = {}) {
  const read = hooks.readRuntimeValue || readRuntimeValue;
  const state = await read(env, autopilotRuntimeKey(context));
  if (!state) return null;
  return assertAutopilotState(state);
}

export async function persistAutopilotState(env, context, state, ttlSeconds = DEFAULT_TTL_SECONDS, hooks = {}) {
  assertAutopilotState(state);
  const write = hooks.writeRuntimeValue || writeRuntimeValue;
  const written = await write(
    env,
    autopilotRuntimeKey(context),
    state,
    normalizeTtl(ttlSeconds)
  );
  if (written === false) {
    throw new Error("Autopilot durable runtime state is unavailable.");
  }
  return state;
}

export async function clearAutopilotRun(env, context, hooks = {}) {
  const remove = hooks.deleteRuntimeValue || deleteRuntimeValue;
  return remove(env, autopilotRuntimeKey(context));
}

export async function runPersistedAutopilotStep(env, context, executeStep, options = {}, hooks = {}) {
  const state = options.state || await loadAutopilotRun(env, context, hooks);
  if (!state) throw new Error("No active autopilot run exists for this conversation.");

  const result = await runAutopilotStep(state, executeStep, {
    onReport: async (message, checkpoint) => {
      // Persist the completed/blocked checkpoint before emitting the visible
      // message. If posting fails, the work is still recorded and can resume
      // without repeating the completed task.
      await persistAutopilotState(env, context, checkpoint.state, options.ttlSeconds, hooks);
      await sendAutopilotReport(env, context, message, hooks);
      if (typeof options.onReport === "function") {
        await options.onReport(message, checkpoint);
      }
    }
  });

  // Store the advanced cursor only after the report has been emitted.
  await persistAutopilotState(env, context, result.state, options.ttlSeconds, hooks);
  return result;
}

export async function sendAutopilotReport(env, context, message, hooks = {}) {
  const channelId = clean(context?.channelId);
  if (!channelId) throw new Error("Autopilot progress reporting requires a Slack channel.");
  const token = clean(env?.SLACK_BOT_TOKEN);
  if (!token && !hooks.postSlackMessage) throw new Error("SLACK_BOT_TOKEN is missing.");

  const post = hooks.postSlackMessage || postSlackMessage;
  return post(token, channelId, String(message || ""), {
    threadTs: clean(context?.threadTs)
  });
}

function normalizeTtl(value) {
  const ttl = Number(value || DEFAULT_TTL_SECONDS);
  if (!Number.isFinite(ttl)) return DEFAULT_TTL_SECONDS;
  return Math.max(300, Math.min(604800, Math.floor(ttl)));
}

function clean(value) {
  return String(value || "").trim();
}
