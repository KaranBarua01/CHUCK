import { runAuditedAI } from './usageAudit.js';
// ======================================================
// CHUCK 3.3.0-alpha.2.5 - EVIDENCE-BASED RESPONSE COMPOSER
// ======================================================

import {
  CHUCK_PHASE,
  CHUCK_VERSION,
  getQfrConfig
} from "../config.js";

import {
  meetingRowsToLines
} from "../brains/analysis/meetings.js";

import {
  meetingSignalRowsToLines
} from "../brains/analysis/meetingSignals.js";

import {
  qboRowsToLines
} from "../brains/analysis/qbo.js";

import {
  slotRowsToLines
} from "../brains/analysis/slots.js";

import {
  ratingRowsToLines
} from "../brains/analysis/ratings.js";

import {
  formatUniversalMetric
} from "../brains/analysis/universal.js";

import {
  GROUP_LABELS
} from "../brains/analysis/universalQuery.js";

import {
  zoneLabel
} from "../brains/analysis/helpers.js";

import {
  validateInterpretationClaims
} from "../core/interpretationSafety.js";

import {
  AUDIENCE_MODES
} from "../presentation/audience.js";

const NARRATIVE_KINDS = new Set([
  "qbo-comparison",
  "period-brief",
  "account-insight",
  "sdr-insight",
  "call-insight",
  "meeting-signal-search",
  "management-brief"
]);

