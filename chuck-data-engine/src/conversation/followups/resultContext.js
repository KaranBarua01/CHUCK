// ======================================================
// CHUCK 3.9.8.5 - RESULT-ID / PROGRESSIVE DISCLOSURE STATE
// ======================================================
// Follow-ups expand a structured result object. They never parse Chuck's own
// rendered Slack prose to reconstruct business state.
// ======================================================

import { formatMetricValue, formatPercent } from "../../presentation/formatters.js";

export function bindResultContext(result = {}, plan = {}, context = {}) {
  const resultId = String(result?.metadata?.result_id || context?.logicalResponseId || result?.metadata?.execution_id || plan?.plan_id || '').trim();
  const shape = resultShape(plan, result);
  result.metadata = {
    ...(result.metadata || {}),
    result_id: resultId,
    result_shape: shape,
    base_result_id: String(result?.metadata?.base_result_id || plan?.base_result_id || '').trim()
  };
  return { result_id: resultId, result_shape: shape };
}

export function restoreCurrentIntelligenceResult(memory = {}) {
  const plan = memory?.activePlan?.queryPlan || memory?.lastPlan?.queryPlan || null;
  const stored = memory?.lastResult || null;
  if (!plan || !stored) return null;
  const rows = Array.isArray(stored.fullResultRows)
    ? stored.fullResultRows
    : Array.isArray(stored.analysisRows) ? stored.analysisRows : [];
  const pipelines = Array.isArray(stored.fullResultPipelines)
    ? stored.fullResultPipelines
    : Array.isArray(stored.analysisPipelines) ? stored.analysisPipelines : [];
  return {
    plan,
    result: {
      kind: stored.kind || 'ad-hoc-analysis',
      title: stored.title || plan.objective || 'Analysis',
      rows,
      pipelines,
      recordIds: stored.recordIds || [],
      warnings: stored.warnings || [],
      summary: stored.summary || '',
      memorySummary: stored.summary || '',
      basis: stored.basis || null,
      metadata: {
        result_id: stored.resultId || stored?.metadata?.result_id || '',
        result_shape: stored.resultShape || stored?.metadata?.result_shape || resultShape(plan, stored),
        provenance: stored.provenance || {},
        canonicalResult: stored.canonicalResult || null
      }
    },
    result_id: stored.resultId || stored?.metadata?.result_id || '',
    result_shape: stored.resultShape || stored?.metadata?.result_shape || resultShape(plan, stored)
  };
}

export function hasStoredGroupedRows(memory = {}) {
  return Array.isArray(memory?.lastResult?.fullResultRows) && memory.lastResult.fullResultRows.length > 0;
}

export function isExpandableAnalyticalResult(memory = {}) {
  const stored = memory?.lastResult || null;
  if (!stored) return false;
  const resultId = String(stored?.resultId || stored?.metadata?.result_id || '').trim();
  if (!resultId) return false;
  const shape = String(stored?.resultShape || stored?.metadata?.result_shape || '').trim().toUpperCase();
  if (!['AGGREGATE_GROUPED', 'RANKING'].includes(shape)) return false;
  if (hasStoredGroupedRows(memory)) return true;
  const plan = memory?.activePlan || memory?.lastPlan || null;
  return String(plan?.intent || '') === 'universal_analysis' && Boolean(plan?.analysis?.groupBy);
}

export function buildGroupedExpansionReplayPlan(memory = {}) {
  if (!isExpandableAnalyticalResult(memory) || hasStoredGroupedRows(memory)) return null;
  const source = memory?.activePlan || memory?.lastPlan || null;
  if (!source || String(source?.intent || '') !== 'universal_analysis') return null;
  const plan = clonePlan(source);
  const resultId = String(memory?.lastResult?.resultId || memory?.lastResult?.metadata?.result_id || '').trim();
  plan.analysis = {
    ...(plan.analysis || {}),
    completeList: true,
    limitExplicit: false
  };
  plan.conversationMeta = {
    ...(plan.conversationMeta || {}),
    operation: 'result_expansion_replay',
    source: 'result-followup'
  };
  plan.base_result_id = resultId;
  return plan;
}

export function recordIdsForDrilldown(text = '', memory = {}) {
  const stored = memory?.lastResult || {};
  const rows = Array.isArray(stored.fullResultRows) ? stored.fullResultRows : (stored.analysisRows || []);
  const target = extractRequestedGroup(text);
  if (target) {
    const wanted = normalize(target);
    const match = rows.find(row => {
      const label = normalize(row?.group_label).replace(/^(?:sdr|account|coe|apm|atl|tl)=/, "");
      return label === wanted || label.startsWith(`${wanted} `) || Object.values(row?.group || {}).some(value => { const item = normalize(value); return item === wanted || item.startsWith(`${wanted} `); });
    });
    if (match?.response_ids?.length) return unique(match.response_ids);
  }
  return unique(stored.recordIds || []);
}

