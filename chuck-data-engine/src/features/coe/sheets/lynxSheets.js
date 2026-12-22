// ======================================================
// LYNX SAVED COMPANY SHEETS (private R2, no D1 table)
// ======================================================
// One JSON object per sheet at cleaner/lynx-sheets/<clientId>/<sheetId>.json in
// the private `coe` bucket. R2 custom metadata carries the list columns, so
// "My sheets" is an R2 listing. Every write is compare-and-swap on the object's
// etag. Visibility: the client's current COE team, COE ATL/TL and Super Admins.
// Edit: the creator, COE ATL/TL and Super Admins. Archive, never delete.
// Seamless is never paid twice for one sheet: every domain sent to Seamless is
// recorded on the sheet before the job starts and refused afterwards.
// ======================================================

import { resolveLynxCleanerActor, listLynxCleanerClients } from '../cleaner/lynxSource.js';
import { normalizeDomain, domainHash } from '../contacts/lynxContacts.js';

export const LYNX_SHEETS_PREFIX = '/v1/coe/lynx-sheets/';
export const SHEET_ROOT = 'cleaner/lynx-sheets/';
const SHEET_ID = /^sheet-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CONTACTS_JOB = /^contacts-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATUSES = ['DRAFT', 'CONTACTS_FOUND', 'CLEANED'];
const MAX_COMPANY_ROWS = 1000, MAX_COLUMNS = 12, MAX_CELL = 500, MAX_CONTACT_ROWS = 5000, MAX_BYTES = 8 * 1024 * 1024;
const MANAGERS = new Set(['COE_ATL', 'COE_TL']);
const clean = v => String(v ?? '').trim();
const positive = v => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null;
const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
const fail = (error, status) => Object.assign(new Error(error), { status });
const keyOf = (clientId, sheetId) => `${SHEET_ROOT}${clientId}/${sheetId}.json`;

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
/** Company IDs (Karan, 22 Dec 2026): one short numeric ID per normalized website,
 * shown as "Sheet A | 123,324,545". They come from coecleanerdb.coe_companies, which
 * exists only after Karan approves it; until then rows keep their domains and
 * companyIds stays null. Rows without a website get no ID. */
