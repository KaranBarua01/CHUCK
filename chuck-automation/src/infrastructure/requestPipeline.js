import { createSlackContext } from "../core/context.js";
import { ensureRequestId } from "../core/contracts.js";
import { buildRequestContext } from "../core/requestContext.js";
import { readRuntimeValue, writeRuntimeValue, deleteRuntimeValue } from "./durableRuntimeState.js";

const SCHEMA = "chuck-request-pipeline-v1";
const JOB_TTL_SECONDS = 21600;
const MAX_STAGE_VALUE_BYTES = 700_000;

export function hasRequestPipeline(env) {
  return Boolean(env?.CHUCK_REQUEST_PIPELINE && typeof env.CHUCK_REQUEST_PIPELINE.send === "function");
}

export async function enqueueSlackEvent(payload, env) {
  if (!hasRequestPipeline(env)) return { queued: false, reason: "binding-missing" };
  const requestId = requestIdFromSlackPayload(payload);
  await env.CHUCK_REQUEST_PIPELINE.send({ schema: SCHEMA, type: "SLACK_EVENT_ROUTE", requestId, payload: compactSlackPayload(payload) });
  return { queued: true, requestId };
}

export async function enqueueSlackInteraction(payload, env) {
  if (!hasRequestPipeline(env)) return { queued: false, reason: "binding-missing" };
  const requestId = requestIdFromInteraction(payload);
  await env.CHUCK_REQUEST_PIPELINE.send({ schema: SCHEMA, type: "SLACK_INTERACTION_ROUTE", requestId, payload: compactInteractionPayload(payload) });
  return { queued: true, requestId };
}

export async function enqueueMappingAdminWrite(env, job = {}) {
  if (!hasRequestPipeline(env)) return { queued: false, reason: "binding-missing" };
  validateMappingAdminJob(job);
  const safeJob = sanitizeMappingAdminJob(job);
  const requestId = String(safeJob.requestId || `mapping-admin:${safeJob.mutation.change_id || randomId()}`);
  await env.CHUCK_REQUEST_PIPELINE.send({ schema: SCHEMA, type: "MAPPING_ADMIN_WRITE", requestId, job: safeJob });
  logStage({ requestId, stage: "MAPPING_ADMIN_WRITE_DEFER", outcome: "queued", elapsedMs: 0 });
  return { queued: true, requestId };
}

export async function enqueueBusinessPlan(context) {
  if (!hasRequestPipeline(context?.env)) return { queued: false, reason: "binding-missing" };
  const requestId = String(context?.requestId || context?.eventId || context?.messageTs || randomId()).trim();
  const meta = buildBusinessMeta(context, requestId);
  await context.env.CHUCK_REQUEST_PIPELINE.send({ schema: SCHEMA, type: "BUSINESS_PLAN", requestId, meta });
  logStage({ requestId, stage: "BUSINESS_DEFER", outcome: "queued", elapsedMs: 0 });
  return { queued: true, requestId, meta };
}

export async function enqueueBusinessReplay(context, plan) {
  if (!hasRequestPipeline(context?.env)) return { queued: false, reason: "binding-missing" };
  if (!plan || typeof plan !== "object") return { queued: false, reason: "plan-missing" };
  const requestId = String(context?.requestId || context?.eventId || context?.messageTs || randomId()).trim();
  const meta = buildBusinessMeta(context, requestId);
  await storeStageValue(context.env, requestId, "plan", plan);
  await sendStage(context.env, { schema: SCHEMA, type: "BUSINESS_ANALYZE", requestId, meta });
  logStage({ requestId, stage: "BUSINESS_REPLAY_DEFER", outcome: "queued", elapsedMs: 0 });
  return { queued: true, requestId, meta };
}

