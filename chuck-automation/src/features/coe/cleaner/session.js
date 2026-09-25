// ======================================================
// CHUCK COE CLEANER - SHORT-LIVED SESSION STATE
// ======================================================
// Reuses the existing CONVERSATION_STATE Durable Object runtime-value path.
// Cleaner continuity is additionally anchored by a stable channel+user pointer
// so a new unthreaded Slack root message does not create a different workflow.
// Local memory remains a last-resort read degradation only; successful Cleaner
// state transitions must be durably persisted before they are acknowledged.
// ======================================================

import {
  readRuntimeValue,
  writeRuntimeValue,
  deleteRuntimeValue
} from "../../../infrastructure/durableRuntimeState.js";
import { scopedStateKey, scopedStateMetadata } from "../../../core/scopedState.js";

const SESSION_TTL_SECONDS = 2 * 60 * 60;
const DURABLE_ATTEMPTS = 2;
const localSessions = new Map();
const localReviewPointers = new Map();
const localActivePointers = new Map();

export function cleanerSessionKeyFromContext(context) {
  const explicitKey = clean(context?.cleanerSessionKey);
  return explicitKey || scopedStateKey(context, "coe-cleaner", "workflow");
}

export function cleanerSessionKeyFromEvent(event) {
  return scopedStateKey(event, "coe-cleaner", "workflow");
}

export async function getCleanerSession(contextOrEvent, env) {
  const exactKey = isSlackContext(contextOrEvent)
    ? cleanerSessionKeyFromContext(contextOrEvent)
    : cleanerSessionKeyFromEvent(contextOrEvent);

  let exactReadFailed = false;
  if (exactKey) {
    try {
      const value = await readDurableValue(env, exactKey);
      if (value?.mode === "coe_cleaner") {
        rememberLocal(exactKey, value);
        rememberResolvedKey(contextOrEvent, exactKey);
        return value;
      }
    } catch (error) {
      exactReadFailed = true;
      console.warn("COE Cleaner Durable Object session read unavailable; trying stable active pointer:", error);
    }
  }

  const activePointerKey = cleanerActivePointerKey(contextOrEvent);
  if (activePointerKey) {
    try {
      let pointer = await readDurableValue(env, activePointerKey);
      if (!pointer?.sessionKey) pointer = readLocalActivePointer(activePointerKey);
      const sessionKey = clean(pointer?.sessionKey);
      if (sessionKey) {
        const value = await readDurableValue(env, sessionKey);
        if (value?.mode === "coe_cleaner") {
          rememberLocal(sessionKey, value);
          rememberLocalActivePointer(activePointerKey, pointer);
          rememberResolvedKey(contextOrEvent, sessionKey);
          return value;
        }
      }
    } catch (error) {
      console.warn("COE Cleaner stable active-session lookup unavailable; using isolate memory only as a final degradation:", error);
    }
  }

  if (exactKey) {
    const local = readLocal(exactKey);
    if (local?.mode === "coe_cleaner") {
      if (exactReadFailed) console.warn("COE Cleaner recovered exact session from current isolate only; durable state is unavailable.");
      return local;
    }
  }

  const localPointer = activePointerKey ? readLocalActivePointer(activePointerKey) : null;
  const localKey = clean(localPointer?.sessionKey);
  return localKey ? readLocal(localKey) : null;
}

export async function resolveCleanerReviewSession(reviewNonce, env) {
  const nonce = clean(reviewNonce);
  if (!nonce) return null;

  const pointerKey = cleanerReviewPointerKey(nonce);
  let pointer = null;
  try {
    pointer = await readDurableValue(env, pointerKey);
  } catch (error) {
    console.warn("COE Cleaner review pointer read unavailable; using isolate memory:", error);
  }
  if (!pointer?.sessionKey) pointer = readLocalReviewPointer(nonce);
  if (!pointer?.sessionKey) return null;

  const sessionKey = clean(pointer.sessionKey);
  let session = null;
  try {
    session = await readDurableValue(env, sessionKey);
  } catch (error) {
    console.warn("COE Cleaner review session read unavailable; using isolate memory:", error);
  }
  if (!session?.mode) session = readLocal(sessionKey);
  if (session?.mode !== "coe_cleaner") return null;

  rememberLocal(sessionKey, session);
  rememberLocalReviewPointer(nonce, pointer);
  const activePointerKey = cleanerActivePointerKey(session);
  if (activePointerKey) rememberLocalActivePointer(activePointerKey, { sessionKey });
  return { session, sessionKey };
}

