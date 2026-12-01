// ======================================================
// CHUCK 3.9.6.5 - COMPLETE RESPONSE ID AUDIT LOOKUP
// ======================================================
// Microsoft Forms Response ID is the record identity. Human and machine
// representations come from one canonical object; defined blanks render NA.
// ======================================================

import { loadD1RecordsByIds } from "../qbo-d1/operationalReader.js";
import {integerResponseIdsEnabled,responseIdForStorage} from "../qbo-intake/integerRid.js";
import { isMeetingFinderClarificationReply, loadMeetingFinderPending, resolveMeetingFinderPendingReply } from "./meetingFinderDialogue.js";
import { reply } from "../../actions/slack/reply.js";
import { deliverFullRecord } from "../../actions/slack/logicalResponse.js";
import {
  buildCanonicalQfrRecord,
  findQfrRecord,
  findQfrRecordMatches,
  renderCanonicalQfrRecord
} from "./records/canonical.js";
import { PROVENANCE_STATUSES, recordBusinessProvenance } from "../../memory/provenance.js";
import { canonicalOutcomeLabel, canonicalOutcomeOf } from "../../brains/truth/canonicalRecord.js";
import { prepareAnswerEnvelope } from "../../memory/answerEnvelope.js";
import { buildCompactResponseIdSummary, actionDescriptorsForResult } from "../../presentation/responseQuality.js";
import { buildAnswerMessageBlocks } from "../../integrations/slack/responseActions.js";

export default {
  id: "response-id-lookup",
  label: "Response ID lookup",
  priority: 2930,
  agentAccess: "read",
  exposeErrors: true,

  async match(context) {
    const text=String(context?.text||'');
    if (!(extractResponseId(text) || extractAttendanceResponseId(text))) return false;
    // A Response ID from a currently pending, verified meeting choice must
    // complete that selection. Unrelated standalone ID lookups keep this route.
    if (isMeetingFinderClarificationReply(text)) {
      const pending=await loadMeetingFinderPending(context);
      if (pending && resolveMeetingFinderPendingReply(text,pending).status==='selected') return false;
    }
    return true;
  },

  async run(context) {
    const attendanceResponseId = extractAttendanceResponseId(context.text);
    const requestedId = attendanceResponseId || extractResponseId(context.text);
    const responseId = integerResponseIdsEnabled(context.env)?(responseIdForStorage(context.env,requestedId)||requestedId):requestedId;
    const snapshot = await loadD1RecordsByIds(context.env, [responseId]);
    const matches = findQfrRecordMatches(snapshot, responseId);
    const record = findQfrRecord(snapshot, responseId);

    if (!record) {
      const duplicate = matches.length > 1;
      const message = duplicate
        ? `Response ID ${responseId} appears more than once in the D1 operational truth. I won't choose one record until that identity conflict is resolved.`
        : `I couldn't find Response ID ${responseId} in the D1 operational truth.`;
      await reply(context, message);
      const provenance = missingRecordProvenance(context, responseId, message, duplicate ? "duplicate_identity" : "not_found");
      await recordBusinessProvenance(context, provenance);
      return;
    }

    if (attendanceResponseId) {
      if (record.kind !== "Meeting" && record.qboType !== "Meeting") {
        await reply(context, `Response ID ${responseId} is ${record.qboType || record.kind || "not a meeting"}. Show/No Show attendance is not applicable.`);
        return;
      }
      const outcomeCode = canonicalOutcomeOf(record);
      const rawVerdict = String(record?.meeting?.raw_verdict ?? record?.verdict ?? "").trim() || "NA";
      const operationalStatus = String(record?.meeting?.operational_status || record?.currentStatus || record?.status || "").trim() || "NA";
      await reply(context, [
        `*Attendance — Response ID ${responseId}*`,
        `Raw Verdict: ${rawVerdict}`,
        `Canonical Outcome: *${canonicalOutcomeLabel(outcomeCode)}*`,
        `Operational Status: ${operationalStatus}`,
        `Was Rescheduled: ${(record?.meeting?.was_rescheduled ?? record?.wasRescheduled) ? "Yes" : "No"}`,
        `Outcome basis: Verdict is authoritative for final meeting outcome.`
      ].join("\n"));
      return;
    }

    const payload = buildCanonicalQfrRecord(record, snapshot);
    if (isExplicitFullRecordRequest(context.text)) {
      const delivery = await deliverFullRecord(context, {
        humanText: renderCanonicalQfrRecord(payload, { includeMachinePayload: false }),
        machinePayload: payload
      });
      const provenance = fullRecordProvenance(context, payload);
      if (delivery?.status === "PAYLOAD_DELIVERY_FAILED") {
        provenance.result.metadata = {
          ...(provenance.result.metadata || {}),
          provenance_status: PROVENANCE_STATUSES.PAYLOAD_DELIVERY_FAILED,
          payload_delivery_failed: true,
          failure_reason: "Human Full Record was delivered, but the machine payload could not be attached to its Slack thread."
        };
      }
      await recordBusinessProvenance(context, provenance);
      return;
    }

    const response = buildCompactResponseIdSummary(payload);
    const provenance = responseIdSummaryProvenance(context, payload, response);
    context.__pendingAnswerEnvelope = prepareAnswerEnvelope(context, {
      plan: provenance.plan,
      result: provenance.result,
      response,
      validation: { ok: true, status: "PASS", warnings: [] }
    });
    const descriptors = actionDescriptorsForResult(provenance.result, provenance.plan);
    const blocks = context.__pendingAnswerEnvelope
      ? await buildAnswerMessageBlocks(context, context.__pendingAnswerEnvelope, response, descriptors).catch(() => [])
      : [];
    await reply(context, response, blocks.length ? { blocks } : {});
    await recordBusinessProvenance(context, provenance);
  }
};

