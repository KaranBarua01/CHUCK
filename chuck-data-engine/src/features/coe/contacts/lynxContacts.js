// ======================================================
// LYNX CONTACT FILL - SEAMLESS FOR COMPANIES WITHOUT CONTACTS
// ======================================================
// LYNX first takes contacts we already hold (COE_MASTER through the Domain
// Engine). Only companies with none arrive here. For each company domain:
// contact search (campaign titles, seniority, department), drop anyone already
// in COE_MASTER, then Full Contact research. Output rows use the RAW Seamless
// column layout that the existing Cleaner reads. State lives in the private
// `coe` R2 bucket; the queue advances the job in small steps.
// ======================================================

import { createSeamlessClient, seamlessKeyConfigured, SEAMLESS_KEY_MISSING } from './seamlessClient.js';
import { resolveLynxCleanerActor, listLynxCleanerClients } from '../cleaner/lynxSource.js';
import { reserveSeamlessDomains, releaseSeamlessDomains, attachSeamlessJob } from '../sheets/lynxSheets.js';

export const LYNX_CONTACTS_PREFIX = '/v1/coe/lynx-contacts/';
export const LYNX_CONTACTS_QUEUE_TYPE = 'LYNX_CONTACTS_STEP';
export const MAX_COMPANIES = 200;
export const RAW_HEADERS = Object.freeze([
  'First Name', 'Last Name', 'Title', 'Company Name', 'Website',
  'Email 1', 'Email 1 Validation', 'Email 1 Total AI', 'Email 2', 'Email 2 Validation', 'Email 2 Total AI',
  'Contact Phone 1', 'Contact Phone 1 Type', 'Contact Phone 1 Do Not Call',
  'Contact Phone 2', 'Contact Phone 2 Type', 'Contact Phone 2 Do Not Call',
  'Company Phone 1', 'Contact City', 'Contact State', 'Contact Country', 'LinkedIn URL', 'Source'
]);
const SEARCH_BATCH = 40;
const POLL_DELAY_SECONDS = 20;
const MAX_POLLS = 30;
/** Full Contact research costs up to 6 credits per contact (account lock, confirmed 22 Dec). */
export const CREDITS_PER_CONTACT = 6;
export const NO_LIMIT_PER_COMPANY = 50;
const JOB_ID = /^contacts-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const R2_ROOT = 'cleaner/lynx-contacts/';
const clean = v => String(v ?? '').trim();
const positive = v => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null;
const key = jobId => R2_ROOT + jobId + '/job.json';
const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
const safeMessage = e => String(e instanceof Error ? e.message : e || 'Unknown error').replace(/\s+/g, ' ').slice(0, 300);

function equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length < 32 || b.length < 32 || a.length > 256 || b.length > 256) return false;
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

/** Domain Engine permanent domain hash v1 contract (COE_MASTER.domain_hash). */
export function normalizeDomain(input) {
  let v = clean(input).toLowerCase();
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

const nameKey = (first, last) => (clean(first) + '|' + clean(last)).toLowerCase();
const liKey = url => clean(url).toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '');

async function knownContacts(env, hash) {
  const rows = (await env.CHUCK_DATA_DB.prepare(
    'SELECT first_name, last_name, linkedin_url, email_id FROM COE_MASTER WHERE domain_hash=? LIMIT 2000'
  ).bind(hash).all()).results || [];
  return {
    names: new Set(rows.map(r => nameKey(r.first_name, r.last_name)).filter(k => k !== '|')),
    linkedin: new Set(rows.map(r => liKey(r.linkedin_url)).filter(Boolean)),
    emails: new Set(rows.map(r => clean(r.email_id).toLowerCase()).filter(Boolean))
  };
}

const phoneDnc = (c, n) => {
  for (const k of Object.keys(c || {})) {
    if (new RegExp('^contactPhone' + n + '.*(dnc|donotcall)', 'i').test(k)) {
      const v = c[k];
      return v === true || /^(true|yes|1|dnc)$/i.test(clean(v)) ? 'Yes' : v === false || /^(false|no|0)$/i.test(clean(v)) ? 'No' : clean(v);
    }
  }
  return '';
};