export async function startCleanerSession(context) {
  const session = {
    mode: "coe_cleaner",
    stage: "waiting_for_raw",
    channelId: context.channelId,
    userId: context.userId,
    rawFile: null,
    stateScope: scopedStateMetadata(context, "coe-cleaner"),
    expectedNextInput: "RAW Seamless spreadsheet/file",
    createdAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    expiresInSeconds: SESSION_TTL_SECONDS
  };

  await saveCleanerSession(context, session);
  return session;
}

export async function saveCleanerSession(context, session) {
  const key = cleanerSessionKeyFromContext(context);
  if (!key) throw new Error("COE Cleaner session requires Slack channel and user identity.");

  const previous = readLocal(key);
  const preserveScope = Boolean(clean(context?.cleanerSessionKey) && session?.stateScope?.key);
  const value = {
    ...session,
    mode: "coe_cleaner",
    channelId: context.channelId || session.channelId || "",
    userId: context.userId || session.userId || "",
    teamId: context.teamId || session.teamId || "",
    threadTs: context.threadTs || session.threadTs || "",
    stateScope: preserveScope ? session.stateScope : scopedStateMetadata(context, "coe-cleaner"),
    updatedAt: new Date().toISOString(),
    expiresInSeconds: SESSION_TTL_SECONDS
  };

  const wroteSession = await writeDurableValue(context.env, key, value, SESSION_TTL_SECONDS);
  if (!wroteSession) {
    throw new Error("COE Cleaner could not persist its Durable Object session. The workflow was not advanced.");
  }

  const activePointerKey = cleanerActivePointerKey(value);
  if (!activePointerKey) {
    throw new Error("COE Cleaner could not create a stable active-session pointer.");
  }
  const activePointer = {
    sessionKey: key,
    teamId: value.teamId,
    channelId: value.channelId,
    userId: value.userId,
    updatedAt: value.updatedAt
  };
  const wroteActivePointer = await writeDurableValue(context.env, activePointerKey, activePointer, SESSION_TTL_SECONDS);
  if (!wroteActivePointer) {
    throw new Error("COE Cleaner could not persist its stable active-session pointer. The workflow was not advanced.");
  }

  rememberLocal(key, value);
  rememberLocalActivePointer(activePointerKey, activePointer);
  rememberResolvedKey(context, key);

  const oldNonce = clean(previous?.reviewNonce);
  const newNonce = clean(value.reviewNonce);
  if (oldNonce && oldNonce !== newNonce) await deleteReviewPointer(context.env, oldNonce);
  if (newNonce) await saveReviewPointer(context.env, newNonce, {
    sessionKey: key,
    teamId: value.teamId,
    channelId: value.channelId,
    userId: value.userId,
    threadRootTs: value.stateScope?.threadRootTs || ""
  });

  return value;
}

export async function clearCleanerSession(context, session = null) {
  const key = cleanerSessionKeyFromContext(context);
  if (!key) return;

  const current = session || readLocal(key);
  localSessions.delete(key);

  try {
    await deleteRuntimeValue(context.env, key);
  } catch (error) {
    console.warn("COE Cleaner Durable Object session delete unavailable:", error);
  }

  const activePointerKey = cleanerActivePointerKey(current || context);
  if (activePointerKey) {
    localActivePointers.delete(activePointerKey);
    try {
      const pointer = await readDurableValue(context.env, activePointerKey).catch(() => null);
      if (!pointer?.sessionKey || clean(pointer.sessionKey) === key) {
        await deleteRuntimeValue(context.env, activePointerKey);
      }
    } catch (error) {
      console.warn("COE Cleaner active-session pointer delete unavailable:", error);
    }
  }

  const nonce = clean(current?.reviewNonce);
  if (nonce) await deleteReviewPointer(context.env, nonce);
}

export async function hasActiveCleanerSessionForEvent(event, env) {
  if (
    event?.type !== "message" ||
    !event?.channel ||
    !event?.user
  ) {
    return false;
  }

  const session = await getCleanerSession(event, env);
  if (session?.mode !== "coe_cleaner") return false;
  const files = Array.isArray(event?.files) ? event.files : [];
  const hasFile = files.some(isSupportedCleanerFile);
  if (["waiting_for_raw", "waiting_for_mapping"].includes(session.stage)) return hasFile;
  if (session.stage === "waiting_for_run_settings") {
    const text = String(event?.text || "");
    return hasFile || /\b(?:client|email\s+percentage|manufacturing\s+process)\s*:/i.test(text) || /^\s*client\s+list\s*$/i.test(text);
  }
  return false;
}

