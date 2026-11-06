import { runAuditedAI } from '../ai/usageAudit.js';
// ======================================================
// CHUCK 3.9.8 - AUDIENCE-AWARE INTELLIGENCE PRESENTATION
// ======================================================
// One deterministic result is rendered at different detail levels. Renderers
// never refetch data and never recalculate authoritative business numbers.
// ======================================================

import { getQfrConfig } from "../config.js";
import { claimIntelligenceToolCall } from "./budget.js";
import { validateInterpretationClaims } from "../core/interpretationSafety.js";
import { AUDIENCE_MODES } from "../presentation/audience.js";
import { safeJsonStringify } from "../core/serialization.js";

export async function composeIntelligenceResponse(context, plan, result) {
  const mode = context?.presentationMode || AUDIENCE_MODES.HUMAN_DEFAULT;
  if (result.kind === "ad-hoc-analysis-error") return renderFailure(result, mode);

  if (plan.unresolved?.length) {
    const unresolved = plan.unresolved.map(item => item?.reason || item?.message || safeJsonStringify(item));
    result.warnings = [...(result.warnings || []), ...unresolved];
  }

  let deterministic = renderByMode(plan, result, mode);
  const config = getQfrConfig(context.env);
  if (mode === AUDIENCE_MODES.AGENT_MACHINE) return deterministic;
  if (!config.aiEnabled || !context.env?.AI || result.kind !== "ad-hoc-analysis") return deterministic;
  if (!shouldAddAiInterpretation(plan, result)) return deterministic;

  const interpretation = await aiInterpretation(context, plan, result, config).catch(error => {
    console.warn("Chuck Intelligence Core interpretation failed:", error);
    return "";
  });
  if (interpretation) deterministic = `${deterministic}\n\n${interpretation}`;
  return deterministic;
}

export function buildIntelligenceMachinePayload(context, plan, result) {
  return {
    schema_version: "chuck-agent-machine-v1",
    request: {
      request_id: context?.requestId || "",
      logical_response_id: context?.logicalResponseId || "",
      raw_message: context?.rawText || "",
      sanitized_message: context?.canonicalHumanText || context?.text || "",
      active_instruction: context?.activeInstruction || context?.text || ""
    },
    canonical_intent: context?.__analyticalIntent || "AD_HOC_ANALYSIS",
    audience_mode: context?.presentationMode || AUDIENCE_MODES.AGENT_MACHINE,
    actor: {
      actor_id: context?.actorId || context?.userId || "",
      actor_type: context?.actorType || "HUMAN",
      trusted_agent: Boolean(context?.trustedAgent || context?.isTrustedBot)
    },
    source: result?.metadata?.provenance?.sources || result?.metadata?.sources || [],
    date_basis: plan?.mode === "composite"
      ? (plan?.pipelines || []).map(item => ({ pipeline_id: item.pipeline_id, date_field: item.scope?.period?.date_field || "none" }))
      : plan?.scope?.period?.date_field || inferDateBasis(plan),
    entities: {
      accounts: (plan?.scope?.filters || []).filter(item => item.field === "account").flatMap(item => item.values || [item.value]).filter(Boolean),
      people: (plan?.scope?.filters || []).filter(item => ["sdr", "coe", "atl", "tl", "apm", "person"].includes(item.field)).flatMap(item => item.values || [item.value]).filter(Boolean)
    },
    filters: plan?.mode === "composite" ? (plan.pipelines || []).map(item => ({ pipeline_id: item.pipeline_id, filters: item.scope?.filters || [] })) : plan?.scope?.filters || [],
    groupings: plan?.mode === "composite" ? (plan.pipelines || []).map(item => ({ pipeline_id: item.pipeline_id, group_by: item.group_by || [] })) : plan?.group_by || [],
    metrics: plan?.mode === "composite" ? (plan.pipelines || []).map(item => ({ pipeline_id: item.pipeline_id, metrics: item.metrics || [] })) : plan?.metrics || [],
    derived_fields: plan?.mode === "composite" ? (plan.pipelines || []).map(item => ({ pipeline_id: item.pipeline_id, derived_fields: item.derived_fields || [] })) : plan?.derived_fields || [],
    dependencies: plan?.mode === "composite" ? (plan.pipelines || []).map(item => ({ pipeline_id: item.pipeline_id, dependencies: item.dependencies || {} })) : plan?.dependencies || {},
    results: plan?.mode === "composite" ? result?.pipelines || [] : result?.rows || [],
    record_ids: result?.recordIds || [],
    validation: result?.metadata?.validation || result?.metadata?.validation_result || null,
    warnings: result?.warnings || [],
    provenance: result?.metadata?.provenance || {},
    execution: {
      plan_id: plan?.plan_id || "",
      execution_id: result?.metadata?.execution_id || "",
      replan_count: result?.metadata?.replan_count || 0,
      tool_calls: result?.metadata?.tool_calls || 0,
      timing_ms: result?.metadata?.timing || {}
    },
    presentation: {
      human_renderer_mode: context?.presentationMode || AUDIENCE_MODES.AGENT_MACHINE,
      human_rows_displayed: humanRowBudget(plan, result, context?.presentationMode),
      machine_rows_available: plan?.mode === "composite" ? (result?.pipelines || []).reduce((n, item) => n + (item?.rows?.length || 0), 0) : (result?.rows || []).length
    }
  };
}

