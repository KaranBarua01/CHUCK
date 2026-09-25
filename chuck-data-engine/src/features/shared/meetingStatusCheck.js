// ======================================================
// CHUCK 3.9.14 - MEETING STATUS DATA-QUALITY CHECK
// ======================================================
// Read-only exception checker for meeting status/date conflicts. It never
// mutates QFR. Open channels can tag the current canonical ATL; DMs expose an
// explicit button so the human decides whether Chuck should notify the ATL.
// ======================================================

import { reply, sendDirectMessage } from "../../actions/slack/reply.js";
import { postSlackEphemeral } from "../../integrations/slack/client.js";
import { getTruthSnapshot } from "../../brains/truth/reader.js";
import { deriveMeetingStatus } from "../../brains/truth/status.js";
import { parsePeriod } from "../../brains/analysis/query.js";
import { todayKeyInZone } from "../../core/dateTime.js";
import { loadConversationMemory } from "../../memory/conversation.js";
import { readRuntimeValue, writeRuntimeValue } from "../../infrastructure/durableRuntimeState.js";

const CT_ZONE = "America/Chicago";
const ESCALATION_TTL_SECONDS = 6 * 60 * 60;
const localEscalations = new Map();
export const MEETING_STATUS_ACTION_REQUEST_ATL_UPDATE = "meeting_status_request_atl_update";

export default {
  id: "meeting-status-check",
  label: "Meeting status data-quality check",
  priority: 2985,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    return isMeetingStatusCheckRequest(context?.text || "");
  },

  async run(context) {
    const snapshot = await getTruthSnapshot(context.env);
    const request = await parseMeetingStatusCheckRequest(context, snapshot);

    if (context?.isTrustedBot && !isApprovedAutomationIdentity(context)) {
      await reply(context, "That automation identity is not approved to run MEETING_STATUS_CHECK.");
      return;
    }

    const result = runMeetingStatusCheck(snapshot, request);

    if (!result.checked.length) {
      await reply(context, request.responseIds.length
        ? `I couldn't find Meeting records for the requested Response ID${request.responseIds.length === 1 ? "" : "s"}.`
        : "I couldn't find meetings in that status-check scope.");
      return;
    }

    if (!result.conflicts.length) {
      // Human/manual commands get a concise confirmation. The exported pure
      // runner can be called by a future internal scheduler with no Slack post
      // when EXCEPTIONS_ONLY and the result is clean.
      await reply(context, `Meeting status check passed — no status/date conflicts found across ${result.checked.length} meeting${result.checked.length === 1 ? "" : "s"}.`);
      return;
    }

    if (context.isDM) {
      const message = await buildDmConflictSummaryWithEscalations(result.conflicts, context);
      await reply(context, message.text, { blocks: message.blocks });
      return;
    }

    await reply(context, buildOpenChannelConflictSummary(result.conflicts));
  }
};

export function isMeetingStatusCheckRequest(text) {
  const value = String(text || "").trim();
  if (!value) return false;
  if (/^MEETING_STATUS_CHECK\b/i.test(value)) return true;

  // Deliberately require check/validate language so analytical requests such
  // as "show meeting statuses" stay in the Meeting analysis engine.
  return /\b(?:check|validate)\b(?=[\s\S]*\bmeetings?\b)(?=[\s\S]*\b(?:status(?:es)?|status\s+issues?)\b)/i.test(value) ||
    /\b(?:check|validate)\b(?=[\s\S]*\bmeeting\s+statuses?\b)/i.test(value);
}

