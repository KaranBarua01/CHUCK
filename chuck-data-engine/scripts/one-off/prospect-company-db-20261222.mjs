// One-off (Karan, 22 Dec 2026): create coecleanerdb.Prospect_Company_DB and the saved-sheet register
// Prospect_Company_research, then seed Prospect_Company_DB once from
// chuck-intel-db.company_commodity_dictionary, which is only ever read.
// Self-contained on purpose: the body is pasted verbatim into the Cloudflare API sandbox, which
// cannot import modules. tests/prospect-company-db-one-off.test.mjs pins the SQL to
// migrations/coe-001-prospect-company-tables.sql and the domain rule to lynxContacts.normalizeDomain.
// Rerunning is safe: the table is created IF NOT EXISTS and rows are INSERT OR IGNORE by domain.

export const TABLE = 'Prospect_Company_DB';
export const MIGRATION_STATEMENTS = [
  "CREATE TABLE IF NOT EXISTS Prospect_Company_DB ( company_id INTEGER PRIMARY KEY AUTOINCREMENT, domain TEXT NOT NULL, domain_hash TEXT NOT NULL, display_name TEXT NOT NULL DEFAULT '', created_by_user_id INTEGER, created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), source TEXT NOT NULL DEFAULT 'LYNX_SHEET', commodity_dictionary_id INTEGER )",
  'CREATE UNIQUE INDEX IF NOT EXISTS Prospect_Company_DB_domain ON Prospect_Company_DB(domain)',
  'CREATE UNIQUE INDEX IF NOT EXISTS Prospect_Company_DB_domain_hash ON Prospect_Company_DB(domain_hash)',
  'CREATE INDEX IF NOT EXISTS Prospect_Company_DB_commodity_dictionary_id ON Prospect_Company_DB(commodity_dictionary_id)',
  "CREATE TABLE IF NOT EXISTS Prospect_Company_research ( sheet_id INTEGER PRIMARY KEY AUTOINCREMENT, sheet_name TEXT NOT NULL, client_id INTEGER NOT NULL, campaign_id TEXT, company_ids TEXT NOT NULL DEFAULT '', company_count INTEGER NOT NULL DEFAULT 0, prospected_by_user_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','contacts_found','cleaned','archived')), created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), cleaned_workbook_id INTEGER )",
  'CREATE INDEX IF NOT EXISTS Prospect_Company_research_client ON Prospect_Company_research(client_id, updated_at_utc)',
  'CREATE INDEX IF NOT EXISTS Prospect_Company_research_campaign ON Prospect_Company_research(campaign_id)',
  'CREATE INDEX IF NOT EXISTS Prospect_Company_research_prospected_by ON Prospect_Company_research(prospected_by_user_id)',
  'CREATE INDEX IF NOT EXISTS Prospect_Company_research_status ON Prospect_Company_research(status)'
];
export const REGISTER = 'Prospect_Company_research';
export const EXPECTED_REGISTER_COLUMNS = ['sheet_id', 'sheet_name', 'client_id', 'campaign_id', 'company_ids', 'company_count', 'prospected_by_user_id', 'status', 'created_at_utc', 'updated_at_utc', 'cleaned_workbook_id'];
export const EXPECTED_COLUMNS = ['company_id', 'domain', 'domain_hash', 'display_name', 'created_by_user_id', 'created_at_utc', 'source', 'commodity_dictionary_id'];
const PAGE = 5000, ROWS_PER_INSERT = 100, STATEMENTS_PER_BATCH = 25;

