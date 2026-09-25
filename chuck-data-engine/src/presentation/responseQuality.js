// ======================================================
// CHUCK 3.9.97-ph1p0 - RESPONSE QUALITY CONTRACT
// ======================================================
// Presentation-only. This module never reads QFR or changes business truth.

import { formatCount, formatDate, formatPercent, formatResolvedPeriod, formatUnavailable } from "./formatters.js";

export function buildQualityResponse({ baseText = "", result = {}, plan = {}, actionMode = "default", now = new Date() } = {}) {
  let text = normalizePresentationText(String(baseText || "").trim(), result, plan);
  if (String(result?.kind || "").toLowerCase() === "clarification") {
    return { text, statistics: [], actionDescriptors: [] };
  }
  if (isZeroResult(result)) text = buildZeroResultText(result, plan) || text;

  const statistics = [];
  statistics.push(...qboStatistics(result, plan, now));
  statistics.push(...qboComparisonStatistics(result, plan));
  statistics.push(...showRateStatistics(result));
  statistics.push(...ratingStatistics(result));
  statistics.push(...signalStatistics(result));

  if (statistics.length) {
    const newStats = statistics.filter(line => line && !text.includes(line));
    if (newStats.length) text = `${text}\n\n${newStats.join("\n")}`.trim();
  }

  return {
    text,
    statistics,
    actionDescriptors: actionMode === "none" ? [] : actionDescriptorsForResult(result, plan)
  };
}

export function actionDescriptorsForResult(result = {}, plan = {}) {
  const kind = String(result?.kind || "").toLowerCase();
  const intent = String(plan?.intent || "").toLowerCase();
  if (kind === "qbo-summary" || intent === "qbo_summary") {
    return [
      action("more_detail", "More detail", "more detail"),
      action("exact_records", "Exact records", "which exact records?"),
      action("by_account", "By account", "break that down by account", true),
      action("by_sdr", "By SDR", "now by SDR", true),
      action("explain", "Explain", "why this answer?", true)
    ];
  }
  if (kind === "rating-insight" || intent === "rating_insight") {
    return [
      action("by_account", "By account", "break that down by account"),
      action("show_calls", "Show calls", "which exact records?"),
      action("explain", "Explain", "why this answer?", true)
    ];
  }
  if (kind.includes("signal") || kind === "call-insight" || intent === "call_insight") {
    return [
      action("evidence", "Evidence", "which exact records?"),
      action("only_positives", "Only positives", "only positives"),
      action("only_concerns", "Only concerns", "only concerns", true),
      action("more_detail", "More detail", "more detail", true)
    ];
  }
  if (kind === "slot-search" || intent === "slot_search") {
    return [
      action("more_detail", "More detail", "more detail"),
      action("explain", "Explain", "why this answer?")
    ];
  }
  if (kind === "compact-response-id" || intent === "response_id_summary") {
    const responseId = String(result?.recordIds?.[0] || result?.metadata?.responseId || "").trim();
    return [
      action("explain", "Explain", "why this answer?"),
      action("full_record", "Full record", responseId ? `full record ${responseId}` : "full record")
    ];
  }
  if (kind && kind !== "clarification") {
    return [
      action("more_detail", "More detail", "more detail"),
      action("explain", "Explain", "why this answer?")
    ];
  }
  return [];
}

export function buildZeroResultText(result = {}, plan = {}) {
  if (String(result?.kind || "").toLowerCase() === "clarification") return "";
  if (!isZeroResult(result)) return "";
  const period = visiblePeriod(plan?.period || result?.basis?.period);
  const account = plan?.accounts?.length === 1 ? plan.accounts[0] : "";
  const person = plan?.people?.length === 1 ? plan.people[0] : "";
  const rawVerdictFamily = plan?.rawVerdictFamilies?.length === 1 ? String(plan.rawVerdictFamilies[0] || "") : "";
  const status = rawVerdictFamily === "CANCELLED" ? "Cancelled" : (plan?.statuses?.length === 1 ? plan.statuses[0] : "");
  const qboType = plan?.qboTypes?.length === 1 ? plan.qboTypes[0] : "";
  const kind = String(result?.kind || "").toLowerCase();

  if (kind === "meeting-search" || plan?.intent === "meeting_search") {
    const what = status ? `${status} meetings` : "meetings";
    return `No ${what} found${scopeSuffix({ account, person, period })}.`;
  }
  if (kind === "qbo-summary" || plan?.intent === "qbo_summary") {
    const what = qboType ? `${qboType} QBOs` : "QBOs";
    return `No ${what} found${scopeSuffix({ account, person, period })}.`;
  }
  if (kind === "rating-insight" || plan?.intent === "rating_insight") {
    return `No rated calls found${scopeSuffix({ account, person, period })}.`;
  }
  return "";
}

