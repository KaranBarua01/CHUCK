import { normalizeContactEmail, findHeaderColumn, splitAppearances } from '../../../features/coe/data/contactIdentity.js';
import { createCoeDataJob, makeCoeDataJobId, reserveCoeWriteBudget, reserveCoeReadBudget, updateCoeDataJob, completeCoeDataJob, failCoeDataJob } from '../../../features/coe/data/jobStore.js';
import { registerCoeQueueJob } from '../../../features/coe/data/jobQueue.js';
import { sendCoeDataJobAuditDm } from '../../../features/coe/data/auditDm.js';

export async function previewDbUpsert(env, parsed = {}) {
  const db = requireCleanerDb(env);
  const headers = parsed.callHeaders || [];
  const rows = parsed.callRows || [];
  const emailIndex = headers.findIndex(h => ['email id','email address'].includes(normalizeHeader(h)));
  const tagIndex = findHeaderColumn(headers,['Tags']);
  if (emailIndex < 0) throw new Error('CALL_DATA requires Email ID or Email Address.');
  const unique = new Map();
  let invalidEmailRows = 0;
  for (const row of rows) {
    const email = normalizeContactEmail(row[emailIndex]);
    if (!email) { invalidEmailRows += 1; continue; }
    const tag = tagIndex >= 0 ? String(row[tagIndex] ?? '').trim() : '';
    if (!unique.has(email)) unique.set(email,{email,tags:new Set()});
    if (tag) unique.get(email).tags.add(tag);
  }
  const existing = new Map();
  for (const chunk of chunks([...unique.keys()], lookupChunk(env))) {
    if (!chunk.length) continue;
    const sql = `SELECT email_id, appearances FROM bridge_contacts WHERE LOWER(TRIM(email_id)) IN (${chunk.map(()=>'?').join(',')})`;
    const out = await db.prepare(sql).bind(...chunk).all();
    for (const row of rowsOf(out)) {
      const email = normalizeContactEmail(row.email_id);
      if (!email) continue;
      const set = existing.get(email) || new Set();
      for (const value of splitAppearances(row.appearances)) set.add(value.toLowerCase());
      existing.set(email,set);
    }
  }
  let newContacts=0, appearanceUpdates=0, unchanged=0;
  for (const [email,info] of unique) {
    const stored=existing.get(email);
    if (!stored) { newContacts += 1; continue; }
    if ([...info.tags].some(tag=>!stored.has(tag.toLowerCase()))) appearanceUpdates += 1;
    else unchanged += 1;
  }
  const estimatedWrites = newContacts + appearanceUpdates + 2;
  return { totalRows:rows.length, usableEmailRows:unique.size, invalidEmailRows, newContacts, appearanceUpdates, unchanged, estimatedWrites, estimatedReads:unique.size + existing.size };
}

export async function dispatchAuthorizedCoeDataAction(env, pending = {}) {
  const queue = env?.COE_CLEANER_PIPELINE;
  if (!queue || typeof queue.send !== 'function') throw new Error('COE_CLEANER_PIPELINE Queue binding is not configured.');

  const type = authorizedType(pending.command);
  const jobId = clean(pending.metadata?.jobId) || makeCoeDataJobId(pending.command);
  const seed = buildQueueSeed(env, pending, jobId);
  const registration = await registerCoeQueueJob(env, seed);

  if (!registration.shouldEnqueue) {
    return { queued:true, type, jobId, duplicate:true, ...registration.queue };
  }

  try {
    await queue.send({
      type,
      pendingId: pending.id,
      userId: pending.userId,
      channelId: pending.channelId,
      threadTs: pending.threadTs,
      payload: pending.payload || {},
      preview: pending.preview || {},
      metadata: { ...(pending.metadata || {}), jobId }
    });
  } catch (error) {
    await failCoeDataJob(env, jobId, error).catch(()=>{});
    throw error;
  }

  return { queued:true, type, jobId, command:seed.command, totalRows:seed.total_rows, ...registration.queue };
}

export async function handleAuthorizedCoeDataQueueMessage(message, env) {
  const type=String(message?.type||'').toUpperCase();
  if(type==='AUTHORIZED_DB_UPSERT') return handleAuthorizedDbUpsert(message,env);
  if(type==='AUTHORIZED_OUTREACH_UPDATE') return (await import('./outreachStore.js')).handleAuthorizedOutreachJob(message,env);
  if(type==='AUTHORIZED_BRIDGE_TO_MASTER') return (await import('../../../features/coe/bridge-to-master/engine.js')).handleAuthorizedBridgeToMasterJob(message,env);
  if(type==='AUTHORIZED_COE_REUSE') return (await import('../../../features/coe/reuse/workbook.js')).handleAuthorizedReuseJob(message,env);
  if(type==='OUTREACH_BATCH') return (await import('./outreachStore.js')).handleOutreachBatchMessage(message,env);
  if(type==='BRIDGE_MASTER_BATCH') return (await import('../../../features/coe/bridge-to-master/engine.js')).handleBridgeMasterBatchMessage(message,env);
  return null;
}

