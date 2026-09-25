import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const wrangler = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
const sources = await Promise.all([
  '../src/app.js',
  '../src/features/coe/data/jobStore.js',
  '../src/features/coe/bridgeToMaster.js',
  '../src/data/db/cleaner/outreachStore.js',
  '../src/features/coe/bridge-to-master/engine.js',
  '../src/data/db/cleaner/coeDataQueue.js',
  '../src/features/coe/data/eligibility.js'
].map(path => readFile(new URL(path, import.meta.url), 'utf8')));
const source = sources.join('\n');

const newConfigVars = [
  'COE_DATA_WRITE_WARNING',
  'COE_DATA_WRITE_HARD_LIMIT',
  'COE_DATA_MAX_ROWS',
  'COE_DATA_BATCH_SIZE',
  'COE_DATA_LOOKUP_CHUNK',
  'COE_DATA_READ_WARNING',
  'COE_DATA_READ_HIGH_WARNING',
  'COE_DATA_READ_CEILING'
];

for (const key of newConfigVars) {
  assert.doesNotMatch(
    wrangler,
    new RegExp(`"${key}"\\s*:`),
    `${key} must not consume a Cloudflare Worker text-variable slot on the Free plan`
  );
}

const fallbackContracts = [
  /COE_DATA_WRITE_WARNING[^\n]{0,80}40000/,
  /COE_DATA_WRITE_HARD_LIMIT[^\n]{0,80}50000/,
  /COE_DATA_MAX_ROWS[^\n]{0,80}10000/,
  /COE_DATA_BATCH_SIZE[^\n]{0,80}1000/,
  /COE_DATA_LOOKUP_CHUNK[^\n]{0,80}80/,
  /COE_DATA_READ_WARNING[^\n]{0,80}3000000/,
  /COE_DATA_READ_HIGH_WARNING[^\n]{0,80}3500000/,
  /COE_DATA_READ_CEILING[^\n]{0,80}4000000/
];
for (const pattern of fallbackContracts) assert.match(source, pattern);

console.log('3.9.99.5 Free-plan variable-budget guard PASS');