export async function parseMeetingStatusCheckRequest(context, snapshot = null) {
  const text = String(context?.text || "").trim();
  const internalCommand = /^MEETING_STATUS_CHECK\b/i.test(text);
  const responseIds = parseResponseIds(text);

  if (!responseIds.length && /\bthese\s+meetings?\b/i.test(text)) {
    const memory = await loadConversationMemory(context).catch(() => null);
    for (const id of memory?.lastResult?.recordIds || []) {
      if (id !== null && id !== undefined && String(id).trim()) responseIds.push(String(id).trim());
    }
  }

  const scopeToken = String(text.match(/\bscope\s*=\s*([A-Z_]+)/i)?.[1] || "").toUpperCase();
  const notify = String(text.match(/\bnotify\s*=\s*([A-Z_]+)/i)?.[1] || "EXCEPTIONS_ONLY").toUpperCase();
  const now = Date.now();
  const todayCt = todayKeyInZone(CT_ZONE, now);

  let period = null;
  if (scopeToken === "THIS_WEEK_CT" || /\bthis\s+week\b/i.test(text)) {
    period = parsePeriod("this week", CT_ZONE, now);
  } else if (scopeToken === "TODAY_CT" || /\b(?:today|today's)\b/i.test(text) || !responseIds.length) {
    period = { kind: "day", label: "today CT", startDate: todayCt, endDate: todayCt };
  }

  return {
    internalCommand,
    responseIds: [...new Set(responseIds)],
    scope: scopeToken || (period?.kind === "week" ? "THIS_WEEK_CT" : responseIds.length ? "RESPONSE_IDS" : "TODAY_CT"),
    notify,
    period,
    todayCt,
    now,
    snapshotProvided: Boolean(snapshot)
  };
}

export function runMeetingStatusCheck(snapshot = {}, request = {}) {
  const responseIds = new Set((request.responseIds || []).map(value => String(value).trim()).filter(Boolean));
  const source = snapshot.meetings || [];
  const checked = source.filter(row => {
    const id = String(row?.responseId || row?.id || "").trim();
    if (responseIds.size) return responseIds.has(id);
    const date = String(row?.actualDate || row?.executionDate || row?.meeting?.actual_date || "").trim();
    if (!request.period) return true;
    return date >= request.period.startDate && date <= request.period.endDate;
  }).map(row => {
    const status = deriveMeetingStatus(row, { now: request.now, todayCt: request.todayCt });
    const atl = resolveCurrentAtl(row, snapshot);
    return { row, status, atl };
  });

  const conflicts = checked.filter(item => item.status.needsVerdictUpdate);
  return {
    scope: request.scope || "TODAY_CT",
    todayCt: request.todayCt || todayKeyInZone(CT_ZONE),
    checked,
    conflicts,
    clean: conflicts.length === 0
  };
}

export function buildDmConflictSummary(conflicts = []) {
  // Backwards-compatible pure renderer used by legacy/local callers. The live
  // 3.9.16 path uses buildDmConflictSummaryWithEscalations so Slack values
  // contain only compact server-side escalation identifiers.
  const lines = [
    `*Meeting status check — ${conflicts.length} update${conflicts.length === 1 ? "" : "s"} needed*`,
    "I found QFR meeting status/date combinations that need a human update. I did not change QFR."
  ];
  const blocks = [];
  for (const item of conflicts.slice(0, 20)) {
    const data = interactionPayload(item);
    lines.push("", ...conflictLines(item));
    blocks.push({ type: "section", text: { type: "mrkdwn", text: conflictLines(item).join("\n") } });
    blocks.push({ type: "actions", elements: [{
      type: "button", action_id: MEETING_STATUS_ACTION_REQUEST_ATL_UPDATE,
      text: { type: "plain_text", text: "Ask ATL to update" },
      value: `legacy:${clean(data.responseId)}`
    }] });
  }
  if (conflicts.length > 20) lines.push("", `${conflicts.length - 20} more conflict(s) were detected; narrow the check by Response ID to action them.`);
  return { text: lines.join("\n"), blocks };
}

export async function buildDmConflictSummaryWithEscalations(conflicts = [], context = {}) {
  const lines = [
    `*Meeting status check — ${conflicts.length} update${conflicts.length === 1 ? "" : "s"} needed*`,
    "I found QFR meeting status/date combinations that need a human update. I did not change QFR."
  ];
  const blocks = [];
  for (const item of conflicts.slice(0, 20)) {
    const escalation = await createMeetingStatusEscalation(item, context);
    lines.push("", ...conflictLines(item));
    blocks.push(
      { type: "section", text: { type: "mrkdwn", text: conflictLines(item).join("\n") } },
      {
        type: "actions",
        elements: [{
          type: "button",
          action_id: MEETING_STATUS_ACTION_REQUEST_ATL_UPDATE,
          text: { type: "plain_text", text: "Ask ATL to update" },
          value: escalation.escalationRequestId
        }]
      }
    );
  }
  if (conflicts.length > 20) lines.push("", `${conflicts.length - 20} more conflict(s) were detected; narrow the check by Response ID to action them.`);
  return { text: lines.join("\n"), blocks };
}

export async function createMeetingStatusEscalation(item = {}, context = {}) {
  const payload = interactionPayload(item);
  const escalationRequestId = `esc_${Date.now().toString(36)}_${randomToken()}`;
  const escalation = Object.freeze({
    escalationRequestId,
    responseId: payload.responseId,
    account: payload.account,
    company: payload.company,
    actualDate: payload.actualDate,
    verdict: payload.verdict,
    event: payload.event,
    reason: payload.reason,
    atlSlackId: payload.atlSlackId,
    requesterSlackId: clean(context?.userId || context?.actorId),
    createdAt: new Date().toISOString(),
    status: "PENDING"
  });
  localEscalations.set(escalationRequestId, escalation);
  await writeRuntimeValue(context?.env, escalationKey(escalationRequestId), escalation, ESCALATION_TTL_SECONDS).catch(() => false);
  return escalation;
}

export async function loadMeetingStatusEscalation(env, escalationRequestId) {
  const id = clean(escalationRequestId);
  if (!id) return null;
  const durable = await readRuntimeValue(env, escalationKey(id)).catch(() => null);
  return durable || localEscalations.get(id) || null;
}

export function buildOpenChannelConflictSummary(conflicts = []) {
  const lines = [
    `*Meeting status check — ${conflicts.length} update${conflicts.length === 1 ? "" : "s"} needed*`,
    "QFR needs a human status/date update; Chuck did not change the workbook."
  ];
  for (const item of conflicts.slice(0, 20)) {
    lines.push("", ...conflictLines(item));
    lines.push(item.atl.slackId ? `<@${item.atl.slackId}> please update the Verdict and/or Actual Date in QFR.` : "ATL mapping unavailable.");
  }
  if (conflicts.length > 20) lines.push("", `${conflicts.length - 20} additional conflict(s) detected.`);
  return lines.join("\n");
}

export async function handleMeetingStatusInteraction(payload, env, hooks = {}) {
  const action = (payload?.actions || []).find(item => item?.action_id === MEETING_STATUS_ACTION_REQUEST_ATL_UPDATE);
  if (!action) return false;

  const escalationRequestId = clean(action.value);
  let data = await loadMeetingStatusEscalation(env, escalationRequestId);

  // Accept 3.9.15 JSON button payloads during rolling deployment only. New
  // 3.9.16 buttons never place meeting data into Slack action values.
  if (!data && /^\s*\{/.test(escalationRequestId)) {
    try { data = JSON.parse(escalationRequestId); } catch { data = null; }
  }

  if (!data) {
    await maybeEphemeral(payload, env, "That meeting-status request expired or could not be resolved. Run the status check again.", hooks);
    return true;
  }

  const actorId = clean(payload?.user?.id);
  if (data.requesterSlackId && actorId && data.requesterSlackId !== actorId) {
    await maybeEphemeral(payload, env, "That meeting-status action belongs to a different requester. No message was sent.", hooks);
    return true;
  }

  const atlSlackId = clean(data.atlSlackId);
  if (!atlSlackId) {
    await maybeEphemeral(payload, env, "ATL mapping unavailable. No message was sent.", hooks);
    return true;
  }

  const send = hooks.sendDirectMessage || sendDirectMessage;
  await send(env, atlSlackId, buildAtlUpdateMessage(data));
  await maybeEphemeral(payload, env, `Sent the meeting-status update request to <@${atlSlackId}>.`, hooks);
  return true;
}

export function buildAtlUpdateMessage(data = {}) {
  return [
    "*Meeting status update needed*",
    `Response ID: ${clean(data.responseId) || "NA"}`,
    `Account: ${clean(data.account) || "NA"}`,
    `Company: ${clean(data.company) || "NA"}`,
    `Actual Date: ${clean(data.actualDate) || "NA"} CT`,
    `Verdict: ${clean(data.verdict) || "blank"}`,
    `Event: ${clean(data.event) || "blank"}`,
    "",
    `Reason: ${humanReason(data.reason)}`,
    "Please update the Verdict and/or Actual Date in QFR when confirmed.",
    "Chuck did not modify QFR."
  ].join("\n");
}

function resolveCurrentAtl(row = {}, snapshot = {}) {
  const direct = row?.ownership?.atl || row?.canonical?.ownership?.atl || {};
  let name = clean(direct.name || row.atl);
  let slackId = clean(direct.memberId || direct.slack_id || row.atlSlackId);
  if (slackId) return { name, slackId };

  const people = [
    ...(Array.isArray(snapshot?.people) ? snapshot.people : []),
    ...(Array.isArray(snapshot?.mappings?.people) ? snapshot.mappings.people : [])
  ];
  const sdrName = clean(row.sdrName || row?.ownership?.sdr?.name || row?.canonical?.ownership?.sdr?.name);
  const mappedPerson = people.find(person => sameName(person?.sdrName || person?.name, sdrName));
  if (mappedPerson) {
    name = name || clean(mappedPerson.atl);
    slackId = clean(mappedPerson.atlSlackId);
    if (slackId) return { name, slackId };
  }

  const actors = Array.isArray(snapshot?.organization?.actors) ? snapshot.organization.actors : [];
  const actor = actors.find(candidate => {
    if (!Array.isArray(candidate?.roles) || !candidate.roles.includes("ATL")) return false;
    const names = [candidate?.name, ...(candidate?.roleNames?.ATL || [])];
    return names.some(value => sameName(value, name));
  });

  return {
    name: name || clean(actor?.name),
    slackId: clean(actor?.memberId || actor?.slack_id)
  };
}

function sameName(left, right) {
  const normalize = value => clean(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const a = normalize(left);
  const b = normalize(right);
  return Boolean(a && b && a === b);
}

function interactionPayload(item) {
  const row = item.row || {};
  return {
    responseId: clean(row.responseId || row.id),
    account: clean(row.account),
    company: clean(row.company),
    actualDate: clean(row.actualDate || row.executionDate || row?.meeting?.actual_date),
    verdict: clean(row.verdict || row?.meeting?.raw_verdict),
    event: clean(row.event || row?.meeting?.event_status),
    atlSlackId: clean(item.atl?.slackId),
    reason: clean(item.status?.dataQualityReason)
  };
}

function conflictLines(item) {
  const data = interactionPayload(item);
  return [
    `*Response ID:* ${data.responseId || "NA"}`,
    `*Account:* ${data.account || "NA"}`,
    `*Company:* ${data.company || "NA"}`,
    `*Actual Date:* ${data.actualDate || "NA"}`,
    `*Verdict:* ${data.verdict || "blank"}`,
    `*Event:* ${data.event || "blank"}`,
    `*Issue:* ${humanReason(data.reason)}`
  ];
}

function humanReason(reason) {
  const value = clean(reason);
  const map = {
    PAST_MEETING_WITHOUT_VERDICT: "The scheduled meeting date passed but the final Verdict is still blank.",
    PAST_RESCHEDULED_MEETING_WITHOUT_VERDICT: "The rescheduled meeting date passed but the final Verdict is still blank.",
    RESCHEDULED_DATE_NOT_IN_FUTURE: "The Verdict says the meeting moved to a different date, but the current Actual Date is not in the future.",
    RESCHEDULE_PENDING_WITH_STALE_ACTUAL_DATE: "The prospect is waiting to provide a replacement date and the stored Actual Date has arrived or is stale.",
    PAST_MEETING_STATUS_MISSING: "The meeting date passed and both Verdict and Event status are still missing."
  };
  return map[value] || value || "The meeting status/date combination needs review.";
}

function parseResponseIds(text) {
  const value = String(text || "");
  const explicit = value.match(/\bresponse[_\s-]*ids?\s*=\s*([0-9,\s]+)/i)?.[1] ||
    value.match(/\bresponse\s+ids?\s*[:#]?\s*([0-9,\s]+)/i)?.[1] || "";
  if (!explicit) return [];
  return [...new Set((explicit.match(/\d+/g) || []).map(String))];
}

function isApprovedAutomationIdentity(context) {
  const allowed = new Set(String(context?.env?.CHUCK_MEETING_STATUS_AUTOMATION_IDS || "")
    .split(/[\s,;]+/)
    .map(clean)
    .filter(Boolean));
  return allowed.has(clean(context?.botId)) || allowed.has(clean(context?.userId));
}

async function maybeEphemeral(payload, env, text, hooks) {
  const channelId = clean(payload?.channel?.id);
  const userId = clean(payload?.user?.id);
  if (!channelId || !userId) return;
  const send = hooks.postSlackEphemeral || postSlackEphemeral;
  await send(env.SLACK_BOT_TOKEN, channelId, userId, text).catch(error => {
    console.warn("Meeting-status interaction acknowledgement failed:", error);
  });
}


function escalationKey(id) {
  return `meeting-status:escalation:${clean(id)}`;
}

function randomToken() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  } catch {}
  return Math.random().toString(36).slice(2, 14);
}

function clean(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}
