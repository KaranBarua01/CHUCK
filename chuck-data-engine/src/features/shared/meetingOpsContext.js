// ======================================================
// CHUCK 3.9.7 - NARROW MEETING OPERATIONS CONTEXT
// ======================================================
// This route owns genuine confirmation/status questions only. Explicit QBO
// analytics must never be intercepted merely because an account name appears.
// Final meeting outcome and operational scheduling/confirmation state remain
// separate concepts.
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { getTruthSnapshot } from "../../brains/truth/reader.js";
import { todayKeyInZone } from "../../core/dateTime.js";
import { getQfrConfig } from "../../config.js";
import { resolveAccountPhrase } from "../../brains/analysis/entities.js";
import { resolveAccountReference } from "../../identity/accountRegistry.js";
import {
  canonicalOutcomeLabel,
  canonicalOutcomeOf
} from "../../brains/truth/canonicalRecord.js";
import { resolveOperationalActionOwner } from "../../identity/ownership.js";
import {
  hasExplicitMeetingOpsIntent,
  hasExplicitQboIntent,
  isReservedStandaloneCommand
} from "../../core/commandPriority.js";

export default {
  id: "meeting-ops-context",
  label: "Contextual meeting operations",
  priority: 2050,
  agentAccess: "read",
  exposeErrors: true,

  async match(context) {
    const text = String(context.text || "").trim();
    if (!text) return false;
    if (isReservedStandaloneCommand(text)) return false;
    if (hasExplicitQboIntent(text)) return false;
    if (!hasExplicitMeetingOpsIntent(text)) return false;

    const snapshot = await getTruthSnapshot(context.env);
    const responseId = extractResponseId(text);
    if (responseId) {
      const record = findRecord(snapshot, responseId);
      if (!record || record.kind !== "Meeting") return false;
      context.__meetingOpsRecord = record;
      context.__meetingOpsSnapshot = snapshot;
      return true;
    }

    const account = resolveAccountPhrase(text, snapshot);
    if (account) {
      context.__meetingOpsAccountResolution = { matched: true, account, status: "matched" };
      context.__meetingOpsSnapshot = snapshot;
      return true;
    }

    const resolution = resolveAccountReference(extractLikelyAccountText(text), snapshot, { allowFuzzy: false });
    if (resolution.matched || resolution.status === "ambiguous") {
      context.__meetingOpsAccountResolution = resolution;
      context.__meetingOpsSnapshot = snapshot;
      return true;
    }
    return false;
  },

  async run(context) {
    const snapshot = context.__meetingOpsSnapshot || await getTruthSnapshot(context.env);
    const config = getQfrConfig(context.env);
    const today = todayKeyInZone(config.timezone || "America/Chicago");

    let rows = [];
    let account = "";
    const directRecord = context.__meetingOpsRecord || findRecord(snapshot, extractResponseId(context.text));
    if (directRecord) {
      rows = [directRecord];
      account = String(directRecord.account || "").trim();
    } else {
      const resolution = context.__meetingOpsAccountResolution || resolveAccountReference(extractLikelyAccountText(context.text), snapshot, { allowFuzzy: false });
      if (!resolution.matched) {
        await reply(context, resolution.status === "ambiguous"
          ? `I found more than one matching account: ${(resolution.candidates || []).join(", ")}. Which one?`
          : `I couldn't resolve the account for this meeting-operations question, so I did not run a broader query.`);
        return;
      }
      account = resolution.account;
      const allAccountRows = (snapshot.meetings || [])
        .filter(row => String(row.account || "") === account)
        .sort((a, b) => String(a.actualDate || "").localeCompare(String(b.actualDate || "")) || Number(a.startEpoch || 0) - Number(b.startEpoch || 0));
      const todayRows = allAccountRows.filter(row => String(row.actualDate || "") === today);
      const explicitNeedsList = /\b(?:which|what|all)\b.*\b(?:need|needs|missing|not)\b.*\bconfirm/i.test(String(context.text || ""));
      rows = explicitNeedsList
        ? (todayRows.length ? todayRows : allAccountRows.filter(row => String(row.actualDate || "") >= today).slice(0, 8))
        : todayRows.length ? todayRows : allAccountRows.filter(row => String(row.actualDate || "") >= today).slice(0, 1);
    }

    if (!rows.length) {
      await reply(context, `*${account || "Meeting"}*: no matching current/upcoming meeting was found in the authorized QFR snapshot.`);
      return;
    }

    if (rows.length > 1) {
      const assessments = rows.slice(0, 8).map(row => meetingOpsLine(row, snapshot));
      await reply(context, [
        `*${account} — meeting confirmation/status*`,
        ...assessments
      ].join("\n"));
      return;
    }

    const row = rows[0];
    const id = row.responseId || row.id || "NA";
    const confirmation = structuredConfirmation(row);
    const confirmationFact = confirmation.length
      ? confirmation.map(item => `${item.timestamp || "time NA"} ${item.actor || "actor NA"}: ${item.outcome || item.method || "attempt"}`).join("; ")
      : "No structured confirmation trail found in the current authorized QFR source.";
    const operationalStatus = String(row.meeting?.operational_status || row.currentStatus || row.status || row.event || "No explicit operational status recorded").trim();
    const outcome = canonicalOutcomeLabel(canonicalOutcomeOf(row));
    const rawVerdict = String(row.meeting?.raw_verdict ?? row.verdict ?? "").trim() || "NA";
    const ownerResolution = resolveOperationalActionOwner(row, "meeting_confirmation", snapshot);
    const action = ownerResolution.status === "RESOLVED"
      ? `${ownerLabel(ownerResolution.owner)} should handle the confirmation using the approved operational channel.`
      : "Ownership unavailable — no approved meeting-confirmation owner rule is present in the current authoritative mapping.";

    await reply(context, [
      `*[${id}] ${account || row.account || "Account NA"} <> ${row.company || "Prospect NA"} — ${displayMeetingTime(row)}*`,
      `Confirmation evidence: ${confirmationFact}`,
      `Operational Status: ${operationalStatus}`,
      `Raw Verdict: ${rawVerdict}`,
      `Canonical Outcome: ${outcome}`,
      `Decision: ${confirmation.length ? "Structured confirmation evidence exists in QFR." : "Confirmation cannot be verified from the current authorized source."}`,
      `Action: ${action}`
    ].join("\n"));
  }
};

