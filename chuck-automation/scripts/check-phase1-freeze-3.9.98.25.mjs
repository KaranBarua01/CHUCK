import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const manifestUrl = new URL('../PHASE1-FREEZE-MANIFEST-3.9.98.25.json', import.meta.url);
const manifest = JSON.parse(await readFile(manifestUrl, 'utf8'));
assert.equal(manifest.schema, 'chuck-phase1-freeze-manifest-v1');
assert.equal(manifest.version, '3.9.98.25');
assert.ok(Array.isArray(manifest.files) && manifest.files.length >= 50, 'Freeze manifest must cover the critical Phase-1 surface.');

const failures = [];
for (const entry of manifest.files) {
  try {
    const bytes = await readFile(new URL(`../${entry.path}`, import.meta.url));
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== entry.sha256) failures.push(`${entry.path}: expected ${entry.sha256}, got ${actual}`);
  } catch (error) {
    failures.push(`${entry.path}: ${error?.message || error}`);
  }
}

if (failures.length) {
  console.error('FAIL Phase-1 3.9.98.25 freeze guard');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`PASS Phase-1 3.9.98.25 freeze guard (${manifest.files.length} protected files)`);
}