export function buildCompactResponseIdSummary(payload = {}) {
  const responseId = clean(payload?.identity?.response_id);
  const company = clean(payload?.account?.prospect_company || payload?.account?.company);
  const account = clean(payload?.account?.client_account);
  const sdr = personName(payload?.ownership?.sdr);
  const actualDate = clean(payload?.meeting?.actual_date);
  const time = clean(payload?.meeting?.time || payload?.meeting?.meeting_time);
  const timezone = humanZone(payload?.meeting?.timezone || payload?.meeting?.time_zone);
  const status = formatUnavailable(payload?.meeting?.operational_status, "Status unavailable");
  const signal = formatUnavailable(payload?.qualification?.signal, "Signal unavailable");
  const rating = formatUnavailable(payload?.qualification?.sdr_rating, "Rating unavailable");
  const callSummary = conciseSentence(payload?.evidence?.call_summary);

  const lines = [
    `*Response ID ${responseId || "NA"}${company && company !== "NA" ? ` — ${company}` : ""}*`,
    [account && account !== "NA" ? account : "", sdr && sdr !== "NA" ? `SDR: ${sdr}` : "", actualDate && actualDate !== "NA" ? `${formatDate(actualDate)}${time && time !== "NA" ? ` · ${time}${timezone ? ` ${timezone}` : ""}` : ""}` : ""].filter(Boolean).join(" · "),
    `Status: ${status} · Signal: ${signal} · SDR Rating: ${rating}`
  ].filter(Boolean);
  if (callSummary && callSummary !== "NA") lines.push(callSummary);
  return lines.join("\n");
}

function qboStatistics(result, plan, now) {
  if (String(result?.kind || "") !== "qbo-summary" && plan?.intent !== "qbo_summary") return [];
  const metadata = result?.metadata || result?.businessMetadata || {};
  const total = finite(metadata.total, result?.recordIds?.length);
  const meeting = finite(metadata.meeting, countFromFacts(result?.facts, "Meetings"));
  const nda = finite(metadata.nda, countFromFacts(result?.facts, "NDAs"), countFromFacts(result?.facts, "NDA"));
  const rfq = finite(metadata.rfq, countFromFacts(result?.facts, "RFQs"), countFromFacts(result?.facts, "RFQ"));
  if (!total) return [];
  const lines = [];
  if (meeting !== null) lines.push(`Meetings made up ${formatPercent(meeting / total)} of the ${formatCount(total, "QBO", "QBOs")}.`);
  const rest = [];
  if (nda !== null) rest.push(`${formatCount(nda, "NDA", "NDAs")} made up ${formatPercent(nda / total)}`);
  if (rfq !== null) rest.push(`${formatCount(rfq, "RFQ", "RFQs")} made up ${formatPercent(rfq / total)}`);
  if (rest.length) lines.push(`${rest.join(" · ")}.`);
  const period = plan?.period || result?.basis?.period;
  const pace = paceDays(period, now, plan?.timeWindow?.displayTimeZone || "America/Chicago");
  if (pace.days) {
    const value = (total / pace.days).toFixed(1);
    const noun = Number(value) === 1 ? "QBO" : "QBOs";
    lines.push(`That is about ${value} ${noun} per calendar day${pace.partial ? " so far" : ""}.`);
  }
  return lines;
}

function qboComparisonStatistics(result, plan) {
  if (String(result?.kind || "") !== "qbo-comparison" && plan?.intent !== "qbo_compare") return [];
  const metadata = result?.metadata || {};
  const totalChange = metadata?.totalChange || {};
  const current = finite(totalChange.current);
  const previous = finite(totalChange.previous);
  const rawDelta = Number(totalChange.delta);
  const delta = Number.isFinite(rawDelta) ? rawDelta : (current !== null && previous !== null ? current - previous : null);
  if (delta === null) return [];
  const comparison = result?.basis?.comparisonPeriod || plan?.comparisonPeriod || {};
  const comparisonLabel = formatResolvedPeriod(comparison) || String(comparison?.label || "the comparison period");
  if (delta === 0) return [`QBO volume is unchanged versus ${comparisonLabel}.`];
  const direction = delta > 0 ? "more" : "fewer";
  let line = `That is ${Math.abs(delta)} ${direction} QBO${Math.abs(delta) === 1 ? "" : "s"} than ${comparisonLabel}`;
  if (previous !== null && previous > 0) line += ` (${delta > 0 ? "+" : ""}${formatPercent(delta / previous)})`;
  return [`${line}.`];
}

