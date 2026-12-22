import { downloadSlackFile } from '../../../integrations/slack/client.js';
import { verifyCleanerOperationIdentity } from '../../../data/db/cleaner/numericDirectory.js';
import { sendFile } from '../../../actions/slack/sendFile.js';
import { cleanUploadedFiles } from './workbook.js';
import { applyCleanerRemovalGate } from './removalGate.js';
import { loadCleanerTimezoneMapping } from './timezoneMapping.js';
import { allocateCleanerFileNames, applyAllocatedFileNames, firstCampaign, firstTag } from './filename.js';

const REQUEST_SCHEMA = 'chuck-request-pipeline-v1';

export async function queueCleanerTransform(env, payload = {}) {
  if (!env?.COE_CLEANER_PIPELINE || typeof env.COE_CLEANER_PIPELINE.send !== 'function') {
    throw new Error('COE_CLEANER_PIPELINE Queue binding is not configured.');
  }
  const job = sanitizeJob(payload);
  await env.COE_CLEANER_PIPELINE.send({ type:'CLEANER_TRANSFORM', ...job });
  return { queued:true, jobId:job.jobId };
}

export async function handleCleanerTransformQueueMessage(message = {}, env = {}) {
  const job = sanitizeJob(message);
  try {
    // Fail closed on revoked COE ownership or contradictory numeric IDs before
    // downloading and cleaning a workbook. This is independent of the Slack
    // request-side verification (which may have become stale in the queue).
    const verified=await verifyCleanerOperationIdentity(env, {
      requesterSlackMemberId: job.userId,
      clientAccount: job.runSettings.client,
      requesterUserId: job.runSettings.requesterUserId,
      clientId: job.runSettings.clientId
    });
    if(verified) job.runSettings={...job.runSettings,client:verified.clientAccount,
      clientId:verified.clientId,requesterUserId:verified.requesterUserId};
    const token = requireSlackToken(env);
    const [{ fileData: rawFileData, fileName: rawFileName }, { fileData: mappingFileData, fileName: mappingFileName }, timezoneMapping] = await Promise.all([
      downloadSlackFile(token, job.rawFile),
      downloadSlackFile(token, job.mappingFile),
      loadCleanerTimezoneMapping(env)
    ]);

    const result = await cleanCleanerInputs(env, job, {
      rawFileData, rawFileName, mappingFileData, mappingFileName, timezoneMapping
    });

    const workbookUpload = await sendFile(
      env,
      job.channelId,
      result.workbookBytes,
      result.workbookFileName,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      result.workbookFileName,
      job.threadTs
    );
    const csvUpload = await sendFile(
      env,
      job.channelId,
      result.csvBytes,
      result.csvFileName,
      'text/csv; charset=utf-8',
      result.csvFileName,
      job.threadTs
    );

    const reviewSummary = buildCleanerReviewSummary(job, result, timezoneMapping);

    await sendResult(env, {
      type:'CLEANER_TRANSFORM_RESULT',
      requestId:job.jobId,
      result:{
        jobId:job.jobId,
        userId:job.userId,
        channelId:job.channelId,
        threadTs:job.threadTs,
        runSettings:job.runSettings,
        reviewWorkbookFile:{
          id:String(workbookUpload?.uploaded_file_id || workbookUpload?.files?.[0]?.id || ''),
          name:result.workbookFileName,
          mimetype:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          filetype:'xlsx'
        },
        reviewCsvFile:{
          id:String(csvUpload?.uploaded_file_id || csvUpload?.files?.[0]?.id || ''),
          name:result.csvFileName
        },
        reviewSummary,
        timezoneMappingSource: timezoneMapping.source || 'bundled'
      }
    });
    return { ok:true, jobId:job.jobId };
  } catch (error) {
    console.error('Remote Cleaner transform failed:', error);
    await sendResult(env, {
      type:'CLEANER_TRANSFORM_FAILED',
      requestId:job.jobId,
      result:{
        jobId:job.jobId,
        userId:job.userId,
        channelId:job.channelId,
        threadTs:job.threadTs,
        error:safeMessage(error)
      }
    }).catch(callbackError => console.error('Cleaner failure callback also failed:', callbackError));
    return { ok:false, jobId:job.jobId, error:safeMessage(error) };
  }
}

/** The single cleaning path shared by the Slack Cleaner and the LYNX Cleaner:
 * same transform, removal gate and filename allocation for identical bytes. */
export async function cleanCleanerInputs(env, job, { rawFileData, rawFileName, mappingFileData, mappingFileName, timezoneMapping }) {
  let result = cleanUploadedFiles({
    rawFileData,
    rawFileName,
    mappingFileData,
    mappingFileName,
    timezoneRows: timezoneMapping.rows || [],
    runSettings: job.runSettings,
    now: job.startedAt ? new Date(job.startedAt) : new Date()
  });

  result = await applyCleanerRemovalGate(env, result);

  const allocation = await allocateCleanerFileNames({
    env,
    result,
    existingWorkbookNames: job.existingWorkbookNames
  });
  return applyAllocatedFileNames(result, allocation);
}

