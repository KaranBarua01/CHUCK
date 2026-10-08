// Part 1 D1 readiness probe. It reads only sqlite_master and never writes data.
// No references to Chuck Phase 1 bindings or tables.
export const REQUIRED_TABLES = Object.freeze([
  'chmi_sources',
  'chmi_jobs',
  'chmi_documents',
  'chmi_evidence',
  'chmi_observations',
  'chmi_observation_evidence',
  'chmi_audit',
  'chmi_budget_daily',
]);

export async function inspectDatabaseSchema(database) {
  if (!database || typeof database.prepare !== 'function') {
    return { ready: false, missing: [...REQUIRED_TABLES], reason: 'unbound' };
  }
  const result = await database.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'chmi_%'"
  ).all();
  const available = new Set((result?.results ?? []).map((record) => record.name));
  const missing = REQUIRED_TABLES.filter((name) => !available.has(name));
  return { ready: missing.length === 0, missing, expected: REQUIRED_TABLES.length };
}