function renderByMode(plan, result, mode) {
  if (mode === AUDIENCE_MODES.HUMAN_EXPLANATION) return renderExplanation(plan, result);
  if (mode === AUDIENCE_MODES.HUMAN_DETAILED) return renderDetailed(plan, result);
  if (mode === AUDIENCE_MODES.AGENT_MACHINE) return renderHumanSummary(plan, result, { compact: true });
  return renderHumanSummary(plan, result);
}

function renderHumanSummary(plan, result, options = {}) {
  if (plan.mode === "composite") return renderComposite(plan, result, 5, false);
  if (isLatestOutcome(plan)) return renderLatestOutcome(plan, result);
  if (isOutcomeCount(plan)) return renderOutcomeCount(plan, result);
  if (isMonthlyRatingCompleteness(plan)) return renderMonthlyRatingCompleteness(plan, result);
  if (isRatingCompleteness(plan)) return renderRatingCompleteness(result);
  if (isMissingRatingRanking(plan)) return renderRanking(plan, result, 5);
  if (isRatingOutcome(plan)) return renderRatingOutcome(plan, result);
  if (plan.output_mode === "records") return renderRecords(plan, result, options.compact ? 3 : 5);
  if (isRankingPlan(plan)) return renderRanking(plan, result, 5);
  return renderAggregate(plan, result, options.compact ? 3 : 8);
}

function renderDetailed(plan, result) {
  if (plan.mode === "composite") return renderComposite(plan, result, 250, true);
  if (plan.output_mode === "records") return renderRecords(plan, result, 100);
  if (isOutcomeCount(plan)) return renderOutcomeCount(plan, result);
  if (isMonthlyRatingCompleteness(plan)) return renderMonthlyRatingCompleteness(plan, result);
  if (isRatingCompleteness(plan) && (plan.group_by || []).length <= 1) return renderRatingCompleteness(result);
  if (isRankingPlan(plan)) return renderRanking(plan, result, 250);
  return renderAggregate(plan, result, 250, { title: friendlyTitle(plan) });
}

