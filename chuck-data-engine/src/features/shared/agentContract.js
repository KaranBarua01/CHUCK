// ======================================================
// CHUCK 3.3.0-alpha.2.5.2.3.10 - CLAUDE/VIKTOR AGENT CONTRACT
// ======================================================
// Trusted-agent lane is READ-ONLY against business systems.
// It reads deterministic CHUCK_DATA_DB operational records and returns complete results.
// No workbook, Bridge, Drive, admin, or Cleaner mutation is available here.
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { deliverFullRecord, deliverLogicalResponse } from "../../actions/slack/logicalResponse.js";
import { parsePeriod } from "../../brains/analysis/query.js";
import { withinPeriod } from "../../brains/analysis/helpers.js";
import { formatMinutes, minutesInZone, todayKeyInZone } from "../../core/dateTime.js";
import { getQfrConfig } from "../../config.js";
import { resolveAccountReference } from "../../identity/accountRegistry.js";
import {
  buildDailyQboMachinePayload,
  buildDailyQboPost
} from "./qbo-post/engine.js";
import {
  recordTrustedAgentCommand
} from "../../learning/registry.js";
import {
  buildCanonicalQfrRecord,
  findQfrRecord,
  renderCanonicalQfrRecord
} from "./records/canonical.js";
import {
  canonicalOutcomeLabel,
  canonicalOutcomeOf
} from "../../brains/truth/canonicalRecord.js";
import {
  resolveAccountTeam,
  toAccountTeamPayloadDTO
} from "../../identity/ownership.js";
import { safeJsonStringify } from "../../core/serialization.js";
import {
  loadD1DirectorySnapshot,
  loadD1AnalysisSnapshot,
  loadD1RecordsByIds
} from "../qbo-d1/operationalReader.js";

export default {
  id: "trusted-agent-contract",
  label: "Claude/Viktor agent contract",
  priority: 2500,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    if (!context.isTrustedBot) return false;
    return Boolean(parseAgentCommand(context.text));
  },

  async run(context) {
    const command = parseAgentCommand(context.text);
    if (!command) return;

    const agent = context.trustedAgentName || "Trusted Agent";

    try {
      const snapshot = await loadAgentOperationalSnapshot(context, command);

      if (command.kind === "full-record") {
        await runFullRecord(context, snapshot, command.responseId);
      } else if (command.kind === "qbo-detail") {
        await runQboDetail(context, snapshot, command.periodText);
      } else if (command.kind === "daily-qbo-post") {
        await runDailyQboPost(context, snapshot, command.dateText);
      } else if (command.kind === "account-team") {
        await runAccountTeam(context, snapshot, command.account);
      } else if (command.kind === "attendance") {
        await runAttendance(context, snapshot, command.responseId);
      } else if (command.kind === "show-rate") {
        await runShowRate(context, snapshot, command.dimension, command.periodText);
      } else if (command.kind === "agent-help") {
        await reply(context, agentHelpText());
      }

      await recordTrustedAgentCommand(context.env, {
        sourceAgent: agent,
        command: command.kind,
        outcome: "success"
      });
    } catch (error) {
      await recordTrustedAgentCommand(context.env, {
        sourceAgent: agent,
        command: command.kind,
        outcome: "error"
      });
      throw error;
    }
  }
};


async function loadAgentOperationalSnapshot(context, command) {
  if (["full-record", "attendance"].includes(command?.kind)) {
    return loadD1RecordsByIds(context.env, [command.responseId]);
  }
  if (["account-team", "agent-help"].includes(command?.kind)) {
    return loadD1DirectorySnapshot(context.env);
  }

  const config = getQfrConfig(context.env);
  if (command?.kind === "qbo-detail") {
    const period = parsePeriod(command.periodText, config.timezone, Date.now(), "this-month");
    if (period.invalid) return loadD1DirectorySnapshot(context.env);
    return loadD1AnalysisSnapshot(context.env, { intent: "qbo_summary", period, dateBasis: "achievement" });
  }
  if (command?.kind === "daily-qbo-post") {
    const period = parsePeriod(command.dateText, config.timezone, Date.now(), "today");
    if (period.invalid) return loadD1DirectorySnapshot(context.env);
    return loadD1AnalysisSnapshot(context.env, { intent: "qbo_summary", period, dateBasis: "achievement" });
  }
  if (command?.kind === "show-rate") {
    const period = parsePeriod(command.periodText, config.timezone, Date.now(), "this-month");
    if (period.invalid) return loadD1DirectorySnapshot(context.env);
    return loadD1AnalysisSnapshot(context.env, { intent: "meeting_search", period, dateBasis: "execution" });
  }
  return loadD1DirectorySnapshot(context.env);
}

