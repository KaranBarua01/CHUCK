#!/usr/bin/env node
/**
 * CHUCK Stage 1 schema-expansion guard (read-only).
 * Validates preserved migration blobs and demands a proposal for any new SQL
 * migration. Does not run SQL, change databases, deploy Workers, or delete data.
 *
 * Run: node scripts/check-architecture.mjs
 * Source: docs/architecture/stage1-migration-baseline.json
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const manifest = JSON.parse(readFileSync(join(root, 'docs/architecture/stage1-migration-baseline.json'), 'utf8'));
const baseline = manifest.grandfathered_sql_migrations || {};
const protectedTables = [
  'COE_MASTER', 'Contact_NA_DB', 'Email_NA_DB', 'cleaner_removal_grid',
  'hash_config', 'email_directory_grid', 'QBO_NA_DB',
  'COE_MASTER_DUPLICATE_BACKUP_20261004_V2', 'org_people',
  'account_team_mapping', 'sdr_reporting_mapping',
  'mapping_audit_log', 'qbo_records', 'qfr_refresh_runs'
];
const failures = [];
const error = (message) => failures.push(message);
const blobSha = (bytes) => createHash('sha1')
  .update('blob ' + bytes.length + '\0')
  .update(bytes).digest('hex');

let tracked;
try {
  tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root })
    .toString('utf8').split('\0').filter(Boolean);
} catch (e) {
  process.stderr.write('CHUCK architecture guard needs a Git checkout.\n');
  process.exit(2);
}
const migrationPath = /^(?:chuck-automation|chuck-data-engine)\/migrations\/.*\.sql$/i;
const trackedMigrations = tracked.filter(p => migrationPath.test(p));
const current = new Set(trackedMigrations);

for (const [path, expectedSha] of Object.entries(baseline)) {
  if (!current.has(path)) {
    error('Historical migration missing or renamed: ' + path);
    continue;
  }
  const actualSha = blobSha(readFileSync(join(root, path)));
  if (actualSha !== expectedSha)
    error('Historical migration modified in place: ' + path);
}

const protectedPattern = protectedTables.join('|');
const protectedWrite = new RegExp(
  '\\b(?:ALTER\\s+TABLE|DROP\\s+TABLE|INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+["\\[]?(' +
  protectedPattern + ')\\b', 'i'
);
const protectedIndex = new RegExp(
  '\\bCREATE\\s+(?:UNIQUE\\s+)?INDEX\\b[\\s\\S]*?\\bON\\s+["\\[]?(' +
  protectedPattern + ')\\b', 'i'
);
const protectedTrigger = new RegExp(
  '\\bCREATE\\s+TRIGGER\\b[\\s\\S]*?\\bON\\s+["\\[]?(' +
  protectedPattern + ')\\b', 'i'
);
const createTable = /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["\[]?([A-Za-z_][A-Za-z0-9_]*)/ig;
const mandatory = [
  'purpose', 'authoritative_source', 'writers', 'readers',
  'alternative_considered', 'retention', 'security',
  'rollback_plan', 'approved_by'
];

for (const path of trackedMigrations) {
  if (Object.prototype.hasOwnProperty.call(baseline, path)) continue;
  const source = readFileSync(join(root, path), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');
  if (/\bDROP\s+TABLE\b/i.test(source)) {
    error('DROP TABLE is Stage 4 only, not permitted by this gate: ' + path);
  }
  if (protectedWrite.test(source) || protectedIndex.test(source) || protectedTrigger.test(source)) {
    error('Migration would change protected original data or DDL: ' + path);
  }
  if (/\bchampionship_/i.test(source)) {
    error('New migration references retired Championship schema: ' + path);
  }
  const proposal = join(root, 'docs/architecture/schema-proposals',
    basename(path, '.sql') + '.json');
  if (!existsSync(proposal)) {
    error('New SQL migration lacks schema proposal: ' + path);
    continue;
  }
  let spec;
  try {
    spec = JSON.parse(readFileSync(proposal, 'utf8'));
  } catch {
    error('Invalid JSON schema proposal: ' + proposal);
    continue;
  }
  for (const field of mandatory) {
    const value = spec[field];
    if (value == null || value === '' || (Array.isArray(value) && value.length === 0))
      error('Missing proposal field ' + field + ' for ' + path);
  }
  const names = [...source.matchAll(createTable)].map(x => x[1]);
  if (names.length && (!Array.isArray(spec.tables) ||
    names.some(name => !spec.tables.includes(name)))) {
    error('CREATE TABLE names must all be declared in proposal: ' + path);
  }
  if (spec.approval_status !== 'APPROVED') {
    error('New migration requires reviewed approval_status=APPROVED: ' + path);
  }
}

if (failures.length) {
  process.stderr.write('CHUCK architecture guard FAILED (' + failures.length + ')\n');
  for (const failure of failures) process.stderr.write(' - ' + failure + '\n');
  process.exit(1);
}
process.stdout.write('CHUCK architecture guard PASS: ' +
  Object.keys(baseline).length + ' preserved migrations; ' +
  (trackedMigrations.length - Object.keys(baseline).length) +
  ' reviewed new SQL migrations.\n');
