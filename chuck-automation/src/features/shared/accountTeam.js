// ======================================================
// CHUCK 3.9.7 - HUMAN ACCOUNT TEAM LOOKUP
// ======================================================
// Human-facing deterministic ownership view. Trusted agents keep their richer
// machine contract in agentContract.js. No ownership is invented here.
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { getTruthSnapshot } from "../../brains/truth/reader.js";
import { resolveAccountReference } from "../../identity/accountRegistry.js";
import { resolveAccountTeam } from "../../identity/ownership.js";
import { serializeStructuredValue } from "../../core/serialization.js";
import { PROVENANCE_STATUSES, recordBusinessProvenance } from "../../memory/provenance.js";
import { AUDIENCE_MODES } from "../../presentation/audience.js";
import { resolveAccountTeamFromD1 } from "../mapping-admin/store.js";

export default {
  id: "account-team",
  label: "Canonical account team",
  priority: 2490,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    if (context?.isTrustedBot) return false;
    return /^account\s+team\s+for\s+.+$/i.test(String(context?.text || "").trim());
  },

  async run(context) {
    const raw = String(context.text || "").trim().replace(/^account\s+team\s+for\s+/i, "").replace(/\s+(?:detail|details|audit)$/i, "").trim();

    if (context?.env?.CHUCK_DATA_DB) {
      try {
        const d1Team = await resolveAccountTeamFromD1(context.env, raw);
        if (d1Team) {
          const response = renderD1AccountTeamHuman(d1Team);
          await reply(context, response);
          return;
        }
      } catch (error) {
        console.warn("Chuck mapping D1 account-team read failed; using QFR Truth fallback:", error);
      }
    }

    const snapshot = await getTruthSnapshot(context.env);
    const resolution = resolveAccountReference(raw, snapshot);
    if (!resolution.matched) {
      const message = resolution.status === "ambiguous"
        ? `I found more than one matching account: ${(resolution.candidates || []).join(", ")}. Which one?`
        : `I couldn't resolve *${raw}* to a canonical QFR account, so I did not broaden the lookup.`;
      await reply(context, message);
      await recordBusinessProvenance(context, accountTeamProvenance(context, raw, null, {
        status: PROVENANCE_STATUSES.ENTITY_UNRESOLVED,
        failureReason: resolution.status === "ambiguous" ? "Account reference is ambiguous." : "Account reference was not found.",
        response: message,
        candidates: resolution.candidates || []
      }));
      return;
    }

    if (context?.env?.CHUCK_DATA_DB) {
      try {
        const d1Team = await resolveAccountTeamFromD1(context.env, resolution.account);
        if (d1Team) {
          const response = renderD1AccountTeamHuman(d1Team);
          await reply(context, response);
          return;
        }
      } catch (error) {
        console.warn("Chuck mapping D1 canonical account-team read failed; using QFR ownership fallback:", error);
      }
    }

    const team = resolveAccountTeam(snapshot, resolution.account);
    const response = renderAccountTeamHuman(resolution.account, team, context.presentationMode);
    await reply(context, response);
    await recordBusinessProvenance(context, accountTeamProvenance(context, resolution.account, team, { response }));
  }
};

export function renderD1AccountTeamHuman(team = {}) {
  const lines = [
    `*Account team — ${String(team.account || "").trim()}*`,
    `COE: ${memberDisplay(team.coe_name, team.coe_member_id)}`,
    `SDR: ${memberDisplay(team.sdr_name, team.sdr_member_id)}`,
    `ATL: ${memberDisplay(team.atl_name, team.atl_member_id)}`,
    `TL: ${memberDisplay(team.tl_name, team.tl_member_id)}`,
    `APM: ${memberDisplay(team.apm_name, team.apm_member_id)}`,
    `PM: ${memberDisplay(team.pm_name, team.pm_member_id)}`,
    `Status: ${Number(team.active) === 1 ? "Active" : "Inactive"}`
  ];
  return lines.join("\n");
}

