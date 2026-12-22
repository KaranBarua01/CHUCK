// ======================================================
// LYNX SAVED COMPANY SHEETS
// ======================================================
// Register: coecleanerdb.Prospect_Company_research, one row per sheet with a numeric
// sheet_id (Karan, 22 Dec 2026). Contents: one JSON object per sheet at
// cleaner/lynx-sheets/<sheet_id>.json in the private `coe` bucket. The JSON is the source
// of truth for contents and version; every write is compare-and-swap on its etag and then
// mirrored to the register row, which feeds "My sheets".
// Visibility: the client's current COE team, COE ATL/TL and Super Admins.
// Edit: the creator, COE ATL/TL and Super Admins. Archive, never delete.
// Seamless is never paid twice for one sheet: every domain sent to Seamless is
// recorded on the sheet before the job starts and refused afterwards.
// ======================================================

import { resolveLynxCleanerActor, listLynxCleanerClients, readLynxCleanerJob, lynxCleanerImportState } from '../cleaner/lynxSource.js';
import { normalizeDomain, domainHash } from '../contacts/lynxContacts.js';
import { nameKey, rootDomain } from './companyKeys.js';

export const LYNX_SHEETS_PREFIX = '/v1/coe/lynx-sheets/';
export const SHEET_ROOT = 'cleaner/lynx-sheets/';
const REGISTER = 'Prospect_Company_research';
const AUDIT_ROOT = 'cleaner/lynx-sheets-audit/';
const CONTACTS_JOB = /^contacts-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_COMPANY_ROWS = 1000, MAX_COLUMNS = 12, MAX_CELL = 500, MAX_CONTACT_ROWS = 5000, MAX_BYTES = 8 * 1024 * 1024;
const MANAGERS = new Set(['COE_ATL', 'COE_TL']);
const clean = v => String(v ?? '').trim();
const positive = v => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null;
const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
const fail = (error, status) => Object.assign(new Error(error), { status });
const sheetIdOf = v => positive(v);
const keyOf = sheetId => `${SHEET_ROOT}${sheetId}.json`;

function equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length < 32 || b.length < 32 || a.length > 256 || b.length > 256) return false;
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

/** Clients whose sheets this person may see. COE: own COE clients. COE ATL/TL and
 * Super Admins: every active client that has a COE. */
export async function visibleSheetClients(env, actor) {
  const wide = actor.superAdmin || MANAGERS.has(actor.role);
  return listLynxCleanerClients(env, wide ? { ...actor, superAdmin: true } : actor);
}
export const canEditSheet = (actor, sheet) => actor.superAdmin || MANAGERS.has(actor.role) || sheet.createdBy?.slackMemberId === actor.slackMemberId;

function cells(rows, width) {
  if (!Array.isArray(rows) || rows.length > MAX_COMPANY_ROWS) throw fail('At most ' + MAX_COMPANY_ROWS + ' rows per sheet.', 413);
  return rows.map(r => {
    if (!Array.isArray(r)) throw fail('Invalid sheet rows.', 400);
    return Array.from({ length: width }, (_, i) => clean(r[i]).slice(0, MAX_CELL));
  });
}
function headersOf(value) {
  const h = Array.isArray(value) ? value.map(x => clean(x).slice(0, 60)) : [];
  if (h.length < 2 || h.length > MAX_COLUMNS || h[0].toLowerCase() !== 'company' || h[1].toLowerCase() !== 'website') throw fail('The first two columns must be Company and Website.', 400);
  return h;
}
/** Company IDs (Karan, 22 Dec 2026): one short numeric ID per normalized website from
 * coecleanerdb.Prospect_Company_DB, shown as "Sheet A | 123,324,545". Known domains keep
 * their ID; new ones are added as LYNX_SHEET. Each company is linked to the Domain Engine's
 * company_commodity_dictionary row for the same domain (read only), including rows the
 * Domain Engine adds later. Rows without a website get no ID. Without the table, sheets
 * keep their domains and companyIds stays null. */
