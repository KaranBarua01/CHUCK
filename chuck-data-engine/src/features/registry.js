import { buildFeatureRegistry } from '../core/featureRegistry.js';
import { ADMIN_FEATURES } from './admin/index.js';
import { COE_FEATURES } from './coe/index.js';
import { SDR_FEATURES } from './sdr/index.js';
import { APM_FEATURES } from './apm/index.js';
import { MANAGEMENT_FEATURES } from './management/index.js';
import { SHARED_FEATURES } from './shared/index.js';
import { FEATURE_ORDER } from './featureOrder.js';

const all = [
  ...ADMIN_FEATURES,
  ...COE_FEATURES,
  ...SDR_FEATURES,
  ...APM_FEATURES,
  ...MANAGEMENT_FEATURES,
  ...SHARED_FEATURES
];

const byId = new Map(all.map(feature => [feature.id, feature]));
if (byId.size !== all.length) throw new Error('Duplicate feature ID across audience indexes.');
for (const id of FEATURE_ORDER) {
  if (!byId.has(id)) throw new Error(`Missing feature in audience registry: ${id}`);
}
if (byId.size !== FEATURE_ORDER.length) {
  const unexpected = [...byId.keys()].filter(id => !FEATURE_ORDER.includes(id));
  throw new Error(`Unexpected feature(s) in audience registry: ${unexpected.join(', ')}`);
}

export const FEATURES = buildFeatureRegistry(FEATURE_ORDER.map(id => byId.get(id)));
