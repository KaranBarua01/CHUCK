// ======================================================
// CHUCK COE CLEANER - GLOBAL ADMIN CONTROL
// ======================================================
// One admin can pause/resume Cleaner intake globally.
// Passwords are never stored; only the pending action is persisted briefly.
// ======================================================

import {
  readRuntimeValue,
  writeRuntimeValue,
  deleteRuntimeValue
} from "../../../infrastructure/durableRuntimeState.js";

export const CLEANER_ADMIN_USER_ID = "U0AVDCE4CNB";

const GLOBAL_STATE_KEY = "coe-cleaner:global-control";
const PENDING_PREFIX = "coe-cleaner:admin-auth:";
const PENDING_TTL_SECONDS = 5 * 60;
const GLOBAL_TTL_SECONDS = 5 * 365 * 24 * 60 * 60;
const MAX_PASSWORD_ATTEMPTS = 3;

export function isCleanerAdmin(userId) {
  return String(userId || "").trim() === CLEANER_ADMIN_USER_ID;
}

export function parseCleanerControlCommand(text) {
  const normalized = normalizeCommand(text);

  if ([
    "pause the cleaning",
    "pause cleaning",
    "pause cleaner",
    "pause coe cleaner",
    "pause the cleaner"
  ].includes(normalized)) {
    return "pause";
  }

  if ([
    "resume cleaning",
    "resume the cleaning",
    "resume cleaner",
    "resume coe cleaner",
    "resume the cleaner"
  ].includes(normalized)) {
    return "resume";
  }

  return "";
}

export async function getCleanerGlobalControl(env) {
  const stored = await readRuntimeValue(env, GLOBAL_STATE_KEY).catch(() => null);
  if (!stored || typeof stored !== "object") {
    return {
      paused: false,
      changedAt: "",
      changedBy: ""
    };
  }

  return {
    paused: stored.paused === true,
    changedAt: String(stored.changedAt || ""),
    changedBy: String(stored.changedBy || "")
  };
}

export async function isCleanerPaused(env) {
  return (await getCleanerGlobalControl(env)).paused;
}

export async function beginCleanerControlAuth(env, userId, action) {
  if (!isCleanerAdmin(userId)) {
    throw new Error("Only the configured Cleaner admin can change the global Cleaner state.");
  }
  if (!['pause', 'resume'].includes(action)) {
    throw new Error("Unknown Cleaner admin action.");
  }

  const pending = {
    action,
    attempts: 0,
    createdAt: new Date().toISOString()
  };

  await writeRuntimeValue(
    env,
    pendingKey(userId),
    pending,
    PENDING_TTL_SECONDS
  );

  return pending;
}

export async function getPendingCleanerControlAuth(env, userId) {
  if (!isCleanerAdmin(userId)) return null;
  const pending = await readRuntimeValue(env, pendingKey(userId)).catch(() => null);
  if (!pending || !['pause', 'resume'].includes(pending.action)) return null;
  return pending;
}

export async function cancelPendingCleanerControlAuth(env, userId) {
  if (!isCleanerAdmin(userId)) return;
  await deleteRuntimeValue(env, pendingKey(userId)).catch(() => false);
}

export async function submitCleanerControlPassword(env, userId, suppliedPassword) {
  if (!isCleanerAdmin(userId)) {
    return { ok: false, reason: "not-admin" };
  }

  const pending = await getPendingCleanerControlAuth(env, userId);
  if (!pending) {
    return { ok: false, reason: "no-pending" };
  }

  const expected = String(env?.CHUCK_ADMIN_PASSWORD || "");
  if (!expected) {
    return { ok: false, reason: "password-not-configured" };
  }

  const correct = await secureEquals(String(suppliedPassword || "").trim(), expected);
  if (!correct) {
    const attempts = Number(pending.attempts || 0) + 1;
    if (attempts >= MAX_PASSWORD_ATTEMPTS) {
      await cancelPendingCleanerControlAuth(env, userId);
      return { ok: false, reason: "too-many-attempts", attempts };
    }

    await writeRuntimeValue(
      env,
      pendingKey(userId),
      { ...pending, attempts },
      PENDING_TTL_SECONDS
    );
    return { ok: false, reason: "incorrect-password", attempts };
  }

  const paused = pending.action === "pause";
  const next = {
    paused,
    changedAt: new Date().toISOString(),
    changedBy: userId
  };

  await writeRuntimeValue(env, GLOBAL_STATE_KEY, next, GLOBAL_TTL_SECONDS);
  await cancelPendingCleanerControlAuth(env, userId);

  return {
    ok: true,
    action: pending.action,
    state: next
  };
}

export async function hasPendingCleanerControlForEvent(event, env) {
  const userId = String(event?.user || "").trim();
  if (!isCleanerAdmin(userId)) return false;
  return Boolean(await getPendingCleanerControlAuth(env, userId));
}

function pendingKey(userId) {
  return `${PENDING_PREFIX}${String(userId || "").trim()}`;
}

async function secureEquals(a, b) {
  const encoder = new TextEncoder();
  const [left, right] = [encoder.encode(a), encoder.encode(b)];
  if (left.byteLength !== right.byteLength) return false;

  // Hash both values before the final byte comparison so comparison work is
  // independent of the first differing password character.
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", left),
    crypto.subtle.digest("SHA-256", right)
  ]);

  const x = new Uint8Array(leftHash);
  const y = new Uint8Array(rightHash);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

function normalizeCommand(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