export async function composeBusinessResponse(result, plan, env, context = {}) {
  const config = getQfrConfig(env);
  // Runtime always passes the Slack context in 3.9.8. Keep direct legacy
  // callers/tests context-less behavior detailed for backwards compatibility.
  const presentationMode = context?.presentationMode || AUDIENCE_MODES.HUMAN_DETAILED;
  const humanDefault = presentationMode === AUDIENCE_MODES.HUMAN_DEFAULT;
  const lines = [`*${result.title}*`];

  if (result.kind === "clarification") {
    return result.facts[0] || result.summary;
  }

  if (result.kind === "slot-search") {
    lines.push(
      `Rules: ${config.slotMinutes} minutes · max ${config.maxMeetingsPerSlot} meetings/slot · max 1 meeting/account/slot`,
      ""
    );

    if (!result.rows.length) {
      lines.push("No available slots matched that window.");
    } else {
      lines.push(...slotRowsToLines(result.rows.slice(0, 60), plan.displayTimeZone, config.maxMeetingsPerSlot));
    }

    if (result.calculations.length) {
      lines.push(...result.calculations.map(value => `_Calculation: ${value}_`));
    }
    lines.push(`Times shown in ${zoneLabel(plan.displayTimeZone)}.`);
    return cap(lines.join("\n"));
  }

  if (result.kind === "meeting-search") {
    lines.push(`Date basis: *${result.basis?.dateBasisLabel || "Meeting schedule / Actual Date"}*`);
    if (result.basis?.statuses?.includes("Rescheduled") || result.metadata?.annotateRescheduleHistory) {
      lines.push(`Status rule: _${result.basis.statusRule}_`);
    }
    if (result.metadata?.statusAggregation) {
      const agg = result.metadata.statusAggregation;
      lines.push(
        "",
        `*No Shows:* ${Number(agg.canonicalCount || 0)}`,
        `*Cancelled subset:* ${Number(agg.subsetCount || 0)}`,
        `*Raw No Show subset:* ${Number(agg.rawNoShowCount || 0)}`
      );
    } else if (result.metadata?.countOnly) {
      lines.push("", `*Meetings found:* ${Number(result.recordIds?.length || 0)}`);
    } else if (!result.rows.length) {
      lines.push("", "I couldn't find any QFR meetings matching that request.");
    } else if (result.metadata?.statusGrouping) {
      lines.push("", "*Meeting status breakdown*", ...result.rows.map(row => `• ${row.status} — ${Number(row.count || 0)}`));
    } else {
      lines.push("", ...meetingRowsToLines(result.rows.slice(0, 30), plan.displayTimeZone));
      if (result.rows.length > 30) lines.push(`\nShowing first 30 of ${result.rows.length}.`);
    }
    return cap(lines.join("\n"));
  }

  if (result.kind === "meeting-signal-search") {
    lines.push(
      `Date basis: *${result.basis?.dateBasisLabel || "Meeting schedule / Actual Date"}*`,
      `Signal evidence: *${result.basis?.evidenceField || "Call Summary"}*`,
      `Signal match: *${result.basis?.requestedSignalLabels || "commercial signal strength"}*`
    );
    if (result.basis?.requirePositiveAndNegative) {
      lines.push("Signal rule: *requires both positive and negative buying evidence*");
    }
    if (!result.rows.length) {
      lines.push("", "I couldn't find any meetings whose Call Summary matched those commercial signals.");
    } else {
      lines.push("", ...meetingSignalRowsToLines(result.rows.slice(0, 30), plan.displayTimeZone));
    }
    if (result.rows.length > 30) lines.push(`\nShowing first 30 of ${result.rows.length}.`);
    return cap(lines.join("\n"));
  }

  if (result.kind === "qbo-summary") {
    if (humanDefault) {
      const total = Number(result?.metadata?.total || 0);
      const meeting = Number(result?.metadata?.meeting || 0);
      const nda = Number(result?.metadata?.nda || 0);
      const rfq = Number(result?.metadata?.rfq || 0);
      const subject = qboSubject(plan);
      const period = result?.basis?.period?.label || plan?.period?.label || "the selected period";
      const first = subject
        ? `${subject} had *${total} QBO${total === 1 ? "" : "s"}* in ${period}.`
        : `*${total} QBO${total === 1 ? "" : "s"}* in ${period}.`;
      return cap([
        first,
        `${meeting} Meetings · ${nda} NDAs · ${rfq} RFQs`
      ].join("\n"));
    }

    lines.push(
      `Date basis: *${result.basis.dateBasisLabel}*`,
      "",
      ...result.facts.slice(0, 6).map(value => `• ${value}`)
    );

    if (result.rows.length) {
      lines.push("", "*Records*", ...qboRowsToLines(result.rows.slice(0, 30), plan.dateBasis));
      if (result.rows.length > 30) lines.push(`Showing first 30 of ${result.rows.length}.`);
    }

    if (plan.detail === "explain") {
      lines.push("", "*Rules applied*", ...result.basis.rules.map(value => `• ${value}`));
    }
    return cap(lines.join("\n"));
  }


  if (result.kind === "qbo-comparison" && humanDefault) {
    const dimension = result?.metadata?.comparisonDimension || result?.basis?.comparisonDimension || "period";
    if (dimension === "entity") {
      const left = result?.metadata?.left || {};
      const right = result?.metadata?.right || {};
      const period = result?.basis?.period || plan?.period || {};
      const delta = Number(left.total || 0) - Number(right.total || 0);
      return cap([
        `*${left.label || "Left"}: ${Number(left.total || 0)} QBO${Number(left.total || 0) === 1 ? "" : "s"}* vs *${right.label || "Right"}: ${Number(right.total || 0)} QBO${Number(right.total || 0) === 1 ? "" : "s"}* in ${period.label || `${period.startDate || ""} to ${period.endDate || ""}`}.`,
        `${left.label || "Left"}: ${Number(left.meeting || 0)} Meetings · ${Number(left.nda || 0)} NDAs · ${Number(left.rfq || 0)} RFQs`,
        `${right.label || "Right"}: ${Number(right.meeting || 0)} Meetings · ${Number(right.nda || 0)} NDAs · ${Number(right.rfq || 0)} RFQs`,
        delta === 0 ? "QBO totals are tied." : `${delta > 0 ? left.label : right.label} leads by ${Math.abs(delta)}.`
      ].join("\n"));
    }

    const period = result?.basis?.period || plan?.period || {};
    const previous = result?.basis?.comparisonPeriod || plan?.comparisonPeriod || {};
    const current = result?.metadata?.currentTypes || {};
    const prior = result?.metadata?.previousTypes || {};
    const currentTotal = Number(result?.metadata?.totalChange?.current || 0);
    const previousTotal = Number(result?.metadata?.totalChange?.previous || 0);
    return cap([
      `*QBO comparison*`,
      `${period.startDate || "?"} to ${period.endDate || "?"}: *${currentTotal}* — ${Number(current.Meeting || 0)} Meetings · ${Number(current.NDA || 0)} NDAs · ${Number(current.RFQ || 0)} RFQs`,
      `${previous.startDate || "?"} to ${previous.endDate || "?"}: *${previousTotal}* — ${Number(prior.Meeting || 0)} Meetings · ${Number(prior.NDA || 0)} NDAs · ${Number(prior.RFQ || 0)} RFQs`,
      `Pace: ${Number(result?.metadata?.currentPace || 0).toFixed(2)}/day vs ${Number(result?.metadata?.previousPace || 0).toFixed(2)}/day`
    ].join("\n"));
  }

  if (result.kind === "rating-insight") {
    lines.push(
      `Date basis: *${result.basis?.dateBasisLabel || "Rating period / Booked Date"}*`,
      `Scope: *${result.basis?.eligibility || "Approved=Yes Meeting QBOs only"}*`,
      "",
      ...result.facts.slice(2).map(value => `• ${value}`)
    );

    if (result.rows.length) {
      lines.push("", "*Rated calls*", ...ratingRowsToLines(result.rows.slice(0, 30), result.metadata?.ratingType));
      if (result.rows.length > 30) lines.push(`Showing first 30 of ${result.rows.length}.`);
    }

    return cap(lines.join("\n"));
  }

  if (result.kind === "universal-analysis") {
    if (humanDefault) {
      return cap(renderHumanDefaultUniversal(result, plan));
    }

    lines.push(
      `Period: *${result.basis?.period?.label || plan.period?.label || "selected period"}*`,
      `Group by: *${GROUP_LABELS[result.metadata?.groupBy] || result.metadata?.groupBy || "Overall"}*`,
      ""
    );

    if (!result.rows.length) {
      lines.push("I couldn't find any groups matching those analytical filters.");
    } else {
      const metrics = result.metadata?.metrics || [];
      const completeList = Boolean(plan?.analysis?.completeList);
      const requestedLimit = completeList
        ? result.rows.length
        : Math.max(25, Math.min(Number(plan.analysis?.limit || 25), 50));
      const visibleRows = result.rows.slice(0, requestedLimit);
      visibleRows.forEach((row, index) => {
        const current = metrics.map(metric => formatUniversalMetric(metric, row.metrics?.[metric])).join(" · ");
        const comparison = row.previousMetrics
          ? metrics.map(metric => {
              const before = formatUniversalMetric(metric, row.previousMetrics?.[metric]);
              const delta = row.deltas?.[metric];
              return `${before}${Number.isFinite(delta) ? ` · Δ ${delta >= 0 ? "+" : ""}${delta.toFixed(2)}` : ""}`;
            }).join(" · ")
          : "";
        const previousLine = comparison ? `\n  Previous: ${comparison}` : "";
        lines.push(`*${index + 1}. ${row.group}* — ${current}${previousLine}`);
      });
      const total = result.metadata?.totalMatchedGroups || result.rows.length;
      if (total > visibleRows.length) {
        lines.push(`Showing first ${visibleRows.length} of ${total} matching groups.`);
      }
    }

    if (result.facts?.length) lines.push("", "*Scope*", ...result.facts.map(value => `• ${value}`));
    if (result.calculations?.length) lines.push("", "*Business rules*", ...result.calculations.map(value => `• ${value}`));
    if (result.rows.length && result.patterns?.length) lines.push("", "*Patterns*", ...result.patterns.map(value => `• ${value}`));
    lines.push("", `_Source: CHUCK_DATA_DB D1 operational truth (synced by qfr refresh) - Phase ${CHUCK_PHASE.number} - Chuck ${CHUCK_VERSION} - ${new Date().toISOString()}_`);
    return cap(lines.join("\n"));
  }

  if (result.kind === "organization-lookup") {
    lines.push(
      `Source: *${result.basis?.source || "QFR Mapping / Organization Graph"}*`,
      "",
      ...result.facts.map(value => `• ${value}`)
    );
    return cap(lines.join("\n"));
  }

  if (result.kind === "temporal-lookup") {
    lines.push(
      `Date basis: *${result.basis?.dateBasis || "deterministic business date rule"}*`,
      "",
      ...result.facts.map(value => `• ${value}`)
    );
    if (result.calculations?.length) {
      lines.push("", "*Rule applied*", ...result.calculations.map(value => `• ${value}`));
    }
    return cap(lines.join("\n"));
  }

  if (result.kind === "data-quality") {
    lines.push("", ...result.facts.map(value => `• ${value}`));
    if (result.rows.length) {
      lines.push("", "*Issues*", ...result.rows.slice(0, 20).map(item => `• [${item.severity.toUpperCase()}] ${item.message}`));
      if (result.metadata.issues.length > 20) lines.push(`…and ${result.metadata.issues.length - 20} more.`);
    }
    return cap(lines.join("\n"));
  }

  if (result.kind === "record-drilldown") {
    lines.push("", ...result.facts.map(value => `• ${value}`));

    if (!result.rows.length) {
      lines.push("", "No retained records from the immediately previous result are still present in the current operational data scope.");
      return cap(lines.join("\n"));
    }

    const allQbos = result.rows.every(row => row?.qboType);
    if (allQbos) {
      lines.push("", "*Records*", ...qboRowsToLines(result.rows.slice(0, 40), plan.dateBasis));
    } else {
      lines.push("", "*Records*", ...formatGenericRows(result.rows.slice(0, 40), plan));
    }

    if (result.rows.length > 40) lines.push(`Showing first 40 of ${result.rows.length}.`);
    return cap(lines.join("\n"));
  }

  if (result.kind === "explain-last") {
    lines.push("", "*Previous result*", `• ${result.summary}`);
    if (result.facts?.length) {
      lines.push("", "*Methodology*", ...result.facts.map(value => `• ${value}`));
    }
    if (result.basis && Object.keys(result.basis).length) {
      lines.push("", "*Basis*", ...objectLines(result.basis));
    }
    if (result.calculations?.length) {
      lines.push("", "*Calculation notes*", ...result.calculations.map(value => `• ${value}`));
    }
    if (result.rows.length) {
      lines.push("", "*Supporting records*", ...formatGenericRows(result.rows.slice(0, 20), plan));
    }
    lines.push("", ...result.recommendations.map(value => `• ${value}`));
    return cap(lines.join("\n"));
  }

  // Level 2/management answer contract.
  lines.push("", "*Facts*", ...result.facts.map(value => `• ${value}`));

  if (result.calculations.length) {
    lines.push("", "*Calculations*", ...result.calculations.map(value => `• ${value}`));
  }

  const explicitEligibleRows = result?.metadata?.eligibleRows ?? result?.metadata?.eligibleRowCount ?? result?.eligibleRows ?? result?.eligibleRowCount;
  const zeroEvidence = explicitEligibleRows !== undefined && explicitEligibleRows !== null && Number(explicitEligibleRows) === 0;

  if (!zeroEvidence && result.patterns.length) {
    lines.push("", "*Patterns*", ...result.patterns.map(value => `• ${value}`));
  }

  let aiRead = "";
  const hasNarrativeEvidence = !zeroEvidence && !(
    result.kind === "call-insight" &&
    Number(result.metadata?.evidenceCount || 0) === 0
  );

  if (
    NARRATIVE_KINDS.has(result.kind) &&
    hasNarrativeEvidence &&
    config.aiEnabled &&
    env.AI
  ) {
    aiRead = await composeReadWithAI(result, plan, env, config).catch(error => {
      console.warn("Chuck V3 AI composer failed; using deterministic inference:", error);
      return "";
    });
  }

  const inferences = zeroEvidence ? [] : (aiRead ? [aiRead] : result.inferences);
  if (inferences.length) {
    lines.push("", "*Chuck's read — inference*", ...inferences.map(value => `• ${value}`));
  }

  if (!zeroEvidence && result.recommendations.length) {
    lines.push("", "*Recommended action*", ...result.recommendations.map(value => `• ${value}`));
  }

  if (result.rows.length) {
    lines.push("", "*Evidence*", ...formatGenericRows(result.rows.slice(0, 12), plan));
  }

  lines.push("", `_Source: CHUCK_DATA_DB D1 operational truth (synced by qfr refresh) - Phase ${CHUCK_PHASE.number} - Chuck ${CHUCK_VERSION} - ${new Date().toISOString()}_`);
  return cap(lines.join("\n"));
}

