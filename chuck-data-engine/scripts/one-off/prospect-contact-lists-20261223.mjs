// One-off (Karan, 23 Dec 2026): create coecleanerdb.Prospect_Contact_research (the one approved
// V2 table) and split each existing combined company sheet into a linked contact list.
// The original sheet (its register row and its R2 JSON) is only read, never written.
// Self-contained on purpose: the body is pasted into the Cloudflare API sandbox, which cannot
// import modules. tests/prospect-contact-lists-one-off.test.mjs pins the SQL to
// migrations/coe-003-prospect-contact-research.sql and the domain rule to lynxContacts.
// Rerunning is safe: the table is created IF NOT EXISTS and a sheet already split is skipped.

export const CONTACT_MIGRATION_STATEMENTS = [
  "CREATE TABLE IF NOT EXISTS Prospect_Contact_research ( list_id INTEGER PRIMARY KEY AUTOINCREMENT, list_name TEXT NOT NULL, client_id INTEGER NOT NULL, campaign_id TEXT, delivery_id TEXT, prospected_by_user_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','cleaned','submitted','archived')), contact_count INTEGER NOT NULL DEFAULT 0, company_count INTEGER NOT NULL DEFAULT 0, source_company_list_ids TEXT NOT NULL DEFAULT '', company_ids TEXT NOT NULL DEFAULT '', r2_key TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1, cleaned_workbook_id INTEGER, created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) )",
  'CREATE INDEX IF NOT EXISTS Prospect_Contact_research_client ON Prospect_Contact_research(client_id, updated_at_utc)',
  'CREATE INDEX IF NOT EXISTS Prospect_Contact_research_campaign ON Prospect_Contact_research(campaign_id)',
  'CREATE INDEX IF NOT EXISTS Prospect_Contact_research_delivery ON Prospect_Contact_research(delivery_id)',
  'CREATE INDEX IF NOT EXISTS Prospect_Contact_research_prospected_by ON Prospect_Contact_research(prospected_by_user_id)',
  'CREATE INDEX IF NOT EXISTS Prospect_Contact_research_status ON Prospect_Contact_research(status)'
];
export const CONTACT_LIST_COLUMNS = ['list_id', 'list_name', 'client_id', 'campaign_id', 'delivery_id', 'prospected_by_user_id', 'status', 'contact_count', 'company_count', 'source_company_list_ids', 'company_ids', 'r2_key', 'version', 'cleaned_workbook_id', 'created_at_utc', 'updated_at_utc'];
const SHEET_KEY = id => `cleaner/lynx-sheets/${id}.json`;
const LIST_KEY = id => `cleaner/lynx-contact-lists/${id}.json`;