export async function handleRequestPipelineQueue(batch, env, ctx, hooks = {}) {
  for (const message of batch?.messages || []) {
    const started = Date.now();
    const body = message?.body || {};
    try {
      await handleRequestPipelineMessage(body, env, ctx, hooks, { queueAttempt: Math.max(1, Number(message?.attempts || 1)) });
      if (typeof message?.ack === "function") message.ack();
      logStage({ requestId: body?.requestId, stage: body?.type || "UNKNOWN", outcome: "ack", elapsedMs: Date.now() - started });
    } catch (error) {
      logStage({ requestId: body?.requestId, stage: body?.type || "UNKNOWN", outcome: "error", elapsedMs: Date.now() - started, error });
      if (String(body?.type || "") === "MAPPING_ADMIN_WRITE" && isPermanentMappingAdminWriteError(error)) {
        await notifyPermanentMappingAdminFailure(body?.job || {}, env, hooks, error);
        if (typeof message?.ack === "function") message.ack();
        logStage({ requestId: body?.requestId, stage: "MAPPING_ADMIN_WRITE", outcome: "terminal_error", elapsedMs: Date.now() - started, error });
        continue;
      }
      if (typeof message?.retry === "function") {
        message.retry({ delaySeconds: String(body?.type||'').startsWith('QBO_') ? Math.max(60,Math.min(86400,Math.ceil(Number(error?.retryAfterSeconds)||Math.min(900,60*2**Math.max(0,Number(message?.attempts||1)-1))))) : (String(body?.type||'').startsWith('CIRCLEBACK_')||String(body?.type||'').startsWith('CAMPAIGN_SLACK_')) && Number(error?.retryAfterSeconds)>0
          ? Math.min(3600,Math.max(60,Math.ceil(Number(error.retryAfterSeconds))))
          : Math.min(30,Math.max(1,2 ** Math.min(Number(message?.attempts||1),4))) });
        continue;
      }
      throw error;
    }
  }
}