function memberDisplay(name, value) {
  const display = String(name || "").trim();
  if (display) return display;
  const id = String(value || "").trim();
  if (!id || ["0", "null", "undefined", "na", "n/a"].includes(id.toLowerCase())) return "Not assigned";
  // Ordinary human answers should not expose an internal Slack member ID.
  return "Assigned";
}

export function renderAccountTeamHuman(account, team = {}, presentationMode = AUDIENCE_MODES.HUMAN_DEFAULT) {
  const detailed = presentationMode === AUDIENCE_MODES.HUMAN_DETAILED || presentationMode === AUDIENCE_MODES.HUMAN_EXPLANATION || presentationMode === AUDIENCE_MODES.AGENT_MACHINE;
  const lines = detailed
    ? [
        `*Account team — ${account}*`,
        `COE: ${roleText(team.coe)}`,
        `APM: ${roleText(team.apm)}`,
        `Evidence: ${team.records_considered || 0} eligible canonical QFR record(s).`,
        `Response IDs checked: ${team.response_ids?.length ? team.response_ids.join(", ") : "NA"}`
      ]
    : [
        team.coe?.status === "RESOLVED" && team.coe?.owner
          ? `${account}'s COE is ${ownerName(team.coe.owner)}.`
          : team.coe?.status === "CONFLICT"
            ? `${account} has a COE ownership conflict.`
            : `${account}'s COE is not mapped.`,
        team.apm?.status === "RESOLVED" && team.apm?.owner
          ? `APM: ${ownerName(team.apm.owner)}.`
          : team.apm?.status === "CONFLICT"
            ? "APM: ownership conflict."
            : "APM: not mapped."
      ];
  if (team.conflicts?.length && detailed) lines.push(`Ownership conflict: ${serializeStructuredValue(team.conflicts)}`);
  return lines.join("\n");
}

function accountTeamProvenance(context, account, team, { status = PROVENANCE_STATUSES.SUCCESS, failureReason = "", response = "", candidates = [] } = {}) {
  const plan = {
    intent: "account_team",
    question: context?.text || `account team for ${account}`,
    requestContract: {
      request_id: context?.requestId || "",
      raw_text: context?.text || `account team for ${account}`,
      intent: { canonical_intent: "account_team", confidence: 1 },
      entities: { accounts: team ? [account] : [], people: [], response_ids: team?.response_ids || [], companies: [] },
      period: { start: "", end: "", timezone: "", basis: "Canonical ownership", confidence: 1 },
      filters: team ? [{ field: "account", operator: "eq", value: account, source: "explicit_user_text", provenance: "explicit", required: true }] : [],
      source_authority: "CHUCK_DATA_DB D1 mapping authority + Canonical Identity & Organization Graph (QFR fallback only if D1 read is unavailable)",
      unresolved_constraints: team ? [] : [{ type: "account", value: account, reason: failureReason || "unresolved", candidates }],
      assumptions: []
    },
    requiredFilters: team ? [{ field: "account", operator: "eq", value: account, source: "explicit_user_text", required: true }] : []
  };
  const result = {
    kind: team ? "account-team" : "clarification",
    rows: [],
    recordIds: team?.response_ids || [],
    warnings: [],
    metadata: {
      provenance_status: status,
      failure_reason: failureReason,
      validation_status: team ? "PASS" : "NOT_EXECUTED",
      owner_resolution_source: team ? { coe: team?.coe?.source || "", apm: team?.apm?.source || "" } : null
    }
  };
  return { plan, result, response };
}

function roleText(role = {}) {
  if (role.status === "RESOLVED" && role.owner) return `${ownerLabel(role.owner)} · ${role.source}`;
  if (role.status === "CONFLICT") return `OWNERSHIP CONFLICT · ${(role.candidates || []).map(ownerLabel).join(" vs ")} · ${role.source}`;
  return `Unavailable · ${role.source || "no_authoritative_evidence"}`;
}

function ownerLabel(value = {}) {
  const name = String(value?.owner || value?.name || "NA").trim() || "NA";
  const id = String(value?.memberId || value?.slack_id || "NA").trim() || "NA";
  return `${name} (${id})`;
}

function ownerName(value = {}) { return String(value?.owner || value?.name || "NA").trim() || "NA"; }
