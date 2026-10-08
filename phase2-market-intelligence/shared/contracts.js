// Shared contract for Phase 2 only. No imports from frozen Phase 1.
export const SIGNAL_TYPES = Object.freeze([
  'demand', 'capacity', 'supply', 'cost', 'policy', 'technology', 'risk', 'confidence_context',
]);
export const JOB_STATES = Object.freeze([
  'planned', 'collecting', 'ready_for_analysis', 'review_required',
  'approved', 'rejected', 'cancelled', 'failed',
]);
const FIELDS = new Set(['market', 'region', 'question', 'lookbackDays', 'signalTypes', 'maxSources']);
const singleLine = (value, min, max) => typeof value === 'string' &&
  value.trim().length >= min && value.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(value);

export function validateResearchRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Expected a JSON object');
  }
  if (Object.keys(input).some((key) => !FIELDS.has(key))) {
    throw new TypeError('Unsupported research request field');
  }
  if (!singleLine(input.market, 3, 120) || !singleLine(input.region, 2, 80) ||
      !singleLine(input.question, 10, 500)) {
    throw new TypeError('market, region and question are required with valid lengths');
  }
  const lookbackDays = input.lookbackDays ?? 90;
  const maxSources = input.maxSources ?? 10;
  const signalTypes = input.signalTypes ?? ['demand', 'capacity', 'risk'];
  if (!Number.isInteger(lookbackDays) || lookbackDays < 1 || lookbackDays > 365 ||
      !Number.isInteger(maxSources) || maxSources < 1 || maxSources > 10 ||
      !Array.isArray(signalTypes) || signalTypes.length < 1 || signalTypes.length > 8 ||
      signalTypes.some((signal) => !SIGNAL_TYPES.includes(signal)) ||
      new Set(signalTypes).size !== signalTypes.length) {
    throw new TypeError('Invalid lookbackDays, maxSources or signalTypes');
  }
  return {
    market: input.market.trim(), region: input.region.trim(),
    question: input.question.trim(), lookbackDays, maxSources, signalTypes,
  };
}

export function buildResearchPlan(request) {
  // Templates are human-readable search strategies, NOT crawler authorization.
  return {
    version: 1,
    mode: 'registry_first',
    market: request.market,
    region: request.region,
    lookbackDays: request.lookbackDays,
    maxSources: request.maxSources,
    sourceIds: [], // Approval and eligibility required before Part 2 can fill this.
    angles: [
      ...request.signalTypes.map((signal) => ({kind: 'signal', signal})),
      {kind: 'counter_evidence', signal: 'risk', terms: ['contraction', 'declining orders', 'closures']},
    ],
    collectionEnabled: false,
    analysisEnabled: false,
  };
}