export function parseAgentCommand(text) {
  const value = String(text || "").trim();
  if (!value) return null;

  let match = value.match(/^full\s+record\s*(?:for\s+)?<?([a-z0-9_-]{1,80})>?\s*$/i);
  if (match) return { kind: "full-record", responseId: match[1] };

  match = value.match(/^qbos?\s+(.+?)\s+detail(?:s)?\s*$/i);
  if (match) return { kind: "qbo-detail", periodText: match[1] };

  match = value.match(/^daily\s+qbo\s+post(?:\s+for)?\s+(.+)$/i);
  if (match) return { kind: "daily-qbo-post", dateText: match[1] };

  match = value.match(/^account\s+team\s+for\s+(.+)$/i);
  if (match) return { kind: "account-team", account: match[1].trim() };

  match = value.match(/^show\s*\/\s*no\s*show\s+for\s+<?([a-z0-9_-]{1,80})>?\s*$/i);
  if (match) return { kind: "attendance", responseId: match[1] };

  match = value.match(/^show\s+rate\s+by\s+(sdr|account|atl|slot)\s*(.*)$/i);
  if (match) {
    return {
      kind: "show-rate",
      dimension: match[1].toLowerCase(),
      periodText: match[2].trim() || "this month"
    };
  }

  if (/^(?:agent\s+help|contract\s+help|viktor\s+help|claude\s+help)$/i.test(value)) {
    return { kind: "agent-help" };
  }

  return null;
}

async function runFullRecord(context, snapshot, responseId) {
  const record = findQfrRecord(snapshot, responseId);
  if (!record) {
    await reply(context, `No record for Response ID ${responseId}.`);
    return;
  }

  const payload = buildCanonicalQfrRecord(record, snapshot);
  await deliverFullRecord(context, {
    humanText: renderCanonicalQfrRecord(payload, { includeMachinePayload: false }),
    machinePayload: payload
  });
}

async function runQboDetail(context, snapshot, periodText) {
  const config = getQfrConfig(context.env);
  const period = parsePeriod(periodText, config.timezone, Date.now(), "this-month");
  if (period.invalid) {
    await reply(context, `${period.error} I did not run a broader QBO query.`);
    return;
  }
  const rows = (snapshot.qbos || []).filter(record => withinPeriod(record.qboAchievementDate, period));

  const humanText = [
    `*QBO detail — ${period.label}*`,
    `Date basis: *Booked Date / QBO achievement*`,
    `Period: ${period.startDate} to ${period.endDate}`,
    `Records: *${rows.length}*`,
    rows.length ? "Complete machine payload follows; no top-N truncation." : "No qualifying QBO records in this period."
  ].join("\n");
  const payloads = rows.map(record => buildCanonicalQfrRecord(record, snapshot));
  await deliverLogicalResponse(context, {
    humanText,
    ...(rows.length ? { machinePayload: { schema_version: "chuck-qbo-detail-v2", period: { start: period.startDate, end: period.endDate, label: period.label }, records: payloads } } : {})
  });
}

