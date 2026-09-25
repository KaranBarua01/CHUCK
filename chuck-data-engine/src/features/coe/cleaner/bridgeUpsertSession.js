// ======================================================
// BRIDGE_UPSERT - SHORT-LIVED SLACK SESSION
// ======================================================

import {
  readRuntimeValue,
  writeRuntimeValue,
  deleteRuntimeValue
} from "../../../infrastructure/durableRuntimeState.js";

const TTL_SECONDS = 30 * 60;
const local = new Map();

export async function getBridgeUpsertSession(contextOrEvent, env) {
  const key = sessionKey(
    contextOrEvent?.channelId || contextOrEvent?.channel,
    contextOrEvent?.userId || contextOrEvent?.user
  );
  if (!key) return null;

  try {
    const value = await readRuntimeValue(env, key);
    if (value?.mode === "bridge_upsert") {
      remember(key, value);
      return value;
    }
  } catch (error) {
    console.warn("Bridge_Upsert DO read unavailable; using isolate memory:", error);
  }
  return readLocal(key);
}

export async function startBridgeUpsertSession(context) {
  const value = {
    mode: "bridge_upsert",
    stage: "waiting_for_file",
    channelId: context.channelId,
    userId: context.userId,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  await saveBridgeUpsertSession(context, value);
  return value;
}

export async function saveBridgeUpsertSession(context, session) {
  const key = sessionKey(context.channelId, context.userId);
  if (!key) throw new Error("Bridge_Upsert session requires channel and user.");
  const value = {
    ...session,
    mode: "bridge_upsert",
    channelId: context.channelId,
    userId: context.userId,
    updatedAt: new Date().toISOString()
  };
  remember(key, value);
  try {
    await writeRuntimeValue(context.env, key, value, TTL_SECONDS);
  } catch (error) {
    console.warn("Bridge_Upsert DO write unavailable; using isolate memory:", error);
  }
  return value;
}

export async function clearBridgeUpsertSession(context) {
  const key = sessionKey(context.channelId, context.userId);
  if (!key) return;
  local.delete(key);
  try {
    await deleteRuntimeValue(context.env, key);
  } catch (error) {
    console.warn("Bridge_Upsert DO delete unavailable:", error);
  }
}

export async function hasActiveBridgeUpsertSessionForEvent(event, env) {
  if (event?.type !== "message" || !event?.channel || !event?.user) return false;
  const session = await getBridgeUpsertSession(event, env);
  return Boolean(session?.mode === "bridge_upsert");
}

function sessionKey(channelId, userId) {
  const channel = String(channelId || "").trim();
  const user = String(userId || "").trim();
  return channel && user ? `bridge-upsert:${channel}:${user}` : "";
}

function remember(key, value) {
  local.set(key, { value, expiresAt: Date.now() + TTL_SECONDS * 1000 });
}

function readLocal(key) {
  const item = local.get(key);
  if (!item) return null;
  if (Date.now() >= item.expiresAt) {
    local.delete(key);
    return null;
  }
  return item.value;
}
