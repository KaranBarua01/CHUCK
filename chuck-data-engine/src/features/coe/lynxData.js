// ======================================================
// LYNX COE DATA ACTIONS: BRIDGE TO MASTER, OUTREACH UPDATE, COE REUSE
// ======================================================
// Second caller for the existing Slack jobs. Previews are always recomputed on
// the server from the current data; applies go through the same authorized
// dispatch and queue jobs as Slack. In LYNX a live COE ATL/TL session replaces
// Slack's admin password for Bridge and Outreach; Reuse is open to all COE roles
// (it is passwordless in Slack too) and only for the person's own clients.
// ======================================================

import { resolveLynxCleanerActor, listLynxCleanerClients } from './cleaner/lynxSource.js';
import { readCoeInputFile, LYNX_FILE_PREFIX } from './data/inputFile.js';
import { previewBridgeToMaster } from './bridge-to-master/engine.js';
import { dispatchAuthorizedCoeDataAction, previewDbUpsert } from '../../data/db/cleaner/coeDataQueue.js';
import { previewOutreachUpdate } from '../../data/db/cleaner/outreachStore.js';
import { readOutreachRows } from './outreachUpdate.js';
import { detectOutreachMapping } from './outreach/mapping.js';
import { readReusableData, buildReuseOutput } from './reuse/workbook.js';
import { applyCleanerRemovalGate } from './cleaner/removalGate.js';

export const LYNX_DATA_PREFIX = '/v1/coe/lynx-data/';
const MANAGERS = new Set(['COE_ATL', 'COE_TL']);
const MAX_BYTES = 10 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const clean = v => String(v ?? '').trim();
const reply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
const safeMessage = e => String(e instanceof Error ? e.message : e || 'Unknown error').replace(/\s+/g, ' ').slice(0, 300);
const safeName = n => clean(n).replace(/[^A-Za-z0-9._() -]/g, '_').slice(0, 200) || 'upload.xlsx';

function equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length < 32 || b.length < 32 || a.length > 256 || b.length > 256) return false;
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

/** Only files this person uploaded through LYNX. */
async function ownFileRef(env, actor, fileRef) {
  const r2Key = clean(fileRef?.r2Key);
  if (!r2Key.startsWith(LYNX_FILE_PREFIX)) throw Object.assign(new Error('Upload the file in LYNX first.'), { status: 400 });
  const head = await env.CHUCK_COE_CV_R2.head?.(r2Key) ?? await env.CHUCK_COE_CV_R2.get(r2Key);
  if (!head || head.customMetadata?.owner !== actor.slackMemberId) throw Object.assign(new Error('File not found.'), { status: 404 });
  return { id: 'r2', r2Key, name: r2Key.split('/').pop() };
}
const fileUuid = ref => ref.r2Key.slice(LYNX_FILE_PREFIX.length, LYNX_FILE_PREFIX.length + 36);

async function activeBridgeJob(env) {
  return (await env.COE_CLEANER_DB.prepare(
    "SELECT job_id FROM coe_data_jobs WHERE command='BRIDGE_TO_COE_MASTER' AND status IN ('AUTHORIZED','PROCESSING') LIMIT 1"
  ).first())?.job_id || null;
}
async function existingJob(env, jobId) {
  return env.COE_CLEANER_DB.prepare('SELECT job_id, status FROM coe_data_jobs WHERE job_id=? LIMIT 1').bind(jobId).first();
}

async function outreachPreview(env, fileRef, type, mapping) {
  const downloaded = await readCoeInputFile(env, fileRef);
  const parsed = readOutreachRows({ fileData: downloaded.fileData, fileName: downloaded.fileName });
  const detected = mapping && typeof mapping === 'object'
    ? { mapping, headers: parsed.headers, unresolved: [...(Number(mapping.email) >= 0 ? [] : ['Email Address']), ...(Number(mapping.status) >= 0 ? [] : [type === 'call' ? 'Call Outcome' : 'Email Delivery'])] }
    : detectOutreachMapping(parsed.headers, type);
  if (detected.unresolved.length) return { headers: parsed.headers, mapping: detected.mapping, unresolved: detected.unresolved, totalRows: parsed.rows.length, preview: null };
  return { headers: parsed.headers, mapping: detected.mapping, unresolved: [], totalRows: parsed.rows.length, preview: await previewOutreachUpdate(env, parsed.rows, detected.mapping, type) };
}