export function seamlessContactToRaw(c, company) {
  const loc = c?.contactLocation || {};
  const row = {
    'First Name': clean(c.firstName), 'Last Name': clean(c.lastName), Title: clean(c.jobTitle || c.title),
    'Company Name': clean(c.companyName) || company.company, Website: company.domain,
    'Email 1': clean(c.email1 || c.email), 'Email 1 Validation': clean(c.email1EmailAI), 'Email 1 Total AI': clean(c.email1TotalAI),
    'Email 2': clean(c.email2), 'Email 2 Validation': clean(c.email2EmailAI), 'Email 2 Total AI': clean(c.email2TotalAI),
    'Contact Phone 1': clean(c.contactPhone1), 'Contact Phone 1 Type': clean(c.contactPhone1DataType), 'Contact Phone 1 Do Not Call': phoneDnc(c, 1),
    'Contact Phone 2': clean(c.contactPhone2), 'Contact Phone 2 Type': clean(c.contactPhone2DataType), 'Contact Phone 2 Do Not Call': phoneDnc(c, 2),
    'Company Phone 1': clean(c.companyPhone1),
    'Contact City': clean(loc.city), 'Contact State': clean(loc.state || loc.stateAbbr), 'Contact Country': clean(loc.country || loc.countryAlpha2),
    'LinkedIn URL': clean(c.lIProfileUrl || c.liProfileUrl || c.liUrl), Source: 'Seamless API'
  };
  return RAW_HEADERS.map(h => row[h] ?? '');
}

async function readJob(env, jobId) {
  if (!JOB_ID.test(jobId)) return null;
  const o = await env.CHUCK_COE_CV_R2.get(key(jobId));
  return o ? JSON.parse(await o.text()) : null;
}
async function writeJob(env, job) {
  job.updatedAt = new Date().toISOString();
  await env.CHUCK_COE_CV_R2.put(key(job.jobId), JSON.stringify(job), { httpMetadata: { contentType: 'application/json' } });
  return job;
}
function publicJob(job) {
  return {
    ...(job.status === 'CONFIRM' ? { confirm: { creditsPerContact: CREDITS_PER_CONTACT, candidates: job.candidates.map((c, i) => ({ i, company: job.companies[c.companyIndex]?.company || '', domain: job.companies[c.companyIndex]?.domain || '', name: c.name || '', title: c.title || '' })) } } : {}),
    jobId: job.jobId, sheetId: job.sheetId || null, status: job.status, phase: job.phase, error: job.error || '',
    companies: job.companies.length, searched: job.cursor,
    candidates: job.candidates.length, skippedKnown: job.skippedKnown, researched: job.requestIds.length,
    found: job.rows.length, notFound: job.notFound,
    creditsBefore: job.creditsBefore, creditsAfter: job.creditsAfter,
    creditsUsed: job.creditsBefore !== null && job.creditsAfter !== null ? Math.max(0, job.creditsBefore - job.creditsAfter) : null,
    headers: RAW_HEADERS, rows: job.status === 'READY' ? job.rows : [],
    perCompany: job.companies.map(c => ({ company: c.company, domain: c.domain, contacts: c.contacts || 0, searched: !!c.searched }))
  };
}
const list = (v, max, len = 120) => Array.isArray(v) ? [...new Set(v.map(clean).filter(Boolean).map(s => s.slice(0, len)))].slice(0, max) : [];

