import fs from "node:fs";

const wrangler = fs.readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
const cleaner = fs.readFileSync(new URL("../src/features/coe/coeCleaner.js", import.meta.url), "utf8");
const preparation = fs.readFileSync(new URL("../src/features/coe/cleaner/preparation.js", import.meta.url), "utf8");
const registry = fs.readFileSync(new URL("../src/features/registry.js", import.meta.url), "utf8");

const cleanerBridgeImport = /(?:from\s+["']\.\/coe-cleaner\/bridge\.js["']|import\(\s*["']\.\/coe-cleaner\/bridge\.js["']\s*\))/;
const preparationBridgeDependency = /(?:from\s+["'][^"']*bridge[^"']*["']|import\(\s*["'][^"']*bridge[^"']*["']\s*\)|\bwrkbook_info\b)/i;
if (cleanerBridgeImport.test(cleaner)) {
  throw new Error("Cleaner DB-direct architecture guard failed: coeCleaner.js imports the historical Bridge preparation path.");
}
if (preparationBridgeDependency.test(preparation)) {
  throw new Error("Cleaner DB-direct architecture guard failed: preparation.js depends on historical Bridge workbook state.");
}
if (!/getCleanerPreparationSnapshot/.test(cleaner) || !/getTruthSnapshot|resolveCleanerQfrScope/.test(preparation)) {
  throw new Error("Cleaner DB-direct architecture guard failed: QFR-only preparation is not wired.");
}
if (wrangler.includes('"CAR_ENABLED"') || wrangler.includes('"CAR_DESTINATION_TABLE"')) {
  throw new Error("Release must not configure CAR runtime variables.");
}
if (/import\s+car(?:Retry|Upsert)/.test(registry) || /\bcar(?:Retry|Upsert),/.test(registry)) {
  throw new Error("CAR_Upsert / Retry CAR_Upsert must not be registered in this release.");
}

console.log("PASS Cleaner architecture guard - active Cleaner is QFR/D1-only; historical Bridge workbook state is not in the runtime path");
