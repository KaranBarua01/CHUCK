// One-off (22 Dec 2026): fill empty coecleanerdb.Prospect_Company_DB.display_name from
// injcoedb.COE_MASTER.company_name by domain_hash (read only): the most frequent non-empty trimmed
// name, ties going to the alphabetically first. Then work out name_key from it. Only empty values
// are filled; nothing is overwritten or merged. Rerunning is safe. No schema change.
// For a Cloudflare API sandbox run, this body is inlined after publicSuffixIcann.js and companyKeys.js
// with import/export keywords removed. Tests: tests/prospect-company-names-one-off.test.mjs.

import { nameKey } from '../../src/features/coe/sheets/companyKeys.js';

const NAMES_PAGE = 5000, NAMES_ROWS_PER_UPDATE = 100, NAMES_STATEMENTS_PER_BATCH = 20, HASHES_PER_READ = 500;

/** Most frequent name; ties go to the alphabetically first. */
export function pickName(counts) {
  let best = null;
  for (const [name, n] of counts) if (!best || n > best[1] || (n === best[1] && name < best[0])) best = [name, n];
  return best ? best[0] : null;
}
export const cleanName = v => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
export const textLiteral = v => {
  if (v === null || v === undefined) return 'NULL';
  const s = String(v);
  if (!s.length || s.length > 2000 || s.includes('\u0000')) throw new Error('Unsafe text value');
  return "'" + s.replace(/'/g, "''") + "'";
};

/** UPDATEs that only fill an empty display_name and a missing name_key. */
export function nameStatements(rows) {
  const out = [];
  for (let i = 0; i < rows.length; i += NAMES_ROWS_PER_UPDATE) {
    const part = rows.slice(i, i + NAMES_ROWS_PER_UPDATE);
    for (const r of part) if (!Number.isSafeInteger(r.companyId) || r.companyId <= 0) throw new Error('Unsafe id');
    const cases = key => part.filter(r => r[key] != null).map(r => `WHEN ${r.companyId} THEN ${textLiteral(r[key])}`).join(' ');
    const sets = [];
    if (cases('displayName')) sets.push(`display_name = CASE WHEN display_name = '' THEN COALESCE(CASE company_id ${cases('displayName')} END, '') ELSE display_name END`);
    if (cases('nameKey')) sets.push(`name_key = COALESCE(name_key, CASE company_id ${cases('nameKey')} END)`);
    if (sets.length) out.push(`UPDATE Prospect_Company_DB SET ${sets.join(', ')} WHERE company_id IN (${part.map(r => r.companyId).join(',')})`);
  }
  return out;
}

/** queryMaster is a read-only caller (SELECT only); queryCleaner reads, batchCleaner writes. */
export async function runProspectCompanyNames({ queryMaster, queryCleaner, batchCleaner, log = () => {} }) {
  const master = sql => { if (!/^\s*SELECT\s/i.test(sql) || /;\s*\S/.test(sql)) throw new Error('COE_MASTER is read-only here'); return queryMaster(sql); };
  const counts = async () => {
    const have = (await queryCleaner("SELECT name FROM pragma_table_info('Prospect_Company_DB')")).map(r => r.name);
    if (!have.includes('name_key')) throw new Error('Run prospect-company-keys first');
    const r = (await queryCleaner("SELECT COUNT(*) AS total, SUM(display_name<>'') AS named, SUM(name_key IS NOT NULL) AS nameKeys FROM Prospect_Company_DB"))[0];
    const shared = (await queryCleaner('SELECT COUNT(*) AS groups, COALESCE(SUM(n), 0) AS rows FROM (SELECT COUNT(*) AS n FROM Prospect_Company_DB WHERE name_key IS NOT NULL GROUP BY name_key HAVING COUNT(*) > 1)'))[0];
    return { total: r.total, named: r.named || 0, nameKeys: r.nameKeys || 0, sharedNameKeyGroups: shared.groups, sharedNameKeyRows: shared.rows };
  };
  const before = await counts();
  log('before', before);

  const rows = [];
  for (let last = 0; ;) {
    const page = await queryCleaner(`SELECT company_id, domain_hash, display_name, name_key FROM Prospect_Company_DB WHERE company_id > ${Number(last)} AND (display_name = '' OR name_key IS NULL) ORDER BY company_id LIMIT ${NAMES_PAGE}`);
    rows.push(...page);
    if (page.length < NAMES_PAGE) break;
    last = page.at(-1).company_id;
  }
  const names = new Map();
  const hashes = [...new Set(rows.filter(r => !String(r.display_name ?? '').trim()).map(r => r.domain_hash))];
  for (const h of hashes) if (!/^[0-9a-f]{32}$/.test(h)) throw new Error('Unsafe domain hash');
  for (let i = 0; i < hashes.length; i += HASHES_PER_READ) {
    const part = hashes.slice(i, i + HASHES_PER_READ).map(h => `'${h}'`).join(',');
    for (const r of await master(`SELECT domain_hash, trim(company_name) AS name, COUNT(*) AS n FROM COE_MASTER WHERE domain_hash IN (${part}) AND trim(coalesce(company_name, '')) <> '' GROUP BY domain_hash, trim(company_name)`)) {
      if (!names.has(r.domain_hash)) names.set(r.domain_hash, new Map());
      names.get(r.domain_hash).set(String(r.name), Number(r.n));
    }
  }
  const work = [];
  for (const r of rows) {
    const current = String(r.display_name ?? '').trim();
    const displayName = current ? null : (names.has(r.domain_hash) ? cleanName(pickName(names.get(r.domain_hash))) || null : null);
    const key = r.name_key == null ? nameKey(current || displayName) : null;
    if (displayName || key) work.push({ companyId: Number(r.company_id), displayName, nameKey: key });
  }
  const statements = nameStatements(work);
  log('plan', { rowsRead: rows.length, hashesLooked: hashes.length, hashesWithName: names.size, names: work.filter(w => w.displayName).length, nameKeys: work.filter(w => w.nameKey).length, statements: statements.length });
  for (let i = 0; i < statements.length; i += NAMES_STATEMENTS_PER_BATCH) await batchCleaner(statements.slice(i, i + NAMES_STATEMENTS_PER_BATCH));

  const after = await counts();
  log('after', after);
  const topShared = await queryCleaner('SELECT name_key AS key, COUNT(*) AS n FROM Prospect_Company_DB WHERE name_key IS NOT NULL GROUP BY name_key HAVING COUNT(*) > 1 ORDER BY n DESC, key LIMIT 10');
  return { before, after, filled: work.length, stillUnnamed: after.total - after.named, topSharedNameKeys: topShared.map(x => ({ key: x.key, n: x.n })) };
}