export async function handleRequestPipelineMessage(body, env, ctx, hooks = {}, runtime = {}) {
  if (!body || (body.schema && body.schema !== SCHEMA)) throw new Error("Unsupported Chuck request-pipeline message.");
  const type = String(body.type || "");
  const requestId = String(body.requestId || randomId());
  const started = Date.now();

  let failed = false;
  try {
    if(type==='CAMPAIGN_SLACK_HOME'){
      const handler=hooks.processCampaignHome||(await import('../features/campaigns/slackCampaignHome.js')).processCampaignHome;
      return await handler(env,body);
    }
    if(type==='CAMPAIGN_SLACK_SUBMIT'){
      const handler=hooks.processCampaignSubmission||(await import('../features/campaigns/slackCampaignInteractions.js')).processCampaignSubmission;
      return await handler(env,body);
    }
    if(type==='CAMPAIGN_SLACK_SYNC'){
      const handler=hooks.processCampaignSync||(await import('../features/campaigns/slackCampaignProjection.js')).processCampaignSync;
      return await handler(env,body.campaignId);
    }
    if (type === 'CIRCLEBACK_CAPTURE') {
      const handler=hooks.processCirclebackCapture || (await import('../features/intelligence/circlebackCollector.js')).processCapture;
      return await handler(body.job||{},env);
    }
    if (type === 'CIRCLEBACK_BACKFILL_PAGE') {
      const handler=hooks.processCirclebackBackfill || (await import('../features/intelligence/circlebackCollector.js')).processBackfillPage;
      return await handler(body.job||{},env);
    }

    if (type === "MANAGEMENT_EOD_PREVIEW") {
      // Only trusted private queue producers can request a preview. There is
      // no HTTP route or chat/AI tool which accepts this job type.
      if(body.schema!==SCHEMA||Object.keys(body).length!==4||
         !['schema','type','requestId','requestedAt'].every(k=>Object.hasOwn(body,k)))
        return {status:'invalid-preview-job'};
      const handler=hooks.runManagementEodPreview||
        (await import("../scheduling/parallelReports.js")).runManagementEodPreview;
      return await handler(env,{requestId:body.requestId,requestedAt:body.requestedAt});
    }

    if (type === "QBO_INTAKE_REDELIVER") {
      // Queue-only recovery for an already persisted QBO. Never create new
      // records, bypass reviewer permissions, or include form PII in the job.
      // The normal sendOnce outbox and deterministic Slack client_msg_id
      // suppress duplicate card sends when the queue retries.
      const id=String(body.responseId||"").trim();
      if(!/^(?:[0-9]{6}-[1-9][0-9]*|A[1-9][0-9]*|[1-9][0-9]{8})$/.test(id))
        throw new Error("Invalid existing QBO Response ID for redelivery.");
      const handler=hooks.routeQboIntake ||
        (await import("../features/qbo-intake/approvalWorkflow.js")).routeQboIntake;
      const result=await handler(env,id);
      const success=result?.ok && Array.isArray(result.results)&&result.results.length>0 &&
        result.results.every(entry=>entry.status==='fulfilled'&&entry.value?.ok);
      if(!success)
        throw new Error("QBO redelivery incomplete: "+id);
      return {ok:true,responseId:id,deliveredCards:result.results.length};
    }

    if(type==="QBO_OPS_RECONCILE"){
      const recover=await import('../features/qbo-intake/qboOpsDeliveryRecovery.js');
      const result=await recover.processOpsRecovery(env,String(body.responseId||''),String(body.dispatchId||''));
      if(result?.status==='retryable'){
        const error=Error('QBO Ops dispatch not ready: '+String(result.reason||'unknown').slice(0,130));
        error.retryAfterSeconds=result.retryAfterSeconds||300;
        throw error;
      }
      return result;
    }
    if (type === "QBO_OUTCOME_REMINDER_REFRESH") {
      const handler=hooks.refreshOutcomeReminders ||
        (await import("../features/qbo-intake/outcomeReminders.js")).refreshOutcomeReminders;
      return await handler(env,String(body.responseId||""),{force:Number(runtime?.queueAttempt)>1});
    }
    if (type === "QBO_SDR_UPDATE_RECORDING") {
      const updateNo=Number(body.updateNo);
      if(!Number.isSafeInteger(updateNo)||updateNo<1)throw new Error("Invalid QBO SDR update number.");
      const handler=hooks.distributeSdrUpdateRecording ||
        (await import("../features/qbo-intake/approvalWorkflow.js")).distributeSdrUpdateRecording;
      const outcome=await handler(env,String(body.responseId||""),updateNo);
      if(outcome?.status==="retryable")
        throw new Error("QBO SDR update recording incomplete: "+String(outcome.reason||"unknown").slice(0,130));
      return outcome;
    }
    if (type === "QBO_RECORDING_DISTRIBUTE" || type === "QBO_RECORDING_OPS") {
      if(type==="QBO_RECORDING_OPS"&&!hooks.distributeQboRecording&&env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED==='true'){
        const recover=await import('../features/qbo-intake/qboOpsDeliveryRecovery.js');
        const result=await recover.recoverApprovedOpsQbo(env,String(body.responseId||''));
        if(result?.status==='retryable'){
          const error=Error('QBO Ops recovery incomplete: '+String(result.reason||'unknown').slice(0,130));
          error.retryAfterSeconds=result.retryAfterSeconds||300;
          throw error;
        }
        return result;
      }
      // Only minimal QBO IDs enter the existing Queue; no raw recording bytes or PII.
      const task=hooks.distributeQboRecording ||
        (await import("../features/qbo-intake/approvalWorkflow.js"));
      const handler=typeof task==="function"?task:
        type==="QBO_RECORDING_OPS"?task.distributeApprovedOpsRecording:task.distributeQboRecording;
      const outcome=await handler(env,String(body.responseId||""));
      if(outcome?.status==="retryable")
        throw new Error("QBO recording delivery incomplete: "+String(outcome.reason||"unknown").slice(0,130));
      return outcome;
    }

    if (type === "SLACK_EVENT_ROUTE") {
      const handler = hooks.handleSlackEvent || (await import("../integrations/slack/router.js")).handleSlackEvent;
      // The Slack event is already executing inside the request-pipeline queue.
      // Pass that fact through so read-only business work can complete in this
      // same consumer instead of creating BUSINESS_PLAN -> ANALYZE -> PRESENT
      // queue hops and Durable Object stage hand-offs.
      await handler(
        body.payload,
        env,
        hooks.slackTestHooks || null,
        { requestPipelineExecution: true, executionCtx: ctx || null, queueAttempt: Math.max(1, Number(runtime?.queueAttempt || 1)) }
      );
      return { status: "routed" };
    }

    if (type === "SLACK_INTERACTION_ROUTE") {
      const handler = hooks.handleSlackInteractionPayload || (await import("../integrations/slack/interactionRouter.js")).handleSlackInteractionPayload;
      await handler(body.payload, env);
      return { status: "routed" };
    }

    if (type === "MAPPING_ADMIN_WRITE") {
      const handler = hooks.applyMappingAdminWriteJob || (await import("../features/mapping-admin/queue.js")).applyMappingAdminWriteJob;
      return await handler(body.job || {}, env, hooks);
    }

    if (type === "CLEANER_TRANSFORM_RESULT") {
      const handler = hooks.handleRemoteCleanerTransformResult || (await import("../features/coe/coeCleaner.js")).handleRemoteCleanerTransformResult;
      return await handler(body, env);
    }

    if (type === "CLEANER_TRANSFORM_FAILED") {
      const handler = hooks.handleRemoteCleanerTransformFailure || (await import("../features/coe/coeCleaner.js")).handleRemoteCleanerTransformFailure;
      return await handler(body, env);
    }

    if (["BUSINESS_PLAN", "BUSINESS_ANALYZE", "BUSINESS_PRESENT"].includes(type)) {
      const runStage = hooks.runJarvisPipelineStage || (await import("../features/jarvis.js")).runJarvisPipelineStage;
      const context = buildContextFromMeta(body.meta, env, requestId, ctx);

      if (type === "BUSINESS_PLAN") {
        const outcome = await runStage("PLAN", context, {});
        if (!outcome || outcome.status !== "planned") return outcome || { status: "terminal" };
        await storeStageValue(env, requestId, "plan", outcome.plan);
        await sendStage(env, { schema: SCHEMA, type: "BUSINESS_ANALYZE", requestId, meta: body.meta });
        return outcome;
      }

      if (type === "BUSINESS_ANALYZE") {
        const plan = await loadStageValue(env, requestId, "plan");
        if (!plan) throw new Error(`Chuck request ${requestId} is missing its planned stage state.`);
        const outcome = await runStage("ANALYZE", context, { plan });
        if (!outcome || outcome.status !== "analyzed") return outcome || { status: "terminal" };
        await storeStageValue(env, requestId, "result", compactPipelineResult(outcome.result));
        await sendStage(env, { schema: SCHEMA, type: "BUSINESS_PRESENT", requestId, meta: body.meta });
        return outcome;
      }

      const [plan, result] = await Promise.all([
        loadStageValue(env, requestId, "plan"),
        loadStageValue(env, requestId, "result")
      ]);
      if (!plan || !result) throw new Error(`Chuck request ${requestId} is missing staged plan/result state.`);
      const outcome = await runStage("PRESENT", context, { plan, result });
      await Promise.allSettled([
        deleteRuntimeValue(env, stageKey(requestId, "plan")),
        deleteRuntimeValue(env, stageKey(requestId, "result"))
      ]);
      return outcome || { status: "completed" };
    }

    throw new Error(`Unknown Chuck request-pipeline stage: ${type}`);
  } catch (error) {
    failed = true;
    logStage({ requestId, stage: type, outcome: "error", elapsedMs: Date.now() - started, error });
    throw error;
  } finally {
    if (!failed) logStage({ requestId, stage: type, outcome: "complete", elapsedMs: Date.now() - started });
  }
}