async function handleAuthorizedDbUpsert(message,env){
  const preview=message.preview||{}; const payload=message.payload||{}; const jobId=String(message.metadata?.jobId||makeCoeDataJobId('DB_UPSERT')).trim();
  await createCoeDataJob(env,{job_id:jobId,command:'DB_UPSERT',requester_slack_id:message.userId,source_file:payload.fileRef?.name||'',workbook_name:payload.workbookName||payload.fileRef?.name||'',total_rows:preview.totalRows||payload.totalRows||0,matched_rows:(preview.appearanceUpdates||0)+(preview.unchanged||0),inserted_rows:0,updated_rows:0,skipped_rows:0,estimated_write_units:preview.estimatedWrites||0,estimated_read_units:preview.estimatedReads||0,status:'AUTHORIZED'});
  const budget=await reserveCoeWriteBudget(env,{jobId,estimatedWrites:preview.estimatedWrites||0});
  if(!budget.allowed){await failCoeDataJob(env,jobId,'COE daily write budget would exceed the hard limit.');throw permanent('COE daily write budget would exceed the hard limit.');}
  const readBudget=await reserveCoeReadBudget(env,{jobId,estimatedReads:preview.estimatedReads||0});
  if(!readBudget.allowed){await failCoeDataJob(env,jobId,'COE daily read budget would exceed the 4M engineering ceiling.');throw permanent('COE daily read budget would exceed the 4M engineering ceiling.');}
  const {queueCleanedWorkbookDatabaseImport}=await import('./d1Pipeline.js');
  const result=await queueCleanedWorkbookDatabaseImport({context:{env,userId:message.userId,actorId:message.userId},fileRef:payload.fileRef,totalRows:preview.totalRows||payload.totalRows||0,coeDataJobId:jobId});
  if (result?.alreadyCompleted) {
    const completed = await completeCoeDataJob(env,jobId);
    await sendCoeDataJobAuditDm(env,completed).catch(()=>{});
  } else {
    await updateCoeDataJob(env,jobId,{status:'PROCESSING'});
  }
  return {queued:true,jobId,result};
}

function buildQueueSeed(env,pending,jobId){
  const command=clean(pending.command).toUpperCase();
  const preview=pending.preview||{};
  const payload=pending.payload||{};
  const totalRows=Math.max(0,Number(preview.totalRows ?? preview.callRows ?? payload.totalRows ?? 0));
  const size=batchSize(env);
  let matchedRows=0;
  let totalBatches=Math.ceil(totalRows/size);

  if(command==='OUTREACH_UPDATE') matchedRows=Math.max(0,Number(preview.matchedRows||0));
  else if(command==='BRIDGE_TO_COE_MASTER'){
    matchedRows=Math.max(0,Number(preview.appearanceUpdates||0)+Number(preview.unchanged||0));
    totalBatches=Math.max(0,Number(preview.totalBatches||totalBatches));
  } else if(command==='DB_UPSERT'){
    matchedRows=Math.max(0,Number(preview.appearanceUpdates||0)+Number(preview.unchanged||0));
  } else if(command==='COE_REUSE'){
    matchedRows=Math.max(0,Number(preview.bridgeAppearanceUpdates||0)+Number(preview.bridgeUnchanged||0));
  }

  return{
    job_id:jobId,
    command,
    requester_slack_id:clean(pending.userId),
    source_file:clean(payload.fileRef?.name||payload.sourceFileName||payload.csvFileRef?.name),
    workbook_name:clean(payload.workbookName||payload.fileRef?.name||payload.csvFileRef?.name),
    total_rows:totalRows,
    matched_rows:matchedRows,
    inserted_rows:0,
    updated_rows:0,
    skipped_rows:0,
    failed_rows:0,
    estimated_write_units:Math.max(0,Number(preview.estimatedWrites||0)),
    estimated_read_units:Math.max(0,Number(preview.estimatedReads||0)),
    completed_batches:0,
    total_batches:Math.max(0,totalBatches),
    status:'QUEUED'
  };
}

export function isPermanentCoeDataError(error){return error?.permanent===true;}
function permanent(message){const e=new Error(message);e.permanent=true;return e;}
function requireCleanerDb(env){if(!env?.COE_CLEANER_DB)throw new Error('COE_CLEANER_DB D1 binding is not configured.');return env.COE_CLEANER_DB;}
function rowsOf(out){return Array.isArray(out)?out:(out?.results||[]);}
function chunks(a,n){const out=[];for(let i=0;i<a.length;i+=n)out.push(a.slice(i,i+n));return out;}
function lookupChunk(env){const n=Number.parseInt(String(env?.COE_DATA_LOOKUP_CHUNK||80),10);return Number.isFinite(n)&&n>0&&n<=90?n:80;}
function batchSize(env){const n=Number.parseInt(String(env?.COE_DATA_BATCH_SIZE||1000),10);return Number.isFinite(n)&&n>0?Math.min(1000,n):1000;}
function normalizeHeader(v){return String(v??'').trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ');}
function authorizedType(command){const n=String(command||'').trim().toUpperCase();if(n==='DB_UPSERT')return'AUTHORIZED_DB_UPSERT';if(n==='OUTREACH_UPDATE')return'AUTHORIZED_OUTREACH_UPDATE';if(n==='BRIDGE_TO_COE_MASTER')return'AUTHORIZED_BRIDGE_TO_MASTER';if(n==='COE_REUSE')return'AUTHORIZED_COE_REUSE';throw new Error(`Unsupported COE data command: ${n||'blank'}.`);}
function clean(value){return String(value??'').trim();}