function renderHumanDefaultUniversal(result = {}, plan = {}) {
  const rows = Array.isArray(result.rows) ? result.rows : [];
  const metrics = result?.metadata?.metrics || [];
  const groupBy = result?.metadata?.groupBy || "";
  const period = result?.basis?.period?.label || plan?.period?.label || "the selected period";
  const subject = qboSubject(plan);

  if (!rows.length) {
    return subject
      ? `${subject} has no matching results for ${period}.`
      : `No matching results for ${period}.`;
  }

  if (!groupBy || rows.length === 1 && rows[0]?.group === "Overall") {
    const row = rows[0];
    const values = metrics.map(metric => formatUniversalMetric(metric, row?.metrics?.[metric])).join(" · ");
    return `${subject ? `${subject} — ` : ""}${values}`;
  }

  const primaryMetric = metrics[0] || "qbo_total";
  const nonzeroRows = rows.filter(row => metricNumericValue(row?.metrics?.[primaryMetric]) !== 0);
  const requestText = String(plan?.question || plan?.rawQuestion || plan?.requestContract?.raw_text || "");
  const fullListRequest = Boolean(plan?.analysis?.completeList) || /\b(?:all|every|each)\b|\bcomplete\s+list\b|\bfull\s+list\b|\bentire\s+list\b|\bincluding\s+(?:zero|no)\b/i.test(requestText);
  const visibleBase = fullListRequest ? rows : (nonzeroRows.length ? nonzeroRows : rows);
  const rankingRequest = /\b(?:top|highest|most|best|worst|lowest|rank|ranking|fewest|largest)\b/i.test(requestText);
  const explicitBreakdown = /\b(?:break(?:\s+it)?\s+down|breakdown|group(?:ed)?\s+by)\b/i.test(requestText);
  const visibleRows = fullListRequest
    ? visibleBase
    : (explicitBreakdown && !rankingRequest ? visibleBase : topFiveWithTies(visibleBase, primaryMetric));
  const aggregateQboTotal = Number(result?.metadata?.metricTotals?.qbo_total);
  const allMatchedRowsArePresent = Number(result?.metadata?.totalMatchedGroups || rows.length) <= rows.length;
  const qboTotal = primaryMetric === "qbo_total"
    ? (Number.isFinite(aggregateQboTotal)
        ? aggregateQboTotal
        : (allMatchedRowsArePresent
            ? visibleBase.reduce((sum, row) => sum + Math.max(0, Number(metricNumericValue(row?.metrics?.qbo_total) || 0)), 0)
            : null))
    : null;
  const heading = subject && Number.isFinite(qboTotal)
    ? `${subject} has *${qboTotal} QBO${qboTotal === 1 ? "" : "s"}* in ${period}:`
    : `*${humanFriendlyUniversalTitle(result, plan)}*`;
  const out = [heading];

  for (const row of visibleRows) {
    const values = metrics.map(metric => formatUniversalMetric(metric, row?.metrics?.[metric])).join(" · ");
    out.push(`${row.group} — ${values}`);
  }

  const total = Number(result?.metadata?.totalMatchedGroups || rows.length);
  const hiddenPositive = Math.max(0, visibleBase.length - visibleRows.length);
  const zeroCount = Math.max(0, rows.length - nonzeroRows.length);
  if (hiddenPositive > 0) out.push(`${hiddenPositive} more matching group${hiddenPositive === 1 ? "" : "s"}. Ask \`show all\` for the full list.`);
  else if (zeroCount > 0 && total > nonzeroRows.length) out.push(`${zeroCount} mapped group${zeroCount === 1 ? "" : "s"} currently ${zeroCount === 1 ? "has" : "have"} 0.`);
  return out.join("\n");
}