export function isExplicitFullRecordRequest(text) {
  return /^\s*full\s+record\s+(?:for\s+)?<?[a-z0-9_-]{1,80}>?\s*$/i.test(String(text || ""));
}

function responseIdSummaryProvenance(context, payload, response) {
  const requestId = context?.requestId || "";
  const responseId = String(payload?.identity?.response_id || "");
  const account = payload?.account?.client_account && payload.account.client_account !== "NA" ? [payload.account.client_account] : [];
  const plan = {
    intent: "response_id_summary",
    question: context?.text || `Response ID ${responseId}`,
    requestContract: {
      request_id: requestId,
      raw_text: context?.text || `Response ID ${responseId}`,
      intent: { canonical_intent: "response_id_summary", confidence: 1 },
      entities: { accounts: account, people: [], response_ids: [responseId], companies: [] },
      period: { start: "", end: "", timezone: "", basis: "Response ID", confidence: 1 },
      filters: [{ type: "response_id", field: "response_id", operator: "eq", value: responseId, provenance: "explicit", source: "explicit_user_text", required: true }],
      source_authority: "CHUCK_DATA_DB D1 operational truth",
      unresolved_constraints: [],
      assumptions: []
    },
    requiredFilters: [{ field: "response_id", operator: "eq", value: responseId, source: "explicit_user_text", required: true }]
  };
  const result = {
    kind: "compact-response-id",
    title: `Response ID ${responseId}`,
    summary: response,
    recordIds: [responseId],
    rows: [],
    warnings: [],
    metadata: {
      responseId,
      basePopulationCount: 1,
      eligibleRecordCount: 1,
      returnedRecordCount: 1,
      displayedRecordCount: 1,
      retainedEvidenceCount: 1,
      validation: { ok: true, status: "PASS", warnings: [] }
    }
  };
  return { plan, result, response };
}

function fullRecordProvenance(context, payload) {
  const requestId = context?.requestId || "";
  const responseId = payload?.identity?.response_id || "";
  const plan = {
    intent: "full_record",
    question: context?.text || `full record ${responseId}`,
    requestContract: {
      request_id: requestId,
      raw_text: context?.text || `full record ${responseId}`,
      intent: { canonical_intent: "full_record", confidence: 1 },
      entities: { accounts: payload?.account?.client_account && payload.account.client_account !== "NA" ? [payload.account.client_account] : [], people: [], response_ids: [responseId], companies: [] },
      period: { start: "", end: "", timezone: "", basis: "Response ID", confidence: 1 },
      filters: [{ type: "response_id", value: responseId, provenance: "explicit" }],
      source_authority: "CHUCK_DATA_DB D1 operational truth",
      unresolved_constraints: [],
      assumptions: []
    }
  };
  const result = {
    kind: "full-record",
    recordIds: [responseId],
    warnings: [],
    canonicalResult: {
      request_id: requestId,
      interpretation: { intent: "full_record", entities: plan.requestContract.entities, period: {}, date_basis: "Response ID", filters: plan.requestContract.filters, source: "CHUCK_DATA_DB D1 operational truth" },
      lineage: { source: payload?.identity?.source || "CHUCK_DATA_DB D1 operational truth", record_ids: [responseId] }
    }
  };
  return { plan, result, response: `Full record ${responseId}` };
}


function missingRecordProvenance(context, responseId, response, reason = "not_found") {
  const requestId = context?.requestId || "";
  const plan = {
    intent: "full_record",
    question: context?.text || `full record ${responseId}`,
    requestContract: {
      request_id: requestId,
      raw_text: context?.text || `full record ${responseId}`,
      intent: { canonical_intent: "full_record", confidence: 1 },
      entities: { accounts: [], people: [], response_ids: [responseId], companies: [] },
      period: { start: "", end: "", timezone: "", basis: "Response ID", confidence: 1 },
      filters: [{ type: "response_id", field: "response_id", operator: "eq", value: responseId, provenance: "explicit", source: "explicit_user_text", required: true }],
      source_authority: "CHUCK_DATA_DB D1 operational truth",
      unresolved_constraints: [{ type: "response_id", value: responseId, reason }],
      assumptions: []
    },
    requiredFilters: [{ field: "response_id", operator: "eq", value: responseId, source: "explicit_user_text", required: true }]
  };
  const result = {
    kind: "clarification",
    rows: [],
    recordIds: [],
    warnings: [],
    metadata: {
      provenance_status: PROVENANCE_STATUSES.ENTITY_UNRESOLVED,
      failure_reason: reason === "duplicate_identity"
        ? `Response ID ${responseId} is duplicated in the D1 operational truth.`
        : `Response ID ${responseId} was not found in the D1 operational truth.`,
      validation_status: "NOT_EXECUTED",
      result_withheld: true
    }
  };
  return { plan, result, response };
}

export function extractResponseId(text) {
  const value = String(text || "").trim();

  let match = value.match(/^response(?:\s*id)?\s*([a-z0-9_-]{1,80})$/i);
  if (match) return String(match[1]);

  match = value.match(/^full\s+record\s+(?:for\s+)?<?([a-z0-9_-]{1,80})>?$/i);
  if (match) return String(match[1]);

  match = value.match(
    /\bresponse\s*id\s*(?:is|=|:|#|-)?\s*([a-z0-9_-]{1,80})\b/i
  );
  return match ? String(match[1]) : "";
}

export function extractAttendanceResponseId(text) {
  const value = String(text || "").trim();
  const match = value.match(/^show\s*\/\s*no\s*show\s+for\s+<?([a-z0-9_-]{1,80})>?$/i);
  return match ? String(match[1]) : "";
}
