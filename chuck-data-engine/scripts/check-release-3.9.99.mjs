import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
const config = await readFile(new URL('../src/config.js', import.meta.url), 'utf8');
const wrangler = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');

assert.equal(pkg.version, '3.9.99');
assert.equal(lock.version, '3.9.99');
assert.equal(lock.packages?.['']?.version, '3.9.99');
assert.match(config, /CHUCK_VERSION\s*=\s*["']3\.9\.99["']/);
assert.equal(pkg.scripts.test, 'npm run test:3.9.99');
assert.equal(pkg.scripts.check, 'npm run check:3.9.99');
assert.equal(pkg.scripts['package:3.9.99-clean'], 'node scripts/build-clean-3.9.99-release.mjs');
assert.match(wrangler, /"binding"\s*:\s*"CHUCK_DATA_DB"[\s\S]{0,220}"database_name"\s*:\s*"injcoedb"/);
assert.match(wrangler, /"binding"\s*:\s*"COE_CLEANER_DB"/);
console.log('3.9.99 release configuration PASS');