export function buildCleanerReviewSummary(job, result, timezoneMapping) {
  const warnings = [];
  if (Number(result.stats?.websiteMappingsUnresolved || 0) > 0) {
    warnings.push(`${Number(result.stats.websiteMappingsUnresolved)} RAW row(s) had no complete exact Website mapping; eligible rows were preserved with mapping-dependent fields blank.`);
  }
  if (timezoneMapping.warning) warnings.push(String(timezoneMapping.warning));
  if (Number(result.stats?.timezoneDefaultedCst || 0) > 0) {
    warnings.push(`${Number(result.stats.timezoneDefaultedCst)} row(s) used the mandatory CST timezone default because the InsideJob chart did not yield a valid higher-priority mapping.`);
  }
  if (Number(result.stats?.cityStateConflicts || 0) > 0) {
    warnings.push(`${Number(result.stats.cityStateConflicts)} contact city/state conflict(s) were detected and handled by explicit state fallback/CST rules.`);
  }
  if (Number(result.stats?.uniqueTags || 0) > 1) {
    warnings.push(`CALL_DATA contains ${Number(result.stats.uniqueTags)} different Tags; filenames use the first CALL_DATA campaign/tag.`);
  }

  return {
    owner: job.requesterName || job.userId,
    client: result.settings?.client || '',
    campaign: firstCampaign(result) || 'Unknown',
    tag: firstTag(result) || 'Unknown',
    callRows: Number(result.stats?.callRows || 0),
    emailRows: Number(result.stats?.emailRows || 0),
    qboRemoved: Number(result.eligibilityStats?.qboRemoved || 0),
    wrongNumbersRemoved: Number(result.eligibilityStats?.wrongNumbersRemoved || 0),
    undeliveredEmailsRemoved: Number(result.eligibilityStats?.undeliveredEmailsRemoved || 0),
    mappingRemoved: 0,
    unmappedRowsPreserved: Number(result.stats?.unmappedRowsPreserved || 0),
    rowsRemovedDueMappingFailure: Number(result.qa?.rowsRemovedDueMappingFailure || 0),
    timezoneQa: result.qa?.callDataTimezone || null,
    workbookFileName: result.workbookFileName,
    csvFileName: result.csvFileName,
    runDateText: result.settings?.runDateText || '',
    warnings: warnings.slice(0, 20)
  };
}

async function sendResult(env, body) {
  if (!env?.CHUCK_REQUEST_PIPELINE || typeof env.CHUCK_REQUEST_PIPELINE.send !== 'function') {
    throw new Error('CHUCK_REQUEST_PIPELINE producer binding is required on chuck-data-engine for Cleaner callbacks.');
  }
  await env.CHUCK_REQUEST_PIPELINE.send({ schema:REQUEST_SCHEMA, ...body });
}

function sanitizeJob(payload = {}) {
  const rawFile = requireFileRef(payload.rawFile);
  const mappingFile = requireFileRef(payload.mappingFile);
  const userId = clean(payload.userId || payload.actorId);
  const channelId = clean(payload.channelId);
  if (!userId || !channelId) throw new Error('Cleaner transform requires Slack user and channel IDs.');
  const jobId = clean(payload.jobId) || `cleaner:${Date.now()}:${Math.random().toString(36).slice(2,10)}`;
  const existingWorkbookNames = Array.isArray(payload.existingWorkbookNames)
    ? payload.existingWorkbookNames.map(clean).filter(Boolean).slice(0, 1500)
    : [];
  return {
    jobId,
    rawFile,
    mappingFile,
    userId,
    actorId:clean(payload.actorId || userId),
    channelId,
    threadTs:clean(payload.threadTs),
    requesterName:clean(payload.requesterName),
    runSettings:{
      client:clean(payload.runSettings?.client),
      clientId:payload.runSettings?.clientId ?? null,
      requesterUserId:payload.runSettings?.requesterUserId ?? null,
      emailPercentage:clean(payload.runSettings?.emailPercentage),
      manufacturingProcess:clean(payload.runSettings?.manufacturingProcess)
    },
    existingWorkbookNames,
    startedAt:clean(payload.startedAt) || new Date().toISOString()
  };
}
function requireSlackToken(env){const token=clean(env?.SLACK_BOT_TOKEN);if(!token)throw new Error('SLACK_BOT_TOKEN is not configured on chuck-data-engine.');return token;}
function requireFileRef(fileRef){const ref=fileRef&&typeof fileRef==='object'?fileRef:null;if(!ref?.id)throw new Error('Cleaner transform file reference is missing.');return{id:clean(ref.id),name:clean(ref.name),mimetype:clean(ref.mimetype),filetype:clean(ref.filetype)};}
function safeMessage(error){return String(error instanceof Error?error.message:error||'Unknown Cleaner error').replace(/\s+/g,' ').slice(0,500);}
function clean(value){return String(value??'').trim();}
