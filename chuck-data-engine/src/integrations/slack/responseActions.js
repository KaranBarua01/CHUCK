// ======================================================
// CHUCK 3.9.97-ph1p0 - ANSWER-BOUND READ-ONLY SLACK ACTIONS
// ======================================================

import { readRuntimeValue, writeRuntimeValue } from "../../infrastructure/durableRuntimeState.js";
import { loadAnswerEnvelope } from "../../memory/answerEnvelope.js";
import { createSlackContext } from "../../core/context.js";
import { ensureRequestId } from "../../core/contracts.js";
import { buildRequestContext } from "../../core/requestContext.js";
import { postSlackEphemeral } from "./client.js";
import { loadD1RecordsByIds } from "../../features/qbo-d1/operationalReader.js";
import { pageEvidenceIds, renderEvidencePage } from "../../intelligence/evidencePagination.js";
import { reply } from "../../actions/slack/reply.js";

export const RESPONSE_ACTION_ID = "chuck_response_action";
export const RESPONSE_MORE_ACTION_ID = "chuck_response_more";
const ACTION_SCHEMA = "chuck-response-action-v1";
const DEFAULT_TTL_SECONDS = 21600;
const ALLOWED_ACTIONS = new Set([
  "more_detail","exact_records","by_account","by_sdr","explain","audit",
  "show_calls","evidence","only_positives","only_concerns",
  "full_record","page_next","page_previous"
]);

export async function createResponseActionToken(context, answerEnvelope, descriptor, ttlSeconds = DEFAULT_TTL_SECONDS) {
  if (!answerEnvelope?.answerId) throw new Error("Response action requires an AnswerEnvelope.");
  if (!descriptor?.readOnly || !ALLOWED_ACTIONS.has(String(descriptor.kind || ""))) throw new Error("Response action is not allowlisted as read-only.");
  const actionToken = randomToken();
  const createdAt = Date.now();
  const ttl = Math.max(60, Number(ttlSeconds || DEFAULT_TTL_SECONDS));
  const payload = {
    schema: ACTION_SCHEMA,
    actionToken,
    answerId: String(answerEnvelope.answerId),
    actionKind: String(descriptor.kind),
    instruction: String(descriptor.instruction || "").slice(0, 240),
    params: compactParams(descriptor.params),
    requesterId: String(context?.userId || context?.actorId || answerEnvelope?.requesterId || ""),
    workspaceId: workspaceId(context, answerEnvelope),
    channelId: String(context?.channelId || answerEnvelope?.channelId || ""),
    originalThreadTs: String(context?.threadTs || answerEnvelope?.threadTs || ""),
    createdAt,
    expiresAt: createdAt + ttl * 1000
  };
  await writeRuntimeValue(context?.env, actionKey(actionToken), payload, ttl);
  return payload;
}

export async function loadResponseActionToken(env, token) {
  const value = await readRuntimeValue(env, actionKey(token));
  return value?.schema === ACTION_SCHEMA ? value : null;
}

export function validateResponseAction(value, actor = {}) {
  if (!value || value.schema !== ACTION_SCHEMA) return { ok:false, reason:"missing" };
  if (!ALLOWED_ACTIONS.has(String(value.actionKind || ""))) return { ok:false, reason:"not-allowlisted" };
  if (Number(value.expiresAt || 0) <= Date.now()) return { ok:false, reason:"expired" };
  if (value.requesterId && actor.userId && String(value.requesterId) !== String(actor.userId)) return { ok:false, reason:"requester" };
  if (value.channelId && actor.channelId && String(value.channelId) !== String(actor.channelId)) return { ok:false, reason:"channel" };
  if (value.workspaceId && actor.workspaceId && String(value.workspaceId) !== String(actor.workspaceId)) return { ok:false, reason:"workspace" };
  return { ok:true, reason:"" };
}