function renderExplanation(plan, result) {
  const base = renderHumanSummary(plan, result);
  const source = (result?.metadata?.provenance?.sources || result?.metadata?.sources || []).join(" + ") || "CHUCK_DATA_DB D1 operational truth (QFR-synced)";
  const dateBasis = plan?.scope?.period?.date_field || inferDateBasis(plan);
  const validation = result?.metadata?.validation || result?.metadata?.validation_result;
  const warning = validation?.nonblocking_warnings?.length
    ? ` ${validation.nonblocking_warnings.length} non-blocking data-quality issue(s) were retained in diagnostics.`
    : "";
  return [
    base,
    "",
    `I used ${source}${dateBasis && dateBasis !== "none" ? ` with ${humanize(dateBasis)}` : ""}, applied the explicit filters, deduplicated by canonical Response ID where required, and executed the typed plan deterministically.${warning}`,
    "Ask `audit this answer` for the full plan, validation object, filters and record IDs."
  ].join("\n");
}

function renderFailure(result, mode) {
  const validation = result?.metadata?.validation || result?.metadata?.validation_result || {};
  const blocking = validation?.blocking_issues || [];
  const reason = result?.summary || "The analysis could not be validated safely.";
  if (mode === AUDIENCE_MODES.HUMAN_EXPLANATION || mode === AUDIENCE_MODES.AGENT_MACHINE) {
    const ids = unique(blocking.map(item => item.response_id).filter(Boolean));
    return `${reason}${ids.length ? ` Affected Response IDs: ${ids.join(", ")}.` : ""}`;
  }
  return reason;
}

function renderLatestOutcome(plan, result) {
  const row = result?.rows?.[0]?.record;
  const outcome = requestedOutcomeFromPlan(plan);
  if (!row) return `No ${outcome} meeting was found in the validated scope.`;
  const who = [row.prospect_company, row.account].filter(Boolean).join(" · ") || `Response ID ${row.response_id}`;
  const time = Number.isFinite(Number(row.meeting_time_minutes)) ? formatMinutes(Number(row.meeting_time_minutes)) : "";
  const when = [row.actual_date, time, row.timezone].filter(Boolean).join(" · ");
  return `Latest ${outcome}: ${who}${when ? ` — ${when}` : ""}.\nResponse ID ${row.response_id}${row.sdr ? ` · SDR: ${row.sdr}` : ""}.`;
}

function renderOutcomeCount(plan, result) {
  const byOutcome = Object.fromEntries((result.rows || []).map(row => [normalizeOutcome(row.group?.meeting_outcome), Number(row.metrics?.outcome_count || 0)]));
  return [
    friendlyTitle(plan) || "Show / No Show count",
    `Show — ${byOutcome.Show || 0}`,
    `No Show — ${byOutcome["No Show"] || 0}`
  ].join("\n");
}

function renderRatingCompleteness(result) {
  const categories = Object.fromEntries((result.rows || []).map(row => [String(row.group?.rating_coverage || "").toLowerCase(), Number(row.metrics?.meeting_count || 0)]));
  return [
    "Rating completeness across the meeting database:",
    `Both ratings — ${categories.both || 0}`,
    `SDR only — ${categories.sdr_only || 0}`,
    `TL only — ${categories.tl_only || 0}`,
    `Neither — ${categories.neither || 0}`
  ].join("\n");
}

function renderMonthlyRatingCompleteness(plan, result) {
  const monthField = (plan.group_by || []).find(field => /_month$/.test(field));
  const months = new Map();
  for (const row of result.rows || []) {
    const month = String(row?.group?.[monthField] || "NA");
    const bucket = String(row?.group?.rating_coverage || "").toLowerCase();
    if (!months.has(month)) months.set(month, { both: 0, sdr_only: 0, tl_only: 0, neither: 0 });
    if (Object.prototype.hasOwnProperty.call(months.get(month), bucket)) months.get(month)[bucket] += Number(row?.metrics?.meeting_count || 0);
  }
  const dateLabel = /actual/i.test(String(monthField || plan.date_basis || "")) ? "Actual Date" : "Booked Date";
  const lines = [`Rating completeness by month (${dateLabel}):`, "Month | Both | SDR only | TL only | Neither"];
  for (const [month, value] of [...months.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`${month} | ${value.both} | ${value.sdr_only} | ${value.tl_only} | ${value.neither}`);
  }
  return lines.join("\n");
}