async function runDailyQboPost(context, snapshot, dateText) {
  const config = getQfrConfig(context.env);
  const period = parsePeriod(dateText, config.timezone, Date.now(), "today");
  if (period.invalid) {
    await reply(context, `${period.error} I did not widen the report period.`);
    return;
  }
  if (period.startDate !== period.endDate) {
    await reply(context, "`daily qbo post <date>` needs one report date, not a multi-day period.");
    return;
  }

  // Same exact report-date contract as Preview/Post.
  const built = buildDailyQboPost(snapshot, period.startDate);
  const payload = buildDailyQboMachinePayload(built);
  await deliverLogicalResponse(context, {
    humanText: built.text,
    machinePayload: payload
  });
}

async function runAccountTeam(context, snapshot, requestedAccount) {
  const account = resolveAccount(snapshot, requestedAccount);
  if (!account) {
    await reply(context, `No account mapping for ${requestedAccount}.`);
    return;
  }

  const team = resolveAccountTeam(snapshot, account);
  const accountMeetings = (snapshot.meetings || []).filter(record => String(record.account || "").trim().toLowerCase() === String(account).trim().toLowerCase());
  const atls = distinctPeople(accountMeetings.map(record => ({
    name: record.ownership?.atl?.name || record.atl,
    slack_id: record.ownership?.atl?.slack_id || record.atlSlackId
  })));

  const teamDto = toAccountTeamPayloadDTO(team, snapshot, { atl: atls });
  const payload = {
    ...teamDto,
    atl: teamDto.atl.length ? teamDto.atl : [{ name: "NA", slack_id: "NA", role: "ATL", source: "no_canonical_record_evidence" }],
    atl_basis: "ATL(s) are reported from canonical QFR records for this account; no direct Account→ATL owner is invented."
  };

  const human = [
    team.coe?.status === "RESOLVED" && team.coe?.owner
      ? `${account}'s COE is ${na(team.coe.owner?.owner || team.coe.owner?.name)}.`
      : `${account}'s COE is ${team.coe?.status === "CONFLICT" ? "conflicted" : "not mapped"}.`,
    team.apm?.status === "RESOLVED" && team.apm?.owner
      ? `APM: ${na(team.apm.owner?.owner || team.apm.owner?.name)}.`
      : `APM: ${team.apm?.status === "CONFLICT" ? "ownership conflict" : "not mapped"}.`,
    "Full structured ownership evidence is attached in this thread."
  ].join("\n");

  await deliverLogicalResponse(context, { humanText: human, machinePayload: payload });
}

async function runAttendance(context, snapshot, responseId) {
  const record = findQfrRecord(snapshot, responseId);
  if (!record) {
    await reply(context, `No record for Response ID ${responseId}.`);
    return;
  }

  if (record.kind !== "Meeting") {
    await reply(context, `Response ID ${responseId} is ${record.qboType || record.kind}, not a meeting. Show/No Show attendance is not applicable.`);
    return;
  }

  const code = canonicalOutcomeOf(record);
  const payload = {
    schema_version: "chuck-attendance-v2",
    response_id: String(record.responseId),
    raw_verdict: na(record.meeting?.raw_verdict ?? record.verdict),
    canonical_outcome: code,
    attendance: canonicalOutcomeLabel(code),
    operational_status: na(record.meeting?.operational_status || record.currentStatus || record.status),
    was_rescheduled: Boolean(record.meeting?.was_rescheduled ?? record.wasRescheduled),
    outcome_reason: na(record.meeting?.outcome_reason || record.outcomeReason),
    resolution_rule: na(record.meeting?.resolution_rule || record.outcomeReason)
  };

  await deliverLogicalResponse(context, {
    humanText: [
      `*Attendance — Response ID ${responseId}*`,
      `Raw Verdict: ${payload.raw_verdict}`,
      `Canonical Outcome: *${payload.attendance}*`,
      `Operational Status: ${payload.operational_status}`,
      `Was Rescheduled: ${payload.was_rescheduled ? "Yes" : "No"}`,
      `Outcome basis: Verdict is authoritative for final meeting outcome.`
    ].join("\n"),
    machinePayload: payload
  });
}