export async function buildAnswerMessageBlocks(context, answerEnvelope, text, descriptors = [], options = {}) {
  const bodyBlocks = buildAnswerBodyBlocks(text, options);
  const actionBlocks = await buildAnswerActionBlocks(context, answerEnvelope, descriptors, options);
  const blocks = [...bodyBlocks, ...actionBlocks];
  const validation = validateAnswerMessageBlocks(blocks);
  if (!validation.ok) throw new Error(`Invalid P0 Slack Block Kit payload: ${validation.reason}`);
  return blocks;
}

export function buildAnswerBodyBlocks(text, options = {}) {
  const maxChars = Math.max(500, Math.min(2900, Number(options.maxSectionChars || 2900)));
  return splitSlackSectionText(String(text || "").trim(), maxChars).map(chunk => ({
    type: "section",
    text: { type: "mrkdwn", text: chunk }
  }));
}

export function validateAnswerMessageBlocks(blocks = []) {
  if (!Array.isArray(blocks) || !blocks.length) return { ok:false, reason:"no-blocks" };
  if (blocks.length > 50) return { ok:false, reason:"too-many-blocks" };
  for (const block of blocks) {
    if (block?.type === "section") {
      const text = String(block?.text?.text || "");
      if (!text || text.length > 3000) return { ok:false, reason:"invalid-section-text" };
    }
    if (block?.type === "actions") {
      const elements = Array.isArray(block?.elements) ? block.elements : [];
      if (!elements.length || elements.length > 25) return { ok:false, reason:"invalid-action-count" };
      const ids = elements.map(item => String(item?.action_id || ""));
      if (ids.some(id => !id) || new Set(ids).size !== ids.length) return { ok:false, reason:"duplicate-action-id" };
      for (const element of elements) {
        if (element?.type === "button" && String(element?.text?.text || "").length > 75) return { ok:false, reason:"button-label-too-long" };
        if (element?.type === "static_select") {
          const choices = Array.isArray(element?.options) ? element.options : [];
          if (!choices.length || choices.length > 100) return { ok:false, reason:"invalid-select-options" };
        }
      }
    }
  }
  return { ok:true, reason:"" };
}

export async function buildAnswerActionBlocks(context, answerEnvelope, descriptors = [], options = {}) {
  const safe = (descriptors || []).filter(item => item?.readOnly && ALLOWED_ACTIONS.has(String(item?.kind || "")));
  if (!safe.length) return [];
  const visible = safe.filter(item => !item.menuOnly).slice(0, 2);
  const overflow = safe.filter(item => item.menuOnly || !visible.includes(item));
  const elements = [];
  for (const descriptor of visible) {
    const token = await createResponseActionToken(context, answerEnvelope, descriptor, options.ttlSeconds);
    elements.push({
      type:"button",
      action_id:responseButtonActionId(descriptor, elements.length),
      text:{type:"plain_text",text:String(descriptor.label || "Open").slice(0,75)},
      value:token.actionToken
    });
  }
  if (overflow.length) {
    const optionsList=[];
    for (const descriptor of overflow.slice(0, 10)) {
      const token=await createResponseActionToken(context, answerEnvelope, descriptor, options.ttlSeconds);
      optionsList.push({text:{type:"plain_text",text:String(descriptor.label || "More").slice(0,75)},value:token.actionToken});
    }
    elements.push({type:"static_select",action_id:RESPONSE_MORE_ACTION_ID,placeholder:{type:"plain_text",text:"More…"},options:optionsList});
  } else if (safe.length === 3) {
    // If the third safe action was not overflow/menu-only, expose it directly.
    const descriptor=safe[2];
    if (!visible.includes(descriptor)) {
      const token=await createResponseActionToken(context,answerEnvelope,descriptor,options.ttlSeconds);
      elements.push({type:"button",action_id:responseButtonActionId(descriptor, elements.length),text:{type:"plain_text",text:String(descriptor.label||"Open").slice(0,75)},value:token.actionToken});
    }
  }
  return elements.length ? [{type:"actions",elements}] : [];
}