function renderRatingOutcome(plan, result) {
  const rows = result.rows || [];
  if (!rows.length) return "No recorded Show/No Show outcomes matched the validated rating scope.";
  const values = rows.map(row => ({ rating: firstGroupValue(row), rate: Number(row.metrics?.show_rate), n: Number(row.metrics?.recorded_outcomes || 0) }));
  const low = values.filter(item => Number(item.rating) <= 3 && Number.isFinite(item.rate));
  const high = values.filter(item => Number(item.rating) >= 4 && Number.isFinite(item.rate));
  const lowAvg = weightedRate(low);
  const highAvg = weightedRate(high);
  const conclusion = Number.isFinite(lowAvg) && Number.isFinite(highAvg)
    ? highAvg > lowAvg
      ? "Yes — in the recorded data, ratings 4–5 are showing at a higher rate than ratings 2–3."
      : highAvg < lowAvg
        ? "No — in the recorded data, ratings 4–5 are not showing at a higher rate than ratings 2–3."
        : "Recorded Show Rates are currently the same across the compared rating bands."
    : "Here is the recorded Show Rate by rating; the data is not sufficient for a stronger comparison.";
  const lines = [conclusion, ""];
  for (const item of values.slice(0, 8)) lines.push(`TL ${item.rating} — ${formatPercent(item.rate)} (n=${item.n})`);
  const tiny = values.filter(item => item.n > 0 && item.n < 5);
  if (tiny.length) lines.push(`Small samples: ${tiny.map(item => `TL ${item.rating} n=${item.n}`).join(", ")}; treat those points cautiously.`);
  return lines.join("\n");
}

function renderRanking(plan, result, limit = 5) {
  const rows = (result.rows || []).filter(row => hasPositiveMetric(row));
  if (!rows.length) return `No eligible ${humanize((plan.group_by || ["groups"])[0])} matched the validated scope.`;
  const shown = rows.slice(0, limitWithCutoffTies(rows, limit, plan.sort?.field));
  const metricId = plan.sort?.field || Object.keys(shown[0]?.metrics || {})[0];
  const label = rankingLead(plan, shown[0], metricId);
  const lines = [label, ""];
  for (const row of shown) lines.push(`• ${prettyGroup(row.group_label)} — ${formatValue(row.metrics?.[metricId])}`);
  const remaining = rows.length - shown.length;
  if (remaining > 0) lines.push(`${remaining} more ${humanize((plan.group_by || ["groups"])[0])} have matching records. Ask \`show all\` for the full list.`);
  return lines.join("\n");
}

function renderAggregate(plan, result, limit = 8, options = {}) {
  const rows = result.rows || [];
  if (!rows.length) return "No eligible records matched the validated scope.";
  const lines = [options.title || friendlyTitle(plan) || plan.objective || "Analysis"];
  for (const row of rows.slice(0, limit)) {
    const metrics = Object.entries(row.metrics || {}).map(([key, value]) => `${humanize(key)}: ${formatValue(value)}`).join(" · ");
    lines.push(`• ${prettyGroup(row.group_label)} — ${metrics}`);
  }
  if (rows.length > limit) lines.push(`${rows.length - limit} more rows. Ask \`show all\` for the full result.`);
  return lines.join("\n");
}

function renderRecords(plan, result, limit) {
  const rows = result.rows || [];
  if (!rows.length) return "No eligible records matched the validated scope.";
  const lines = [friendlyTitle(plan) || plan.objective || "Matching records"];
  for (const row of rows.slice(0, limit)) {
    const record = row.record || {};
    const main = [record.prospect_company, record.account].filter(Boolean).join(" · ") || "Record";
    const detail = Object.entries(record)
      .filter(([key, value]) => !["response_id", "prospect_company", "account", "call_summary", "meeting_datetime_epoch"].includes(key) && isDisplayValue(value))
      .slice(0, 5)
      .map(([key, value]) => `${humanize(key)}: ${formatValue(value)}`).join(" · ");
    lines.push(`• ${main} — Response ID ${record.response_id || row.response_id || "NA"}${detail ? ` · ${detail}` : ""}`);
  }
  if (rows.length > limit) lines.push(`${rows.length - limit} more records. Ask \`show all\` for the full list.`);
  return lines.join("\n");
}

