// ======================================================
// CHUCK 3.2 - SIGNAL-BASED MEETING SEARCH
// ======================================================
// Meeting scope is deterministic (Actual Date / meeting filters).
// Commercial signal evidence comes only from the meeting's Call Summary
// signal extraction. Signal labels are inference, never confirmed QBOs.
// ======================================================

import {
  runMeetingSearch
} from "./meetings.js";

import {
  countBy,
  formatMeetingLine,
  topNames
} from "./helpers.js";

import {
  SIGNAL_KEY_LABELS
} from "../../conversation/contract.js";

const LEVEL_ORDER = Object.freeze({ High: 3, Medium: 2, Low: 1 });

export function runMeetingSignalSearch(snapshot, plan, memory = null) {
  const base = runMeetingSearch(snapshot, {
    ...plan,
    intent: "meeting_search",
    dateBasis: "execution"
  });

  const requestedKeys = [...new Set((plan.callSignalKeys || []).filter(Boolean))];
  const excludedKeys = new Set((plan.excludeCallSignalKeys || []).filter(Boolean));
  const priorIds = plan.restrictToLastResult
    ? new Set(memory?.lastResult?.recordIds || [])
    : null;

  const candidates = (base.metadata?.meetings || [])
    .filter(row => !priorIds || priorIds.has(row.id));

  const matched = candidates
    .filter(row => matchesSignalRequest(row, requestedKeys, excludedKeys, plan))
    .sort((a, b) =>
      (LEVEL_ORDER[b.callSignals?.level] || 0) - (LEVEL_ORDER[a.callSignals?.level] || 0) ||
      Number(b.callSignals?.score || 0) - Number(a.callSignals?.score || 0) ||
      Number(a.startEpoch || 0) - Number(b.startEpoch || 0)
    );

  const levels = countBy(matched, row => row.callSignals?.level || "Low");
  const accounts = countBy(matched, row => row.account);
  const signalCounts = summarizeSignals(matched);

  const requestedLabels = requestedKeys.length
    ? requestedKeys.map(key => SIGNAL_KEY_LABELS[key] || key).join(", ")
    : "commercial signal strength (High/Medium by default)";

  return {
    kind: "meeting-signal-search",
    title: `Signal-based meetings — ${plan.period.label}`,
    basis: {
      dateBasis: "execution",
      dateBasisLabel: "Meeting schedule / Actual Date",
      evidenceField: "Call Summary",
      signalMatchMode: plan.signalMatchMode || "any",
      requestedSignalKeys: requestedKeys,
      requestedSignalLabels: requestedLabels,
      requirePositiveAndNegative: Boolean(plan.requirePositiveAndNegative),
      restrictedToPreviousResult: Boolean(plan.restrictToLastResult),
      period: plan.period
    },
    facts: [
      "Date basis: Meeting schedule / Actual Date",
      "Signal evidence: Call Summary",
      `Meetings in base scope: ${candidates.length}`,
      `Signal-matched meetings: ${matched.length}`,
      `Signal levels: ${topNames(levels, 10)}`,
      `Requested signals (OR): ${requestedLabels}`,
      `Top accounts: ${topNames(accounts)}`,
      `Most common matched signals: ${signalCounts.slice(0, 8).map(item => `${item.label} (${item.count})`).join(", ") || "None"}`
    ],
    calculations: [],
    patterns: matched.length
      ? [`${matched.filter(row => row.callSignals?.level === "High").length} High and ${matched.filter(row => row.callSignals?.level === "Medium").length} Medium signal meetings matched.`]
      : [],
    inferences: [],
    recommendations: matched.length
      ? ["Work the strongest evidence first, then validate that the requirement/supplier openness is still current before treating it as near-term commercial opportunity."]
      : [],
    rows: matched.slice(0, 40),
    recordIds: matched.map(row => row.id),
    summary: `${matched.length} signal-based meetings matched in ${plan.period.label}.`,
    memorySummary: `${plan.period.label}; signal meetings=${matched.length}; requested=${requestedKeys.join("|") || "ranked-commercial-signals"}`,
    metadata: {
      meetings: matched,
      baseMeetings: candidates,
      levels,
      accounts,
      signalCounts,
      evidenceCount: matched.length
    }
  };
}

export function meetingSignalRowsToLines(rows, timeZone) {
  return rows.map(row => {
    const signal = row.callSignals || {};
    const positives = (signal.positiveSignals || []).map(item => item.label).slice(0, 6).join(", ") || "limited positive signal";
    const negatives = (signal.negativeSignals || []).map(item => item.label).slice(0, 4).join(", ");
    const excerpt = String(row.callSummary || "").replace(/\s+/g, " ").trim().slice(0, 180);
    const base = formatMeetingLine(row, timeZone);
    const responseId = String(row.responseId || row.id || "").trim();
    const sourceRef = String(row.sourceRef || "").trim();
    const normalizedSourceRef = sourceRef.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const normalizedResponseId = responseId.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const repeatsResponseId = Boolean(responseId && normalizedSourceRef.includes(`response id ${normalizedResponseId}`));
    const sourceSuffix = sourceRef && !repeatsResponseId ? ` · ${sourceRef}` : "";
    return `${base} · *${signal.level || "Low"} signal* · ${positives}${negatives ? ` · Negatives: ${negatives}` : ""}${excerpt ? `\n  _${excerpt}${String(row.callSummary || "").length > 180 ? "…" : ""}_` : ""}${sourceSuffix}`;
  });
}

function matchesSignalRequest(row, requestedKeys, excludedKeys, plan) {
  const signal = row.callSignals;
  if (!signal?.summaryAvailable) return false;

  const keys = new Set((signal.signals || []).map(item => item.key));
  for (const key of excludedKeys) {
    if (key === "__negative__" && (signal.negativeSignals || []).length) return false;
    if (keys.has(key)) return false;
  }

  if (plan.requirePositiveAndNegative) {
    if (!(signal.positiveSignals || []).length || !(signal.negativeSignals || []).length) return false;
  }

  if (!requestedKeys.length) {
    return signal.level === "High" || signal.level === "Medium";
  }

  const checks = requestedKeys.map(key =>
    key === "__negative__"
      ? (signal.negativeSignals || []).length > 0
      : keys.has(key)
  );

  return (plan.signalMatchMode || "any") === "all"
    ? checks.every(Boolean)
    : checks.some(Boolean);
}

function summarizeSignals(rows) {
  const counts = new Map();
  for (const row of rows) {
    for (const signal of row.callSignals?.signals || []) {
      const existing = counts.get(signal.key) || { key: signal.key, label: signal.label, count: 0 };
      existing.count += 1;
      counts.set(signal.key, existing);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