function qboSubject(plan = {}) {
  const direct = clean(plan?.personResolution?.canonical_name);
  if (direct) return direct;
  const coe = firstClean(plan?.analysis?.ownerFilters?.coe);
  if (coe) return coe;
  const apm = firstClean(plan?.analysis?.ownerFilters?.apm);
  if (apm) return apm;
  const tl = firstClean(plan?.analysis?.ownerFilters?.tl);
  if (tl) return tl;
  const atl = firstClean(plan?.analysis?.ownerFilters?.atl);
  if (atl) return atl;
  return firstClean(plan?.people);
}

function humanFriendlyUniversalTitle(result = {}, plan = {}) {
  const group = GROUP_LABELS[result?.metadata?.groupBy] || result?.metadata?.groupBy || "Results";
  const period = result?.basis?.period?.label || plan?.period?.label || "selected period";
  return `${group} — ${period}`;
}

function topFiveWithTies(rows = [], metric = "qbo_total") {
  if (rows.length <= 5) return rows;
  const firstFive = rows.slice(0, 5);
  const cutoff = metricNumericValue(firstFive.at(-1)?.metrics?.[metric]);
  let end = 5;
  while (end < rows.length && metricNumericValue(rows[end]?.metrics?.[metric]) === cutoff) end += 1;
  return rows.slice(0, end);
}