function responseButtonActionId(descriptor, index = 0) {
  const kind = String(descriptor?.kind || "action").toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "action";
  return `${RESPONSE_ACTION_ID}_${kind}_${Number(index || 0) + 1}`;
}

function isResponseActionId(value) {
  const id = String(value || "");
  return id === RESPONSE_MORE_ACTION_ID || id === RESPONSE_ACTION_ID || id.startsWith(`${RESPONSE_ACTION_ID}_`);
}

export async function handleResponseActionInteraction(payload, env, hooks = {}) {
  const action = (payload?.actions || []).find(item => isResponseActionId(item?.action_id));
  if (!action) return false;
  const token = String(action?.selected_option?.value || action?.value || "").trim();
  const stored = token ? await loadResponseActionToken(env, token).catch(() => null) : null;
  const actor = {
    userId: String(payload?.user?.id || ""),
    channelId: String(payload?.channel?.id || payload?.container?.channel_id || ""),
    workspaceId: String(payload?.team?.id || payload?.team?.team_id || "")
  };
  const validation = validateResponseAction(stored, actor);
  if (!validation.ok) {
    if (typeof hooks.onRejected === "function") await hooks.onRejected(validation.reason);
    await notifyRejected(env, actor, validation.reason, hooks);
    return true;
  }

  const envelopeContext = {
    env,
    teamId: actor.workspaceId,
    workspaceId: actor.workspaceId,
    channelId: actor.channelId,
    userId: actor.userId,
    actorId: actor.userId
  };
  const envelope = await loadAnswerEnvelope(envelopeContext, stored.answerId).catch(() => null);
  if (!envelope) {
    if (typeof hooks.onRejected === "function") await hooks.onRejected("answer-missing");
    await notifyRejected(env, actor, "answer-missing", hooks);
    return true;
  }

  if (typeof hooks.onValidated === "function") await hooks.onValidated(stored, actor, envelope);
  const context = buildActionContext(payload, env, stored, envelope);
  if (typeof hooks.postSlackMessage === "function") context.__testPostSlackMessage = hooks.postSlackMessage;

  if (["page_next", "page_previous", "exact_records", "show_calls", "evidence"].includes(stored.actionKind)) {
    const evidenceAction = ["exact_records", "show_calls", "evidence"].includes(stored.actionKind)
      ? { ...stored, params: { offset: 0, pageSize: Number(stored?.params?.pageSize || 20) } }
      : stored;
    await renderBoundEvidencePage(context, envelope, evidenceAction);
    return true;
  }

  const runIntent = typeof hooks.runIntent === "function"
    ? hooks.runIntent
    : (await import("../../core/intentRouter.js")).routeIntent;
  const routed = await runIntent(context);
  if (!routed) {
    await notifyRejected(env, actor, "unavailable", hooks);
  }
  return true;
}

async function renderBoundEvidencePage(context, envelope, stored) {
  const ids = Array.isArray(envelope?.evidenceResponseIds) ? envelope.evidenceResponseIds : [];
  const page = pageEvidenceIds(ids, Number(stored?.params?.offset || 0), Number(stored?.params?.pageSize || 20));
  const snapshot = await loadD1RecordsByIds(context.env, page.ids);
  const descriptors = [];
  if (page.hasPrevious) descriptors.push({
    kind: "page_previous",
    label: "Previous 20",
    instruction: "previous evidence page",
    readOnly: true,
    params: { offset: Math.max(0, page.offset - page.pageSize), pageSize: page.pageSize }
  });
  if (page.hasNext) descriptors.push({
    kind: "page_next",
    label: "Next 20",
    instruction: "next evidence page",
    readOnly: true,
    params: { offset: page.offset + page.pageSize, pageSize: page.pageSize }
  });
  const title = `Records behind: ${String(envelope?.resultSnapshot?.title || envelope?.intent || "result")}`;
  const text = renderEvidencePage(snapshot, page, { title });
  const blocks = descriptors.length ? await buildAnswerMessageBlocks(context, envelope, text, descriptors) : [];
  await reply(context, text, blocks.length ? { blocks } : {});
}

