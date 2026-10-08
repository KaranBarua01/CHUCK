// Fail-closed, short-lived Phase 2 *synthetic* research-job acceptance.
// Even accidentally leaving the feature flag on cannot authorize jobs forever.
// A later production release must explicitly replace this acceptance-only gate.
export const MAX_ACCEPTANCE_WINDOW_SECONDS = 420;
export const SYNTHETIC_REQUEST = Object.freeze({
  market: 'Synthetic Market Acceptance',
  region: 'US Test Region',
  question: 'Does Chuck Phase 2 create and cancel one synthetic market intelligence job?',
  lookbackDays: 1,
  maxSources: 1,
  signalTypes: Object.freeze(['demand']),
});

function epoch(value) {
  if (typeof value !== 'string' || !/^\d{10}$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

export function acceptanceWindowStatus(env, nowSeconds = Math.floor(Date.now() / 1000)) {
  const start = epoch(env?.PHASE2_ACCEPTANCE_START_EPOCH);
  const end = epoch(env?.PHASE2_ACCEPTANCE_END_EPOCH);
  const valid = start !== null && end !== null &&
    end > start && end - start <= MAX_ACCEPTANCE_WINDOW_SECONDS &&
    Number.isSafeInteger(nowSeconds) && nowSeconds >= start && nowSeconds < end;
  const active = Boolean(valid &&
    env?.PHASE2_INTEL_ENABLED === 'true' &&
    env?.PHASE2_ACCEPTANCE_MODE === 'true' &&
    String(env?.PHASE2_MAX_JOBS_DAILY) === '1' &&
    env?.PHASE2_CRAWLER_ENABLED !== 'true' &&
    env?.PHASE2_AI_ENABLED !== 'true');
  return {active, expiresAt: active ? new Date(end * 1000).toISOString() : null};
}

export function isSyntheticRequest(input) {
  return input?.market === SYNTHETIC_REQUEST.market &&
    input?.region === SYNTHETIC_REQUEST.region &&
    input?.question === SYNTHETIC_REQUEST.question &&
    input?.lookbackDays === SYNTHETIC_REQUEST.lookbackDays &&
    input?.maxSources === SYNTHETIC_REQUEST.maxSources &&
    Array.isArray(input.signalTypes) &&
    input.signalTypes.length === 1 && input.signalTypes[0] === 'demand';
}

export function isAcceptanceIdempotencyKey(key) {
  return typeof key === 'string' && /^acceptance-[a-f0-9]{32}$/.test(key);
}