function renderComposite(plan, result, limit, detailed) {
  const lines = [friendlyTitle(plan) || plan.objective || "Analysis"];
  for (const pipeline of result.pipelines || []) {
    lines.push(`${pipeline.label}:`);
    if (!pipeline.rows?.length) { lines.push("• No eligible rows."); continue; }
    for (const row of pipeline.rows.slice(0, limit)) {
      const metrics = Object.entries(row.metrics || {}).map(([key, value]) => `${humanize(key)}: ${formatValue(value)}`).join(" · ");
      lines.push(`• ${prettyGroup(row.group_label)} — ${metrics}`);
    }
    if (detailed && pipeline.rows.length > limit) lines.push(`• ${pipeline.rows.length - limit} more rows.`);
  }
  return lines.join("\n");
}

function friendlyTitle(plan) {
  if (isOutcomeCount(plan)) return periodLabel(plan) ? `${periodLabel(plan)} Show / No Show count` : "Show / No Show count";
  if (isMissingRatingRanking(plan)) return "SDRs with the most missing TL ratings";
  if (isRatingCompleteness(plan)) return "Rating completeness";
  return String(plan?.objective || "").replace(/\bmulti-metric performance\b/i, "performance").trim();
}

function rankingLead(plan, row, metricId) {
  const group = prettyGroup(row?.group_label);
  const value = formatValue(row?.metrics?.[metricId]);
  if (isMissingRatingRanking(plan)) return `${group} has the largest TL-rating gap with ${value} meeting${Number(value) === 1 ? "" : "s"}.`;
  return `${group} ranks highest with ${value}.`;
}