async function reusePrepare(env, actor, fileRef, clientAccount, campaign) {
  const downloaded = await readCoeInputFile(env, fileRef);
  const parsed = readReusableData({ fileData: downloaded.fileData, fileName: downloaded.fileName });
  let result = buildReuseOutput({ parsed, client: clientAccount, campaign, now: new Date() });
  result = await applyCleanerRemovalGate(env, result);
  const id = fileUuid(fileRef);
  const xlsxKey = `${LYNX_FILE_PREFIX}${id}/reuse/${safeName(result.workbookFileName)}`;
  const csvKey = `${LYNX_FILE_PREFIX}${id}/reuse/${safeName(result.csvFileName)}`;
  const meta = { owner: actor.slackMemberId };
  await env.CHUCK_COE_CV_R2.put(xlsxKey, result.workbookBytes, { httpMetadata: { contentType: XLSX_TYPE }, customMetadata: meta });
  await env.CHUCK_COE_CV_R2.put(csvKey, result.csvBytes, { httpMetadata: { contentType: 'text/csv; charset=utf-8' }, customMetadata: meta });
  const bridge = await previewDbUpsert(env, result);
  const stats = result.eligibilityStats || {};
  const summary = { client: clientAccount, campaign, tag: result.fileTag, callRows: result.callRows.length, emailRows: result.emailRows.length, qboRemoved: Number(stats.qboRemoved || 0), wrongNumbersRemoved: Number(stats.wrongNumbersRemoved || 0), undeliveredEmailsRemoved: Number(stats.undeliveredEmailsRemoved || 0) };
  return {
    summary,
    preview: { sourceRows: parsed.callRows.length, callRows: summary.callRows, emailRows: summary.emailRows, qboRemoved: summary.qboRemoved, wrongNumbersRemoved: summary.wrongNumbersRemoved, undeliveredEmailsRemoved: summary.undeliveredEmailsRemoved, bridgeNew: bridge.newContacts, bridgeAppearanceUpdates: bridge.appearanceUpdates, bridgeUnchanged: bridge.unchanged, estimatedWrites: bridge.estimatedWrites, estimatedReads: bridge.estimatedReads },
    files: { xlsx: { r2Key: xlsxKey, name: result.workbookFileName }, csv: { id: 'r2', r2Key: csvKey, name: result.csvFileName } }
  };
}

async function body(request) {
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) throw Object.assign(new Error('JSON required'), { status: 415 });
  const raw = await request.text();
  if (raw.length > 8000) throw Object.assign(new Error('Request too large'), { status: 413 });
  return JSON.parse(raw);
}

