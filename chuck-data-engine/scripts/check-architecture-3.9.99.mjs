import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const protectedRoots = [
  'src/data',
  'src/universal',
  'src/conversation'
];
const forbidden = [
  '/features/coe/',
  '/features/sdr/',
  '/features/apm/',
  '/features/management/',
  '/features/admin/'
];

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else if (/\.(?:js|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const violations = [];
for (const relRoot of protectedRoots) {
  const files = await walk(path.join(root, relRoot));
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    for (const line of text.split('\n')) {
      if (!/^\s*(?:import|export)\b/.test(line)) continue;
      const normalized = line.replaceAll('\\', '/');
      if (forbidden.some(token => normalized.includes(token))) {
        violations.push(`${path.relative(root, file)}: ${line.trim()}`);
      }
    }
  }
}

if (violations.length) {
  console.error(violations.join('\n'));
  process.exit(1);
}
console.log('3.9.99 architecture dependency guard PASS');