export function renderRecordEvidence(snapshot = {}, ids = [], options = {}) {
  const wanted = new Set(unique(ids));
  const source = snapshot?.allRecords || [...(snapshot?.meetings || []), ...(snapshot?.nonMeetingQbos || []), ...(snapshot?.qbos || [])];
  const records = source.filter(record => wanted.has(String(record?.responseId || record?.id || '').trim()));
  const limit = Math.max(1, Math.min(Number(options.limit || 50), 100));
  if (!records.length) return 'I could not locate the underlying records retained for that result in the current D1 operational snapshot.';
  const lines = [`Underlying records — ${records.length}`];
  for (const record of records.slice(0, limit)) {
    const id = String(record?.responseId || record?.id || 'NA');
    const label = [record?.company, record?.account, record?.sdrName].filter(Boolean).join(' · ');
    lines.push(`• Response ID ${id}${label ? ` — ${label}` : ''}`);
  }
  if (records.length > limit) lines.push(`${records.length - limit} more underlying records are retained.`);
  return lines.join('\n');
}

function extractRequestedGroup(text) {
  const raw = String(text || '').trim();
  const match = raw.match(/\b(?:for|under)\s+(.+?)\s*$/i);
  return match ? match[1].replace(/[?.!,]+$/g, '').trim() : '';
}

function resultShape(plan = {}, result = {}) {
  if (result?.kind === 'universal-analysis') {
    const grouped = Boolean(plan?.analysis?.groupBy || result?.metadata?.groupBy);
    const ranked = /\b(?:top|highest|most|best|worst|lowest|rank|ranking|fewest|largest)\b/i.test(String(plan?.question || plan?.analysis?.originalQuestion || ''));
    if (grouped && ranked) return 'RANKING';
    if (grouped) return 'AGGREGATE_GROUPED';
    return 'AGGREGATE';
  }
  if (plan?.mode === 'composite' || result?.mode === 'composite') return 'COMPOSITE';
  if (plan?.output_mode === 'records') return 'RECORD_LIST';
  if ((plan?.group_by || []).length && plan?.sort?.field) return 'RANKING';
  if ((plan?.group_by || []).length) return 'AGGREGATE_GROUPED';
  return 'AGGREGATE';
}

export function renderStoredBusinessExpansion(memory = {}) {
  const stored = memory?.lastResult || {};
  const rows = Array.isArray(stored.fullResultRows) ? stored.fullResultRows : (stored.analysisRows || []);
  if (!rows.length) return 'The current result has no additional rows to expand.';
  const lines = [stored.title || 'Full current result'];
  for (const row of rows) {
    const label = String(row?.group_label || firstGroup(row?.group) || 'Overall').replace(/^(?:sdr|account|coe|apm|atl|tl)=/i, '');
    const metrics = Object.entries(row?.metrics || {}).map(([key, value]) => `${humanize(key)}: ${metricDisplay(value, key)}`).join(' · ');
    lines.push(`• ${label}${metrics ? ` — ${metrics}` : ''}`);
  }
  return lines.join('\n');
}

function firstGroup(group) {
  if (group && typeof group === 'object') return Object.values(group)[0] || '';
  return group || '';
}
function metricValue(value, key = '') {
  return formatMetricValue(key, value, { fallback: 'NA' });
}
function metricDisplay(value, key = '') {
  const base = metricValue(value, key);
  if (String(key || '').toLowerCase() !== 'show_rate' || !value || typeof value !== 'object') return base;
  const sample = Number(value.sample);
  const eligible = Number(value.eligiblePopulation);
  if (!Number.isFinite(sample) || !Number.isFinite(eligible) || eligible <= 0) return base;
  const notes = [`n=${sample}`, `coverage=${formatPercent(sample / eligible)} of ${eligible} eligible`];
  if (sample < 3) notes.push('very small sample');
  if ((sample / eligible) < 0.5) notes.push('limited coverage');
  return `${base} (${notes.join('; ')})`;
}
function humanize(value) { const raw = String(value || '').toLowerCase(); const known = { qbo_total: 'QBOs', meeting_qbo: 'Meeting QBOs', nda: 'NDAs', rfq: 'RFQs', missing_meetings: 'Missing meetings', show_rate: 'Show Rate' }; return known[raw] || raw.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase()); }

function clonePlan(value) {
  if (!value || typeof value !== 'object') return null;
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function normalize(value) { return String(value || '').trim().toLowerCase().replace(/\s+/g, ' '); }
function unique(values) { return [...new Set((values || []).map(value => String(value || '').trim()).filter(Boolean))]; }