export function normalizeDomain(input) {
  let v = String(input ?? '').trim().toLowerCase();
  if (!v) return '';
  if (v.includes('@') && !v.includes('/')) v = v.slice(v.lastIndexOf('@') + 1);
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(v) ? v : 'https://' + v).hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
    return host.includes('.') ? host : '';
  } catch { return ''; }
}
export async function domainHash(domain) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(domain)));
  return [...digest.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Dictionary rows (ascending id) to one company per normalized domain; the lowest dictionary
 * id wins a duplicate. Domains are restricted to hostname characters so they can be written
 * as SQL literals safely. */
export async function planSeed(rows) {
  const byDomain = new Map(), duplicates = [], invalid = [];
  for (const r of [...rows].sort((a, b) => Number(a.id) - Number(b.id))) {
    const id = Number(r.id), domain = normalizeDomain(r.website);
    if (!Number.isSafeInteger(id) || id <= 0 || !/^[a-z0-9.-]{3,253}$/.test(domain)) { invalid.push({ id: r.id, website: String(r.website ?? '').slice(0, 120) }); continue; }
    if (byDomain.has(domain)) { duplicates.push({ domain, keptDictionaryId: byDomain.get(domain).dictionaryId, droppedDictionaryId: id }); continue; }
    byDomain.set(domain, { domain, hash: await domainHash(domain), dictionaryId: id });
  }
  return { companies: [...byDomain.values()], duplicates, invalid };
}

export function seedStatements(companies) {
  const out = [];
  for (let i = 0; i < companies.length; i += ROWS_PER_INSERT) {
    const values = companies.slice(i, i + ROWS_PER_INSERT).map(c => {
      if (!/^[a-z0-9.-]{3,253}$/.test(c.domain) || !/^[0-9a-f]{32}$/.test(c.hash) || !Number.isSafeInteger(c.dictionaryId)) throw new Error('Unsafe seed value');
      return `('${c.domain}','${c.hash}','',NULL,'COMMODITY_DICTIONARY',${c.dictionaryId})`;
    });
    out.push(`INSERT OR IGNORE INTO Prospect_Company_DB (domain, domain_hash, display_name, created_by_user_id, source, commodity_dictionary_id) VALUES ${values.join(',')}`);
  }
  return out;
}

/** queryIntel(sql) and queryCleaner(sql) return result rows; batchCleaner(sqls) runs the
 * statements as one transaction. Only SELECTs ever reach chuck-intel-db. */
export async function runProspectCompanySeed({ queryIntel, queryCleaner, batchCleaner, log = () => {} }) {
  const readIntel = sql => {
    if (!/^\s*SELECT\s/i.test(sql) || /;\s*\S/.test(sql)) throw new Error('chuck-intel-db is read-only here');
    return queryIntel(sql);
  };
  const counts = async () => {
    const tables = (await queryCleaner(`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('${TABLE}','${REGISTER}')`)).map(r => r.name);
    const exists = tables.includes(TABLE), registerExists = tables.includes(REGISTER);
    const sheets = registerExists ? (await queryCleaner(`SELECT COUNT(*) AS n FROM ${REGISTER}`))[0].n : 0;
    if (!exists) return { exists, registerExists, sheets, total: 0, fromDictionary: 0, fromSheets: 0, linked: 0 };
    const r = (await queryCleaner(`SELECT COUNT(*) AS total, SUM(source='COMMODITY_DICTIONARY') AS fromDictionary, SUM(source='LYNX_SHEET') AS fromSheets, SUM(commodity_dictionary_id IS NOT NULL) AS linked FROM ${TABLE}`))[0];
    return { exists, registerExists, sheets, total: r.total, fromDictionary: r.fromDictionary || 0, fromSheets: r.fromSheets || 0, linked: r.linked || 0 };
  };
  const before = await counts();
  log('before', before);
  if (!before.exists || !before.registerExists) await batchCleaner(MIGRATION_STATEMENTS);
  for (const [table, expected] of [[TABLE, EXPECTED_COLUMNS], [REGISTER, EXPECTED_REGISTER_COLUMNS]]) {
    const columns = (await queryCleaner(`SELECT name FROM pragma_table_info('${table}') ORDER BY cid`)).map(r => r.name);
    if (columns.join(',') !== expected.join(',')) throw new Error(`Unexpected ${table} columns: ` + columns.join(','));
  }

  const dictionaryTotal = (await readIntel('SELECT COUNT(*) AS n FROM company_commodity_dictionary'))[0].n;
  const rows = [];
  for (let last = 0; ;) {
    const page = await readIntel(`SELECT id, website FROM company_commodity_dictionary WHERE id > ${Number(last)} ORDER BY id LIMIT ${PAGE}`);
    rows.push(...page);
    if (page.length < PAGE) break;
    last = page.at(-1).id;
  }
  if (rows.length !== dictionaryTotal) throw new Error(`Read ${rows.length} dictionary rows, expected ${dictionaryTotal}`);
  const plan = await planSeed(rows);
  log('plan', { dictionaryRows: rows.length, companies: plan.companies.length, duplicateDomains: plan.duplicates.length, invalidWebsites: plan.invalid.length });

  const statements = seedStatements(plan.companies);
  for (let i = 0; i < statements.length; i += STATEMENTS_PER_BATCH) await batchCleaner(statements.slice(i, i + STATEMENTS_PER_BATCH));

  const after = await counts();
  log('after', after);
  const inserted = after.total - before.total;
  const alreadyPresent = plan.companies.length - (after.fromDictionary - before.fromDictionary);
  return { table: TABLE, dictionaryRows: rows.length, before, after, inserted, alreadyPresent, duplicates: plan.duplicates, invalid: plan.invalid };
}