async function runShowRate(context, snapshot, dimension, periodText) {
  const config = getQfrConfig(context.env);
  const now = Date.now();
  const period = parsePeriod(periodText, config.timezone, now, "this-month");
  if (period.invalid) {
    await reply(context, `${period.error} I did not run a broader attendance query.`);
    return;
  }

  const thresholdRaw = String(context.env.CHUCK_ATTENDANCE_COVERAGE_THRESHOLD ?? "").trim();
  const threshold = thresholdRaw === ""
    ? null
    : Math.max(0, Math.min(1, Number(thresholdRaw)));
  const inPeriod = (snapshot.meetings || []).filter(record => withinPeriod(record.actualDate, period));
  const eligible = inPeriod.filter(record => isOutcomeEligible(record, now, config.timezone));
  const groups = new Map();

  for (const record of eligible) {
    const key = showRateGroupKey(record, dimension, config.timezone);
    if (!groups.has(key)) groups.set(key, { group: key, eligible: 0, shows: 0, no_shows: 0, recorded: 0 });
    const item = groups.get(key);
    item.eligible += 1;
    const outcome = canonicalOutcomeOf(record);
    if (outcome === "SHOW") { item.shows += 1; item.recorded += 1; }
    if (outcome === "NO_SHOW") { item.no_shows += 1; item.recorded += 1; }
  }

  const rows = [...groups.values()]
    .map(item => {
      const coverage = item.eligible ? item.recorded / item.eligible : 0;
      const recordedRate = item.recorded ? item.shows / item.recorded * 100 : null;
      return {
        ...item,
        coverage: Number((coverage * 100).toFixed(1)),
        recorded_show_rate: recordedRate === null ? null : Number(recordedRate.toFixed(1)),
        show_rate: threshold === null
          ? null
          : coverage >= threshold && recordedRate !== null ? Number(recordedRate.toFixed(1)) : null,
        claim_status: threshold === null
          ? "recorded_rate_with_coverage_no_claim_threshold"
          : coverage >= threshold ? "coverage_sufficient" : "insufficient_outcome_coverage"
      };
    })
    .sort((a, b) => (b.show_rate ?? -1) - (a.show_rate ?? -1) || b.recorded - a.recorded || a.group.localeCompare(b.group));

  const totalEligible = rows.reduce((sum, row) => sum + row.eligible, 0);
  const totalRecorded = rows.reduce((sum, row) => sum + row.recorded, 0);
  const overallCoverage = totalEligible ? Number((totalRecorded / totalEligible * 100).toFixed(1)) : 0;

  const lines = [
    `*Recorded attendance by ${dimension.toUpperCase()} — ${period.label}*`,
    `Date basis: *Actual Date / meeting run date*`,
    `Eligible past meetings: *${totalEligible}*`,
    `Recorded Show/No Show outcomes: *${totalRecorded}*`,
    `Outcome coverage: *${overallCoverage}%*`,
    ...(threshold === null ? [] : [`Configured claim threshold: *${Math.round(threshold * 100)}% coverage*`]),
    `Period: ${period.startDate} to ${period.endDate}`,
    ""
  ];

  if (!rows.length) {
    lines.push("No past meetings requiring an attendance outcome were found for this period.");
  } else {
    for (const row of rows.slice(0, 5)) {
      const rateText = threshold === null
        ? `recorded Show Rate ${row.recorded_show_rate ?? "NA"}%`
        : row.show_rate === null
          ? `recorded ${row.recorded_show_rate ?? "NA"}% · show-rate claim suppressed`
          : `${row.show_rate}%`;
      lines.push(`• ${row.group} — ${rateText} (${row.recorded} recorded; coverage=${row.coverage}%)`);
    }
    if (rows.length > 5) lines.push(`${rows.length - 5} more groups are available in the machine payload.`);
  }

  if (threshold === null) {
    lines.push("", "Recorded Show Rate reflects only rows with recorded Show/No Show outcomes. Coverage is shown separately; Chuck is not treating the recorded ratio as complete organization-wide attendance truth.");
  } else if (overallCoverage < threshold * 100) {
    lines.push("", "Outcome coverage is below the configured threshold, so Chuck is not presenting the recorded ratio as an organization-wide attendance truth.");
  }

  const payload = {
    schema_version: "chuck-show-rate-v2",
    dimension,
    date_basis: "Actual Date / meeting run date",
    eligibility_rule: "Meetings whose Actual Date/time has occurred; final attendance denominator is then limited to canonical SHOW + NO_SHOW.",
    outcome_rule: "Verdict-authoritative canonical SHOW + NO_SHOW only. RESCHEDULED and UNRESOLVED are excluded from the denominator.",
    coverage_threshold: threshold,
    period: { start: period.startDate, end: period.endDate, label: period.label },
    eligible_outcome_population: totalEligible,
    recorded_outcomes: totalRecorded,
    coverage: overallCoverage,
    rows
  };

  await deliverLogicalResponse(context, { humanText: lines.join("\n"), machinePayload: payload });
}

