import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const { sourceAuthorityForIntent } = await import('../src/core/contracts.js');
for (const intent of [
  'qbo_summary','qbo_compare','meeting_search','rating_insight',
  'universal_analysis','account_insight','sdr_insight','period_brief','call_insight'
]) {
  assert.match(sourceAuthorityForIntent(intent), /D1/i, intent);
}

const sync = await readFile(new URL('../src/data/qfr/sync/d1Sync.js', import.meta.url), 'utf8');
assert.match(sync, /ON CONFLICT\(id\) DO UPDATE SET/);
assert.doesNotMatch(sync, /DELETE\s+FROM\s+qbo_records/i);

const { FEATURES } = await import('../src/features/registry.js');
assert.equal(FEATURES.find(f => f.id === 'mapping-admin')?.priority, 2960);
assert.equal(FEATURES.find(f => f.id === 'coe-cleaner')?.priority, 2940);

console.log('3.9.99 behavior freeze PASS');