export function isGenuineMeetingOpsQuestion(text) {
  return hasExplicitMeetingOpsIntent(text) && !hasExplicitQboIntent(text);
}

function meetingOpsLine(row, snapshot) {
  const id = row.responseId || row.id || "NA";
  const confirmation = structuredConfirmation(row);
  const ownerResolution = resolveOperationalActionOwner(row, "meeting_confirmation", snapshot);
  const owner = ownerResolution.status === "RESOLVED" ? ownerLabel(ownerResolution.owner) : "ownership unavailable";
  return `• [${id}] ${row.company || "Prospect NA"} — ${displayMeetingTime(row)} · confirmation=${confirmation.length ? "evidence found" : "not verifiable"} · outcome=${canonicalOutcomeLabel(canonicalOutcomeOf(row))} · action owner=${owner}`;
}

function structuredConfirmation(row) {
  const values = Array.isArray(row.confirmationAttempts) ? row.confirmationAttempts : [];
  return values.filter(Boolean).slice(-6);
}

function displayMeetingTime(row) {
  const raw = String(row.meetingTime || row.time || row.meetingTimeRaw || "").trim();
  const zone = String(row.timeZone || row.timezone || row.sourceTimeZone || "CT").trim();
  return raw ? `${raw}${zone ? ` ${zone}` : ""}` : `${row.actualDate || "date NA"}`;
}

function extractResponseId(text) {
  const match = String(text || "").match(/\b(?:response(?:\s*id)?|meeting)\s*(?:is|=|:|#|-)?\s*(\d{1,12})\b/i);
  return match ? match[1] : "";
}

function findRecord(snapshot, responseId) {
  const wanted = String(responseId || "").trim();
  if (!wanted) return null;
  return (snapshot?.meetings || []).find(record => String(record?.responseId || record?.id || "").trim() === wanted) || null;
}

function extractLikelyAccountText(text) {
  return String(text || "")
    .replace(/\b(?:is|are|which|what|all|the|meeting|meetings|confirmed|confirmation|confirm|status|need|needs|missing|not|for|on|today|tomorrow|response|id|reminder|calendar|invite|accepted)\b/gi, " ")
    .replace(/\d{1,12}/g, " ")
    .replace(/[?!.:,;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function ownerLabel(owner = {}) {
  const name = String(owner?.owner || owner?.name || "NA").trim() || "NA";
  const id = String(owner?.memberId || owner?.slack_id || "NA").trim() || "NA";
  return `${name} (${id})`;
}