function isOutcomeEligible(record, now, timeZone) {
  const actualDate = String(record?.actualDate || "").trim();
  if (!actualDate) return false;

  const today = todayKeyInZone(timeZone, now);
  if (actualDate < today) return true;
  if (actualDate > today) return false;
  return Number.isFinite(record?.startEpoch) ? Number(record.startEpoch) <= now : false;
}

function resolveAccount(snapshot, requested) {
  const resolution = resolveAccountReference(requested, snapshot);
  return resolution.matched ? resolution.account : "";
}

function accountTeamRoleText(role = {}) {
  if (role.status === "RESOLVED" && role.owner) return `${ownerLabel(role.owner)} · ${role.source}`;
  if (role.status === "CONFLICT") return `OWNERSHIP CONFLICT · ${role.candidates.map(ownerLabel).join(" vs ")} · ${role.source}`;
  return `Unavailable · ${role.source || "no_authoritative_evidence"}`;
}

function ownerLabel(value = {}) {
  const name = na(value?.owner || value?.name);
  const id = na(value?.memberId || value?.slack_id);
  return `${name} (${id})`;
}

function distinctPeople(items) {
  const map = new Map();
  for (const item of items || []) {
    const name = String(item?.name || "").trim();
    const id = String(item?.slack_id || "").trim();
    if (!name && !id) continue;
    const key = `${name.toLowerCase()}|${id}`;
    if (!map.has(key)) map.set(key, { name: na(name), slack_id: na(id) });
  }
  return [...map.values()];
}

function showRateGroupKey(record, dimension, timeZone) {
  if (dimension === "sdr") return na(record.sdrName);
  if (dimension === "account") return na(record.account);
  if (dimension === "atl") return na(record.atl);
  if (dimension === "slot") {
    if (Number.isFinite(record.startEpoch)) {
      return `${formatMinutes(minutesInZone(record.startEpoch, timeZone))} CT`;
    }
    return Number.isFinite(record.meetingMinutes)
      ? `${formatMinutes(record.meetingMinutes)} ${na(record.sourceTimeZone)}`
      : "NA";
  }
  return "NA";
}

async function replyChunked(context, text) {
  return deliverLogicalResponse(context, { humanText: String(text || "") });
}

function fencedJson(value) {
  const json = safeJsonStringify(value, { space: 2 }).replace(/```/g, "` ` `");
  return `\`\`\`json\n${json}\n\`\`\``;
}

function na(value) {
  if (value === null || value === undefined) return "NA";
  const text = String(value).trim();
  return text || "NA";
}

function agentHelpText() {
  return [
    "*Chuck ↔ Claude/Viktor read-only contract*",
    "• `full record <response_id>`",
    "• `QBOs <period> detail`",
    "• `daily qbo post <date>`",
    "• `account team for <account>`",
    "• `show/no show for <response_id>`",
    "• `show rate by SDR|account|ATL|slot <period>`",
    "",
    "Learning:",
    "• `learn: old phrase -> canonical phrase`",
    "• `suggest rule: ...`",
    "• `learning status`",
    "",
    "Agent lane is read-only for QFR/Bridge/Drive workbooks. Safe learning is stored only in Chuck's Durable Object registry."
  ].join("\n");
}