function isLatestOutcome(plan) { return /^Latest\s+(?:Show|No Show|Rescheduled)$/i.test(String(plan?.objective || "")); }
function isOutcomeCount(plan) { return /Show \/ No Show outcome counts/i.test(String(plan?.objective || "")); }
function isRatingCompleteness(plan) { return (plan?.derived_fields || []).some(item => item.name === "rating_coverage" && item.operation === "presence_bucket"); }
function isMonthlyRatingCompleteness(plan) { return isRatingCompleteness(plan) && (plan?.group_by || []).includes("rating_coverage") && (plan?.group_by || []).some(field => /_month$/.test(field)); }
function isMissingRatingRanking(plan) { return /Meetings missing .* rating by sdr/i.test(String(plan?.objective || "")); }
function isRatingOutcome(plan) { return /^Show rate by (?:tl|sdr) rating/i.test(String(plan?.objective || "")); }
function isRankingPlan(plan) { return plan?.sort?.direction === "desc" && (plan?.group_by || []).length > 0; }
function requestedOutcomeFromPlan(plan) { return String(plan?.objective || "Latest outcome").replace(/^Latest\s+/i, ""); }
function normalizeOutcome(value) { const text=String(value||"").toLowerCase(); if (text === "show") return "Show"; if (text === "no show") return "No Show"; return String(value||""); }
function firstGroupValue(row) { return Object.values(row?.group || {})[0]; }
function weightedRate(items) { const n=items.reduce((s,i)=>s+i.n,0); return n ? items.reduce((s,i)=>s+i.rate*i.n,0)/n : Number.NaN; }
function formatPercent(value) { return Number.isFinite(value) ? `${Number(value).toFixed(1)}%` : "NA"; }
function periodLabel(plan) { return plan?.scope?.period?.label || ""; }
function inferDateBasis(plan) { const fields=new Set([...(plan?.select||[]),...(plan?.scope?.filters||[]).map(i=>i.field)]); return fields.has("actual_date") || fields.has("meeting_outcome") ? "actual_date" : fields.has("booked_date") ? "booked_date" : "none"; }
function humanRowBudget(plan, result, mode) { if (mode === AUDIENCE_MODES.HUMAN_DETAILED) return Math.min(50,(result?.rows||[]).length); if (mode === AUDIENCE_MODES.AGENT_MACHINE) return Math.min(3,(result?.rows||[]).length); if (isRankingPlan(plan)) return Math.min(5,(result?.rows||[]).length); return Math.min(8,(result?.rows||[]).length); }
function limitWithCutoffTies(rows, limit, metricId) { if (rows.length <= limit || !metricId) return Math.min(limit, rows.length); const cutoff=rows[limit-1]?.metrics?.[metricId]; let n=limit; while(n<rows.length && rows[n]?.metrics?.[metricId]===cutoff) n++; return n; }
function hasPositiveMetric(row) { const vals=Object.values(row?.metrics||{}).filter(v=>typeof v === "number"); return vals.length ? vals.some(v=>v>0) : true; }
function formatMinutes(minutes) { const h=Math.floor(minutes/60)%24, m=minutes%60, mer=h>=12?"PM":"AM", hh=h%12||12; return `${hh}:${String(m).padStart(2,"0")} ${mer}`; }
function formatValue(value) { if (value === null || value === undefined || Number.isNaN(value)) return "NA"; if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.00$/, ""); return String(value); }
function isDisplayValue(value) { if (value === null || value === undefined) return false; if (Array.isArray(value)) return value.length > 0; return String(value).trim() !== ""; }
function humanize(value) { return String(value || "").replaceAll("_", " ").replace(/\b\w/g, char => char.toUpperCase()); }
function prettyGroup(value) { return String(value || "Overall").replace(/\b(?:rating_coverage|booked_month|booked_date_month|actual_date_month|sdr|account|coe|apm|atl|tl)=/g, "").replaceAll("_", " "); }
function unique(values) { return [...new Set(values || [])]; }

function shouldAddAiInterpretation(plan, result) {
  if (plan?.mode === "composite") return (result?.pipelines || []).some(item => Number(item?.eligibleRowCount || item?.metadata?.eligibleRowCount || 0) > 0);
  if (Number(result?.metadata?.eligibleRowCount || 0) <= 0) return false;
  const operations = (plan?.metrics || []).map(item => String(item?.operation || "").toLowerCase());
  if (operations.includes("correlation")) return true;
  return /\b(?:relationship|correlat|trend|pattern|quality|actually|more\s+often|unusual|outlier)\b/i.test(String(plan?.question || ""));
}

async function aiInterpretation(context, plan, result, config) {
  const safe = { question: plan.question, objective: plan.objective, result: plan.mode === "composite" ? (result.pipelines || []).map(item => ({ label:item.label, rows:(item.rows||[]).slice(0,8) })) : (result.rows || []).slice(0,20), assumptions: plan.assumptions || [], warnings: result.warnings || [] };
  claimIntelligenceToolCall(context, "result-interpretation");
  const response = await runAuditedAI(context.env,config.aiModel, {
    messages: [
      { role: "system", content: "You are Chuck explaining a deterministic InsideJob analysis. Write 1-2 concise sentences using only supplied numbers. Never invent causality, statistical significance, correlation or prediction unless the typed calculation explicitly computed it. Mention small sample size when material. Do not mention hidden reasoning." },
      { role: "user", content: JSON.stringify(safe) }
    ],
    temperature: 0.15,
    max_tokens: 140
  }, 'intelligence-interpretation');
  const text = String(response?.response ?? response ?? "").trim();
  const claimCheck = validateInterpretationClaims(text, plan, result);
  if (!claimCheck.ok) return "";
  return claimCheck.text;
}