async function start(request, env, actor) {
  // The deliberate stop: nothing is queued or spent until the key exists.
  if (!seamlessKeyConfigured(env)) return reply({ ok: false, code: SEAMLESS_KEY_MISSING, error: 'Seamless is not connected yet. Contacts we already hold are still used.' }, 503);
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) return reply({ ok: false, error: 'JSON required' }, 415);
  const raw = await request.text();
  if (raw.length > 60000) return reply({ ok: false, error: 'Too many companies' }, 413);
  let input;
  try { input = JSON.parse(raw); } catch { return reply({ ok: false, error: 'Invalid JSON' }, 400); }
  const clientId = positive(input?.clientId);
  if (!clientId || !(await listLynxCleanerClients(env, actor)).some(c => c.clientId === clientId)) return reply({ ok: false, error: 'You are not the assigned COE for this client.' }, 403);
  const seen = new Set(), companies = [];
  for (const c of Array.isArray(input?.companies) ? input.companies : []) {
    const domain = normalizeDomain(c?.website);
    if (!domain || seen.has(domain)) continue;
    seen.add(domain);
    companies.push({ company: clean(c?.company).slice(0, 200), domain, hash: await domainHash(domain), contacts: 0, searched: false });
  }
  if (!companies.length) return reply({ ok: false, error: 'No company with a valid website.' }, 400);
  if (companies.length > MAX_COMPANIES) return reply({ ok: false, error: `At most ${MAX_COMPANIES} companies per run.` }, 413);
  // Opt-in two-step spend (LYNX Add Contacts): search, stop at CONFIRM with the real candidates,
  // and research only what the person confirms. No perCompany means every match one search
  // returns (up to 50). Callers that do not opt in keep the one-step behaviour.
  const confirmFirst = input?.confirmFirst === true;
  const perCompany = confirmFirst && (input?.perCompany === null || input?.perCompany === undefined) ? NO_LIMIT_PER_COMPANY
    : Math.max(1, Math.min(confirmFirst ? NO_LIMIT_PER_COMPANY : 25, positive(input?.perCompany) || 5));
  const jobId = 'contacts-' + crypto.randomUUID();
  // A saved sheet never pays Seamless twice: domains already searched from it are dropped.
  let sheetId = null, alreadySearched = [];
  if (input?.sheetId !== undefined) {
    sheetId = positive(input.sheetId);
    if (!sheetId) return reply({ ok: false, error: 'Invalid sheet.' }, 400);
    const { fresh } = await reserveSeamlessDomains(env, actor, sheetId, clientId, companies.map(c => c.domain), jobId);
    alreadySearched = companies.filter(c => !fresh.includes(c.domain)).map(c => c.domain);
    companies.splice(0, companies.length, ...companies.filter(c => fresh.includes(c.domain)));
    if (!companies.length) return reply({ ok: true, job: null, alreadySearched });
  }
  const job = await writeJob(env, {
    jobId, sheetId, alreadySearched, confirmFirst, status: 'RUNNING', phase: 'SEARCH', createdAt: new Date().toISOString(),
    owner: { slackMemberId: actor.slackMemberId, userId: actor.userId }, clientId,
    filters: { jobTitles: list(input.jobTitles, 20), seniorities: list(input.seniorities, 5), departments: list(input.departments, 11), perCompany },
    companies, cursor: 0, candidates: [], skippedKnown: 0, requestIds: [], polls: 0, rows: [], notFound: 0,
    creditsBefore: null, creditsAfter: null, error: ''
  });
  try { await env.COE_CLEANER_PIPELINE.send({ type: LYNX_CONTACTS_QUEUE_TYPE, jobId: job.jobId }); }
  catch (error) {
    if (sheetId) await releaseSeamlessDomains(env, actor, sheetId, clientId, companies.map(c => c.domain), jobId).catch(() => {});
    throw error;
  }
  return reply({ ok: true, job: publicJob(job), alreadySearched });
}

function noteCredits(job, client) {
  if (job.creditsBefore === null && client.credits.first !== null) job.creditsBefore = client.credits.first;
  if (client.credits.last !== null) job.creditsAfter = client.credits.last;
}