export function buildBusinessMeta(context, requestId = "") {
  return {
    requestId: String(requestId || context?.requestId || "").slice(0, 220),
    eventId: String(context?.eventId || "").slice(0, 220),
    logicalResponseId: String(context?.logicalResponseId || "").slice(0, 220),
    teamId: String(context?.teamId || "").slice(0, 120),
    channelId: String(context?.channelId || "").slice(0, 120),
    channelType: String(context?.channelType || "").slice(0, 40),
    userId: String(context?.userId || "").slice(0, 120),
    actorId: String(context?.actorId || "").slice(0, 120),
    botId: String(context?.botId || "").slice(0, 120),
    messageTs: String(context?.messageTs || context?.timestamp || "").slice(0, 80),
    threadTs: String(context?.threadTs || "").slice(0, 80),
    eventType: String(context?.event?.type || (context?.isMention ? "app_mention" : "message")).slice(0, 60),
    text: String(context?.rawText || context?.text || "").slice(0, 6000)
  };
}

export function buildContextFromMeta(meta = {}, env, requestId = "", executionCtx = null) {
  const event = {
    type: meta.eventType || (String(meta.channelId || "").startsWith("D") ? "message" : "app_mention"),
    text: String(meta.text || ""),
    user: String(meta.userId || meta.actorId || ""),
    channel: String(meta.channelId || ""),
    channel_type: String(meta.channelType || (String(meta.channelId || "").startsWith("D") ? "im" : "channel")),
    ts: String(meta.messageTs || ""),
    ...(meta.threadTs ? { thread_ts: String(meta.threadTs) } : {}),
    ...(meta.botId ? { bot_id: String(meta.botId) } : {})
  };
  const envelope = { team_id: String(meta.teamId || ""), event_id: String(meta.eventId || requestId || "") };
  const context = createSlackContext(event, env, envelope);
  context.requestId = String(requestId || meta.requestId || meta.eventId || "");
  context.eventId = String(meta.eventId || context.requestId || "");
  context.logicalResponseId = String(meta.logicalResponseId || `pipeline:${context.requestId}`);
  context.requestStartedAt = Date.now();
  context.executionStarted = context.requestStartedAt;
  ensureRequestId(context);
  context.requestContext = buildRequestContext(context, envelope);
  context.__requestPipelineExecution = true;
  context.executionCtx = executionCtx || null;
  return context;
}

