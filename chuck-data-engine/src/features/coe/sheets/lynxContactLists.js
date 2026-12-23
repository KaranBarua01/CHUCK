// ======================================================
// LYNX PROSPECT CONTACT LISTS (COE Workstation V2)
// ======================================================
// Register: coecleanerdb.Prospect_Contact_research, one row per contact list (Karan's one
// approved table, 23 Dec 2026). Contents: one JSON object per list at
// cleaner/lynx-contact-lists/<list_id>.json in the private `coe` bucket; there is no membership
// table. A list links to the company lists (Prospect_Company_research sheets) it came from.
// Visibility and edit rights are the same as company sheets. Every write is compare-and-swap
// on the JSON's etag plus an expectedVersion check, then mirrored to the register row.
// Until the table exists every route answers 503 CONTACT_LISTS_NOT_READY, so this code is safe
// to deploy before the migration.
// ======================================================

import { resolveLynxCleanerActor } from '../cleaner/lynxSource.js';
import { visibleSheetClients, canEditSheet } from './lynxSheets.js';
import { normalizeDomain, RAW_HEADERS } from '../contacts/lynxContacts.js';
import { loadRemovalGridSnapshot } from '../data/removalGrid.js';
import { normalizeContactEmail } from '../data/contactIdentity.js';
import { readLynxCleanerJob, submitLynxCleanerJob, lynxCleanerImportState } from '../cleaner/lynxSource.js';

export const LYNX_CONTACT_LISTS_PREFIX = '/v1/coe/lynx-contact-lists/';
export const CONTACT_LIST_ROOT = 'cleaner/lynx-contact-lists/';
const REGISTER = 'Prospect_Contact_research';
const SHEETS = 'Prospect_Company_research';
const MAX_ROWS = 10000, MAX_COLUMNS = 40, MAX_CELL = 500, MAX_BYTES = 8 * 1024 * 1024;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const clean = v => String(v ?? '').trim();
const positive = v => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null;
const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
const fail = (error, status, code) => Object.assign(new Error(error), { status, code });
const keyOf = listId => `${CONTACT_LIST_ROOT}${listId}.json`;
const revisionKey = (listId, version) => `${CONTACT_LIST_ROOT}${listId}/revisions/${version}.json`;
const REVISION_EVERY_MS = 10 * 60 * 1000, MAX_REVISIONS = 200;
const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const marks = n => Array(n).fill('?').join(',');

function equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length < 32 || b.length < 32 || a.length > 256 || b.length > 256) return false;
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

