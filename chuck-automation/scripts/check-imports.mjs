import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

const src = path.join(root, "src");
const missing = [];

for (const file of walk(src)) {
  if (!file.endsWith(".js")) continue;

  const text = fs.readFileSync(file, "utf8");
  const importRegex = /from\s+["'](\.[^"']+)["']/g;

  for (const match of text.matchAll(importRegex)) {
    const target = path.resolve(
      path.dirname(file),
      match[1]
    );

    if (!fs.existsSync(target)) {
      missing.push(
        `${path.relative(root, file)} -> ${match[1]}`
      );
    }
  }
}

if (missing.length) {
  console.error("Missing relative imports:\n" + missing.join("\n"));
  process.exit(1);
}

console.log("PASS relative import integrity");

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walk(full);
    } else {
      yield full;
    }
  }
}