async function sendStage(env, body) {
  if (!hasRequestPipeline(env)) throw new Error("CHUCK_REQUEST_PIPELINE Queue binding is not configured.");
  await env.CHUCK_REQUEST_PIPELINE.send(body);
}

async function storeStageValue(env, requestId, name, value) {
  const safe = boundStageValue(value, name);
  await writeRuntimeValue(env, stageKey(requestId, name), safe, JOB_TTL_SECONDS);
}

async function loadStageValue(env, requestId, name) {
  return readRuntimeValue(env, stageKey(requestId, name));
}

function boundStageValue(value, name) {
  let safe = structuredCloneSafe(value);
  let bytes = serializedBytes(safe);
  if (bytes <= MAX_STAGE_VALUE_BYTES) return safe;
  if (name === "result") {
    safe = compactPipelineResult(safe, { rowLimit: 40, idLimit: 250, stringLimit: 1200 });
    bytes = serializedBytes(safe);
  } else {
    safe = compactStructured(safe, { maxDepth: 7, maxArray: 80, maxKeys: 80, maxString: 1600 });
    bytes = serializedBytes(safe);
  }
  if (bytes > MAX_STAGE_VALUE_BYTES) throw new Error(`Chuck ${name} pipeline state is too large (${bytes} bytes).`);
  return safe;
}