export function pickSlackFileReference(file) {
  if (!file?.id) return null;

  return {
    id: String(file.id),
    name: String(file.name || "uploaded-file"),
    mimetype: String(file.mimetype || ""),
    filetype: String(file.filetype || "")
  };
}

export function isSupportedCleanerFile(file) {
  const name = String(file?.name || "").toLowerCase();
  const type = String(file?.filetype || "").toLowerCase();
  const mime = String(file?.mimetype || "").toLowerCase();

  return (
    /\.(xlsx|xlsm|xlsb|xls|csv|tsv)$/.test(name) ||
    ["xlsx", "xlsm", "xlsb", "xls", "csv", "tsv"].includes(type) ||
    mime.includes("spreadsheet") ||
    mime.includes("excel") ||
    mime.includes("csv") ||
    mime.includes("tab-separated-values")
  );
}

function cleanerReviewPointerKey(nonce) {
  return `coe-cleaner:review:${clean(nonce)}`;
}

function cleanerActivePointerKey(value) {
  const channel = clean(value?.channelId || value?.channel);
  const user = clean(value?.userId || value?.user);
  if (!channel || !user) return "";
  return `coe-cleaner:active:${channel}:${user}`;
}

async function saveReviewPointer(env, nonce, pointer) {
  const value = clean(nonce);
  if (!value) return;
  const wrote = await writeDurableValue(env, cleanerReviewPointerKey(value), pointer, SESSION_TTL_SECONDS);
  if (!wrote) throw new Error("COE Cleaner could not persist its review pointer.");
  rememberLocalReviewPointer(value, pointer);
}

async function deleteReviewPointer(env, nonce) {
  const value = clean(nonce);
  if (!value) return;
  localReviewPointers.delete(value);
  try {
    await deleteRuntimeValue(env, cleanerReviewPointerKey(value));
  } catch (error) {
    console.warn("COE Cleaner review pointer delete unavailable:", error);
  }
}

async function readDurableValue(env, key) {
  let lastError = null;
  for (let attempt = 0; attempt < DURABLE_ATTEMPTS; attempt += 1) {
    try {
      return await readRuntimeValue(env, key);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("COE Cleaner durable read failed.");
}

async function writeDurableValue(env, key, value, ttlSeconds) {
  let lastError = null;
  for (let attempt = 0; attempt < DURABLE_ATTEMPTS; attempt += 1) {
    try {
      const wrote = await writeRuntimeValue(env, key, value, ttlSeconds);
      if (wrote) return true;
      lastError = new Error("Durable runtime value binding is unavailable.");
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("COE Cleaner durable write failed.");
}

function rememberResolvedKey(value, key) {
  if (value && typeof value === "object" && isSlackContext(value)) {
    value.cleanerSessionKey = key;
  }
}

function rememberLocalReviewPointer(nonce, pointer) {
  const value = clean(nonce);
  if (!value) return;
  localReviewPointers.set(value, {
    value: pointer,
    expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000
  });
}

function readLocalReviewPointer(nonce) {
  const key = clean(nonce);
  const item = localReviewPointers.get(key);
  if (!item) return null;
  if (Date.now() >= item.expiresAt) {
    localReviewPointers.delete(key);
    return null;
  }
  return item.value;
}

function rememberLocalActivePointer(key, pointer) {
  const value = clean(key);
  if (!value) return;
  localActivePointers.set(value, {
    value: pointer,
    expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000
  });
}

function readLocalActivePointer(key) {
  const value = clean(key);
  const item = localActivePointers.get(value);
  if (!item) return null;
  if (Date.now() >= item.expiresAt) {
    localActivePointers.delete(value);
    return null;
  }
  return item.value;
}

function clean(value) {
  return String(value || "").trim();
}

function isSlackContext(value) {
  return Boolean(value?.channelId && value?.userId && value?.env);
}

function rememberLocal(key, value) {
  localSessions.set(key, {
    value,
    expiresAt: Date.now() + SESSION_TTL_SECONDS * 1000
  });
}

function readLocal(key) {
  const item = localSessions.get(key);
  if (!item) return null;

  if (Date.now() >= item.expiresAt) {
    localSessions.delete(key);
    return null;
  }

  return item.value;
}
