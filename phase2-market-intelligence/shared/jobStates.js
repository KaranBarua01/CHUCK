// State-machine policy only. Collector, analyst, review and publication
// handlers are not implemented in the Part 1 deployment.
const TRANSITIONS = Object.freeze({
  planned: Object.freeze({
    collecting: ['collector_service'],
    cancelled: ['operator', 'researcher'],
    failed: ['operator'],
  }),
  collecting: Object.freeze({
    ready_for_analysis: ['collector_service'],
    cancelled: ['operator', 'researcher'],
    failed: ['operator'],
  }),
  ready_for_analysis: Object.freeze({
    review_required: ['analyst_service'],
    cancelled: ['operator', 'researcher'],
    failed: ['operator'],
  }),
  review_required: Object.freeze({
    approved: ['reviewer'],
    rejected: ['reviewer'],
    cancelled: ['operator', 'researcher'],
  }),
  approved: Object.freeze({}),
  rejected: Object.freeze({}),
  cancelled: Object.freeze({}),
  failed: Object.freeze({}),
});

export const TERMINAL_STATES = Object.freeze(['approved', 'rejected', 'cancelled', 'failed']);

export function canTransition(current, next, role) {
  if (typeof current !== 'string' || typeof next !== 'string' || typeof role !== 'string') return false;
  const allowed = Object.hasOwn(TRANSITIONS, current) ? TRANSITIONS[current][next] : null;
  return Array.isArray(allowed) && allowed.includes(role);
}