export async function serveLynxData(request, env) {
  if (!equal(request.headers.get('x-chuck-insights-token'), env.CHUCK_QBO_INSIGHTS_TOKEN)) return reply({ ok: false, error: 'Not found' }, 404);
  if (!env.CHUCK_COE_CV_R2?.put || !env.COE_CLEANER_PIPELINE?.send || !env.COE_CLEANER_DB?.prepare || !env.CHUCK_DATA_DB?.prepare) return reply({ ok: false, error: 'COE data actions unavailable' }, 503);
  const url = new URL(request.url), action = url.pathname.slice(LYNX_DATA_PREFIX.length);
  try {
    const actor = await resolveLynxCleanerActor(env, clean(request.headers.get('x-lynx-session-hash')));
    // COE data actions stay COE-team only; Super Admin access covers the Cleaner and Find contacts.
    if (!actor || actor.superAdmin) return reply({ ok: false, error: 'Verified COE team member required' }, 403);
    const manager = MANAGERS.has(actor.role);
    if (action === 'access' && request.method === 'GET') return reply({ ok: true, role: actor.role, bridge: manager, outreach: manager, reuse: true });

    if (action === 'upload' && request.method === 'POST') {
      if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('multipart/form-data')) return reply({ ok: false, error: 'Multipart upload required' }, 415);
      const form = await request.formData(), file = form.get('file');
      if (!file || typeof file.arrayBuffer !== 'function') return reply({ ok: false, error: 'Attach a file' }, 400);
      if (!/\.(xlsx|xls|xlsm|csv|tsv)$/i.test(clean(file.name))) return reply({ ok: false, error: 'Use .xlsx, .xls, .xlsm, .csv or .tsv' }, 400);
      if (!(file.size > 0) || file.size > MAX_BYTES) return reply({ ok: false, error: 'Files must be 10 MB or smaller' }, 413);
      const r2Key = `${LYNX_FILE_PREFIX}${crypto.randomUUID()}/${safeName(file.name)}`;
      await env.CHUCK_COE_CV_R2.put(r2Key, await file.arrayBuffer(), { customMetadata: { owner: actor.slackMemberId, originalName: clean(file.name).slice(0, 200) } });
      return reply({ ok: true, fileRef: { r2Key, name: r2Key.split('/').pop() } });
    }

    if (action.startsWith('bridge/') || action.startsWith('outreach/')) {
      if (!manager) return reply({ ok: false, error: 'COE ATL or COE TL required' }, 403);
    }

    if (action === 'bridge/preview' && request.method === 'POST') {
      return reply({ ok: true, activeJob: await activeBridgeJob(env), preview: await previewBridgeToMaster(env, { workbookName: '', limit: Number(env.COE_DATA_MAX_ROWS || 10000) }) });
    }
    if (action === 'bridge/apply' && request.method === 'POST') {
      const input = await body(request);
      if (!UUID.test(clean(input?.requestId))) return reply({ ok: false, error: 'Invalid request' }, 400);
      const active = await activeBridgeJob(env);
      if (active) return reply({ ok: false, error: 'A Bridge to COE Master job is already running (' + active + '). Wait for it to finish.' }, 409);
      const preview = await previewBridgeToMaster(env, { workbookName: '', limit: Number(env.COE_DATA_MAX_ROWS || 10000) });
      if (!Number(preview?.totalRows || 0)) return reply({ ok: true, queued: false, preview, message: 'Nothing pending in the Bridge.' });
      const jobId = '#COE_Data_Upsert_' + new Date().toISOString().slice(0, 10) + '_bridge_lynx_' + input.requestId.slice(0, 8);
      const queued = await dispatchAuthorizedCoeDataAction(env, { id: 'lynx-' + input.requestId, userId: actor.slackMemberId, command: 'BRIDGE_TO_COE_MASTER', payload: {}, preview, metadata: { jobId, source: 'LYNX' } });
      return reply({ ok: true, queued: true, jobId, type: queued.type, preview });
    }

    if (action === 'outreach/preview' && request.method === 'POST') {
      const input = await body(request);
      const type = clean(input?.type).toLowerCase() === 'call' ? 'call' : 'email';
      const fileRef = await ownFileRef(env, actor, input?.fileRef);
      return reply({ ok: true, type, ...(await outreachPreview(env, fileRef, type, input?.mapping || null)) });
    }
    if (action === 'outreach/apply' && request.method === 'POST') {
      const input = await body(request);
      const type = clean(input?.type).toLowerCase() === 'call' ? 'call' : 'email';
      const fileRef = await ownFileRef(env, actor, input?.fileRef);
      const jobId = '#COE_Data_Upsert_' + new Date().toISOString().slice(0, 10) + '_outreach_lynx_' + fileUuid(fileRef).slice(0, 8);
      const existing = await existingJob(env, jobId);
      if (existing) return reply({ ok: true, queued: false, already: true, jobId, status: existing.status });
      const result = await outreachPreview(env, fileRef, type, input?.mapping || null);
      if (!result.preview) return reply({ ok: false, error: 'Choose the ' + result.unresolved.join(' and ') + ' column first.', ...result }, 400);
      const payload = { fileRef, type, mapping: result.mapping, totalRows: result.totalRows };
      const queued = await dispatchAuthorizedCoeDataAction(env, { id: 'lynx-' + fileUuid(fileRef), userId: actor.slackMemberId, command: 'OUTREACH_UPDATE', payload, preview: result.preview, metadata: { jobId, source: 'LYNX' } });
      return reply({ ok: true, queued: true, jobId, type: queued.type, preview: result.preview });
    }

    if (action === 'reuse/prepare' && request.method === 'POST') {
      const input = await body(request);
      const campaign = clean(input?.campaign).slice(0, 120);
      const client = (await listLynxCleanerClients(env, actor)).find(c => c.clientId === Number(input?.clientId));
      if (!client) return reply({ ok: false, error: 'You are not the assigned COE for this client.' }, 403);
      if (!campaign) return reply({ ok: false, error: 'Enter the campaign name' }, 400);
      const fileRef = await ownFileRef(env, actor, input?.fileRef);
      return reply({ ok: true, ...(await reusePrepare(env, actor, fileRef, client.account, campaign)) });
    }
    if (action === 'reuse/apply' && request.method === 'POST') {
      const input = await body(request);
      const campaign = clean(input?.campaign).slice(0, 120);
      const client = (await listLynxCleanerClients(env, actor)).find(c => c.clientId === Number(input?.clientId));
      if (!client || !campaign) return reply({ ok: false, error: 'Client and campaign required' }, 400);
      const fileRef = await ownFileRef(env, actor, input?.fileRef);
      const jobId = '#COE_Data_Upsert_' + new Date().toISOString().slice(0, 10) + '_reuse_lynx_' + fileUuid(fileRef).slice(0, 8);
      const existing = await existingJob(env, jobId);
      if (existing) return reply({ ok: true, queued: false, already: true, jobId, status: existing.status });
      const prepared = await reusePrepare(env, actor, fileRef, client.account, campaign);
      const payload = { csvFileRef: prepared.files.csv, summary: prepared.summary, sourceFileName: fileRef.name };
      const queued = await dispatchAuthorizedCoeDataAction(env, { id: 'lynx-' + fileUuid(fileRef), userId: actor.slackMemberId, command: 'COE_REUSE', payload, preview: prepared.preview, metadata: { jobId, source: 'LYNX' } });
      return reply({ ok: true, queued: true, jobId, type: queued.type, ...prepared });
    }

    if (action === 'file' && request.method === 'GET') {
      const r2Key = clean(url.searchParams.get('key'));
      if (!r2Key.startsWith(LYNX_FILE_PREFIX) || !/\/reuse\//.test(r2Key)) return reply({ ok: false, error: 'File not found' }, 404);
      const object = await env.CHUCK_COE_CV_R2.get(r2Key);
      if (!object || object.customMetadata?.owner !== actor.slackMemberId) return reply({ ok: false, error: 'File not found' }, 404);
      const name = r2Key.split('/').pop();
      return new Response(object.body, { headers: { 'Content-Type': /\.csv$/i.test(name) ? 'text/csv; charset=utf-8' : XLSX_TYPE, 'Content-Disposition': 'attachment; filename="' + name + '"', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
    }

    if (action === 'job' && request.method === 'GET') {
      const jobId = clean(url.searchParams.get('id'));
      if (!/^#COE_Data_Upsert_\d{4}-\d{2}-\d{2}_(bridge|outreach|reuse)_lynx_[0-9a-f]{8}$/.test(jobId)) return reply({ ok: false, error: 'Job not found' }, 404);
      const job = await env.COE_CLEANER_DB.prepare('SELECT job_id, command, requester_slack_id, status, total_rows, matched_rows, inserted_rows, updated_rows, skipped_rows, failed_rows, error_message, created_at, completed_at FROM coe_data_jobs WHERE job_id=? LIMIT 1').bind(jobId).first();
      if (!job || job.requester_slack_id !== actor.slackMemberId) return reply({ ok: false, error: 'Job not found' }, 404);
      const { requester_slack_id, ...rest } = job;
      return reply({ ok: true, job: rest });
    }
    return reply({ ok: false, error: 'Not found' }, 404);
  } catch (error) {
    const status = Number(error?.status) || 500;
    if (status === 500) console.error('LYNX COE data request failed:', safeMessage(error));
    return reply({ ok: false, error: safeMessage(error) }, status);
  }
}
