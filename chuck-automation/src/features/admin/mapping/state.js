// ======================================================
// CHUCK 3.9.97-ph1p0.5 - MAPPING ADMIN RUNTIME STATE
// ======================================================

import {
  readRuntimeValue,
  writeRuntimeValue,
  deleteRuntimeValue
} from "../../../infrastructure/durableRuntimeState.js";

const STATE_TTL_SECONDS = 10 * 60;
const STATE_PREFIX = "mapping-admin:state:";
const PENDING_PREFIX = "mapping-admin:pending:";

export async function getMappingAdminState(env, userId, scope = "") {
  if (!clean(userId)) return null;
  return readRuntimeValue(env, stateKey(userId, scope));
}

export async function setMappingAdminState(env, userId, state, scope = "") {
  requireUser(userId);
  const ok = await writeRuntimeValue(env, stateKey(userId, scope), {
    ...(state || {}),
    userId: clean(userId),
    updatedAt: new Date().toISOString()
  }, STATE_TTL_SECONDS);
  if (!ok) throw new Error("Mapping Admin requires CONVERSATION_STATE durable runtime state.");
  return true;
}

export async function clearMappingAdminState(env, userId, scope = "") {
  if (!clean(userId)) return false;
  return deleteRuntimeValue(env, stateKey(userId, scope));
}

export async function createPendingMappingMutation(env, userId, mutation, { channelId = "" } = {}) {
  requireUser(userId);
  const id = randomId();
  const pending = {
    id,
    userId: clean(userId),
    channelId: clean(channelId),
    createdAt: new Date().toISOString(),
    mutation: structuredCloneSafe(mutation || {})
  };
  const ok = await writeRuntimeValue(env, pendingKey(id), pending, STATE_TTL_SECONDS);
  if (!ok) throw new Error("Mapping Admin requires CONVERSATION_STATE durable runtime state.");
  return pending;
}

export async function getPendingMappingMutation(env, id, userId = "") {
  const key = clean(id);
  if (!key) return null;
  const pending = await readRuntimeValue(env, pendingKey(key));
  if (!pending || typeof pending !== "object") return null;
  if (clean(userId) && clean(pending.userId) !== clean(userId)) return null;
  return pending;
}

export async function deletePendingMappingMutation(env, id) {
  const key = clean(id);
  if (!key) return false;
  return deleteRuntimeValue(env, pendingKey(key));
}

function stateKey(userId, scope = "") {
  const user = clean(userId);
  const conversation = clean(scope);
  return conversation ? `${STATE_PREFIX}${user}:${conversation}` : `${STATE_PREFIX}${user}`;
}

function pendingKey(id) {
  return `${PENDING_PREFIX}${clean(id)}`;
}

function requireUser(userId) {
  if (!clean(userId)) throw new Error("Mapping Admin requires a Slack user ID.");
}

function randomId() {
  try { return crypto.randomUUID(); }
  catch { return `mapping-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}

function structuredCloneSafe(value) {
  try { return structuredClone(value); }
  catch { return JSON.parse(JSON.stringify(value)); }
}

function clean(value) {
  return String(value ?? "").trim();
}
