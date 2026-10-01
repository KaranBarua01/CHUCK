import { downloadSlackFile, openSlackDM } from '../../../integrations/slack/client.js';
import { sendFile } from '../../../actions/slack/sendFile.js';
import { prepareCleanerFiles } from './workbook.js';
import { applyCleanerRemovalGate } from './removalGate.js';
import { loadCleanerTimezoneMapping } from './timezoneMapping.js';
import { allocateCleanerFileNames, applyAllocatedFileNames, firstCampaign, firstTag } from './filename.js';
import { registerCoeQueueJob, markCoeQueueJobProcessing } from '../data/jobQueue.js';
import { completeCoeDataJob, failCoeDataJob } from '../data/jobStore.js';

const REQUEST_SCHEMA = 'chuck-request-pipeline-v1';

export async function queueCleanerTransform(env, payload = {}) {
  if (!env?.COE_CLEANER_PIPELINE || typeof env.COE_CLEANER_PIPELINE.send !== 'function') {
    throw new Error('COE_CLEANER_PIPELINE Queue binding is not configured.');
  }
  const job = sanitizeJob(payload);
  const registration = await registerCoeQueueJob(env, {
    job_id: job.jobId,
    command: 'CLEANER_TRANSFORM',
    requester_slack_id: job.userId,
    source_file: job.rawFile?.name || '',
    workbook_name: job.rawFile?.name || '',
    total_rows: 0,
    total_batches: 1,
    estimated_write_units: 0,
    estimated_read_units: 0,
    status: 'QUEUED'
  });

  if (!registration.shouldEnqueue) {
    return { queued:true, alreadyQueued:true, jobId:job.jobId, ...registration.queue };
  }

  try {
    await env.COE_CLEANER_PIPELINE.send({ type:'CLEANER_TRANSFORM', ...job });
  } catch (error) {
    await failCoeDataJob(env, job.jobId, error).catch(()=>{});
    throw error;
  }
  return { queued:true, jobId:job.jobId, ...registration.queue };
}

export async function handleCleanerTransformQueueMessage(message = {}, env = {}) {
  const job = sanitizeJob(message);
  await markCoeQueueJobProcessing(env, job.jobId).catch(()=>{});
  try {
    const token = requireSlackToken(env);
    const [{ fileData: rawFileData, fileName: rawFileName }, { fileData: mappingFileData, fileName: mappingFileName }, timezoneMapping] = await Promise.all([
      downloadSlackFile(token, job.rawFile),
      downloadSlackFile(token, job.mappingFile),
      loadCleanerTimezoneMapping(env)
    ]);

    const prepared = prepareCleanerFiles({
      rawFileData,
      rawFileName,
      mappingFileData,
      mappingFileName,
      timezoneRows: timezoneMapping.rows || [],
      runSettings: job.runSettings,
      now: job.startedAt ? new Date(job.startedAt) : new Date()
    });

    // The PRE_CLEAN workbook is intentionally materialized first. It is an
    // internal checkpoint only: RAW + mapping + standardization have completed,
    // but QBO/unusable/undelivered exclusions have not yet been applied.
    if (!prepared.preCleanWorkbookBytes?.byteLength) {
      throw new Error('Cleaner PRE_CLEAN Excel checkpoint was not created.');
    }

    const preCleanWorkbookFileName = prepared.preCleanWorkbookFileName;
    const preCleanWorkbookSize = Number(prepared.preCleanWorkbookBytes?.byteLength || 0);
    // The checkpoint only proves/materializes the pre-removal Excel state; it
    // is not uploaded or retained. Release its bytes before final generation.
    delete prepared.preCleanWorkbookBytes;
    delete prepared.preCleanWorkbookFileName;

    let result = await applyCleanerRemovalGate(env, prepared);
    result = {
      ...result,
      preCleanStats: prepared.preCleanStats || {},
      preCleanWorkbookBuilt: true,
      preCleanWorkbookFileName,
      preCleanWorkbookSize
    };

    const allocation = await allocateCleanerFileNames({
      env,
      result,
      existingWorkbookNames: job.existingWorkbookNames
    });
    result = applyAllocatedFileNames(result, allocation);

    const reviewChannelId = await openSlackDM(token, job.userId);

    const workbookUpload = await sendFile(
      env,
      reviewChannelId,
      result.workbookBytes,
      result.workbookFileName,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      result.workbookFileName
    );
    const csvUpload = await sendFile(
      env,
      reviewChannelId,
      result.csvBytes,
      result.csvFileName,
      'text/csv; charset=utf-8',
      result.csvFileName
    );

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

    const reviewSummary = {
      owner: job.requesterName || job.userId,
      client: result.settings?.client || '',
      campaign: firstCampaign(result) || 'Unknown',
      tag: firstTag(result) || 'Unknown',
      preCleanCallRows: Number(result.preCleanStats?.callRows || 0),
      preCleanEmailRows: Number(result.preCleanStats?.emailRows || 0),
      callRows: Number(result.stats?.callRows || 0),
      emailRows: Number(result.stats?.emailRows || 0),
      qboRemoved: Number(result.eligibilityStats?.qboRemoved || 0),
      wrongNumbersRemoved: Number(result.eligibilityStats?.wrongNumbersRemoved || 0),
      undeliveredEmailsRemoved: Number(result.eligibilityStats?.undeliveredEmailsRemoved || 0),
      removalSource: String(result.eligibilityDiagnostics?.removalSource || ''),
      removalGridRowsRead: Number(result.eligibilityDiagnostics?.gridRowsRead || 0),
      removalGridBucketsRead: Number(result.eligibilityDiagnostics?.gridBucketsRead || 0),
      mappingRemoved: 0,
      unmappedRowsPreserved: Number(result.stats?.unmappedRowsPreserved || 0),
      rowsRemovedDueMappingFailure: Number(result.qa?.rowsRemovedDueMappingFailure || 0),
      timezoneQa: result.qa?.callDataTimezone || null,
      workbookFileName: result.workbookFileName,
      csvFileName: result.csvFileName,
      runDateText: result.settings?.runDateText || '',
      warnings: warnings.slice(0, 20)
    };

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
        reviewDelivery: 'dm',
        reviewChannelId,
        timezoneMappingSource: timezoneMapping.source || 'bundled'
      }
    });
    await completeCoeDataJob(env, job.jobId, {
      total_rows: Number(result.preCleanStats?.callRows || result.stats?.callRows || 0),
      completed_batches: 1,
      total_batches: 1
    }).catch(()=>{});
    return { ok:true, jobId:job.jobId };
  } catch (error) {
    console.error('Remote Cleaner transform failed:', error);
    await failCoeDataJob(env, job.jobId, error).catch(()=>{});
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
