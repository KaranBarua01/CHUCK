import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const wrangler = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
const worker = await readFile(new URL('../src/worker.js', import.meta.url), 'utf8');
const client = await readFile(new URL('../src/infrastructure/dataEngineClient.js', import.meta.url), 'utf8');
const files = [
  '../src/features/coe/bridgeToMaster.js',
  '../src/features/coe/bridgeUpsert.js',
  '../src/features/coe/reuse.js',
  '../src/features/coe/outreachUpdate.js',
  '../src/features/coe/cleaner/removalGate.js',
  '../src/features/coe/cleaner/review.js',
  '../src/features/coe/data/interactions.js'
];
const source = (await Promise.all(files.map(f => readFile(new URL(f, import.meta.url), 'utf8')))).join('\n');
const reuse = await readFile(new URL('../src/features/coe/reuse.js', import.meta.url), 'utf8');
const outreach = await readFile(new URL('../src/features/coe/outreachUpdate.js', import.meta.url), 'utf8');

assert.match(wrangler, /"binding"\s*:\s*"DATA_ENGINE"/);
assert.match(wrangler, /"service"\s*:\s*"chuck-data-engine"/);
assert.match(wrangler, /"binding"\s*:\s*"CHUCK_DATA_DB"/);
assert.doesNotMatch(wrangler, /"binding"\s*:\s*"COE_CLEANER_DB"/);
assert.doesNotMatch(wrangler, /"binding"\s*:\s*"COE_CLEANER_PIPELINE"/);
for (const key of ['BRIDGE_ENABLED','BRIDGE_SITE_ID','BRIDGE_FILE_PATH','BRIDGE_CONTACT_TABLE','BRIDGE_WORKBOOK_INFO_TABLE','BRIDGE_BATCH_SIZE']) {
  assert.doesNotMatch(wrangler, new RegExp(`"${key}"\\s*:`));
}
assert.doesNotMatch(worker, /handleCleanerDatabaseQueue/);
assert.match(client, /env\?\.DATA_ENGINE/);
assert.match(client, /\/v1\/cleaner\/queue-transform/);
assert.match(client, /\/v1\/reuse\/prepare/);
assert.match(client, /\/v1\/outreach\/preview-file/);
assert.match(worker, /handleRequestPipelineQueue/);
assert.match(source, /dataEngineClient\.js/);
assert.doesNotMatch(source, /data\/db\/cleaner\/(?:d1Pipeline|coeDataQueue|outreachStore)\.js/);
assert.doesNotMatch(source, /bridge-to-master\/engine\.js/);
assert.doesNotMatch(reuse, /reuse\/workbook\.js|cleaner\/removalGate\.js|downloadSlackFile|sendFile/);
assert.match(reuse, /prepareReuseRemote/);
assert.doesNotMatch(outreach, /from\s+['"]xlsx['"]|downloadSlackFile|readOutreachRows/);
assert.match(outreach, /previewOutreachFileRemote/);
console.log('PASS chuck-automation two-worker boundary');