function metricNumericValue(metricResult) {
  if (metricResult && typeof metricResult === "object" && "value" in metricResult) return Number(metricResult.value);
  return Number(metricResult);
}

function firstClean(values) {
  return clean(Array.isArray(values) ? values.find(value => clean(value)) : "");
}

function clean(value) {
  return String(value ?? "").trim();
}

async function composeReadWithAI(result, plan, env, config) {
  const payload = {
    question: plan.question,
    facts: result.facts,
    calculations: result.calculations,
    patterns: result.patterns,
    deterministicInferences: result.inferences,
    recommendations: result.recommendations,
    basis: result.basis,
    scope: {
      account: result.metadata?.account || plan.accounts?.[0] || "",
      person: result.metadata?.person || plan.people?.[0] || "",
      period: plan.period || null
    }
  };

  const safePayload = sanitizeAiPayload(payload);

  const response = await runAuditedAI(env,config.aiModel, {
    messages: [
      {
        role: "system",
        content: [
          "You are Chuck, an InsideJobSales business analyst.",
          "Write one concise analytical paragraph (maximum 100 words).",
          "Use only the supplied facts/calculations/patterns and scope. Never invent a number, cause or event.",
          "The deterministic scope is authoritative. Never say the named account/person is missing, absent, or not mentioned when it is present in the supplied scope/facts.",
          "Never contradict supplied counts, date ranges, statuses, rating values, or evidence.",
          "Distinguish correlation from cause. Use wording such as 'appears', 'may', or 'QFR suggests' for inference.",
          "Never treat zero matching records as proof that nothing happened. Say that the available evidence is insufficient.",
          "Use the exact supplied comparison-period label and date range. Never call a partial previous month-to-date comparison a full 'previous month'.",
          "QBO means Qualified Business Opportunity. Do not turn call-summary signals into confirmed QBOs; QBO status comes only from the deterministic Truth Layer.",
          "A High call signal must be described as a strong commercial lead toward a possible purchase/order outcome, not as a confirmed order or QBO.",
          "Do not repeat every fact. Explain what the evidence means.",
          "Do not mention that you are an AI model."
        ].join("\n")
      },
      {
        role: "user",
        content: JSON.stringify(safePayload)
      }
    ],
    temperature: 0.2,
    max_tokens: 220
  }, 'business-composition');

  const text = String(response?.response || response || "").trim();
  const claimCheck = validateInterpretationClaims(text, plan, result);
  if (!claimCheck.ok) {
    console.warn("Chuck 3.9.7 rejected unsupported analytical language:", claimCheck.issues);
    return "";
  }
  const scopedEntity = String(result.metadata?.account || result.metadata?.person || plan.accounts?.[0] || plan.people?.[0] || "").trim();
  if (scopedEntity && /\b(?:is|was|appears?)\s+not\s+(?:mentioned|present)|\bnot\s+mentioned\b/i.test(text)) {
    console.warn("Chuck 3.2 rejected contradictory AI narrative for scoped entity:", scopedEntity);
    return "";
  }
  return text;
}