export async function handleLynxContactsQueueMessage(message, env, { fetchImpl, sleep } = {}) {
  const job = await readJob(env, clean(message?.jobId));
  if (!job || job.status !== 'RUNNING') return { ok: true, skipped: true };
  let client;
  try { client = createSeamlessClient(env, { ...(fetchImpl ? { fetchImpl } : {}), ...(sleep ? { sleep } : {}) }); }
  catch (e) { job.status = 'FAILED'; job.error = safeMessage(e); await writeJob(env, job); await attachSeamlessJob(env, job, RAW_HEADERS).catch(() => {}); return { ok: false }; }
  const next = (delaySeconds = 0) => env.COE_CLEANER_PIPELINE.send({ type: LYNX_CONTACTS_QUEUE_TYPE, jobId: job.jobId }, delaySeconds ? { delaySeconds } : undefined);
  try {
    if (job.phase === 'SEARCH') {
      const stop = Math.min(job.companies.length, job.cursor + SEARCH_BATCH);
      for (; job.cursor < stop; job.cursor++) {
        const company = job.companies[job.cursor];
        const known = await knownContacts(env, company.hash);
        const found = await client.searchContactsByDomain(company.domain, { ...job.filters, limit: Math.min(50, job.filters.perCompany * 2) });
        let kept = 0;
        for (const r of found) {
          if (kept >= job.filters.perCompany) break;
          if (known.names.has(nameKey(r.firstName, r.lastName)) || (r.liUrl && known.linkedin.has(liKey(r.liUrl)))) { job.skippedKnown++; continue; }
          if (!r.searchResultId) continue;
          job.candidates.push({ searchResultId: String(r.searchResultId), companyIndex: job.cursor, ...(job.confirmFirst ? { name: clean([r.firstName, r.lastName].filter(Boolean).join(' ')).slice(0, 120), title: clean(r.jobTitle || r.title).slice(0, 160) } : {}) });
          kept++;
        }
        company.searched = true;
        noteCredits(job, client);
      }
      if (job.cursor < job.companies.length) { await writeJob(env, job); await next(); return { ok: true }; }
      job.phase = job.candidates.length ? 'RESEARCH' : 'DONE';
      if (job.confirmFirst && job.candidates.length) { job.phase = 'CONFIRM'; job.status = 'CONFIRM'; await writeJob(env, job); return { ok: true }; }
    }
    if (job.phase === 'RESEARCH') {
      for (let i = job.requestIds.length; i < job.candidates.length; i += 500) {
        const chunk = job.candidates.slice(i, i + 500);
        const ids = await client.research(chunk.map(c => c.searchResultId));
        const bySearch = new Map(ids.map(x => [x.searchResultId, x.requestId]));
        chunk.forEach(c => { c.requestId = bySearch.get(c.searchResultId) || ''; });
        job.requestIds.push(...chunk.map(c => c.requestId || ''));
        noteCredits(job, client);
        await writeJob(env, job);
      }
      job.phase = 'POLL';
      await writeJob(env, job);
      await next(POLL_DELAY_SECONDS);
      return { ok: true };
    }
    if (job.phase === 'POLL') {
      job.polls++;
      const pending = job.candidates.filter(c => c.requestId && !c.result);
      const results = await client.poll(pending.map(c => c.requestId));
      const byId = new Map(results.map(r => [String(r?.requestId || ''), r]));
      for (const c of pending) {
        const r = byId.get(c.requestId);
        const status = clean(r?.status).toLowerCase();
        if (['done', 'duplicate'].includes(status) && r.contact) c.result = { contact: r.contact };
        else if (['not found', 'missing', 'error'].includes(status) || (status === 'duplicate' && !r.contact)) c.result = { missing: status };
      }
      noteCredits(job, client);
      const waiting = job.candidates.some(c => c.requestId && !c.result);
      if (waiting && job.polls < MAX_POLLS) { await writeJob(env, job); await next(POLL_DELAY_SECONDS); return { ok: true }; }
      job.phase = 'DONE';
    }
    if (job.phase === 'DONE') {
      const emails = new Set();
      const knownByHash = new Map();
      job.rows = [];
      job.notFound = 0;
      for (const c of job.candidates) {
        if (!c.result?.contact) { job.notFound++; continue; }
        const company = job.companies[c.companyIndex];
        if (!knownByHash.has(company.hash)) knownByHash.set(company.hash, await knownContacts(env, company.hash));
        const row = seamlessContactToRaw(c.result.contact, company);
        const email = clean(row[RAW_HEADERS.indexOf('Email 1')]).toLowerCase();
        if (email && (emails.has(email) || knownByHash.get(company.hash).emails.has(email))) { job.skippedKnown++; continue; }
        if (email) emails.add(email);
        company.contacts = (company.contacts || 0) + 1;
        job.rows.push(row);
      }
      job.status = 'READY';
      await writeJob(env, job);
      await attachSeamlessJob(env, job, RAW_HEADERS).catch(e => console.error('Sheet attach failed:', safeMessage(e)));
      return { ok: true };
    }
    return { ok: true };
  } catch (e) {
    job.status = 'FAILED';
    job.error = safeMessage(e);
    noteCredits(job, client);
    await writeJob(env, job);
    await attachSeamlessJob(env, job, RAW_HEADERS).catch(err => console.error('Sheet attach failed:', safeMessage(err)));
    return { ok: false, error: job.error };
  }
}