function buildActionContext(payload, env, stored, envelope) {
  const userId = String(payload?.user?.id || stored?.requesterId || "");
  const channelId = String(payload?.channel?.id || payload?.container?.channel_id || stored?.channelId || "");
  const actionTs = String(payload?.action_ts || payload?.container?.message_ts || Date.now());
  const event = {
    type: channelId.startsWith("D") ? "message" : "app_mention",
    text: String(stored?.instruction || ""),
    user: userId,
    channel: channelId,
    channel_type: channelId.startsWith("D") ? "im" : "channel",
    ts: actionTs,
    ...(stored?.originalThreadTs ? { thread_ts: stored.originalThreadTs } : {})
  };
  const context = createSlackContext(event, env, { team_id: String(stored?.workspaceId || payload?.team?.id || "") });
  context.teamId = String(stored?.workspaceId || payload?.team?.id || "");
  context.eventId = `interaction:${String(stored?.actionToken || "").slice(0,24)}:${actionTs}`;
  context.requestId = context.eventId;
  context.logicalResponseId = `response-action:${String(stored?.actionToken || "").slice(0,24)}`;
  context.executionStarted = Date.now();
  context.requestStartedAt = context.executionStarted;
  context.previousAnswerId = String(envelope.answerId);
  context.__answerBoundEnvelope = envelope;
  context.conversationKey = context.threadTs
    ? `${context.channelId}:thread:${context.threadTs}:${context.userId || context.actorId || "unknown-actor"}`
    : `${context.channelId}:root:${context.userId || context.actorId || "unknown-actor"}`;
  ensureRequestId(context);
  context.requestContext = buildRequestContext(context, { event, team_id: context.teamId });
  return context;
}

async function notifyRejected(env, actor, reason, hooks = {}) {
  const text = reason === "expired"
    ? "That Chuck action has expired. Run the question again to get fresh controls."
    : reason === "requester"
      ? "That control belongs to the person who requested the original answer."
      : "That Chuck action is no longer available. Run the question again to get fresh controls.";
  if (typeof hooks.postEphemeral === "function") {
    await hooks.postEphemeral(text, actor, reason);
    return;
  }
  if (env?.SLACK_BOT_TOKEN && actor.channelId && actor.userId) {
    await postSlackEphemeral(env.SLACK_BOT_TOKEN, actor.channelId, actor.userId, text).catch(error => {
      console.warn("Chuck response-action rejection notice failed:", error);
    });
  }
}

function splitSlackSectionText(text, maxChars) {
  if (!text) return [];
  const chunks = [];
  let buffer = "";
  for (const line of text.split("\n")) {
    const candidate = buffer ? `${buffer}\n${line}` : line;
    if (candidate.length <= maxChars) {
      buffer = candidate;
      continue;
    }
    if (buffer) { chunks.push(buffer); buffer = ""; }
    if (line.length <= maxChars) { buffer = line; continue; }
    for (let offset = 0; offset < line.length; offset += maxChars) {
      const piece = line.slice(offset, offset + maxChars);
      if (piece.length === maxChars || offset + maxChars < line.length) chunks.push(piece);
      else buffer = piece;
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks;
}

function compactParams(value) {
  if (!value || typeof value !== "object") return {};
  const out = {};
  if (Number.isFinite(Number(value.offset))) out.offset = Math.max(0, Math.floor(Number(value.offset)));
  if (Number.isFinite(Number(value.pageSize))) out.pageSize = Math.max(1, Math.min(50, Math.floor(Number(value.pageSize))));
  return out;
}

function actionKey(token){ return `response-action:${String(token || "").trim()}`; }
function randomToken(){ try{return crypto.randomUUID().replaceAll("-","");}catch{return `${Date.now().toString(36)}${Math.random().toString(36).slice(2,14)}`;} }
function workspaceId(context,envelope){ return String(context?.teamId || context?.team_id || context?.workspaceId || envelope?.workspaceId || "default-team").trim() || "default-team"; }
