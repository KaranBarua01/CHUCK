import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";

const roots = ["src", "scripts", "tests"];
const files = [];
for (const root of roots) walk(root);

let failures = 0;
for (const file of files.sort()) {
  const result = spawnSync(process.execPath, ["--check", file], {
    encoding: "utf8"
  });
  if (result.status !== 0) {
    failures += 1;
    console.error(`FAIL syntax: ${file}`);
    if (result.stderr) console.error(result.stderr.trim());
  }
}

if (failures) {
  console.error(`FAIL syntax integrity (${failures} file(s))`);
  process.exit(1);
}

console.log(`PASS syntax integrity (${files.length} JS/MJS files)`);

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) walk(path);
    else if (/\.(?:js|mjs)$/i.test(name)) files.push(relative(process.cwd(), path));
  }
}