export function compactPipelineResult(result = {}, options = {}) {
  const rowLimit = Math.max(10, Number(options.rowLimit || 100));
  const idLimit = Math.max(20, Number(options.idLimit || 500));
  const stringLimit = Math.max(300, Number(options.stringLimit || 2200));
  const resultId = String(result?.metadata?.result_id || result?.resultId || "").slice(0, 220);
  const resultShape = String(result?.metadata?.result_shape || result?.resultShape || "").slice(0, 80);
  const baseResultId = String(result?.metadata?.base_result_id || result?.baseResultId || "").slice(0, 220);
  const metadata = compactStructured(result?.metadata || {}, { maxDepth: 8, maxArray: 120, maxKeys: 100, maxString: 1600 }) || {};
  if (resultId) metadata.result_id = resultId;
  if (resultShape) metadata.result_shape = resultShape;
  if (baseResultId) metadata.base_result_id = baseResultId;
  return {
    kind: String(result?.kind || "").slice(0, 120),
    title: String(result?.title || "").slice(0, 600),
    resultId,
    resultShape,
    baseResultId,
    summary: String(result?.summary || "").slice(0, stringLimit),
    memorySummary: String(result?.memorySummary || "").slice(0, stringLimit),
    basis: compactStructured(result?.basis || null, { maxDepth: 6, maxArray: 40, maxKeys: 60, maxString: 800 }),
    scope: compactStructured(result?.scope || null, { maxDepth: 6, maxArray: 50, maxKeys: 60, maxString: 800 }),
    mode: String(result?.mode || "").slice(0, 80),
    pendingField: String(result?.pendingField || "").slice(0, 120),
    facts: compactStringArray(result?.facts, 80, 1000),
    calculations: compactStringArray(result?.calculations, 80, 1000),
    patterns: compactStringArray(result?.patterns, 80, 1000),
    inferences: compactStringArray(result?.inferences, 50, 1200),
    recommendations: compactStringArray(result?.recommendations, 50, 1200),
    warnings: compactStringArray(result?.warnings, 30, 600),
    recordIds: [...new Set((result?.recordIds || []).map(String).filter(Boolean))].slice(0, idLimit),
    rows: compactPipelineRows(Array.isArray(result?.rows) ? result.rows.slice(0, rowLimit) : [], rowLimit),
    metadata,
    businessMetadata: compactStructured(result?.businessMetadata || null, { maxDepth: 8, maxArray: 120, maxKeys: 100, maxString: 1600 }),
    canonicalResult: compactStructured(result?.canonicalResult || result?.metadata?.canonicalResult || null, { maxDepth: 7, maxArray: 100, maxKeys: 100, maxString: 1200 }),
    referenceFrame: compactStructured(result?.referenceFrame || null, { maxDepth: 6, maxArray: 50, maxKeys: 60, maxString: 800 }),
    provenance: compactStructured(result?.provenance || null, { maxDepth: 6, maxArray: 50, maxKeys: 60, maxString: 1000 }),
    analysisRows: compactStructured(Array.isArray(result?.analysisRows) ? result.analysisRows.slice(0, 40) : [], { maxDepth: 6, maxArray: 40, maxKeys: 60, maxString: 800 }),
    fullResultRows: compactStructured(Array.isArray(result?.fullResultRows) ? result.fullResultRows.slice(0, 120) : [], { maxDepth: 6, maxArray: 120, maxKeys: 60, maxString: 800 }),
    analysisPipelines: compactStructured(Array.isArray(result?.analysisPipelines) ? result.analysisPipelines.slice(0, 8) : [], { maxDepth: 7, maxArray: 60, maxKeys: 60, maxString: 800 }),
    fullResultPipelines: compactStructured(Array.isArray(result?.fullResultPipelines) ? result.fullResultPipelines.slice(0, 8) : [], { maxDepth: 7, maxArray: 120, maxKeys: 60, maxString: 800 })
  };
}


function compactPipelineRows(rows, rowLimit) {
  return rows.slice(0, rowLimit).map(row => {
    const compact = compactStructured(row, { maxDepth: 7, maxArray: rowLimit, maxKeys: 80, maxString: 1200 }) || {};
    // `callSignals` is appended late to wide canonical QFR records and can sit
    // beyond the generic maxKeys budget. Keep it explicitly because P0 signal
    // mix/evidence statistics are presentation-critical and cheap to retain.
    if (row?.callSignals) {
      compact.callSignals = compactStructured(row.callSignals, { maxDepth: 6, maxArray: 40, maxKeys: 30, maxString: 600 });
    }
    return compact;
  });
}