/** Second confirm: research only the chosen candidates, and only if the person confirmed the
 * exact maximum (chosen × 6). Cancel releases the websites so a later run can search again. */
async function decide(request, env, actor, action) {
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) return reply({ ok: false, error: 'JSON required' }, 415);
  const raw = await request.text();
  if (raw.length > 60000) return reply({ ok: false, error: 'Request too large' }, 413);
  let input;
  try { input = JSON.parse(raw); } catch { return reply({ ok: false, error: 'Invalid JSON' }, 400); }
  const job = await readJob(env, clean(input?.jobId));
  if (!job || job.owner?.slackMemberId !== actor.slackMemberId) return reply({ ok: false, error: 'Job not found' }, 404);
  if (job.status !== 'CONFIRM') return reply({ ok: false, error: 'This search is not waiting for a confirmation.' }, 409);
  if (action === 'cancel') {
    job.status = 'CANCELLED'; job.phase = 'DONE'; job.candidates = [];
    await writeJob(env, job);
    if (job.sheetId) await releaseSeamlessDomains(env, actor, job.sheetId, job.clientId, job.companies.map(c => c.domain), job.jobId).catch(() => {});
    return reply({ ok: true, job: publicJob(job) });
  }
  const picks = Array.isArray(input?.candidates) ? [...new Set(input.candidates)] : null;
  if (!picks || !picks.length || picks.some(i => !Number.isSafeInteger(i) || i < 0 || i >= job.candidates.length)) return reply({ ok: false, error: 'Choose at least one contact to buy.' }, 400);
  if (Number(input?.maxCredits) !== picks.length * CREDITS_PER_CONTACT) return reply({ ok: false, code: 'CREDITS_CHANGED', error: 'The credit total changed. Review it and confirm again.' }, 409);
  const keep = new Set(picks);
  job.candidates = job.candidates.filter((_, i) => keep.has(i));
  job.confirmedCredits = picks.length * CREDITS_PER_CONTACT;
  job.confirmedAt = new Date().toISOString();
  job.status = 'RUNNING'; job.phase = 'RESEARCH';
  await writeJob(env, job);
  await env.COE_CLEANER_PIPELINE.send({ type: LYNX_CONTACTS_QUEUE_TYPE, jobId: job.jobId });
  return reply({ ok: true, job: publicJob(job) });
}

export async function serveLynxContacts(request, env) {
  if (!equal(request.headers.get('x-chuck-insights-token'), env.CHUCK_QBO_INSIGHTS_TOKEN)) return reply({ ok: false, error: 'Not found' }, 404);
  if (!env.CHUCK_COE_CV_R2?.put || !env.COE_CLEANER_PIPELINE?.send || !env.CHUCK_DATA_DB?.prepare) return reply({ ok: false, error: 'Contact lookup unavailable' }, 503);
  const url = new URL(request.url), action = url.pathname.slice(LYNX_CONTACTS_PREFIX.length);
  try {
    const actor = await resolveLynxCleanerActor(env, clean(request.headers.get('x-lynx-session-hash')));
    if (!actor) return reply({ ok: false, error: 'Verified COE team member required' }, 403);
    if (action === 'availability' && request.method === 'GET') return reply({ ok: true, seamless: seamlessKeyConfigured(env) });
    if (action === 'start' && request.method === 'POST') return await start(request, env, actor);
    if (action === 'status' && request.method === 'GET') {
      const job = await readJob(env, clean(url.searchParams.get('job')));
      if (!job || job.owner?.slackMemberId !== actor.slackMemberId) return reply({ ok: false, error: 'Job not found' }, 404);
      return reply({ ok: true, job: publicJob(job) });
    }
    if ((action === 'confirm' || action === 'cancel') && request.method === 'POST') return await decide(request, env, actor, action);
    return reply({ ok: false, error: 'Not found' }, 404);
  } catch (e) {
    console.error('LYNX contacts request failed:', safeMessage(e));
    return reply({ ok: false, error: safeMessage(e) }, 500);
  }
}
