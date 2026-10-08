// Search planning only: never performs a search, fetch, crawl, or query API call.
import {TAXONOMY_VERSION} from './taxonomy.js';

const TERMS = Object.freeze({
  demand: ['orders', 'backlog'],
  capacity: ['capacity utilization', 'plant expansion'],
  supply: ['inventory', 'lead times'],
  cost: ['input prices', 'wages'],
  policy: ['regulation', 'tariffs'],
  technology: ['automation', 'investment'],
  risk: ['closures', 'disruption'],
  confidence_context: ['methodology', 'data quality'],
});
const COUNTER = ['contraction', 'declining orders', 'closures'];
const quote = (value) => '"' + value.replaceAll('"', ' ').replace(/\s+/g, ' ').trim() + '"';

export function compileSearchPreview(request) {
  if (!request || !Array.isArray(request.signalTypes) ||
      typeof request.market !== 'string' || typeof request.region !== 'string' ||
      request.market.length > 120 || request.region.length > 80) {
    throw new TypeError('Validated research request required');
  }
  const angles = [...new Set(request.signalTypes)].slice(0, 8);
  if (angles.some((angle) => !(angle in TERMS))) throw new TypeError('Unsupported signal type');
  const templates = angles.map((signal, index) => ({
    templateId: 'signal_' + (index + 1),
    signal, purpose: 'Look for ' + signal + ' signals',
    query: quote(request.market) + ' ' + quote(request.region) + ' (' + TERMS[signal].map(quote).join(' OR ') + ')',
    eligibleSourceIds: [], executable: false,
  }));
  templates.push({
    templateId: 'counter_evidence', signal: 'risk',
    purpose: 'Challenge the market hypothesis with contrary evidence',
    query: quote(request.market) + ' ' + quote(request.region) + ' (' + COUNTER.map(quote).join(' OR ') + ')',
    eligibleSourceIds: [], executable: false,
  });
  return Object.freeze({
    taxonomyVersion: TAXONOMY_VERSION,
    mode: 'non_executable_preview', maxQueries: 12,
    queries: templates.slice(0, 12),
  });
}