function sanitizeMappingAdminJob(job = {}) {
  const mutation = job?.mutation || {};
  const safeMutation = {
    change_id: String(mutation.change_id || "").slice(0, 160),
    entity_type: String(mutation.entity_type || "").slice(0, 40),
    entity_key: String(mutation.entity_key || "").slice(0, 300),
    action: String(mutation.action || "").slice(0, 40),
    field_name: String(mutation.field_name || "").slice(0, 80),
    old_value: String(mutation.old_value ?? "").slice(0, 1200),
    new_value: String(mutation.new_value ?? "").slice(0, 1200),
    requested_by_member_id: String(mutation.requested_by_member_id || "").slice(0, 120),
    requested_at: String(mutation.requested_at || "").slice(0, 80)
  };
  if (mutation.before && typeof mutation.before === "object") safeMutation.before = compactStructured(mutation.before, { maxDepth: 4, maxArray: 20, maxKeys: 40, maxString: 1200 });
  if (mutation.after && typeof mutation.after === "object") safeMutation.after = compactStructured(mutation.after, { maxDepth: 4, maxArray: 20, maxKeys: 40, maxString: 1200 });
  if (mutation.patch && typeof mutation.patch === "object") safeMutation.patch = compactStructured(mutation.patch, { maxDepth: 3, maxArray: 10, maxKeys: 20, maxString: 500 });
  if (mutation.record && typeof mutation.record === "object") safeMutation.record = compactStructured(mutation.record, { maxDepth: 3, maxArray: 10, maxKeys: 20, maxString: 500 });
  return {
    requestId: String(job?.requestId || "").slice(0, 220),
    pendingId: String(job?.pendingId || "").slice(0, 220),
    channelId: String(job?.channelId || "").slice(0, 120),
    userId: String(job?.userId || "").slice(0, 120),
    mutation: safeMutation
  };
}

export function validateMappingAdminJob(job = {}) {
  const mutation = job?.mutation || {};
  const entityType = String(mutation.entity_type || "").trim();
  const action = String(mutation.action || "").trim();
  const actor = String(job?.userId || mutation.requested_by_member_id || "").trim();
  if (!String(mutation.change_id || "").trim() || !entityType || !String(mutation.entity_key || "").trim() || !action || !actor) {
    throw new Error("Mapping mutation is missing required identity fields.");
  }
  if (entityType === "person") {
    if (!mutation.before || typeof mutation.before !== "object" || !mutation.after || typeof mutation.after !== "object") {
      throw new Error("Organization mutation requires before and after snapshots.");
    }
    const after = mutation.after;
    if (!String(after.member_id || mutation.entity_key || "").trim()) throw new Error("Organization member ID is required.");
    if (!String(after.name || "").trim()) throw new Error("Organization member name is required.");
    if (!String(after.team || "").trim() || !String(after.role || "").trim()) throw new Error("Organization team and role are required.");
    if (action === "add" && String(after.role || "").trim().toUpperCase() === "SDR" && !String(after.email || "").trim()) {
      throw new Error("A new SDR requires an email address.");
    }
  }
  if (entityType === "account" && action === "owners-update") {
    if (!mutation.before || typeof mutation.before !== "object" || !mutation.after || typeof mutation.after !== "object") {
      throw new Error("Account owner mutation requires before and after snapshots.");
    }
    const fields = ["coe_member_id", "sdr_member_id", "apm_member_id", "pm_member_id"];
    if (!fields.some(field => Object.prototype.hasOwnProperty.call(mutation.after, field))) {
      throw new Error("Account owner mutation requires at least one owner field.");
    }
  }
  return true;
}

export function isPermanentMappingAdminWriteError(error) {
  const message = String(error instanceof Error ? error.message : error || "");
  return /missing required identity fields|requires before and after snapshots|member (?:id|name) is required|team and role are required|requires an email address|invalid organization team\/role|unsupported (?:organization|person|mapping) mutation|already exists|not found|changed before authentication|still owns|still manages|must have role|is inactive and cannot be assigned|manager assignment would create|account owner mutation requires|unsupported account owner field/i.test(message);
}

