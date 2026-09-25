import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const { CHUCK_VERSION, PHASE_1_BASELINE_VERSION } = await import('../src/config.js');
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));

assert.ok(['3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));
assert.ok(['3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(PHASE_1_BASELINE_VERSION));
assert.ok(['3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
assert.ok(['3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.version));
assert.ok(['3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.packages[''].version));
assert.ok(['npm run test:3.9.99','npm run test:3.9.99.2','npm run test:3.9.99.3','npm run test:3.9.99.5'].includes(pkg.scripts.test));
assert.ok(['npm run check:3.9.99','npm run check:3.9.99.2','npm run check:3.9.99.3','npm run check:3.9.99.5'].includes(pkg.scripts.check));
assert.equal(pkg.scripts['package:3.9.99-clean'], 'node scripts/build-clean-3.9.99-release.mjs');
console.log('3.9.99 release metadata PASS');
