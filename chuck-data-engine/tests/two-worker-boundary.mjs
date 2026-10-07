import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const wrangler = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
const worker = await readFile(new URL('../src/data-engine-worker.js', import.meta.url), 'utf8');
const backend = (await Promise.all([
  '../src/data/db/cleaner/coeDataQueue.js',
  '../src/data/db/cleaner/outreachStore.js',
  '../src/features/coe/bridge-to-master/engine.js',
  '../src/features/coe/reuse/workbook.js'
].map(f => readFile(new URL(f, import.meta.url), 'utf8')))).join('\n');

assert.match(wrangler, /"name"\s*:\s*"chuck-data-engine"/);
assert.match(wrangler, /"main"\s*:\s*"src\/data-engine-worker\.js"/);
assert.match(wrangler, /"workers_dev"\s*:\s*false/);
assert.match(wrangler, /"binding"\s*:\s*"COE_CLEANER_DB"/);
assert.match(wrangler, /"binding"\s*:\s*"CHUCK_DATA_DB"/);
assert.match(wrangler, /"binding"\s*:\s*"COE_CLEANER_PIPELINE"/);
assert.match(wrangler, /"queue"\s*:\s*"chuck-cleaner-d1-pipeline"/);
assert.match(wrangler, /"binding"\s*:\s*"CHUCK_REQUEST_PIPELINE"/);
assert.match(wrangler, /"queue"\s*:\s*"chuck-request-pipeline"/);
assert.doesNotMatch(wrangler, /CONVERSATION_STATE/);
assert.doesNotMatch(wrangler, /"ai"\s*:/);
for (const route of ['/v1/eligibility/snapshot','/v1/db-upsert/preview-file','/v1/outreach/preview-file','/v1/reuse/prepare','/v1/bridge-master/preview','/v1/cleaner/queue-transform','/v1/cleaner/queue-import','/v1/authorized/dispatch']) {
  assert.match(worker, new RegExp(route.replaceAll('/','\\/')));
}
assert.match(worker, /handleCleanerDatabaseQueue/);
assert.match(worker, /readReusableData/);
assert.match(worker, /readOutreachRows/);
assert.match(worker, /applyCleanerRemovalGate/);
assert.doesNotMatch(backend, /deletePendingCoeDataAction/);
console.log('PASS chuck-data-engine two-worker boundary');