async function notifyPermanentMappingAdminFailure(job, env, hooks, error) {
  const channelId = String(job?.channelId || "").trim();
  if (!channelId) return;
  try {
    const post = hooks?.postSlackMessage || (await import("../integrations/slack/client.js")).postSlackMessage;
    await post(env?.SLACK_BOT_TOKEN, channelId, `Mapping change was not applied: ${String(error instanceof Error ? error.message : error || "Unknown validation error").slice(0, 500)} Run the command again after correcting the requested data.`);
  } catch (notifyError) {
    console.warn("Mapping Admin terminal failure notification failed:", notifyError);
  }
}

function compactSlackPayload(payload = {}) {
  const event = payload?.event || {};
  const out = {
    team_id: String(payload?.team_id || "").slice(0, 120),
    event_id: String(payload?.event_id || "").slice(0, 220),
    event: compactStructured(event, { maxDepth: 6, maxArray: 20, maxKeys: 50, maxString: 6000 })
  };
  if(event.metadata?.event_type==='chuck_meeting_sync_v1'&&Array.isArray(event.metadata?.event_payload?.events)&&event.metadata.event_payload.events.length>20){
    out.event.metadata={event_type:'chuck_meeting_sync_v1',event_payload:{schema:'CHUCK_SYNC_V1',events:[]}};
  }
  if (payload?.type) out.type = String(payload.type).slice(0, 80);
  if (Array.isArray(payload?.authorizations) && payload.authorizations.length) {
    out.authorizations = compactStructured(payload.authorizations.slice(0, 4), { maxDepth: 5, maxArray: 4, maxKeys: 30, maxString: 500 });
  }
  return out;
}

function compactInteractionPayload(payload = {}) {
  return compactStructured(payload, { maxDepth: 7, maxArray: 25, maxKeys: 60, maxString: 6000 });
}

function requestIdFromSlackPayload(payload = {}) {
  const event = payload?.event || {};
  return String(payload?.event_id || event?.client_msg_id || `${event?.channel || "slack"}:${event?.ts || Date.now()}`);
}

function requestIdFromInteraction(payload = {}) {
  const action = payload?.actions?.[0] || {};
  return String(payload?.trigger_id || `interaction:${action?.action_id || "action"}:${payload?.action_ts || payload?.container?.message_ts || Date.now()}`);
}

function stageKey(requestId, name) {
  return `request-pipeline:${String(requestId || "unknown")}:${String(name || "value")}`;
}

function compactStringArray(values, limit, maxString) {
  return Array.isArray(values) ? values.slice(0, limit).map(value => String(value).slice(0, maxString)) : [];
}

function compactStructured(value, options = {}, depth = 0) {
  if (value === null || value === undefined) return value ?? null;
  const maxDepth = Number(options.maxDepth ?? 6);
  const maxArray = Number(options.maxArray ?? 80);
  const maxKeys = Number(options.maxKeys ?? 80);
  const maxString = Number(options.maxString ?? 1200);
  if (typeof value === "string") return value.slice(0, maxString);
  if (["number", "boolean"].includes(typeof value)) return value;
  if (typeof value !== "object") return String(value).slice(0, maxString);
  if (depth >= maxDepth) return Array.isArray(value) ? [] : {};
  if (Array.isArray(value)) return value.slice(0, maxArray).map(item => compactStructured(item, options, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value).slice(0, maxKeys)) {
    if (item === undefined) continue;
    out[String(key).slice(0, 120)] = compactStructured(item, options, depth + 1);
  }
  return out;
}

function serializedBytes(value) {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

function structuredCloneSafe(value) {
  try { return structuredClone(value); }
  catch { return JSON.parse(JSON.stringify(value)); }
}

function randomId() {
  try { return crypto.randomUUID(); }
  catch { return `${Date.now()}-${Math.random()}`; }
}

function logStage({ requestId = "", stage = "", outcome = "", elapsedMs = 0, error = null } = {}) {
  console.log(JSON.stringify({
    event: "request_pipeline_stage",
    request_id: String(requestId || ""),
    pipeline_stage: String(stage || ""),
    outcome: String(outcome || ""),
    elapsed_ms: Math.max(0, Number(elapsedMs || 0)),
    error: error ? String(error instanceof Error ? error.message : error).slice(0, 500) : ""
  }));
}