function showRateStatistics(result) {
  const rows = Array.isArray(result?.rows) ? result.rows : [];
  if (!rows.length) return [];
  const lines = [];
  for (const row of rows.slice(0, 5)) {
    const metrics = row?.metrics || {};
    const rateMetric = metrics.show_rate;
    if (rateMetric === undefined) continue;
    const rate = metricValue(rateMetric);
    const sample = finite(metricField(rateMetric, "sample"), metrics.recorded_outcomes, metrics.show_count !== undefined && metrics.no_show_count !== undefined ? Number(metricValue(metrics.show_count) || 0) + Number(metricValue(metrics.no_show_count) || 0) : null);
    const show = finite(metrics.show_count !== undefined ? metricValue(metrics.show_count) : null, sample !== null && rate !== null ? Math.round(sample * rate) : null);
    const eligible = finite(metricField(rateMetric, "eligiblePopulation"), metrics.outcome_eligible, metrics.eligible_population);
    if (rate === null || sample === null) continue;
    const label = String(row?.group || row?.group_label || "This group").replace(/^(?:slot=)/i, "");
    let sentence = `${label} has a ${formatPercent(rate)} recorded show rate`;
    if (show !== null) sentence += ` — ${formatCount(show, "Show", "Shows")} from ${formatCount(sample, "recorded outcome", "recorded outcomes")}`;
    sentence += ".";
    if (eligible !== null && eligible > 0) {
      sentence += ` ${sample} of ${eligible} eligible meetings have a final outcome`;
      const coverage = sample / eligible;
      if (coverage < 0.5) sentence += ", so coverage is limited";
      sentence += ".";
    }
    if (sample < 3) sentence += " This is a very small sample, so treat the percentage cautiously.";
    lines.push(sentence);
  }
  return lines;
}

function ratingStatistics(result) {
  if (String(result?.kind || "") !== "rating-insight") return [];
  const facts = Array.isArray(result?.facts) ? result.facts : [];
  const eligible = numberFromFact(facts, /Approved Meeting QBOs in scope:\s*(\d+)/i);
  const sdrN = numberFromFact(facts, /SDR-rated calls:\s*(\d+)/i);
  const sdrAvg = numberFromFact(facts, /Average SDR Rating:\s*([\d.]+)/i);
  const tlN = numberFromFact(facts, /TL-rated calls:\s*(\d+)/i);
  const tlAvg = numberFromFact(facts, /Average TL Rating:\s*([\d.]+)/i);
  const lines=[];
  if (sdrAvg !== null && sdrN !== null) lines.push(`SDR Rating is ${sdrAvg.toFixed(2)} from ${formatCount(sdrN,"call","calls")}.`);
  if (tlAvg !== null && tlN !== null) lines.push(`TL Rating is ${tlAvg.toFixed(2)} from ${formatCount(tlN,"rated call","rated calls")}.`);
  if (eligible && tlN !== null) lines.push(`TL coverage is ${formatPercent(tlN/eligible)} of the ${eligible} approved Meeting QBOs.`);
  if (sdrAvg !== null && tlAvg !== null && sdrN > 0 && tlN > 0) {
    const gap = sdrAvg - tlAvg;
    const relation = Math.abs(gap) < 0.005 ? "effectively aligned" : gap > 0 ? "SDR higher" : "TL higher";
    lines.push(`The SDR–TL average gap is ${Math.abs(gap).toFixed(2)} points (${relation}).`);
  }
  return lines;
}

function signalStatistics(result) {
  const kind = String(result?.kind || "").toLowerCase();
  if (!kind.includes("signal") && kind !== "call-insight") return [];
  const rows = Array.isArray(result?.rows) ? result.rows : [];
  const metadataLevels = result?.metadata?.levels || {};
  const levels = { High: 0, Medium: 0, Low: 0 };
  for (const key of Object.keys(levels)) {
    const raw = metadataLevels instanceof Map ? metadataLevels.get(key) : metadataLevels?.[key];
    if (Number.isFinite(Number(raw))) levels[key] = Number(raw);
  }
  if (!Object.values(levels).some(Boolean)) {
    for (const row of rows) {
      const level = String(row?.callSignals?.level || "");
      if (Object.prototype.hasOwnProperty.call(levels, level)) levels[level] += 1;
    }
  }
  let positive = 0;
  let negative = 0;
  for (const row of rows) {
    positive += Array.isArray(row?.callSignals?.positiveSignals) ? row.callSignals.positiveSignals.length : 0;
    negative += Array.isArray(row?.callSignals?.negativeSignals) ? row.callSignals.negativeSignals.length : 0;
  }
  const lines = [];
  const levelTotal = levels.High + levels.Medium + levels.Low;
  if (levelTotal) lines.push(`Signal mix: ${levels.High} High · ${levels.Medium} Medium · ${levels.Low} Low.`);
  if (positive || negative) lines.push(`Evidence mix: ${positive} positive signal tag${positive === 1 ? "" : "s"} · ${negative} negative signal tag${negative === 1 ? "" : "s"}.`);
  return lines;
}


