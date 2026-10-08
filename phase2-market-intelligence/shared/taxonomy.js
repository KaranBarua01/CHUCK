// Chuck Phase 2 taxonomy: normalization never alters source evidence text.
export const TAXONOMY_VERSION = 'chmi-signals-v1';
export const INDUSTRIES = Object.freeze([
  'manufacturing', 'precision_manufacturing', 'industrial_automation',
  'aerospace_defense', 'automotive_supply_chain',
  'electronics_semiconductors', 'energy_equipment',
]);
export const SIGNAL_POLARITIES = Object.freeze(['supports', 'contradicts', 'mixed', 'context_only']);
const WORDS = Object.freeze({
  demand: ['orders', 'order book', 'backlog', 'bookings', 'purchase orders'],
  capacity: ['capacity', 'capacity utilization', 'plant expansion', 'bottleneck', 'utilization'],
  supply: ['inventory', 'lead times', 'shortage', 'supply chain', 'supplier'],
  cost: ['labor costs', 'wages', 'freight', 'input prices', 'material prices', 'energy prices'],
  policy: ['tariffs', 'regulation', 'subsidies', 'grants', 'government procurement'],
  technology: ['automation', 'robotics', 'reshoring', 'technology adoption', 'process substitution'],
  risk: ['closures', 'layoffs', 'strike', 'disruption', 'concentration risk'],
  confidence_context: ['corroboration', 'publication date', 'data quality', 'methodology'],
});
export const SIGNAL_TYPES = Object.freeze(Object.keys(WORDS));

export function normalizeSignal(sourceExpression) {
  if (typeof sourceExpression !== 'string' || sourceExpression.length > 500) {
    throw new TypeError('Source expression must be text of at most 500 characters');
  }
  const original = sourceExpression.trim();
  const normalized = original.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const matches = [];
  for (const [signalType, aliases] of Object.entries(WORDS)) {
    if (aliases.some((alias) => new RegExp('(?:^| )' + alias + '(?: |$)').test(normalized))) {
      matches.push(signalType);
    }
  }
  return {sourceExpression: original, signalTypes: matches.length ? matches : ['unclassified'],
    needsReview: matches.length === 0, taxonomyVersion: TAXONOMY_VERSION};
}

export function validateSignalTag({sourceExpression, polarity, industry}) {
  if (!SIGNAL_POLARITIES.includes(polarity) || !INDUSTRIES.includes(industry)) {
    throw new TypeError('Unknown industry or evidence polarity');
  }
  return {...normalizeSignal(sourceExpression), polarity, industry};
}