const COMPANY_TABLE = 'Prospect_Company_DB';
async function companyRegistryReady(env) {
  try {
    return !!(await env.COE_CLEANER_DB?.prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='${COMPANY_TABLE}'`).first())?.ok;
  } catch { return false; }
}
const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const marks = n => Array(n).fill('?').join(',');
async function registryRows(db, domains) {
  const out = new Map();
  for (const part of chunks(domains, 90)) {
    const { results } = await db.prepare(`SELECT company_id, domain, commodity_dictionary_id, display_name, name_key, root_domain FROM ${COMPANY_TABLE} WHERE domain IN (${marks(part.length)})`).bind(...part).all();
    for (const r of results || []) out.set(r.domain, r);
  }
  return out;
}
async function dictionaryIds(env, wanted) {
  const out = new Map();
  if (!env.CHUCK_INTEL_DB?.prepare || !wanted.length) return out;
  for (const part of chunks(wanted, 45)) {
    const { results } = await env.CHUCK_INTEL_DB.prepare(`SELECT id, website, domain_hash FROM company_commodity_dictionary WHERE website IN (${marks(part.length)}) OR domain_hash IN (${marks(part.length)}) ORDER BY id`)
      .bind(...part.map(w => w.domain), ...part.map(w => w.hash)).all();
    const byHash = new Map(part.map(w => [w.hash, w.domain])), asked = new Set(part.map(w => w.domain));
    for (const r of results || []) {
      let domain = normalizeDomain(r.website);
      if (!asked.has(domain)) domain = byHash.get(r.domain_hash) || '';
      if (domain && !out.has(domain) && positive(r.id)) out.set(domain, Number(r.id));
    }
  }
  return out;
}
export async function mapCompanyIds(env, actor, sheet) {
  const rows = sheet.companies.map(r => ({ name: clean(r[0]), domain: normalizeDomain(r[1]) }));
  sheet.companyDomains = rows.map(r => r.domain || null);
  if (!await companyRegistryReady(env)) { sheet.companyIds = null; sheet.rowCompanyIds = null; return sheet; }
  const db = env.COE_CLEANER_DB;
  const names = new Map();
  for (const r of rows) if (r.domain && !names.has(r.domain)) names.set(r.domain, r.name);
  const domains = [...names.keys()];
  let known = await registryRows(db, domains);
  const unlinked = [];
  for (const d of domains) if (!known.has(d) || known.get(d).commodity_dictionary_id == null) unlinked.push({ domain: d, hash: await domainHash(d) });
  const dictionary = await dictionaryIds(env, unlinked);
  const writes = [];
  // Keys are worked out once: a known row only gets a key (or its first name) when it has none yet.
  for (const d of domains) {
    const row = known.get(d);
    if (!row) continue;
    const name = names.get(d).slice(0, 200), key = nameKey(name);
    if (row.root_domain == null || (!clean(row.display_name) && key)) {
      writes.push(db.prepare(`UPDATE ${COMPANY_TABLE} SET root_domain=COALESCE(root_domain, ?), display_name=CASE WHEN display_name='' THEN ? ELSE display_name END, name_key=COALESCE(name_key, ?) WHERE company_id=?`)
        .bind(rootDomain(d), key ? name : '', key, row.company_id));
    }
  }
  for (const { domain, hash } of unlinked) {
    const dictId = dictionary.get(domain) ?? null, row = known.get(domain);
    if (!row) writes.push(db.prepare(`INSERT OR IGNORE INTO ${COMPANY_TABLE} (domain, domain_hash, display_name, created_by_user_id, source, commodity_dictionary_id, name_key, root_domain) VALUES (?,?,?,?,?,?,?,?)`)
      .bind(domain, hash, names.get(domain).slice(0, 200), actor.userId ?? null, 'LYNX_SHEET', dictId, nameKey(names.get(domain)), rootDomain(domain)));
    else if (dictId != null) writes.push(db.prepare(`UPDATE ${COMPANY_TABLE} SET commodity_dictionary_id=? WHERE company_id=? AND commodity_dictionary_id IS NULL`).bind(dictId, row.company_id));
  }
  for (const part of chunks(writes, 50)) await db.batch(part);
  if (writes.length) known = await registryRows(db, domains);
  sheet.rowCompanyIds = rows.map(r => r.domain && positive(known.get(r.domain)?.company_id) ? Number(known.get(r.domain).company_id) : null);
  sheet.companyIds = [...new Set(sheet.rowCompanyIds.filter(Boolean))];
  return sheet;
}
export const companyIdLine = sheet => sheet.name + ' | ' + (Array.isArray(sheet.companyIds) ? sheet.companyIds.join(',') : '');

const registerStatus = sheet => sheet.archived ? 'archived' : sheet.status.toLowerCase();
async function syncRegister(env, sheet) {
  await env.COE_CLEANER_DB.prepare(`UPDATE ${REGISTER} SET sheet_name=?, campaign_id=?, company_ids=?, company_count=?, status=?, updated_at_utc=?, cleaned_workbook_id=? WHERE sheet_id=?`)
    .bind(sheet.name, sheet.campaignId || null, (sheet.companyIds || []).join(','), (sheet.companyIds || []).length, registerStatus(sheet), sheet.updatedAt, sheet.cleanedWorkbookId || null, sheet.sheetId).run();
}
async function load(env, actor, sheetId) {
  const id = sheetIdOf(sheetId);
  const row = id ? await env.COE_CLEANER_DB.prepare(`SELECT sheet_id, client_id FROM ${REGISTER} WHERE sheet_id=? LIMIT 1`).bind(id).first() : null;
  const client = row && (await visibleSheetClients(env, actor)).find(c => c.clientId === Number(row.client_id));
  if (!client) throw fail('Sheet not found.', 404);
  const object = await env.CHUCK_COE_CV_R2.get(keyOf(id));
  if (!object) throw fail('Sheet not found.', 404);
  return { sheet: JSON.parse(await object.text()), etag: object.etag, client };
}
async function store(env, sheet, etag) {
  const body = JSON.stringify(sheet);
  if (body.length > MAX_BYTES) throw fail('The sheet is too large to save.', 413);
  const result = await env.CHUCK_COE_CV_R2.put(keyOf(sheet.sheetId), body, {
    httpMetadata: { contentType: 'application/json' },
    ...(etag ? { onlyIf: { etagMatches: etag } } : { onlyIf: { etagDoesNotMatch: '*' } })
  });
  if (!result) throw fail('Someone else saved this sheet. Reload it before continuing.', 409);
  await syncRegister(env, sheet);
  return sheet;
}
/** Company removals are audited in their own write-once objects (never overwritten, never
 * capped), one per save: cleaner/lynx-sheets-audit/<sheet_id>/<time>-<uuid>.json.
 * Removing a company from a sheet never touches Prospect_Company_DB. */
async function auditCompanyChanges(env, actor, before, after) {
  const was = new Set(before.companyIds || []), now = new Set(after.companyIds || []);
  const removed = [...was].filter(id => !now.has(id)), added = [...now].filter(id => !was.has(id));
  if (!removed.length) return null;
  const domainOf = new Map();
  (before.rowCompanyIds || []).forEach((id, i) => { if (id && !domainOf.has(id)) domainOf.set(id, before.companyDomains?.[i] || null); });
  const at = new Date().toISOString();
  const event = {
    schema: 'LYNX_SHEET_AUDIT/v1', action: 'COMPANY_REMOVED', sheetId: after.sheetId, clientId: after.clientId, at,
    actor: { userId: actor.userId, name: actor.name, role: actor.role, superAdmin: !!actor.superAdmin },
    removed: removed.map(id => ({ companyId: id, domain: domainOf.get(id) || null })), added,
    fromVersion: before.version, toVersion: after.version,
    companyIdsBefore: [...was].join(','), companyIdsAfter: [...now].join(',')
  };
  const key = `${AUDIT_ROOT}${after.sheetId}/${at.replace(/[:.]/g, '-')}-${crypto.randomUUID()}.json`;
  const ok = await env.CHUCK_COE_CV_R2.put(key, JSON.stringify(event), { httpMetadata: { contentType: 'application/json' }, onlyIf: { etagDoesNotMatch: '*' } });
  if (!ok) throw fail('Could not record the audit event.', 500);
  return event;
}

const actorStamp = actor => ({ slackMemberId: actor.slackMemberId, userId: actor.userId, name: actor.name, superAdmin: !!actor.superAdmin });
const publicSheet = (sheet, actor) => ({ ...sheet, createdBy: { name: sheet.createdBy.name }, updatedBy: { name: sheet.updatedBy.name }, canEdit: canEditSheet(actor, sheet) });

async function json(request) {
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) throw fail('JSON required', 415);
  const raw = await request.text();
  if (raw.length > MAX_BYTES) throw fail('Request too large', 413);
  return JSON.parse(raw);
}

async function list(env, actor, includeArchived) {
  const clients = new Map((await visibleSheetClients(env, actor)).map(c => [c.clientId, c.name]));
  if (!clients.size) return [];
  const rows = [];
  for (const part of chunks([...clients.keys()], 90)) {
    const { results } = await env.COE_CLEANER_DB.prepare(`SELECT sheet_id, sheet_name, client_id, campaign_id, company_ids, company_count, prospected_by_user_id, status, created_at_utc, updated_at_utc, cleaned_workbook_id FROM ${REGISTER} WHERE client_id IN (${marks(part.length)}) AND ${includeArchived ? "status='archived'" : "status<>'archived'"} ORDER BY updated_at_utc DESC LIMIT 500`).bind(...part).all();
    rows.push(...(results || []));
  }
  const people = new Map();
  const ids = [...new Set(rows.map(r => Number(r.prospected_by_user_id)).filter(positive))];
  for (const part of chunks(ids, 90)) {
    const { results } = await env.CHUCK_DATA_DB.prepare(`SELECT user_id, display_name FROM user_registry WHERE user_id IN (${marks(part.length)})`).bind(...part).all();
    for (const p of results || []) people.set(Number(p.user_id), clean(p.display_name));
  }
  return rows.sort((a, b) => String(b.updated_at_utc).localeCompare(String(a.updated_at_utc))).map(r => ({
    sheetId: Number(r.sheet_id), name: r.sheet_name, clientId: Number(r.client_id), clientName: clients.get(Number(r.client_id)) || '',
    campaignId: r.campaign_id || null, companyIds: String(r.company_ids || '').split(',').map(Number).filter(positive), companyCount: Number(r.company_count || 0),
    status: r.status, prospectedBy: people.get(Number(r.prospected_by_user_id)) || '', createdAt: r.created_at_utc, updatedAt: r.updated_at_utc,
    cleanedWorkbookId: positive(r.cleaned_workbook_id)
  }));
}

async function create(env, actor, input) {
  const client = (await visibleSheetClients(env, actor)).find(c => c.clientId === positive(input?.clientId));
  if (!client) throw fail('You are not on this client\'s COE team.', 403);
  const headers = input?.headers ? headersOf(input.headers) : ['Company', 'Website', 'Notes'];
  const now = new Date().toISOString(), who = actorStamp(actor);
  const sheet = {
    schema: 'LYNX_COMPANY_SHEET/v1', sheetId: null, version: 1,
    name: clean(input?.name).slice(0, 120) || 'Company sheet ' + now.slice(0, 10),
    clientId: client.clientId, clientName: client.name, campaignId: clean(input?.campaignId).slice(0, 80) || null, taskId: clean(input?.taskId).slice(0, 160) || null,
    status: 'DRAFT', archived: false, headers, companies: cells(input?.companies || [], headers.length),
    contacts: null, seamless: { searchedDomains: {}, jobs: [], results: {} }, cleanerJobId: null, cleanedWorkbookId: null,
    createdBy: who, createdAt: now, updatedBy: who, updatedAt: now, history: [{ at: now, by: who.name, action: 'CREATED' }]
  };
  await mapCompanyIds(env, actor, sheet);
  const row = await env.COE_CLEANER_DB.prepare(`INSERT INTO ${REGISTER} (sheet_name, client_id, campaign_id, company_ids, company_count, prospected_by_user_id, status, created_at_utc, updated_at_utc) VALUES (?,?,?,?,?,?,?,?,?) RETURNING sheet_id`)
    .bind(sheet.name, sheet.clientId, sheet.campaignId, (sheet.companyIds || []).join(','), (sheet.companyIds || []).length, actor.userId, 'draft', now, now).first();
  sheet.sheetId = positive(row?.sheet_id);
  if (!sheet.sheetId) throw fail('Could not register the sheet.', 500);
  try { return await store(env, sheet, null); }
  catch (e) {
    // The register row never got contents; remove it so no empty sheet is listed.
    await env.COE_CLEANER_DB.prepare(`DELETE FROM ${REGISTER} WHERE sheet_id=? AND status='draft' AND created_at_utc=?`).bind(sheet.sheetId, now).run().catch(() => {});
    throw e;
  }
}

/** A sheet is marked cleaned only by a LYNX Cleaner job for the same client that was saved
 * (sent to #new_sheet). The cleaned workbook ID is read from the COE import, never taken
 * from the browser. */
async function verifyCleanerJob(env, sheet, jobId) {
  const job = await readLynxCleanerJob(env, clean(jobId));
  if (!job || Number(job.runSettings?.clientId) !== sheet.clientId || job.status !== 'SAVED') throw fail('That Cleaner run is not a saved run for this client.', 400);
  return job.jobId;
}
async function refreshCleanedWorkbook(env, sheet) {
  if (!sheet.cleanerJobId || sheet.cleanedWorkbookId) return null;
  const state = await lynxCleanerImportState(env, sheet.cleanerJobId).catch(() => null);
  return state?.status === 'COMPLETED' && positive(state.canonicalWorkbookId) ? state.canonicalWorkbookId : null;
}

/** Rows the COE unticked in the combined sheet: whole-number row positions, each in range, no repeats. */
function excludedRows(value, rowCount) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > rowCount) throw fail('Invalid excluded rows.', 400);
  const out = [...new Set(value)];
  if (out.some(i => !Number.isSafeInteger(i) || i < 0 || i >= rowCount)) throw fail('Invalid excluded rows.', 400);
  return out.sort((a, b) => a - b);
}

function applyPatch(sheet, input, actor) {
  const next = structuredClone(sheet);
  if (input.name !== undefined) next.name = clean(input.name).slice(0, 120) || next.name;
  if (input.campaignId !== undefined) next.campaignId = clean(input.campaignId).slice(0, 80) || null;
  if (input.headers !== undefined) next.headers = headersOf(input.headers);
  if (input.companies !== undefined) next.companies = cells(input.companies, next.headers.length);
  if (input.contacts !== undefined) {
    const c = input.contacts;
    if (c !== null) {
      if (!c || typeof c !== 'object' || !Array.isArray(c.headers) || !Array.isArray(c.rows) || c.rows.length > MAX_CONTACT_ROWS) throw fail('Invalid contacts.', 400);
      next.contacts = {
        headers: c.headers.map(h => clean(h).slice(0, 60)).slice(0, 40),
        rows: c.rows.map(r => (Array.isArray(r) ? r : []).slice(0, 40).map(v => clean(v).slice(0, MAX_CELL))),
        excluded: excludedRows(c.excluded, c.rows.length),
        outcomes: Array.isArray(c.outcomes) ? c.outcomes.slice(0, MAX_COMPANY_ROWS).map(o => ({ company: clean(o?.company).slice(0, 200), domain: clean(o?.domain).slice(0, 200), note: clean(o?.note).slice(0, 200) })) : [],
        creditsUsed: Number.isSafeInteger(c.creditsUsed) ? c.creditsUsed : null, foundAt: new Date().toISOString()
      };
    } else next.contacts = null;
    if (next.status === 'DRAFT' && next.contacts?.rows?.length) next.status = 'CONTACTS_FOUND';
  }
  if (input.cleanerJobId !== undefined) {
    next.cleanerJobId = input.cleanerJobId;
    next.status = 'CLEANED';
  }
  const now = new Date().toISOString();
  next.version = sheet.version + 1;
  next.updatedBy = actorStamp(actor);
  next.updatedAt = now;
  const changed = ['name', 'campaignId', 'headers', 'companies', 'contacts', 'cleanerJobId'].filter(k => input[k] !== undefined);
  next.history = [...(sheet.history || []), { at: now, by: actor.name, action: 'SAVED', fields: changed }].slice(-200);
  return next;
}

/** Reserve domains for one Seamless job on this sheet. Domains already sent to
 * Seamless from this sheet are refused; this is what stops paying twice. */
export async function reserveSeamlessDomains(env, actor, sheetId, clientId, domains, jobId) {
  if (!CONTACTS_JOB.test(jobId)) throw fail('Invalid contacts job.', 400);
  const { sheet, etag } = await load(env, actor, sheetId);
  if (sheet.clientId !== positive(clientId)) throw fail('This sheet belongs to another client.', 400);
  if (!canEditSheet(actor, sheet) || sheet.archived) throw fail('You cannot edit this sheet.', 403);
  const fresh = [...new Set(domains)].filter(d => !Object.hasOwn(sheet.seamless.searchedDomains, d));
  if (!fresh.length) return { sheet, fresh };
  const next = structuredClone(sheet);
  for (const d of fresh) next.seamless.searchedDomains[d] = jobId;
  next.seamless.jobs = [...next.seamless.jobs, { jobId, at: new Date().toISOString(), by: actor.name, domains: fresh.length }].slice(-50);
  next.version = sheet.version + 1;
  next.updatedAt = new Date().toISOString();
  next.updatedBy = actorStamp(actor);
  await store(env, next, etag);
  return { sheet: next, fresh };
}
export async function releaseSeamlessDomains(env, actor, sheetId, clientId, domains, jobId) {
  const { sheet, etag } = await load(env, actor, sheetId);
  const next = structuredClone(sheet);
  for (const d of domains) if (next.seamless.searchedDomains[d] === jobId) delete next.seamless.searchedDomains[d];
  next.seamless.jobs = next.seamless.jobs.filter(j => j.jobId !== jobId);
  next.version = sheet.version + 1;
  await store(env, next, etag);
}

/** Called by the contacts queue when a sheet's Seamless job ends, so contacts already
 * paid for stay on the sheet even if the browser was closed or someone else resumes
 * it. A job that failed before any paid research hands its websites back. */
export async function attachSeamlessJob(env, job, headers) {
  if (!sheetIdOf(job?.sheetId) || !positive(job.clientId)) return false;
  const researched = (job.requestIds || []).some(Boolean);
  for (let attempt = 0; attempt < 5; attempt++) {
    const object = await env.CHUCK_COE_CV_R2.get(keyOf(sheetIdOf(job.sheetId)));
    if (!object) return false;
    const sheet = JSON.parse(await object.text());
    if (sheet.clientId !== positive(job.clientId)) return false;
    const next = structuredClone(sheet);
    next.seamless.results ||= {};
    if (next.seamless.results[job.jobId]) return true;
    const creditsUsed = job.creditsBefore !== null && job.creditsAfter !== null ? Math.max(0, job.creditsBefore - job.creditsAfter) : null;
    next.seamless.results[job.jobId] = {
      status: job.status, error: clean(job.error).slice(0, 300), creditsUsed, at: new Date().toISOString(),
      headers, rows: job.status === 'READY' ? job.rows : [],
      perCompany: job.companies.map(c => ({ company: c.company, domain: c.domain, contacts: c.contacts || 0 }))
    };
    if (job.status === 'FAILED' && !researched) {
      for (const c of job.companies) if (next.seamless.searchedDomains[c.domain] === job.jobId) delete next.seamless.searchedDomains[c.domain];
    }
    next.version = sheet.version + 1;
    next.updatedAt = new Date().toISOString();
    try { await store(env, next, object.etag); return true; }
    catch (e) { if (e?.status !== 409) throw e; }
  }
  return false;
}

export async function serveLynxSheets(request, env) {
  if (!equal(request.headers.get('x-chuck-insights-token'), env.CHUCK_QBO_INSIGHTS_TOKEN)) return reply({ ok: false, error: 'Not found' }, 404);
  if (!env.CHUCK_COE_CV_R2?.put || !env.COE_CLEANER_DB?.prepare || !env.CHUCK_DATA_DB?.prepare) return reply({ ok: false, error: 'Sheets unavailable' }, 503);
  const url = new URL(request.url), action = url.pathname.slice(LYNX_SHEETS_PREFIX.length);
  try {
    const actor = await resolveLynxCleanerActor(env, clean(request.headers.get('x-lynx-session-hash')));
    if (!actor) return reply({ ok: false, error: 'Verified COE team member or Super Admin required' }, 403);
    if (action === 'list' && request.method === 'GET') return reply({ ok: true, sheets: await list(env, actor, url.searchParams.get('archived') === '1') });
    if (action === 'create' && request.method === 'POST') return reply({ ok: true, sheet: publicSheet(await create(env, actor, await json(request)), actor) });
    if (action === 'get' && request.method === 'GET') {
      let { sheet, etag } = await load(env, actor, url.searchParams.get('id'));
      const workbookId = await refreshCleanedWorkbook(env, sheet);
      if (workbookId) {
        const next = { ...structuredClone(sheet), cleanedWorkbookId: workbookId, version: sheet.version + 1 };
        sheet = await store(env, next, etag).catch(() => sheet);
      }
      return reply({ ok: true, sheet: publicSheet(sheet, actor) });
    }
    if ((action === 'save' || action === 'archive' || action === 'restore') && request.method === 'POST') {
      const input = await json(request);
      const { sheet, etag } = await load(env, actor, input?.sheetId);
      if (!canEditSheet(actor, sheet)) return reply({ ok: false, error: 'Only the creator, COE ATL/TL or a Super Admin can change this sheet.' }, 403);
      if (Number(input?.expectedVersion) !== sheet.version) return reply({ ok: false, error: 'Someone else saved this sheet. Reload it before continuing.', version: sheet.version }, 409);
      let next;
      if (action === 'save') {
        if (sheet.archived) return reply({ ok: false, error: 'Restore the sheet before editing.' }, 409);
        const patch = { ...(input?.patch || {}) };
        if (patch.cleanerJobId !== undefined) patch.cleanerJobId = await verifyCleanerJob(env, sheet, patch.cleanerJobId);
        next = applyPatch(sheet, patch, actor);
        if (input?.patch?.companies !== undefined) {
          await mapCompanyIds(env, actor, next);
          const removedIds = (sheet.companyIds || []).filter(id => !(next.companyIds || []).includes(id));
          if (removedIds.length) next.history[next.history.length - 1].removedCompanyIds = removedIds;
        }
      } else {
        next = applyPatch(sheet, {}, actor);
        next.archived = action === 'archive';
        next.history[next.history.length - 1].action = action === 'archive' ? 'ARCHIVED' : 'RESTORED';
      }
      await store(env, next, etag);
      if (action === 'save' && input?.patch?.companies !== undefined) {
        let audited = false;
        for (let i = 0; i < 3 && !audited; i++) audited = await auditCompanyChanges(env, actor, sheet, next).then(() => true, () => false);
        if (!audited) console.error('LYNX sheet audit write failed for sheet', next.sheetId, 'version', next.version);
      }
      return reply({ ok: true, sheet: publicSheet(next, actor) });
    }
    return reply({ ok: false, error: 'Not found' }, 404);
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (status === 500) console.error('LYNX sheets request failed:', String(error?.message || error).slice(0, 200));
    return reply({ ok: false, error: String(error?.message || 'Sheets unavailable').slice(0, 300) }, status);
  }
}