export async function contactListsReady(env) {
  try { return !!(await env.COE_CLEANER_DB?.prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='${REGISTER}'`).first())?.ok; }
  catch { return false; }
}

/** Default list name in the live Cleaner's format: Client_YYYY_Month_N[_Campaign], N being the
 * Monday-start week of the month in IST (the campaign ID rule). */
export function defaultListName(clientName, campaignTitle = '', now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 3600e3);
  const y = ist.getUTCFullYear(), m = ist.getUTCMonth(), d = ist.getUTCDate();
  const firstDow = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7;
  const week = Math.floor((d - 1 + firstDow) / 7) + 1;
  const part = s => clean(s).replace(/[^A-Za-z0-9&]+/g, '_').replace(/^_+|_+$/g, '');
  return [part(clientName), y, MONTHS[m], week, part(campaignTitle)].filter(Boolean).join('_').slice(0, 120);
}

function table(input) {
  const headers = Array.isArray(input?.headers) ? input.headers.map(h => clean(h).slice(0, 60)) : [...RAW_HEADERS];
  if (!headers.length || headers.length > MAX_COLUMNS) throw fail('A contact list has 1 to ' + MAX_COLUMNS + ' columns.', 400);
  const raw = input?.rows ?? [];
  if (!Array.isArray(raw)) throw fail('Invalid rows.', 400);
  if (raw.length > MAX_ROWS) throw fail('At most ' + MAX_ROWS.toLocaleString() + ' rows per contact list.', 413);
  const rows = raw.map(r => { if (!Array.isArray(r)) throw fail('Invalid rows.', 400); return headers.map((_, i) => clean(r[i]).slice(0, MAX_CELL)); });
  const ex = input?.excluded ?? [];
  if (!Array.isArray(ex) || ex.length > rows.length) throw fail('Invalid excluded rows.', 400);
  const excluded = [...new Set(ex)];
  if (excluded.some(i => !Number.isSafeInteger(i) || i < 0 || i >= rows.length)) throw fail('Invalid excluded rows.', 400);
  return { headers, rows, excluded: excluded.sort((a, b) => a - b) };
}

/** Source company lists must be real company sheets of the same client. */
async function sourceLists(env, clientId, value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 50) throw fail('Invalid source company lists.', 400);
  const ids = [...new Set(value.map(positive))];
  if (ids.some(i => !i)) throw fail('Invalid source company lists.', 400);
  if (!ids.length) return [];
  const { results } = await env.COE_CLEANER_DB.prepare(`SELECT sheet_id, client_id FROM ${SHEETS} WHERE sheet_id IN (${marks(ids.length)})`).bind(...ids).all();
  const found = new Map((results || []).map(r => [Number(r.sheet_id), Number(r.client_id)]));
  if (ids.some(i => found.get(i) !== clientId)) throw fail('A source company list belongs to another client or does not exist.', 400);
  return ids.sort((a, b) => a - b);
}

/** Company IDs of the list's websites, read from Prospect_Company_DB (never inserts). */
async function companyIdsOf(env, headers, rows, excluded) {
  const site = headers.findIndex(h => /^(website|company domain name|company website)$/i.test(h));
  if (site < 0) return { companyIds: [], domains: 0 };
  const skip = new Set(excluded);
  const domains = [...new Set(rows.filter((_, i) => !skip.has(i)).map(r => normalizeDomain(r[site])).filter(Boolean))];
  const ids = new Set();
  for (const part of chunks(domains, 90)) {
    const { results } = await env.COE_CLEANER_DB.prepare(`SELECT company_id FROM Prospect_Company_DB WHERE domain IN (${marks(part.length)})`).bind(...part).all().catch(() => ({ results: [] }));
    for (const r of results || []) if (positive(r.company_id)) ids.add(Number(r.company_id));
  }
  return { companyIds: [...ids].sort((a, b) => a - b), domains: domains.length };
}

/** Fingerprint of the rows a clean ran on: headers plus the kept rows, as stored. */
export async function rowsKey(list) {
  const skip = new Set(list.excluded || []);
  const body = JSON.stringify([list.headers || [], (list.rows || []).filter((_, i) => !skip.has(i))]);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** A clean counts only for the exact rows it ran on; any later edit makes it out of date. */
const cleanedCurrent = async list => !!list.cleaned && await rowsKey(list) === list.cleaned.rowsKey;
async function cleanerRun(env, actor, list, jobId) {
  const job = await readLynxCleanerJob(env, clean(jobId));
  if (!job || Number(job.runSettings?.clientId) !== list.clientId || !['READY', 'SAVED'].includes(job.status) || !job.summary) throw fail('That Cleaner run is not a finished clean for this client.', 400);
  if (job.owner?.slackMemberId !== actor.slackMemberId && !canEditSheet(actor, list)) throw fail('Only the person who cleaned, the list creator, COE ATL/TL or a Super Admin can use this clean.', 403);
  return job;
}
const registerStatus = list => list.archived ? 'archived' : list.status.toLowerCase();
async function syncRegister(env, list) {
  await env.COE_CLEANER_DB.prepare(`UPDATE ${REGISTER} SET list_name=?, campaign_id=?, delivery_id=?, status=?, contact_count=?, company_count=?, source_company_list_ids=?, company_ids=?, version=?, cleaned_workbook_id=?, updated_at_utc=? WHERE list_id=?`)
    .bind(list.name, list.campaignId || null, list.deliveryId || null, registerStatus(list), list.rows.length - list.excluded.length, list.companyCount, list.sourceCompanyListIds.join(','), list.companyIds.join(','), list.version, list.cleanedWorkbookId || null, list.updatedAt, list.listId).run();
}
async function store(env, list, etag) {
  const body = JSON.stringify(list);
  if (body.length > MAX_BYTES) throw fail('The contact list is too large to save.', 413);
  const ok = await env.CHUCK_COE_CV_R2.put(keyOf(list.listId), body, { httpMetadata: { contentType: 'application/json' }, ...(etag ? { onlyIf: { etagMatches: etag } } : { onlyIf: { etagDoesNotMatch: '*' } }) });
  if (!ok) throw fail('Someone else saved this contact list. Reload it before continuing.', 409);
  await syncRegister(env, list);
  return list;
}
async function load(env, actor, id) {
  const listId = positive(id);
  const row = listId ? await env.COE_CLEANER_DB.prepare(`SELECT list_id, client_id FROM ${REGISTER} WHERE list_id=? LIMIT 1`).bind(listId).first() : null;
  const client = row && (await visibleSheetClients(env, actor)).find(c => c.clientId === Number(row.client_id));
  if (!client) throw fail('Contact list not found.', 404);
  const object = await env.CHUCK_COE_CV_R2.get(keyOf(listId));
  if (!object) throw fail('Contact list not found.', 404);
  return { list: JSON.parse(await object.text()), etag: object.etag, client };
}
const stamp = actor => ({ slackMemberId: actor.slackMemberId, userId: actor.userId, name: actor.name, superAdmin: !!actor.superAdmin });
const publicList = async (list, actor) => ({ ...list, cleanedCurrent: await cleanedCurrent(list), createdBy: { name: list.createdBy?.name || '' }, updatedBy: { name: list.updatedBy?.name || '' }, history: (list.history || []).map(h => ({ at: h.at, by: h.by, action: h.action, fields: h.fields })), canEdit: canEditSheet(actor, list) });

async function list(env, actor, q) {
  const clients = new Map((await visibleSheetClients(env, actor)).map(c => [c.clientId, c.name]));
  let ids = [...clients.keys()];
  const want = positive(q.get('clientId'));
  if (q.get('clientId') !== null) { if (!want || !clients.has(want)) return []; ids = [want]; }
  if (!ids.length) return [];
  const rows = [], sheet = positive(q.get('companyListId')), campaign = clean(q.get('campaignId'));
  for (const part of chunks(ids, 90)) {
    const filters = [`client_id IN (${marks(part.length)})`, q.get('archived') === '1' ? "status='archived'" : "status<>'archived'"], args = [...part];
    if (campaign) { filters.push('campaign_id=?'); args.push(campaign.slice(0, 80)); }
    if (sheet) { filters.push("(','||source_company_list_ids||',') LIKE ?"); args.push('%,' + sheet + ',%'); }
    const { results } = await env.COE_CLEANER_DB.prepare(`SELECT * FROM ${REGISTER} WHERE ${filters.join(' AND ')} ORDER BY updated_at_utc DESC LIMIT 500`).bind(...args).all();
    rows.push(...(results || []));
  }
  const people = new Map(), uids = [...new Set(rows.map(r => Number(r.prospected_by_user_id)).filter(positive))];
  for (const part of chunks(uids, 90)) {
    const { results } = await env.CHUCK_DATA_DB.prepare(`SELECT user_id, display_name FROM user_registry WHERE user_id IN (${marks(part.length)})`).bind(...part).all();
    for (const p of results || []) people.set(Number(p.user_id), clean(p.display_name));
  }
  return rows.sort((a, b) => String(b.updated_at_utc).localeCompare(String(a.updated_at_utc))).map(r => ({
    listId: Number(r.list_id), name: r.list_name, clientId: Number(r.client_id), clientName: clients.get(Number(r.client_id)) || '', campaignId: r.campaign_id || null, deliveryId: r.delivery_id || null,
    status: r.status, contactCount: Number(r.contact_count || 0), companyCount: Number(r.company_count || 0),
    sourceCompanyListIds: String(r.source_company_list_ids || '').split(',').map(Number).filter(positive),
    prospectedBy: people.get(Number(r.prospected_by_user_id)) || '', version: Number(r.version || 1), cleanedWorkbookId: positive(r.cleaned_workbook_id), createdAt: r.created_at_utc, updatedAt: r.updated_at_utc
  }));
}

async function uniqueName(env, clientId, name, exceptId = 0) {
  let n = 1, candidate = name;
  while (await env.COE_CLEANER_DB.prepare(`SELECT 1 AS x FROM ${REGISTER} WHERE client_id=? AND list_name=? AND list_id<>? LIMIT 1`).bind(clientId, candidate, exceptId).first()) { n++; candidate = (name.slice(0, 112) + ' (' + n + ')'); if (n > 50) break; }
  return candidate;
}

export async function createContactList(env, actor, input, { now = new Date(), historyAction = 'CREATED', extra = {} } = {}) {
  const client = (await visibleSheetClients(env, actor)).find(c => c.clientId === positive(input?.clientId));
  if (!client) throw fail('You are not on this client\'s COE team.', 403);
  const t = table(input);
  const sources = await sourceLists(env, client.clientId, input?.sourceCompanyListIds);
  const ids = await companyIdsOf(env, t.headers, t.rows, t.excluded);
  const at = now.toISOString(), who = stamp(actor);
  const name = await uniqueName(env, client.clientId, clean(input?.name).slice(0, 120) || defaultListName(client.name, input?.campaignTitle, now));
  const list = {
    schema: 'LYNX_CONTACT_LIST/v1', listId: null, version: 1, name, clientId: client.clientId, clientName: client.name,
    campaignId: clean(input?.campaignId).slice(0, 80) || null, deliveryId: clean(input?.deliveryId).slice(0, 180) || null,
    status: 'DRAFT', archived: false, ...t, sourceCompanyListIds: sources, companyIds: ids.companyIds, companyCount: ids.domains,
    cleanerJobId: null, cleanedWorkbookId: null, createdBy: who, createdAt: at, updatedBy: who, updatedAt: at,
    history: [{ at, by: who.name, action: historyAction }], ...extra
  };
  const row = await env.COE_CLEANER_DB.prepare(`INSERT INTO ${REGISTER} (list_name, client_id, campaign_id, delivery_id, prospected_by_user_id, status, contact_count, company_count, source_company_list_ids, company_ids, r2_key, created_at_utc, updated_at_utc) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING list_id`)
    .bind(list.name, list.clientId, list.campaignId, list.deliveryId, actor.userId, 'draft', t.rows.length - t.excluded.length, ids.domains, sources.join(','), ids.companyIds.join(','), '', at, at).first();
  list.listId = positive(row?.list_id);
  if (!list.listId) throw fail('Could not register the contact list.', 500);
  await env.COE_CLEANER_DB.prepare(`UPDATE ${REGISTER} SET r2_key=? WHERE list_id=?`).bind('coe/' + keyOf(list.listId), list.listId).run();
  try { return await store(env, list, null); }
  catch (e) { await env.COE_CLEANER_DB.prepare(`DELETE FROM ${REGISTER} WHERE list_id=? AND status='draft' AND created_at_utc=?`).bind(list.listId, at).run().catch(() => {}); throw e; }
}

async function change(env, actor, action, input) {
  const { list, etag } = await load(env, actor, input?.listId);
  if (!canEditSheet(actor, list)) throw fail('Only the creator, COE ATL/TL or a Super Admin can change this contact list.', 403);
  if (Number(input?.expectedVersion) !== list.version) throw fail('Someone else saved this contact list. Reload it before continuing.', 409);
  const next = structuredClone(list), now = new Date().toISOString(), p = input?.patch || {}, fields = [];
  if (action === 'save') {
    if (list.archived) throw fail('Restore the contact list before editing.', 409);
    if (p.name !== undefined) { next.name = await uniqueName(env, list.clientId, clean(p.name).slice(0, 120) || list.name, list.listId); fields.push('name'); }
    if (p.campaignId !== undefined) { next.campaignId = clean(p.campaignId).slice(0, 80) || null; fields.push('campaignId'); }
    if (p.deliveryId !== undefined) { next.deliveryId = clean(p.deliveryId).slice(0, 180) || null; fields.push('deliveryId'); }
    if (p.rows !== undefined || p.headers !== undefined || p.excluded !== undefined) {
      Object.assign(next, table({ headers: p.headers ?? list.headers, rows: p.rows ?? list.rows, excluded: p.excluded ?? (p.rows !== undefined ? [] : list.excluded) }));
      const ids = await companyIdsOf(env, next.headers, next.rows, next.excluded);
      next.companyIds = ids.companyIds; next.companyCount = ids.domains;
      if (next.status === 'CLEANED' || next.status === 'SUBMITTED') next.status = 'DRAFT';
      await keepRevision(env, list, next, 'edits');
      fields.push('rows');
    }
    if (p.sourceCompanyListIds !== undefined) { next.sourceCompanyListIds = await sourceLists(env, list.clientId, p.sourceCompanyListIds); fields.push('sourceCompanyListIds'); }
    if (p.cleanerJobId !== undefined) {
      // Sent with the rows the clean ran on, so the recorded fingerprint is of exactly those rows.
      if (p.rows === undefined) throw fail('Send the cleaned rows with the Cleaner run.', 400);
      const job = await cleanerRun(env, actor, next, p.cleanerJobId);
      next.cleanerJobId = job.jobId;
      next.cleaned = { jobId: job.jobId, rowsKey: await rowsKey(next), at: now, by: actor.name, summary: { callRows: Number(job.summary.callRows || 0), emailRows: Number(job.summary.emailRows || 0), workbookFileName: clean(job.summary.workbookFileName), csvFileName: clean(job.summary.csvFileName), tag: clean(job.summary.tag) } };
      next.status = 'CLEANED';
      fields.push('cleaned');
    }
  } else next.archived = action === 'archive';
  next.version = list.version + 1; next.updatedAt = now; next.updatedBy = stamp(actor);
  next.history = [...(list.history || []), { at: now, by: actor.name, action: action === 'save' ? 'SAVED' : action === 'archive' ? 'ARCHIVED' : 'RESTORED', fields }].slice(-300);
  return store(env, next, etag);
}

/** The Cleaner's own removal rules (the ones COE Reuse applies), per email, so Add Contacts
 * can show who would be removed before anyone is added. Nothing is written. */
async function eligibility(env, actor, input) {
  const clientId = positive(input?.clientId);
  if (!clientId || !(await visibleSheetClients(env, actor)).some(c => c.clientId === clientId)) throw fail('You are not on this client\'s COE team.', 403);
  if (!Array.isArray(input?.emails)) throw fail('Invalid emails.', 400);
  if (input.emails.length > MAX_ROWS) throw fail('At most ' + MAX_ROWS.toLocaleString() + ' emails per check.', 413);
  const emails = [...new Set(input.emails.map(normalizeContactEmail).filter(Boolean))];
  const snap = await loadRemovalGridSnapshot(env.CHUCK_DATA_DB, emails);
  const pick = set => emails.filter(e => set.has(e));
  return { checked: emails.length, qbo: pick(snap.qboEmails), wrongNumber: pick(snap.callUnusableEmails), bounced: pick(snap.hardBounceEmails) };
}

/** Keeps a copy of the list as it was (its own version) in private R2 and notes it on the list.
 * Rows edits keep at most one copy per 10 minutes; submit and restore always keep one.
 * Copies are never deleted; the index on the list keeps the latest 200. */
async function keepRevision(env, from, next, reason, { always = false } = {}) {
  const last = (from.revisions || []).at(-1);
  if (last?.version === from.version) return;
  if (!always && last && Date.now() - Date.parse(last.at) < REVISION_EVERY_MS) return;
  const at = new Date().toISOString(), contacts = from.rows.length - from.excluded.length;
  await env.CHUCK_COE_CV_R2.put(revisionKey(from.listId, from.version), JSON.stringify({ listId: from.listId, version: from.version, at: from.updatedAt, keptAt: at, reason, name: from.name, headers: from.headers, rows: from.rows, excluded: from.excluded }), { httpMetadata: { contentType: 'application/json' } });
  next.revisions = [...(from.revisions || []), { version: from.version, at, savedAt: from.updatedAt, by: from.updatedBy?.name || '', reason, contacts }].slice(-MAX_REVISIONS);
}
async function readRevision(env, actor, id, version) {
  const { list } = await load(env, actor, id);
  const v = positive(version);
  if (!v || !(list.revisions || []).some(r => r.version === v)) throw fail('Revision not found.', 404);
  const object = await env.CHUCK_COE_CV_R2.get(revisionKey(list.listId, v));
  if (!object) throw fail('Revision not found.', 404);
  return { list, revision: JSON.parse(await object.text()) };
}
/** Restoring a revision is a new save of its rows: the current rows are kept as a revision first. */
async function restoreRevision(env, actor, input) {
  const { list, revision } = await readRevision(env, actor, input?.listId, input?.revision);
  const { etag } = await load(env, actor, list.listId);
  if (!canEditSheet(actor, list)) throw fail('Only the creator, COE ATL/TL or a Super Admin can change this contact list.', 403);
  if (list.archived) throw fail('Restore the contact list before editing.', 409);
  if (Number(input?.expectedVersion) !== list.version) throw fail('Someone else saved this contact list. Reload it before continuing.', 409);
  const next = structuredClone(list), now = new Date().toISOString();
  Object.assign(next, table({ headers: revision.headers, rows: revision.rows, excluded: revision.excluded }));
  const ids = await companyIdsOf(env, next.headers, next.rows, next.excluded);
  next.companyIds = ids.companyIds; next.companyCount = ids.domains;
  if (next.status === 'CLEANED' || next.status === 'SUBMITTED') next.status = 'DRAFT';
  await keepRevision(env, list, next, 'before restoring version ' + revision.version, { always: true });
  next.version = list.version + 1; next.updatedAt = now; next.updatedBy = stamp(actor);
  next.history = [...(list.history || []), { at: now, by: actor.name, action: 'RESTORED_REVISION', fields: ['rows', 'version ' + revision.version] }].slice(-300);
  return store(env, next, etag);
}

/** Lookup: fills blanks from COE_MASTER for the emails the list already holds. Read-only,
 * matched on the normalized email index; only the emails sent are answered. */
async function lookupMaster(env, actor, input) {
  const clientId = positive(input?.clientId);
  if (!clientId || !(await visibleSheetClients(env, actor)).some(c => c.clientId === clientId)) throw fail('You are not on this client\'s COE team.', 403);
  if (!Array.isArray(input?.emails)) throw fail('Invalid emails.', 400);
  if (input.emails.length > MAX_ROWS) throw fail('At most ' + MAX_ROWS.toLocaleString() + ' emails per lookup.', 413);
  const emails = [...new Set(input.emails.map(normalizeContactEmail).filter(Boolean))], rows = [];
  for (const part of chunks(emails, 90)) {
    const { results } = await env.CHUCK_DATA_DB.prepare(`SELECT LOWER(TRIM(email_id)) AS email, first_name, last_name, job_title, company_name, company_domain_name, contact_phone, contact_e164, company_phone, company_e164, linkedin_url, state, country FROM COE_MASTER WHERE LOWER(TRIM(email_id)) IN (${marks(part.length)})`).bind(...part).all();
    for (const r of results || []) rows.push(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, clean(v).slice(0, MAX_CELL)])));
  }
  return { checked: emails.length, rows };
}

/** Submit delivery: the only step that posts to #new_sheet and imports. Refuses an out-of-date
 * clean. The submission is claimed on the list (etag-guarded) before anything is posted, so a
 * double click or a retry never posts twice; a claim left by a failed run is finished on retry. */
async function submitList(env, actor, input) {
  const { list, etag } = await load(env, actor, input?.listId);
  if (!canEditSheet(actor, list)) throw fail('Only the creator, COE ATL/TL or a Super Admin can submit this contact list.', 403);
  if (list.archived) throw fail('Restore the contact list before submitting.', 409);
  if (!list.cleaned) throw fail('Clean the contact list before submitting.', 409);
  if (!(await cleanedCurrent(list))) throw fail('The cleaned output is out of date: the list changed after cleaning. Clean again before submitting.', 409, 'STALE_OUTPUT');
  if (list.submission?.jobId === list.cleaned.jobId && list.submission.state === 'SUBMITTED') return list;
  const retry = list.submission?.jobId === list.cleaned.jobId && list.submission.state === 'SUBMITTING';
  if (!retry && Number(input?.expectedVersion) !== list.version) throw fail('Someone else saved this contact list. Reload it before continuing.', 409);
  const job = await cleanerRun(env, actor, list, list.cleaned.jobId);
  const now = new Date().toISOString(), deliveryId = clean(input?.deliveryId).slice(0, 180) || list.deliveryId || null;
  let claimed = list, claimEtag = etag;
  if (!retry) {
    claimed = { ...structuredClone(list), version: list.version + 1, updatedAt: now, updatedBy: stamp(actor), deliveryId,
      submission: { state: 'SUBMITTING', jobId: job.jobId, at: now, by: actor.name, deliveryId, campaignId: list.campaignId || null, workbookFileName: list.cleaned.summary.workbookFileName, csvFileName: list.cleaned.summary.csvFileName } };
    await keepRevision(env, list, claimed, 'submitted', { always: true });
    await store(env, claimed, etag);
    claimEtag = (await env.CHUCK_COE_CV_R2.get(keyOf(list.listId)))?.etag;
  }
  await submitLynxCleanerJob(env, job);
  const done = { ...structuredClone(claimed), status: 'SUBMITTED', version: claimed.version + 1, updatedAt: new Date().toISOString(), updatedBy: stamp(actor),
    submission: { ...claimed.submission, state: 'SUBMITTED', submittedAt: new Date().toISOString() } };
  done.history = [...(claimed.history || []), { at: done.updatedAt, by: actor.name, action: 'SUBMITTED', fields: ['submission'] }].slice(-300);
  return store(env, done, claimEtag);
}

/** Fills the cleaned workbook ID once the submitted clean's COE import has finished (read, never taken from the browser). */
async function refreshWorkbook(env, list, etag) {
  if (list.submission?.state !== 'SUBMITTED' || list.cleanedWorkbookId) return list;
  const state = await lynxCleanerImportState(env, list.submission.jobId).catch(() => null);
  const id = state?.status === 'COMPLETED' ? positive(state.canonicalWorkbookId) : null;
  if (!id) return list;
  return store(env, { ...structuredClone(list), cleanedWorkbookId: id, version: list.version + 1 }, etag).catch(() => list);
}

async function json(request) {
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) throw fail('JSON required', 415);
  const raw = await request.text();
  if (raw.length > MAX_BYTES) throw fail('Request too large', 413);
  try { return JSON.parse(raw); } catch { throw fail('Invalid JSON', 400); }
}

export async function serveLynxContactLists(request, env) {
  if (!equal(request.headers.get('x-chuck-insights-token'), env.CHUCK_QBO_INSIGHTS_TOKEN)) return reply({ ok: false, error: 'Not found' }, 404);
  if (!env.CHUCK_COE_CV_R2?.put || !env.COE_CLEANER_DB?.prepare || !env.CHUCK_DATA_DB?.prepare) return reply({ ok: false, error: 'Contact lists unavailable' }, 503);
  const url = new URL(request.url), action = url.pathname.slice(LYNX_CONTACT_LISTS_PREFIX.length);
  try {
    const actor = await resolveLynxCleanerActor(env, clean(request.headers.get('x-lynx-session-hash')));
    if (!actor) return reply({ ok: false, error: 'Verified COE team member or Super Admin required' }, 403);
    if (!await contactListsReady(env)) return reply({ ok: false, code: 'CONTACT_LISTS_NOT_READY', error: 'Contact lists are not switched on yet.' }, 503);
    if (action === 'list' && request.method === 'GET') return reply({ ok: true, lists: await list(env, actor, url.searchParams) });
    if (action === 'get' && request.method === 'GET') { const { list: l, etag } = await load(env, actor, url.searchParams.get('id')); return reply({ ok: true, list: await publicList(await refreshWorkbook(env, l, etag), actor) }); }
    if (action === 'create' && request.method === 'POST') return reply({ ok: true, list: await publicList(await createContactList(env, actor, await json(request)), actor) });
    if (action === 'eligibility' && request.method === 'POST') return reply({ ok: true, ...(await eligibility(env, actor, await json(request))) });
    if (action === 'lookup-master' && request.method === 'POST') return reply({ ok: true, ...(await lookupMaster(env, actor, await json(request))) });
    if (action === 'revision' && request.method === 'GET') { const { revision } = await readRevision(env, actor, url.searchParams.get('id'), url.searchParams.get('version')); return reply({ ok: true, revision }); }
    if (action === 'restore-revision' && request.method === 'POST') return reply({ ok: true, list: await publicList(await restoreRevision(env, actor, await json(request)), actor) });
    if (action === 'submit' && request.method === 'POST') return reply({ ok: true, list: await publicList(await submitList(env, actor, await json(request)), actor) });
    if (['save', 'archive', 'restore'].includes(action) && request.method === 'POST') return reply({ ok: true, list: await publicList(await change(env, actor, action, await json(request)), actor) });
    return reply({ ok: false, error: 'Not found' }, 404);
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (status === 500) console.error('LYNX contact lists request failed:', String(error?.message || error).slice(0, 200));
    return reply({ ok: false, error: String(error?.message || 'Contact lists unavailable').slice(0, 300), ...(error?.code ? { code: error.code } : {}) }, status);
  }
}
