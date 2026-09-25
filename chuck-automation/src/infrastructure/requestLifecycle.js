// ======================================================
// CHUCK 3.9.7 - SLACK REQUEST / REPLY LIFECYCLE
// ======================================================
// Durable event/message claims decide the single execution owner in the Slack
// router. This module records the winning request's observable lifecycle and
// correlates intentional multi-part replies to one logical response.
// ======================================================

import { readRuntimeValue, writeRuntimeValue } from "./durableRuntimeState.js";
import { scopedStateKey } from "../core/scopedState.js";

const TTL_SECONDS = 10 * 60;

export const REQUEST_OUTCOMES = Object.freeze({
  RECEIVED: "RECEIVED",
  DEDUPED: "DEDUPED",
  NOT_RELEVANT: "NOT_RELEVANT",
  PROCESSING: "PROCESSING",
  NEEDS_CLARIFICATION: "NEEDS_CLARIFICATION",
  SEMANTIC_VALIDATION_FAILED: "SEMANTIC_VALIDATION_FAILED",
  PLAN_FAILED: "PLAN_FAILED",
  EXECUTION_FAILED: "EXECUTION_FAILED",
  RENDER_FAILED: "RENDER_FAILED",
  RESPONSE_SEND_FAILED: "RESPONSE_SEND_FAILED",
  FAILED_WITH_USER_MESSAGE: "FAILED_WITH_USER_MESSAGE",
  IGNORED_BY_POLICY: "IGNORED_BY_POLICY",
  REPLIED: "REPLIED",
  EXTERNAL_DELIVERY: "EXTERNAL_DELIVERY"
});

export function classifyRequestOutcome(value = {}) {
  const status = clean(value?.status).toUpperCase();
  const delivery = clean(value?.delivery_state || value?.response_status).toUpperCase();
  const errorClass = clean(value?.error_class).toUpperCase();
  if (/DUPLICATE|DEDUP/.test(status) || /DUPLICATE|DEDUP/.test(delivery)) return REQUEST_OUTCOMES.DEDUPED;
  if (/FAILED_WITH_USER_MESSAGE/.test(status) || /FAILED_WITH_USER_MESSAGE/.test(String(value?.terminal_state || ""))) return REQUEST_OUTCOMES.FAILED_WITH_USER_MESSAGE;
  if (/IGNORED_BY_POLICY/.test(String(value?.terminal_state || ""))) return REQUEST_OUTCOMES.IGNORED_BY_POLICY;
  if (/NOT_RELEVANT|IGNORED/.test(status) || /NOT_RELEVANT|IGNORED/.test(delivery)) return REQUEST_OUTCOMES.NOT_RELEVANT;
  if (/CLARIFICATION/.test(status) || /CLARIFICATION/.test(delivery)) return REQUEST_OUTCOMES.NEEDS_CLARIFICATION;
  if (/SEMANTIC|VALIDATION/.test(errorClass) || /SEMANTIC_VALIDATION|PLAN_REJECTED_REQUIRED_FILTER/.test(delivery)) return REQUEST_OUTCOMES.SEMANTIC_VALIDATION_FAILED;
  if (/PLAN/.test(errorClass)) return REQUEST_OUTCOMES.PLAN_FAILED;
  if (/EXECUTION/.test(errorClass)) return REQUEST_OUTCOMES.EXECUTION_FAILED;
  if (/RENDER|COMPOS/.test(errorClass)) return REQUEST_OUTCOMES.RENDER_FAILED;
  if (/SEND|DELIVERY/.test(errorClass) || /RESPONSE_SEND_FAILED/.test(delivery)) return REQUEST_OUTCOMES.RESPONSE_SEND_FAILED;
  if (Number(value?.delivery_count || 0) > Number(value?.reply_count || 0)) return REQUEST_OUTCOMES.EXTERNAL_DELIVERY;
  if (status === "REPLIED" || Number(value?.reply_count || 0) > 0) return REQUEST_OUTCOMES.REPLIED;
  if (status === "PROCESSING" || status === "CLAIMED") return REQUEST_OUTCOMES.PROCESSING;
  return REQUEST_OUTCOMES.RECEIVED;
}

