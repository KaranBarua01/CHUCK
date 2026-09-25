import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
const config=await readFile(new URL('../src/config.js',import.meta.url),'utf8');
const wrangler=await readFile(new URL('../wrangler.jsonc',import.meta.url),'utf8');
const eligibility=await readFile(new URL('../src/features/coe/data/eligibility.js',import.meta.url),'utf8');
const queue=await readFile(new URL('../src/data/db/cleaner/d1Pipeline.js',import.meta.url),'utf8');
const migration=await readFile(new URL('../migrations/3.9.99.5-coe-data-jobs.sql',import.meta.url),'utf8');
const allSource=await Promise.all([
  '../src/features/coe/data/interactions.js','../src/data/db/cleaner/coeDataQueue.js','../src/features/coe/reuse.js','../src/features/coe/outreachUpdate.js','../src/features/coe/bridgeToMaster.js'
].map(async p=>readFile(new URL(p,import.meta.url),'utf8')));
assert.equal(pkg.version,'3.9.99.5');assert.equal(lock.version,'3.9.99.5');assert.equal(lock.packages?.['']?.version,'3.9.99.5');
assert.match(config,/CHUCK_VERSION\s*=\s*["']3\.9\.99\.5["']/);
assert.ok(['npm run test:3.9.99.5','npm run test:two-worker'].includes(pkg.scripts.test));assert.ok(['npm run check:3.9.99.5','npm run check:two-worker'].includes(pkg.scripts.check));assert.equal(pkg.scripts['package:3.9.99.5-clean'],'node scripts/build-clean-3.9.99.5-release.mjs');
assert.match(wrangler,/"binding"\s*:\s*"CHUCK_DATA_DB"[\s\S]{0,160}"database_name"\s*:\s*"injcoedb"/);
assert.match(wrangler,/"binding"\s*:\s*"COE_CLEANER_DB"[\s\S]{0,160}"database_name"\s*:\s*"coecleanerdb"/);
assert.match(wrangler,/"binding"\s*:\s*"COE_CLEANER_PIPELINE"/);
for (const key of ["COE_DATA_WRITE_WARNING","COE_DATA_WRITE_HARD_LIMIT","COE_DATA_MAX_ROWS","COE_DATA_BATCH_SIZE","COE_DATA_LOOKUP_CHUNK","COE_DATA_READ_WARNING","COE_DATA_READ_HIGH_WARNING","COE_DATA_READ_CEILING"]) assert.doesNotMatch(wrangler,new RegExp(`"${key}"\\s*:`),`${key} must use an in-code default so Free-plan deployments stay within the Worker variable cap`);
assert.match(eligibility,/qbo_records[\s\S]*prospect_email/);assert.doesNotMatch(eligibility,/qbo_records\.email/);
assert.match(eligibility,/Unusable_Contacts/);assert.doesNotMatch(eligibility,/wrong_numbers/);assert.doesNotMatch(eligibility,/undelivered_emails/);
assert.match(migration,/CREATE TABLE IF NOT EXISTS coe_data_jobs/);assert.doesNotMatch(migration,/wrong_numbers/);assert.doesNotMatch(migration,/undelivered_emails/);
assert.match(queue,/AUTHORIZED_DB_UPSERT/);assert.match(queue,/AUTHORIZED_OUTREACH_UPDATE/);assert.match(queue,/AUTHORIZED_BRIDGE_TO_MASTER/);assert.match(queue,/AUTHORIZED_COE_REUSE/);
for(const source of allSource) assert.doesNotMatch(source,/COE_2026_INJ/);
await access(new URL('../migrations/3.9.99.5-coe-data-jobs.sql',import.meta.url));
await access(new URL('../migrations/3.9.99.5-injcoedb-indexes.sql',import.meta.url));
console.log('3.9.99.5 release configuration PASS');
