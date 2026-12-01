// Chuck two-worker boundary: all COE data/database work runs in chuck-data-engine.

const INTERNAL_BASE = 'https://chuck-data-engine.internal';

async function callDataEngine(env, path, payload = {}) {
  const service = env?.DATA_ENGINE;
  if (!service || typeof service.fetch !== 'function') {
    throw new Error('DATA_ENGINE service binding is not configured.');
  }

  const response = await service.fetch(new Request(`${INTERNAL_BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload)
  }));

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }

  if (!response.ok || data?.ok === false) {
    throw new Error(String(data?.error || `Data Engine request failed (${response.status}).`));
  }

  return data;
}

export async function loadEligibilitySnapshotRemote(env, contacts = []) {
  const data = await callDataEngine(env, '/v1/eligibility/snapshot', { contacts });
  return {
    qboEmails: new Set(data.qboEmails || []),
    wrongEmailKeys: new Set(data.wrongEmailKeys || []),
    wrongPhoneKeys: new Set(data.wrongPhoneKeys || []),
    undeliveredByEmail: new Map(data.undeliveredByEmail || [])
  };
}

export function previewDbUpsertFileRemote(env, fileRef) {
  return callDataEngine(env, '/v1/db-upsert/preview-file', { fileRef });
}

export function previewOutreachFileRemote(env, { fileRef, mapping = null, type }) {
  return callDataEngine(env, '/v1/outreach/preview-file', {
    fileRef,
    ...(mapping ? { mapping } : {}),
    type
  });
}

export function prepareReuseRemote(env, {
  fileRef,
  client,
  campaign,
  channelId,
  threadTs = ''
} = {}) {
  return callDataEngine(env, '/v1/reuse/prepare', {
    fileRef,
    client,
    campaign,
    channelId,
    threadTs
  });
}

export function previewBridgeToMasterRemote(env, { workbookName = '', limit = 10000 } = {}) {
  return callDataEngine(env, '/v1/bridge-master/preview', { workbookName, limit });
}

export function queueCleanerTransformRemote({ context, session, runSettings } = {}) {
  const existingWorkbookNames = Array.isArray(session?.existingWorkbookNames)
    ? session.existingWorkbookNames.slice(0, 1500)
    : [];

  return callDataEngine(context?.env, '/v1/cleaner/queue-transform', {
    jobId: `cleaner:${Date.now()}:${typeof crypto?.randomUUID === 'function' ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10)}`,
    rawFile: session?.rawFile || null,
    mappingFile: session?.mappingFile || null,
    userId: context?.userId || context?.actorId || session?.userId || '',
    actorId: context?.actorId || context?.userId || session?.userId || '',
    channelId: context?.channelId || session?.channelId || '',
    threadTs: context?.threadTs || session?.threadTs || '',
    requesterName: session?.requesterName || '',
    runSettings: runSettings || session?.runSettings || {},
    existingWorkbookNames,
    startedAt: new Date().toISOString()
  });
}

export function queueCleanerDatabaseImportRemote({ context, session } = {}) {
  return callDataEngine(context?.env, '/v1/cleaner/queue-import', {
    fileRef: session?.reviewCsvFile || null,
    reviewNonce: session?.reviewNonce || '',
    ownerUserId: session?.userId || context?.userId || context?.actorId || '',
    selectedClient: {
      clientAccount: session?.runSettings?.client || session?.reviewSummary?.client || '',
      clientId: session?.runSettings?.clientId ?? null,
      requesterUserId: session?.runSettings?.requesterUserId ?? null
    },
    totalRows: Number(session?.reviewSummary?.callRows || 0)
  });
}

export function dispatchAuthorizedCoeDataActionRemote(env, pending = {}) {
  return callDataEngine(env, '/v1/authorized/dispatch', { pending });
}

export function makeCoeDataJobId(now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const suffix = typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(16).slice(2, 10);
  return `#COE_Data_Upsert_${day}_${suffix}`;
}