export function initializeRequestLifecycle(context, payload = {}) {
  const now = new Date().toISOString();
  const eventId = clean(payload?.event_id || context?.eventId);
  const requestId = clean(context?.requestId) || (eventId ? `slack-event:${eventId}` : `slack-request:${hash(requestIdentity(context))}`);
  const executionIdentity = clean(context?.executionIdentity) || requestIdentity(context) || requestId;
  const logicalResponseId = clean(context?.logicalResponseId) || `reply:${hash(executionIdentity || requestId)}`;

  context.requestId = requestId;
  context.executionIdentity = executionIdentity;
  context.executionId = clean(context?.executionId) || `exec:${hash(`${executionIdentity}|${requestId}`)}`;
  context.logicalResponseId = logicalResponseId;
  context.__replyCount = Number(context.__replyCount || 0);
  context.__outwardDeliveryCount = Number(context.__outwardDeliveryCount || context.__replyCount || 0);
  context.__replyPartCounter = Number(context.__replyPartCounter || 0);
  context.__responseTypes = Array.isArray(context.__responseTypes) ? context.__responseTypes : [];

  const lifecycle = {
    status: "CLAIMED",
    outcome: REQUEST_OUTCOMES.PROCESSING,
    status_history: [
      { status: "RECEIVED", at: now },
      { status: "CLAIMED", at: now }
    ],
    event_id: eventId,
    request_id: requestId,
    team_id: clean(context?.teamId),
    channel_id: clean(context?.channelId),
    thread_ts: clean(context?.threadTs),
    user_id: clean(context?.userId),
    route: clean(context?.selectedRoute),
    claim_owner: executionIdentity,
    execution_id: context.executionId,
    logical_response_id: logicalResponseId,
    reply_ts: "",
    reply_count: 0,
    delivery_count: 0,
    response_types: [],
    raw_text_hash: clean(context?.rawTextHash),
    canonical_human_text: clean(context?.canonicalHumanText || context?.sanitizedRawText).slice(0, 1500),
    active_instruction: clean(context?.text || context?.activeInstruction).slice(0, 1000),
    transport_removed: Boolean(context?.transportRemoved),
    created_at: now,
    updated_at: now
  };
  context.__requestLifecycleState = lifecycle;
  return lifecycle;
}

export async function writeRequestLifecycle(context, patch = {}) {
  const key = lifecycleKey(context);
  if (!key || !context?.env) return false;
  // Reuse the lifecycle snapshot already owned by this request. Previously
  // every lifecycle transition performed a Durable Object GET before its PUT,
  // even though this execution had just written the same state. That added
  // avoidable /infra/value round-trips to the visible Slack reply path.
  let current = context?.__requestLifecycleState || null;
  if (!current) {
    try { current = await readRuntimeValue(context.env, key); } catch {}
  }
  const now = new Date().toISOString();
  const base = current && typeof current === "object" ? current : initializeRequestLifecycle(context);
  const priorStatus = clean(base?.status);
  const nextStatus = clean(patch?.status || priorStatus);
  const history = Array.isArray(base?.status_history) ? [...base.status_history] : [];
  if (nextStatus && nextStatus !== priorStatus) history.push({ status: nextStatus, at: now });
  const next = {
    ...base,
    ...patch,
    status_history: history.slice(-12),
    event_id: clean(context?.eventId || patch.event_id),
    request_id: clean(context?.requestId || patch.request_id),
    team_id: clean(context?.teamId || patch.team_id),
    channel_id: clean(context?.channelId || patch.channel_id),
    thread_ts: clean(context?.threadTs || patch.thread_ts),
    user_id: clean(context?.userId || patch.user_id),
    route: clean(context?.selectedRoute || patch.route),
    execution_id: clean(context?.executionId || patch.execution_id),
    logical_response_id: clean(context?.logicalResponseId || patch.logical_response_id),
    updated_at: now
  };
  next.outcome = classifyRequestOutcome(next);
  try {
    await writeRuntimeValue(context.env, key, next, TTL_SECONDS);
    context.__requestLifecycleState = next;
    return true;
  } catch (error) {
    console.warn("Chuck request lifecycle write failed:", error);
    return false;
  }
}

export async function markRequestProcessing(context, { persist = true } = {}) {
  if (persist) return writeRequestLifecycle(context, { status: "PROCESSING" });

  // Queue-routed Slack events already have durable ownership through the
  // idempotency claim. Keep the PROCESSING transition request-local until the
  // first reply/failure persistence so a nonessential lifecycle PUT does not
  // sit on the human-visible critical path.
  const now = new Date().toISOString();
  const base = context?.__requestLifecycleState || initializeRequestLifecycle(context);
  const history = Array.isArray(base?.status_history) ? [...base.status_history] : [];
  if (clean(base?.status) !== "PROCESSING") history.push({ status: "PROCESSING", at: now });
  const next = {
    ...base,
    status: "PROCESSING",
    status_history: history.slice(-12),
    updated_at: now
  };
  next.outcome = classifyRequestOutcome(next);
  context.__requestLifecycleState = next;
  return true;
}

