// ======================================================
// CHUCK 3.9.97-ph1p0.5 - MAPPING ADMIN IMMEDIATE INTERACTIONS
// ======================================================
// Mapping authentication stays on Slack's synchronous interaction lane so a
// short-lived trigger_id can open the modal. Passwords are validated here and
// are never queued or persisted.
// ======================================================

import { isAdminUserAllowed } from "../../../admin/permissions.js";
import { openSlackModal as openSlackModalDefault } from "../../../integrations/slack/client.js";
import {
  getPendingMappingMutation
} from "./state.js";
import {
  MAPPING_ADMIN_AUTH_ACTION_ID,
  MAPPING_ADMIN_AUTH_CALLBACK_ID
} from "./commands.js";

export async function handleMappingAdminImmediateInteraction(payload, env, hooks = {}) {
  const action = (payload?.actions || []).find(item => item?.action_id === MAPPING_ADMIN_AUTH_ACTION_ID);
  if (payload?.type === "block_actions" && action) {
    const userId = clean(payload?.user?.id);
    if (!isAdminUserAllowed(env, userId)) return { handled: true, responseBody: { ok: true } };
    const pending = await getPendingMappingMutation(env, action.value, userId);
    if (!pending) return { handled: true, responseBody: { ok: true } };
    const open = hooks.openSlackModal || openSlackModalDefault;
    await open(env?.SLACK_BOT_TOKEN, payload?.trigger_id, buildPasswordModal(pending.id));
    return { handled: true, responseBody: { ok: true } };
  }

  if (payload?.type === "view_submission" && payload?.view?.callback_id === MAPPING_ADMIN_AUTH_CALLBACK_ID) {
    const userId = clean(payload?.user?.id);
    if (!isAdminUserAllowed(env, userId)) {
      return modalError("This Slack user is not allowed to change Chuck mappings.");
    }
    const metadata = parsePrivateMetadata(payload?.view?.private_metadata);
    const pending = await getPendingMappingMutation(env, metadata.pendingId, userId);
    if (!pending) return modalError("This mapping change expired. Start the command again.");

    const expected = String(env?.CHUCK_ADMIN_PASSWORD || "");
    if (!expected) return modalError("Chuck admin password is not configured.");
    const supplied = clean(payload?.view?.state?.values?.mapping_admin_password?.admin_password?.value);
    if (!await secureEquals(supplied, expected)) return modalError("Incorrect admin password.");

    const enqueue = hooks.enqueueMappingAdminWrite || await loadEnqueueMappingAdminWrite();
    const job = {
      requestId: `mapping-admin:${clean(pending?.mutation?.change_id) || metadata.pendingId}`,
      pendingId: metadata.pendingId,
      mutation: structuredCloneSafe(pending.mutation),
      channelId: clean(pending.channelId),
      userId
    };
    let queued;
    try {
      queued = await enqueue(env, job);
    } catch (error) {
      console.warn("Mapping Admin write enqueue failed; pending mutation retained:", error);
      return modalError("Mapping write queue is temporarily unavailable. The change was not applied; submit again after the queue is restored.");
    }
    if (!queued?.queued) {
      return modalError("Mapping write queue is not configured or temporarily unavailable. The change was not applied.");
    }
    return { handled: true, responseBody: { response_action: "clear" } };
  }

  return { handled: false, responseBody: null };
}

export function buildPasswordModal(pendingId) {
  return {
    type: "modal",
    callback_id: MAPPING_ADMIN_AUTH_CALLBACK_ID,
    private_metadata: JSON.stringify({ pendingId: clean(pendingId) }),
    title: { type: "plain_text", text: "Mapping Admin" },
    submit: { type: "plain_text", text: "Confirm Change" },
    close: { type: "plain_text", text: "Cancel" },
    blocks: [{
      type: "input",
      block_id: "mapping_admin_password",
      label: { type: "plain_text", text: "Admin password" },
      element: {
        type: "plain_text_input",
        action_id: "admin_password",
        placeholder: { type: "plain_text", text: "Enter CHUCK_ADMIN_PASSWORD" }
      }
    }]
  };
}

async function loadEnqueueMappingAdminWrite() {
  const mod = await import("../../../infrastructure/requestPipeline.js");
  if (typeof mod.enqueueMappingAdminWrite !== "function") throw new Error("Mapping Admin queue writer is not available.");
  return mod.enqueueMappingAdminWrite;
}

function modalError(message) {
  return {
    handled: true,
    responseBody: {
      response_action: "errors",
      errors: { mapping_admin_password: String(message || "Authentication failed.").slice(0, 150) }
    }
  };
}

function parsePrivateMetadata(value) {
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return { pendingId: clean(parsed?.pendingId) };
  } catch {
    return { pendingId: "" };
  }
}

async function secureEquals(left, right) {
  const encoder = new TextEncoder();
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(left || ""))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(right || "")))
  ]);
  const a = new Uint8Array(leftHash);
  const b = new Uint8Array(rightHash);
  let different = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) different |= (a[i] || 0) ^ (b[i] || 0);
  return different === 0;
}

function structuredCloneSafe(value) {
  try { return structuredClone(value); }
  catch { return JSON.parse(JSON.stringify(value)); }
}
function clean(value) { return String(value ?? "").trim(); }
