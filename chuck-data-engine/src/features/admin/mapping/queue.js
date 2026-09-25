// ======================================================
// CHUCK 3.9.97-ph1p0.5 - MAPPING ADMIN QUEUE EXECUTOR
// ======================================================

import { applyMappingMutation as applyMappingMutationDefault } from "../../../data/db/organization/store.js";
import { writeAuditLog as writeAuditLogDefault } from "../../../admin/audit.js";
import { deletePendingMappingMutation } from "./state.js";
import { postSlackMessage as postSlackMessageDefault } from "../../../integrations/slack/client.js";

export async function applyMappingAdminWriteJob(job = {}, env = {}, hooks = {}) {
  const mutation = job?.mutation || {};
  const userId = clean(job?.userId || mutation?.requested_by_member_id);
  const applyMappingMutation = hooks.applyMappingMutation || applyMappingMutationDefault;
  const result = await applyMappingMutation(env, mutation, { changedByMemberId: userId });

  const writeAudit = hooks.writeAuditLog || writeAuditLogDefault;
  await writeAudit(env, {
    action: "mapping-admin-write",
    changeId: clean(mutation.change_id),
    entityType: clean(mutation.entity_type),
    entityKey: clean(mutation.entity_key),
    field: clean(mutation.field_name),
    oldValue: String(result?.old_value ?? mutation?.old_value ?? ""),
    newValue: String(result?.new_value ?? mutation?.new_value ?? ""),
    userId,
    channelId: clean(job?.channelId),
    status: clean(result?.status)
  });

  const channelId = clean(job?.channelId);
  if (channelId) {
    const post = hooks.postSlackMessage || postSlackMessageDefault;
    await post(env?.SLACK_BOT_TOKEN, channelId, renderConfirmation(result));
  }
  if (job?.pendingId) await deletePendingMappingMutation(env, job.pendingId);
  return result;
}

function renderConfirmation(result = {}) {
  const subject = result.entity_type === "person"
    ? `Person ${result.entity_key}`
    : result.entity_type === "account"
      ? `Account ${result.entity_key}`
      : `SDR ${result.entity_key}`;
  if (result.status === "inserted") return `Mapping updated: ${subject} was added.`;
  if (result.status === "idempotent") return `Mapping already reflects the authenticated change for ${subject}. No duplicate D1 change was created.`;
  return `Mapping updated: ${subject}${result.field_name ? ` · ${result.field_name}` : ""}.`;
}

function clean(value) { return String(value ?? "").trim(); }
