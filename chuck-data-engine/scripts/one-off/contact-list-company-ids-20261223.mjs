// One-off (Karan, 23 Dec 2026): the V2 split copied each company sheet's full company_ids
// (121) onto its contact list. A contact list's company_ids must hold only the companies of
// its kept contacts' websites (53, 49 and 53 on the 3 split lists), as create and save compute.
// Corrects companyIds in each list's R2 JSON and company_ids in Prospect_Contact_research.
// Nothing else changes: not the rows, not the version, and never a company sheet.
// Self-contained on purpose (pasted into the Cloudflare API sandbox). The test pins the domain
// rule to lynxContacts and the lookup to the split one-off. Rerunning is a no-op.

const LIST_KEY = id => `cleaner/lynx-contact-lists/${id}.json`;
const sqlText = v => v === null || v === undefined ? 'NULL' : "'" + String(v).replace(/'/g, "''") + "'";
const sqlInt = v => { const n = Number(v); if (!Number.isSafeInteger(n)) throw new Error('Unsafe integer'); return String(n); };

export function fixNormalizeDomain(input) {
  let v = String(input ?? '').trim().toLowerCase();
  if (!v) return '';
  if (v.includes('@') && !v.includes('/')) v = v.slice(v.lastIndexOf('@') + 1);
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(v) ? v : 'https://' + v).hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
    return host.includes('.') ? host : '';
  } catch { return ''; }
}

/** Websites of the kept rows, the same columns and rule the contact-list service reads. */
export function keptDomains(list) {
  const headers = list.headers || [], site = headers.findIndex(h => /^(website|company domain name|company website)$/i.test(h));
  if (site < 0) return [];
  const skip = new Set(list.excluded || []);
  return [...new Set((list.rows || []).filter((_, i) => !skip.has(i)).map(r => fixNormalizeDomain(r[site])).filter(Boolean))];
}

async function idsFor(queryCleaner, domains) {
  const ids = new Set();
  for (let i = 0; i < domains.length; i += 90) {
    for (const r of await queryCleaner(`SELECT company_id FROM Prospect_Company_DB WHERE domain IN (${domains.slice(i, i + 90).map(sqlText).join(',')})`)) {
      const n = Number(r.company_id);
      if (Number.isSafeInteger(n) && n > 0) ids.add(n);
    }
  }
  return [...ids].sort((a, b) => a - b);
}

/** queryCleaner(sql) returns rows; batchCleaner(sqls) runs one transaction;
 * getObject(key) returns text or null; putObject(key, text) writes. */
export async function runCompanyIdsFix({ queryCleaner, batchCleaner, getObject, putObject, now = new Date().toISOString() }) {
  const lists = await queryCleaner("SELECT list_id, version, company_count, company_ids FROM Prospect_Contact_research WHERE status <> 'archived' ORDER BY list_id");
  const results = [];
  for (const row of lists) {
    const id = Number(row.list_id), text = await getObject(LIST_KEY(id));
    if (!text) { results.push({ listId: id, skipped: 'list file missing' }); continue; }
    const list = JSON.parse(text);
    if (Number(list.version) !== Number(row.version)) { results.push({ listId: id, skipped: 'register and file versions differ' }); continue; }
    const domains = keptDomains(list), ids = await idsFor(queryCleaner, domains);
    const before = { file: (list.companyIds || []).length, register: String(row.company_ids || '').split(',').filter(Boolean).length, companyCount: Number(row.company_count) };
    const same = (list.companyIds || []).join(',') === ids.join(',') && String(row.company_ids || '') === ids.join(',');
    if (same) { results.push({ listId: id, skipped: 'already correct', before, after: ids.length }); continue; }
    const latest = await queryCleaner(`SELECT version FROM Prospect_Contact_research WHERE list_id = ${sqlInt(id)}`);
    if (Number(latest[0]?.version) !== Number(list.version)) { results.push({ listId: id, skipped: 'saved meanwhile; run again' }); continue; }
    list.companyIds = ids;
    list.history = [...(list.history || []), { at: now, by: 'LYNX (V2 fix)', action: 'COMPANY_IDS_CORRECTED', fields: ['companyIds'] }].slice(-300);
    await putObject(LIST_KEY(id), JSON.stringify(list));
    await batchCleaner([`UPDATE Prospect_Contact_research SET company_ids = ${sqlText(ids.join(','))} WHERE list_id = ${sqlInt(id)} AND version = ${sqlInt(list.version)}`]);
    results.push({ listId: id, before, after: ids.length, domains: domains.length });
  }
  return { results };
}
