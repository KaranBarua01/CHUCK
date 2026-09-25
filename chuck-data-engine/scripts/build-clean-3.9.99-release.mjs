import { access, cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..');
const stageRoot = '/mnt/data/chuck-3.9.99-package';
const stage = path.join(stageRoot, 'Chuck-3.9.99');
const artifact = '/mnt/data/Chuck-3.9.99-CURRENT-CLEAN.zip';
const directories = ['src','migrations','office-scripts','assets','scripts','tests'];
const rootFiles = ['package.json','package-lock.json','wrangler.jsonc','README.md'];

await rm(stageRoot, { recursive: true, force: true });
await rm(artifact, { force: true });
await mkdir(stage, { recursive: true });

for (const name of rootFiles) {
  const source = path.join(root, name);
  await access(source, constants.R_OK);
  await cp(source, path.join(stage, name));
}
for (const name of directories) {
  const source = path.join(root, name);
  await access(source, constants.R_OK);
  await cp(source, path.join(stage, name), {
    recursive: true,
    filter(sourcePath) {
      const parts = path.relative(root, sourcePath).split(path.sep);
      return !parts.includes('node_modules') && !parts.includes('.git') && !parts.includes('dist') && !parts.includes('dist-release');
    }
  });
}

await writeFile(path.join(stage, 'BASE-VERSION.txt'), 'Base / rollback version: 3.9.98.5\nCurrent build: 3.9.99\n');
try {
  await access(path.join(root, 'TEST-REPORT-3.9.99.txt'), constants.R_OK);
  await cp(path.join(root, 'TEST-REPORT-3.9.99.txt'), path.join(stage, 'TEST-REPORT-3.9.99.txt'));
} catch {}

const zipped = spawnSync('zip', ['-qr', artifact, '.'], { cwd: stage, stdio: 'inherit' });
if (zipped.status !== 0) throw new Error(`zip failed with status ${zipped.status}`);
console.log(`Created ${artifact}`);