export function splitNormalizeDomain(input) {
  let v = String(input ?? '').trim().toLowerCase();
  if (!v) return '';
  if (v.includes('@') && !v.includes('/')) v = v.slice(v.lastIndexOf('@') + 1);
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(v) ? v : 'https://' + v).hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
    return host.includes('.') ? host : '';
  } catch { return ''; }
}
const sqlText = v => v === null || v === undefined ? 'NULL' : "'" + String(v).replace(/'/g, "''") + "'";
const sqlInt = v => { const n = Number(v); if (!Number.isSafeInteger(n)) throw new Error('Unsafe integer'); return String(n); };

/** The contact list built from one combined sheet: same rows, unticked rows and creator. */
export function listFromSheet(sheet, registerRow, now) {
  const c = sheet.contacts || {};
  const headers = (c.headers || []).map(h => String(h ?? '').trim().slice(0, 60)).slice(0, 40);
  const rows = (c.rows || []).map(r => headers.map((_, i) => String(r?.[i] ?? '').trim().slice(0, 500)));
  const excluded = [...new Set((c.excluded || []).filter(i => Number.isSafeInteger(i) && i >= 0 && i < rows.length))].sort((a, b) => a - b);
  const site = headers.findIndex(h => /^(website|company domain name|company website)$/i.test(h));
  const skip = new Set(excluded);
  const domains = site < 0 ? [] : [...new Set(rows.filter((_, i) => !skip.has(i)).map(r => splitNormalizeDomain(r[site])).filter(Boolean))];
  const by = sheet.createdBy || { name: '' };
  return {
    schema: 'LYNX_CONTACT_LIST/v1', listId: null, version: 1, name: String(sheet.name || 'Company sheet ' + sheet.sheetId).slice(0, 108) + ' · contacts',
    clientId: Number(registerRow.client_id), clientName: sheet.clientName || '', campaignId: sheet.campaignId || registerRow.campaign_id || null, deliveryId: null,
    status: 'DRAFT', archived: false, headers, rows, excluded, sourceCompanyListIds: [Number(registerRow.sheet_id)],
    companyIds: [], companyDomains: domains, companyCount: domains.length,
    cleanerJobId: null, cleanedWorkbookId: null, createdBy: by, createdAt: now, updatedBy: by, updatedAt: now,
    history: [{ at: now, by: 'LYNX (V2 split)', action: 'SPLIT_FROM_COMPANY_SHEET', fields: ['sheet ' + registerRow.sheet_id] }],
    splitFromSheetId: Number(registerRow.sheet_id), creditsUsed: Number.isSafeInteger(c.creditsUsed) ? c.creditsUsed : null
  };
}

/** Company IDs of the given websites, read from Prospect_Company_DB (never inserts); the same
 * lookup the contact-list service uses on create and save. */
export async function companyIdsForDomains(queryCleaner, domains) {
  const ids = new Set();
  for (let i = 0; i < domains.length; i += 90) {
    const part = domains.slice(i, i + 90);
    if (!part.length) continue;
    for (const r of await queryCleaner(`SELECT company_id FROM Prospect_Company_DB WHERE domain IN (${part.map(sqlText).join(',')})`)) {
      const n = Number(r.company_id);
      if (Number.isSafeInteger(n) && n > 0) ids.add(n);
    }
  }
  return [...ids].sort((a, b) => a - b);
}

/** queryCleaner(sql) returns rows (also for INSERT … RETURNING); batchCleaner(sqls) runs one
 * transaction; getObject(key) returns text or null; putObject(key, text) writes. */
export async function runContactListSplit({ queryCleaner, batchCleaner, getObject, putObject, log = () => {}, now = new Date().toISOString() }) {
  const tables = async () => (await queryCleaner("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('Prospect_Contact_research','Prospect_Company_research')")).map(r => r.name);
  const counts = async () => {
    const t = await tables();
    if (!t.includes('Prospect_Company_research')) throw new Error('Prospect_Company_research is missing');
    const sheets = (await queryCleaner("SELECT COUNT(*) AS n, SUM(status IN ('contacts_found','cleaned')) AS withContacts FROM Prospect_Company_research"))[0];
    const lists = t.includes('Prospect_Contact_research') ? (await queryCleaner('SELECT COUNT(*) AS n FROM Prospect_Contact_research'))[0].n : null;
    return { tableExists: t.includes('Prospect_Contact_research'), companySheets: sheets.n, sheetsWithContacts: sheets.withContacts || 0, contactLists: lists };
  };
  const before = await counts();
  log('before', before);
  if (!before.tableExists) await batchCleaner(CONTACT_MIGRATION_STATEMENTS);
  const cols = (await queryCleaner("SELECT name FROM pragma_table_info('Prospect_Contact_research') ORDER BY cid")).map(r => r.name);
  if (cols.join(',') !== CONTACT_LIST_COLUMNS.join(',')) throw new Error('Unexpected Prospect_Contact_research columns: ' + cols.join(','));

  const sheets = await queryCleaner("SELECT sheet_id, sheet_name, client_id, campaign_id, prospected_by_user_id, status FROM Prospect_Company_research WHERE status <> 'archived' ORDER BY sheet_id");
  const results = [];
  for (const row of sheets) {
    const id = Number(row.sheet_id);
    const already = await queryCleaner(`SELECT list_id FROM Prospect_Contact_research WHERE source_company_list_ids = ${sqlText(String(id))} AND list_name LIKE '% · contacts' LIMIT 1`);
    if (already.length) { results.push({ sheetId: id, skipped: 'already split', listId: Number(already[0].list_id) }); continue; }
    const text = await getObject(SHEET_KEY(id));
    if (!text) { results.push({ sheetId: id, skipped: 'sheet file missing' }); continue; }
    const sheet = JSON.parse(text);
    if (!sheet.contacts?.rows?.length) { results.push({ sheetId: id, skipped: 'no contacts' }); continue; }
    const { companyDomains, ...list } = listFromSheet(sheet, row, now);
    list.companyIds = await companyIdsForDomains(queryCleaner, companyDomains);
    const inserted = await queryCleaner(`INSERT INTO Prospect_Contact_research (list_name, client_id, campaign_id, delivery_id, prospected_by_user_id, status, contact_count, company_count, source_company_list_ids, company_ids, r2_key, created_at_utc, updated_at_utc) VALUES (${sqlText(list.name)}, ${sqlInt(list.clientId)}, ${sqlText(list.campaignId)}, NULL, ${sqlInt(row.prospected_by_user_id)}, 'draft', ${sqlInt(list.rows.length - list.excluded.length)}, ${sqlInt(list.companyCount)}, ${sqlText(String(id))}, ${sqlText(list.companyIds.join(','))}, '', ${sqlText(now)}, ${sqlText(now)}) RETURNING list_id`);
    list.listId = Number(inserted[0]?.list_id);
    if (!Number.isSafeInteger(list.listId) || list.listId <= 0) throw new Error('Could not register the contact list for sheet ' + id);
    try {
      await putObject(LIST_KEY(list.listId), JSON.stringify(list));
      await batchCleaner([`UPDATE Prospect_Contact_research SET r2_key = ${sqlText('coe/' + LIST_KEY(list.listId))} WHERE list_id = ${sqlInt(list.listId)}`]);
    } catch (e) {
      await batchCleaner([`DELETE FROM Prospect_Contact_research WHERE list_id = ${sqlInt(list.listId)}`]);
      throw e;
    }
    results.push({ sheetId: id, listId: list.listId, name: list.name, contacts: list.rows.length, excluded: list.excluded.length, companies: list.companyCount });
  }
  const after = await counts();
  log('after', after);
  return { before, after, results };
}