function sanitizeAiPayload(value) {
  if (typeof value === "string") return redactSensitiveText(value);
  if (Array.isArray(value)) return value.map(sanitizeAiPayload);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, sanitizeAiPayload(item)])
    );
  }
  return value;
}

function redactSensitiveText(value) {
  return String(value || "")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[phone]");
}

function formatGenericRows(rows, plan) {
  return rows.map(row => {
    // Call-summary evidence is shown as qualitative evidence even when the
    // underlying row also happens to be an eligible Meeting QBO.
    if (row.callSignals?.summaryAvailable && row.callSummary) {
      const positives = row.callSignals.positiveSignals?.map(item => item.label).slice(0, 5).join(", ") || "limited positive signal";
      const negatives = row.callSignals.negativeSignals?.map(item => item.label).slice(0, 4).join(", ") || "";
      const signalText = negatives
        ? `${positives} · Negatives: ${negatives}`
        : positives;
      const excerpt = String(row.callSummary || "").replace(/\s+/g, " ").slice(0, 180);
      return `• ${row.account || "Unknown account"} · ${row.company || "Unknown company"} · ${row.callSignals.level} signal · ${signalText}${excerpt ? `\n  _${excerpt}${row.callSummary.length > 180 ? "…" : ""}_` : ""} · ${row.sourceRef || ""}`;
    }

    if (row.qboType) {
      return qboRowsToLines([row], plan.dateBasis)[0];
    }

    if (row.type && row.severity) {
      return `• [${row.severity}] ${row.message}`;
    }

    if (Number.isFinite(row.startEpoch)) {
      return meetingRowsToLines([row], plan.displayTimeZone)[0] + ` · ${row.sourceRef || ""}`;
    }

    return `• ${JSON.stringify(row).slice(0, 500)}`;
  });
}

function objectLines(value, prefix = "") {
  const lines = [];
  for (const [key, item] of Object.entries(value || {})) {
    if (item === null || item === undefined || item === "") continue;
    if (typeof item === "object") {
      lines.push(`• ${prefix}${key}: ${JSON.stringify(item)}`);
    } else {
      lines.push(`• ${prefix}${key}: ${item}`);
    }
  }
  return lines;
}

function cap(text, max = 12000) {
  if (text.length <= max) return text;
  return text.slice(0, max - 80) + "\n…response shortened. Ask `show me` for a narrower drill-down.";
}