export async function markRequestReplied(context) {
  return writeRequestLifecycle(context, {
    status: "REPLIED",
    reply_ts: clean(context?.__lastReplyTs),
    reply_count: Number(context?.__replyCount || 0),
    delivery_count: Number(context?.__outwardDeliveryCount || context?.__replyCount || 0),
    response_types: [...new Set(context?.__responseTypes || [])]
  });
}

export async function markRequestFailed(context, error, { stage = "" } = {}) {
  return writeRequestLifecycle(context, {
    status: "FAILED",
    terminal_state: Number(context?.__outwardDeliveryCount || context?.__replyCount || 0) > 0 ? "FAILED_WITH_USER_MESSAGE" : "FAILED",
    error_stage: clean(stage || context?.errorStage),
    error: error instanceof Error ? error.message : String(error || "unknown error"),
    reply_count: Number(context?.__replyCount || 0),
    delivery_count: Number(context?.__outwardDeliveryCount || context?.__replyCount || 0),
    response_types: [...new Set(context?.__responseTypes || [])]
  });
}

export async function recordLifecycleReply(context, { replyTs = "", responseType = "text", partIndex = 0, chunkIndex = 0, chunkCount = 0 } = {}) {
  context.__replyCount = Number(context?.__replyCount || 0) + 1;
  context.__outwardDeliveryCount = Number(context?.__outwardDeliveryCount || 0) + 1;
  context.__lastReplyTs = clean(replyTs) || clean(context?.__lastReplyTs);
  context.__responseTypes = [...new Set([...(context?.__responseTypes || []), clean(responseType) || "text"])] ;
  return writeRequestLifecycle(context, {
    status: "PROCESSING",
    reply_ts: context.__lastReplyTs,
    reply_count: context.__replyCount,
    delivery_count: context.__outwardDeliveryCount,
    last_reply_part: Number(partIndex || 0),
    last_chunk_index: Number(chunkIndex || 0),
    chunk_count: Number(chunkCount || context?.__expectedChunkCount || 0),
    response_types: context.__responseTypes
  });
}

export async function recordLifecycleExternalDelivery(context, { responseType = "external-delivery", count = 1, replyTs = "" } = {}) {
  const increment = Math.max(1, Number(count || 1));
  context.__outwardDeliveryCount = Number(context?.__outwardDeliveryCount || context?.__replyCount || 0) + increment;
  if (replyTs) context.__lastReplyTs = clean(replyTs);
  context.__responseTypes = [...new Set([...(context?.__responseTypes || []), clean(responseType) || "external-delivery"])];
  return writeRequestLifecycle(context, {
    status: "PROCESSING",
    reply_ts: clean(context?.__lastReplyTs),
    reply_count: Number(context?.__replyCount || 0),
    delivery_count: context.__outwardDeliveryCount,
    response_types: context.__responseTypes
  });
}

export function lifecycleKey(context) {
  const scoped = scopedStateKey(context, "request-lifecycle", "lifecycle");
  const identity = clean(context?.executionIdentity || context?.requestId || context?.eventId);
  return scoped && identity ? `${scoped}:${hash(identity)}` : "";
}

export function requestIdentity(context) {
  const channel = clean(context?.channelId);
  const ts = clean(context?.messageTs || context?.timestamp);
  const actor = clean(context?.actorId || context?.userId || context?.botId);
  const thread = clean(context?.threadTs) || "top";
  if (!channel || !ts || !actor) return clean(context?.eventId || context?.requestId);
  return `${channel}:${ts}:${actor}:${thread}`;
}

export function logicalReplyPartKey(context, partIndex, partKey = "") {
  const identity = clean(context?.executionIdentity) || requestIdentity(context) || clean(context?.requestId || context?.eventId);
  if (!identity) return "";
  const part = clean(partKey) || String(Math.max(1, Number(partIndex || 1)));
  return `slack-reply:${hash(identity)}:part:${hash(part)}`;
}

function clean(value) { return String(value || "").trim(); }
function hash(value) {
  let out = 0x811c9dc5;
  for (const char of String(value || "")) {
    out ^= char.charCodeAt(0);
    out = Math.imul(out, 0x01000193);
  }
  return (out >>> 0).toString(16);
}
