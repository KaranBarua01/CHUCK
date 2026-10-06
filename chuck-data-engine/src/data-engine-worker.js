import { handleCleanerDatabaseQueue, queueCleanerDatabaseImport } from './data/db/cleaner/d1Pipeline.js';
import { loadEligibilitySnapshot } from './features/coe/data/eligibility.js';
import { previewDbUpsert, dispatchAuthorizedCoeDataAction } from './data/db/cleaner/coeDataQueue.js';
import { previewOutreachUpdate } from './data/db/cleaner/outreachStore.js';
import { previewBridgeToMaster } from './features/coe/bridge-to-master/engine.js';
import { downloadSlackFile } from './integrations/slack/client.js';
import { readCleanedCallData } from './features/coe/cleaner/workbook.js';
import { readOutreachRows } from './features/coe/outreachUpdate.js';
import { queueCleanerTransform } from './features/coe/cleaner/remoteTransform.js';

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/') {
        return json({ ok: true, service: 'chuck-data-engine', version: '3.9.99.5-two-worker' });
      }
      if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed.' }, 405);
      const body = await readJson(request);

      if (url.pathname === '/v1/eligibility/snapshot') {
        const snap = await loadEligibilitySnapshot(env, body.contacts || []);
        return json({
          ok: true,
          qboEmails: [...snap.qboEmails],
          wrongEmailKeys: [...snap.wrongEmailKeys],
          wrongPhoneKeys: [...snap.wrongPhoneKeys],
          undeliveredByEmail: [...snap.undeliveredByEmail.entries()]
        });
      }

      if (url.pathname === '/v1/db-upsert/preview-file') {
        const fileRef = requireFileRef(body.fileRef);
        const downloaded = await downloadSlackFile(requireSlackToken(env), fileRef);
        const parsed = readCleanedCallData({ fileData: downloaded.fileData, fileName: downloaded.fileName || fileRef.name });
        const preview = await previewDbUpsert(env, parsed);
        return json({ ok: true, preview, workbookName: parsed.workbookFileName || fileRef.name, totalRows: parsed.callRows.length });
      }

      if (url.pathname === '/v1/outreach/preview-file') {
        const fileRef = requireFileRef(body.fileRef);
        const downloaded = await downloadSlackFile(requireSlackToken(env), fileRef);
        const parsed = readOutreachRows({ fileData: downloaded.fileData, fileName: downloaded.fileName || fileRef.name });
        const preview = await previewOutreachUpdate(env, parsed.rows, body.mapping || {}, body.type || 'email');
        return json({ ok: true, preview, totalRows: parsed.rows.length });
      }

      if (url.pathname === '/v1/bridge-master/preview') {
        const preview = await previewBridgeToMaster(env, {
          workbookName: String(body.workbookName || '').trim(),
          limit: Number(body.limit || env.COE_DATA_MAX_ROWS || 10000),
          jobId: String(body.jobId || '').trim()
        });
        return json({ ok: true, preview });
      }

      if (url.pathname === '/v1/cleaner/queue-transform') {
        const result = await queueCleanerTransform(env, body);
        return json({ ok: true, ...result });
      }

      if (url.pathname === '/v1/cleaner/queue-import') {
        const fileRef = requireFileRef(body.fileRef);
        const ownerUserId = String(body.ownerUserId || '').trim();
        const reviewNonce = String(body.reviewNonce || '').trim();
        if (!ownerUserId || !reviewNonce) throw new Error('Cleaner queue import requires ownerUserId and reviewNonce.');
        const result = await queueCleanerDatabaseImport({
          context: { env, userId: ownerUserId, actorId: ownerUserId },
          session: {
            userId: ownerUserId,
            reviewNonce,
            reviewCsvFile: fileRef,
            reviewSummary: { callRows: Number(body.totalRows || 0), csvFileName: fileRef.name }
          }
        });
        return json({ ok: true, ...result });
      }

      if (url.pathname === '/v1/authorized/dispatch') {
        const pending = body.pending;
        if (!pending || typeof pending !== 'object' || !pending.id || !pending.userId || !pending.command) {
          throw new Error('Authorized dispatch requires a complete pending action.');
        }
        const result = await dispatchAuthorizedCoeDataAction(env, pending);
        return json({ ok: true, ...result });
      }

      return json({ ok: false, error: 'Not found.' }, 404);
    } catch (error) {
      console.error('Chuck Data Engine Error:', error);
      return json({ ok: false, error: safeMessage(error) }, 500);
    }
  },

  async queue(batch, env) {
    await handleCleanerDatabaseQueue(batch, env);
  }
};

function requireSlackToken(env) {
  const token = String(env?.SLACK_BOT_TOKEN || '').trim();
  if (!token) throw new Error('SLACK_BOT_TOKEN is not configured on chuck-data-engine.');
  return token;
}
function requireFileRef(fileRef) {
  const ref = fileRef && typeof fileRef === 'object' ? fileRef : null;
  if (!ref?.id) throw new Error('Slack file reference is missing.');
  return { ...ref, id: String(ref.id), name: String(ref.name || '') };
}
async function readJson(request) {
  try { return await request.json(); } catch { throw new Error('Invalid JSON request body.'); }
}
function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}
function safeMessage(error) {
  return String(error instanceof Error ? error.message : error || 'Unknown error').replace(/\s+/g, ' ').slice(0, 500);
}