async function companyRegistryReady(env) {
  try {
    return !!(await env.COE_CLEANER_DB?.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='coe_companies'").first())?.ok;
  } catch { return false; }
}
export async function mapCompanyIds(env, actor, sheet) {
  const rows = sheet.companies.map(r => ({ name: r[0], domain: normalizeDomain(r[1]) }));
  sheet.companyDomains = rows.map(r => r.domain || null);
  if (!await companyRegistryReady(env)) { sheet.companyIds = null; return sheet; }
  const db = env.COE_CLEANER_DB, byDomain = new Map();
  for (const r of rows) {
    if (!r.domain || byDomain.has(r.domain)) continue;
    await db.prepare('INSERT OR IGNORE INTO coe_companies (domain, domain_hash, display_name, created_by_user_id, source) VALUES (?,?,?,?,?)')
      .bind(r.domain, await domainHash(r.domain), clean(r.name).slice(0, 200), actor.userId, 'LYNX_SHEET').run();
    const found = await db.prepare('SELECT company_id FROM coe_companies WHERE domain=? LIMIT 1').bind(r.domain).first();
    if (positive(found?.company_id)) byDomain.set(r.domain, Number(found.company_id));
  }
  sheet.rowCompanyIds = rows.map(r => r.domain ? byDomain.get(r.domain) ?? null : null);
  sheet.companyIds = [...new Set(sheet.rowCompanyIds.filter(Boolean))];
  return sheet;
}
export const companyIdLine = sheet => sheet.name + ' | ' + (Array.isArray(sheet.companyIds) ? sheet.companyIds.join(',') : '');

function metadata(sheet) {
  return {
    name: sheet.name.slice(0, 120), clientId: String(sheet.clientId), clientName: sheet.clientName.slice(0, 120),
    campaignId: sheet.campaignId || '', status: sheet.status, archived: sheet.archived ? '1' : '0',
    rows: String(sheet.companies.filter(r => r[0] || r[1]).length), contacts: String(sheet.contacts?.rows?.length || 0),
    companyIds: Array.isArray(sheet.companyIds) ? (x => x.length > 700 ? x.slice(0, x.lastIndexOf(',', 700)) + ',…' : x)(sheet.companyIds.join(',')) : '',
    createdBy: sheet.createdBy.slackMemberId, createdByName: sheet.createdBy.name.slice(0, 80),
    updatedAt: sheet.updatedAt, updatedByName: sheet.updatedBy.name.slice(0, 80), version: String(sheet.version)
  };
}
const summary = (m, key) => ({
  sheetId: key.split('/').pop().replace(/\.json$/, ''), name: m.name, clientId: Number(m.clientId), clientName: m.clientName,
  campaignId: m.campaignId || null, status: m.status, archived: m.archived === '1', rows: Number(m.rows || 0), contacts: Number(m.contacts || 0),
  createdByName: m.createdByName, updatedAt: m.updatedAt, updatedByName: m.updatedByName, version: Number(m.version || 0),
  companyIds: m.companyIds ? m.companyIds.split(',').map(Number).filter(Boolean) : null,
  companyIdsTruncated: String(m.companyIds || '').endsWith('…')
});

async function load(env, actor, sheetId, clientId) {
  const client = (await visibleSheetClients(env, actor)).find(c => c.clientId === positive(clientId));
  if (!SHEET_ID.test(sheetId) || !client) throw fail('Sheet not found.', 404);
  const object = await env.CHUCK_COE_CV_R2.get(keyOf(client.clientId, sheetId));
  if (!object) throw fail('Sheet not found.', 404);
  return { sheet: JSON.parse(await object.text()), etag: object.etag, client };
}
async function store(env, sheet, etag) {
  const body = JSON.stringify(sheet);
  if (body.length > MAX_BYTES) throw fail('The sheet is too large to save.', 413);
  const result = await env.CHUCK_COE_CV_R2.put(keyOf(sheet.clientId, sheet.sheetId), body, {
    httpMetadata: { contentType: 'application/json' }, customMetadata: metadata(sheet),
    ...(etag ? { onlyIf: { etagMatches: etag } } : { onlyIf: { etagDoesNotMatch: '*' } })
  });
  if (!result) throw fail('Someone else saved this sheet. Reload it before continuing.', 409);
  return sheet;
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
  const out = [];
  for (const client of await visibleSheetClients(env, actor)) {
    let cursor;
    do {
      const page = await env.CHUCK_COE_CV_R2.list({ prefix: `${SHEET_ROOT}${client.clientId}/`, include: ['customMetadata'], cursor, limit: 500 });
      for (const o of page.objects || []) {
        const s = summary(o.customMetadata || {}, o.key);
        if (includeArchived || !s.archived) out.push({ ...s, clientName: s.clientName || client.name });
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

async function create(env, actor, input) {
  const client = (await visibleSheetClients(env, actor)).find(c => c.clientId === positive(input?.clientId));
  if (!client) throw fail('You are not on this client\'s COE team.', 403);
  const headers = input?.headers ? headersOf(input.headers) : ['Company', 'Website', 'Notes'];
  const now = new Date().toISOString(), who = actorStamp(actor);
  const sheet = {
    schema: 'LYNX_COMPANY_SHEET/v1', sheetId: 'sheet-' + crypto.randomUUID(), version: 1,
    name: clean(input?.name).slice(0, 120) || 'Company sheet ' + now.slice(0, 10),
    clientId: client.clientId, clientName: client.name, campaignId: clean(input?.campaignId).slice(0, 80) || null, taskId: clean(input?.taskId).slice(0, 160) || null,
    status: 'DRAFT', archived: false, headers, companies: cells(input?.companies || [], headers.length),
    contacts: null, seamless: { searchedDomains: {}, jobs: [] }, cleanerJobId: null,
    createdBy: who, createdAt: now, updatedBy: who, updatedAt: now, history: [{ at: now, by: who.name, action: 'CREATED' }]
  };
  return store(env, await mapCompanyIds(env, actor, sheet), null);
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
        outcomes: Array.isArray(c.outcomes) ? c.outcomes.slice(0, MAX_COMPANY_ROWS).map(o => ({ company: clean(o?.company).slice(0, 200), domain: clean(o?.domain).slice(0, 200), note: clean(o?.note).slice(0, 200) })) : [],
        creditsUsed: Number.isSafeInteger(c.creditsUsed) ? c.creditsUsed : null, foundAt: new Date().toISOString()
      };
    } else next.contacts = null;
    if (next.status === 'DRAFT' && next.contacts?.rows?.length) next.status = 'CONTACTS_FOUND';
  }
  if (input.cleanerJobId !== undefined) {
    if (!/^lynx-[0-9a-f-]{36}$/.test(clean(input.cleanerJobId))) throw fail('Invalid Cleaner job.', 400);
    next.cleanerJobId = clean(input.cleanerJobId);
    next.status = 'CLEANED';
  }
  if (input.status !== undefined) {
    if (!STATUSES.includes(input.status)) throw fail('Invalid status.', 400);
    next.status = input.status;
  }
  const now = new Date().toISOString();
  next.version = sheet.version + 1;
  next.updatedBy = actorStamp(actor);
  next.updatedAt = now;
  const changed = ['name', 'campaignId', 'headers', 'companies', 'contacts', 'cleanerJobId', 'status'].filter(k => input[k] !== undefined);
  next.history = [...(sheet.history || []), { at: now, by: actor.name, action: 'SAVED', fields: changed }].slice(-200);
  return next;
}

/** Reserve domains for one Seamless job on this sheet. Domains already sent to
 * Seamless from this sheet are refused; this is what stops paying twice. */
export async function reserveSeamlessDomains(env, actor, sheetId, clientId, domains, jobId) {
  if (!CONTACTS_JOB.test(jobId)) throw fail('Invalid contacts job.', 400);
  const { sheet, etag } = await load(env, actor, sheetId, clientId);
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
  const { sheet, etag } = await load(env, actor, sheetId, clientId);
  const next = structuredClone(sheet);
  for (const d of domains) if (next.seamless.searchedDomains[d] === jobId) delete next.seamless.searchedDomains[d];
  next.seamless.jobs = next.seamless.jobs.filter(j => j.jobId !== jobId);
  next.version = sheet.version + 1;
  await store(env, next, etag);
}

export async function serveLynxSheets(request, env) {
  if (!equal(request.headers.get('x-chuck-insights-token'), env.CHUCK_QBO_INSIGHTS_TOKEN)) return reply({ ok: false, error: 'Not found' }, 404);
  if (!env.CHUCK_COE_CV_R2?.put || !env.CHUCK_COE_CV_R2?.list || !env.CHUCK_DATA_DB?.prepare) return reply({ ok: false, error: 'Sheets unavailable' }, 503);
  const url = new URL(request.url), action = url.pathname.slice(LYNX_SHEETS_PREFIX.length);
  try {
    const actor = await resolveLynxCleanerActor(env, clean(request.headers.get('x-lynx-session-hash')));
    if (!actor) return reply({ ok: false, error: 'Verified COE team member or Super Admin required' }, 403);
    if (action === 'list' && request.method === 'GET') return reply({ ok: true, sheets: await list(env, actor, url.searchParams.get('archived') === '1') });
    if (action === 'create' && request.method === 'POST') return reply({ ok: true, sheet: publicSheet(await create(env, actor, await json(request)), actor) });
    if (action === 'get' && request.method === 'GET') {
      const { sheet } = await load(env, actor, clean(url.searchParams.get('id')), url.searchParams.get('clientId'));
      return reply({ ok: true, sheet: publicSheet(sheet, actor) });
    }
    if ((action === 'save' || action === 'archive' || action === 'restore') && request.method === 'POST') {
      const input = await json(request);
      const { sheet, etag } = await load(env, actor, clean(input?.sheetId), input?.clientId);
      if (!canEditSheet(actor, sheet)) return reply({ ok: false, error: 'Only the creator, COE ATL/TL or a Super Admin can change this sheet.' }, 403);
      if (Number(input?.expectedVersion) !== sheet.version) return reply({ ok: false, error: 'Someone else saved this sheet. Reload it before continuing.', version: sheet.version }, 409);
      let next;
      if (action === 'save') {
        if (sheet.archived) return reply({ ok: false, error: 'Restore the sheet before editing.' }, 409);
        next = applyPatch(sheet, input?.patch || {}, actor);
        if (input?.patch?.companies !== undefined) await mapCompanyIds(env, actor, next);
      } else {
        next = applyPatch(sheet, {}, actor);
        next.archived = action === 'archive';
        next.history[next.history.length - 1].action = action === 'archive' ? 'ARCHIVED' : 'RESTORED';
      }
      return reply({ ok: true, sheet: publicSheet(await store(env, next, etag), actor) });
    }
    return reply({ ok: false, error: 'Not found' }, 404);
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (status === 500) console.error('LYNX sheets request failed:', String(error?.message || error).slice(0, 200));
    return reply({ ok: false, error: String(error?.message || 'Sheets unavailable').slice(0, 300) }, status);
  }
}