function normalizePresentationText(text, result, plan) {
  let out = String(text || "");
  const period = plan?.period || result?.basis?.period;
  const label = String(period?.label || "").trim();
  const resolved = formatResolvedPeriod(period);
  if (resolved && label && resolved !== label && /^(?:last|this|next)\s+month$/i.test(label)) {
    out = out.replace(new RegExp(escapeRegExp(label), "gi"), resolved);
  }
  out = out
    .replace(/\b1\s+QBOs\b/g, "1 QBO")
    .replace(/\b1\s+Meetings\b/g, "1 Meeting")
    .replace(/\b1\s+NDAs\b/g, "1 NDA")
    .replace(/\b1\s+RFQs\b/g, "1 RFQ")
    .replace(/\b1\s+call summaries\b/gi, "1 call summary");
  return out;
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function action(kind,label,instruction,menuOnly=false){ return {kind,label,instruction,menuOnly,readOnly:true}; }
function clean(value){ return String(value ?? "").trim(); }
function personName(value){ return clean(value?.name || value?.owner || value); }
function humanZone(value){ const raw=clean(value); if(raw==="America/Chicago") return "CT"; if(raw==="America/New_York") return "ET"; if(raw==="America/Denver") return "MT"; if(raw==="America/Los_Angeles") return "PT"; return raw && raw!=="NA" ? raw : ""; }
function conciseSentence(value){ const raw=clean(value); if(!raw || raw==="NA") return ""; const first=raw.match(/^(.{1,260}?[.!?])(?:\s|$)/)?.[1] || raw.slice(0,260); return first.trim(); }
function isZeroResult(result){ const ids=Array.isArray(result?.recordIds)?result.recordIds:[]; const rows=Array.isArray(result?.rows)?result.rows:[]; const count=Number(result?.recordCount ?? result?.metadata?.returnedRecordCount ?? ids.length ?? rows.length); return count===0 && ids.length===0 && rows.length===0; }
function visiblePeriod(period){ if(!period) return ""; if(/^this week$/i.test(String(period.label||""))) return "this week"; return formatResolvedPeriod(period) || String(period.label||""); }
function scopeSuffix({account,person,period}){ const temporal=period ? (/^(?:this|last|next)\b/i.test(period) ? ` ${period}` : ` in ${period}`) : ""; if(account) return ` for ${account}${temporal}`; if(person) return ` for ${person}${temporal}`; return temporal; }

function paceDays(period, now, timeZone) {
  const start = String(period?.startDate || "");
  const end = String(period?.endDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return { days:0, partial:false };
  const today = dateKeyInZone(now, timeZone);
  if (!today || today < start) return { days:0, partial:false };
  const effectiveEnd = today < end ? today : end;
  return { days:inclusiveDays(start, effectiveEnd), partial:today < end };
}
function dateKeyInZone(now, timeZone) {
  const date = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(date.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone:timeZone || "America/Chicago", year:"numeric", month:"2-digit", day:"2-digit" }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    return date.toISOString().slice(0,10);
  }
}
function inclusiveDays(start,end){ if(!/^\d{4}-\d{2}-\d{2}$/.test(String(start||""))||!/^\d{4}-\d{2}-\d{2}$/.test(String(end||""))) return 0; const a=Date.parse(`${start}T00:00:00Z`),b=Date.parse(`${end}T00:00:00Z`); if(!Number.isFinite(a)||!Number.isFinite(b)||b<a) return 0; return Math.floor((b-a)/86400000)+1; }
function finite(...values){ for(const value of values){ if(value===null||value===undefined||value===""||value===false) continue; const n=Number(value); if(Number.isFinite(n)&&n>=0) return n; } return null; }
function metricValue(value){ return value&&typeof value==='object'&&Object.prototype.hasOwnProperty.call(value,'value')?value.value:value; }
function metricField(value,key){ return value&&typeof value==='object'?value[key]:null; }
function countFromFacts(facts,label){ const match=(facts||[]).map(String).join("\n").match(new RegExp(`${label}:\\s*(\\d+)`,`i`)); return match?Number(match[1]):null; }
function numberFromFact(facts,re){ const match=(facts||[]).map(String).join("\n").match(re); return match?Number(match[1]):null; }
