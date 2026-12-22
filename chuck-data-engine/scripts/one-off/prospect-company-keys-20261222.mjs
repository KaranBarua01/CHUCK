// One-off (22 Dec 2026): add name_key and root_domain to coecleanerdb.Prospect_Company_DB and
// backfill them. Nothing is merged; rows that share a key are only counted.
// For a Cloudflare API sandbox run, this body is inlined after publicSuffixIcann.js and
// companyKeys.js with import/export keywords removed. tests/prospect-company-keys-one-off.test.mjs
// pins the SQL to migrations/coe-002-prospect-company-keys.sql.
// Rerunning is safe: missing columns only are added, and only empty keys are filled.

import { nameKey, rootDomain } from '../../src/features/coe/sheets/companyKeys.js';

export const KEY_TABLE = 'Prospect_Company_DB';
export const KEY_COLUMN_STATEMENTS = {
  name_key: 'ALTER TABLE Prospect_Company_DB ADD COLUMN name_key TEXT',
  root_domain: 'ALTER TABLE Prospect_Company_DB ADD COLUMN root_domain TEXT'
};
export const KEY_INDEX_STATEMENTS = [
  'CREATE INDEX IF NOT EXISTS Prospect_Company_DB_name_key ON Prospect_Company_DB(name_key)',
  'CREATE INDEX IF NOT EXISTS Prospect_Company_DB_root_domain ON Prospect_Company_DB(root_domain)'
];
const KEY_PAGE = 5000, KEY_ROWS_PER_UPDATE = 200, KEY_STATEMENTS_PER_BATCH = 25;
const keyLiteral = v => {
  if (v === null) return 'NULL';
  if (!/^[\p{L}\p{N} .-]{1,300}$/u.test(v)) throw new Error('Unsafe key value');
  return "'" + v.replace(/'/g, "''") + "'";
};

/** One UPDATE per chunk; COALESCE keeps any value already present. */
export function keyStatements(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i += KEY_ROWS_PER_UPDATE) {
    const part = rows.slice(i, i + KEY_ROWS_PER_UPDATE);
    for (const r of part) if (!Number.isSafeInteger(r.companyId) || r.companyId <= 0) throw new Error('Unsafe company id');
    const ids = part.map(r => r.companyId).join(',');
    const when = key => part.filter(r => r[key] !== null).map(r => `WHEN ${r.companyId} THEN ${keyLiteral(r[key])}`).join(' ');
    const sets = [];
    if (when('rootDomain')) sets.push(`root_domain = COALESCE(root_domain, CASE company_id ${when('rootDomain')} END)`);
    if (when('nameKey')) sets.push(`name_key = COALESCE(name_key, CASE company_id ${when('nameKey')} END)`);
    if (sets.length) out.push(`UPDATE Prospect_Company_DB SET ${sets.join(', ')} WHERE company_id IN (${ids})`);
  }
  return out;
}

export async function runProspectCompanyKeys({ queryCleaner, batchCleaner, log = () => {} }) {
  const columns = async () => (await queryCleaner(`SELECT name FROM pragma_table_info('${KEY_TABLE}')`)).map(r => r.name);
  const counts = async () => {
    const have = await columns();
    const r = (await queryCleaner(`SELECT COUNT(*) AS total, SUM(display_name<>'') AS named${have.includes('root_domain') ? ', SUM(root_domain IS NOT NULL) AS rootDomains' : ''}${have.includes('name_key') ? ', SUM(name_key IS NOT NULL) AS nameKeys' : ''} FROM ${KEY_TABLE}`))[0];
    return { columns: ['name_key', 'root_domain'].filter(c => have.includes(c)), total: r.total, named: r.named || 0, rootDomains: r.rootDomains || 0, nameKeys: r.nameKeys || 0 };
  };
  const before = await counts();
  log('before', before);
  if (!(await columns()).includes('domain_hash')) throw new Error('Prospect_Company_DB is missing');
  const missing = Object.keys(KEY_COLUMN_STATEMENTS).filter(c => !before.columns.includes(c));
  await batchCleaner([...missing.map(c => KEY_COLUMN_STATEMENTS[c]), ...KEY_INDEX_STATEMENTS]);

  const work = [];
  for (let last = 0; ;) {
    const page = await queryCleaner(`SELECT company_id, domain, display_name FROM ${KEY_TABLE} WHERE company_id > ${Number(last)} AND (root_domain IS NULL OR (name_key IS NULL AND display_name <> '')) ORDER BY company_id LIMIT ${KEY_PAGE}`);
    for (const r of page) work.push({ companyId: Number(r.company_id), rootDomain: rootDomain(r.domain), nameKey: nameKey(r.display_name) });
    if (page.length < KEY_PAGE) break;
    last = page.at(-1).company_id;
  }
  const statements = keyStatements(work);
  log('plan', { rowsToFill: work.length, rootDomains: work.filter(w => w.rootDomain).length, nameKeys: work.filter(w => w.nameKey).length, noRootDomain: work.filter(w => !w.rootDomain).length, statements: statements.length });
  for (let i = 0; i < statements.length; i += KEY_STATEMENTS_PER_BATCH) await batchCleaner(statements.slice(i, i + KEY_STATEMENTS_PER_BATCH));

  const after = await counts();
  const shared = async column => {
    const r = (await queryCleaner(`SELECT COUNT(*) AS groups, COALESCE(SUM(n), 0) AS rows FROM (SELECT COUNT(*) AS n FROM ${KEY_TABLE} WHERE ${column} IS NOT NULL GROUP BY ${column} HAVING COUNT(*) > 1)`))[0];
    const top = await queryCleaner(`SELECT ${column} AS key, COUNT(*) AS n FROM ${KEY_TABLE} WHERE ${column} IS NOT NULL GROUP BY ${column} HAVING COUNT(*) > 1 ORDER BY n DESC, key LIMIT 10`);
    return { groups: r.groups, rows: r.rows, top };
  };
  const report = { before, after, addedColumns: missing, filled: work.length, sharedRootDomain: await shared('root_domain'), sharedNameKey: await shared('name_key') };
  log('after', after);
  return report;
}
