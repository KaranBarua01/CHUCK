// Ensure Workers AI cannot be invoked outside the audited gateway.
// This check runs on every combined release in CI.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../src');
const excluded=path.join(base,'ai/usageAudit.js');
const offenders=[];
function scan(dir) {
  for (const item of fs.readdirSync(dir,{withFileTypes:true})) {
    const full=path.join(dir,item.name);
    if(item.isDirectory()) scan(full);
    else if(item.isFile() && /\.m?js$/.test(item.name) && full!==excluded) {
      const text=fs.readFileSync(full,'utf8');
      if (/\.AI\.run\s*\(/.test(text)) offenders.push(path.relative(base,full));
    }
  }
}
scan(base);
if (offenders.length) {
  console.error('FAIL: unaccounted Workers AI call sites:',offenders.join(', '));
  process.exitCode=1;
} else {
  console.log('PASS: all Workers AI calls route through src/ai/usageAudit.js');
}
