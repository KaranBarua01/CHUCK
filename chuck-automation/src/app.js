// ======================================================
// CHUCK AUTOMATION 3.9.7 - CANONICAL TRUTH + INTELLIGENCE CORE APPLICATION
// ======================================================

import {
  CHUCK_VERSION,
  CHUCK_PHASE,
  BRIDGE_CHANNEL_ID,
  getQfrConfig
} from "./config.js";

import {
  verifySlackRequest
} from "./integrations/slack/security.js";
import {handleCampaignTaskInteraction} from './features/campaigns/slackCampaignInteractions.js';
import {handleCampaignHomeEvent,handleCampaignHomeInteraction} from './features/campaigns/slackCampaignHome.js';
import {handleCampaignSyncIngress} from './features/campaigns/slackCampaignProjection.js';
import {handleLynxOtpDispatch} from './features/lynxOtpDispatch.js';
import {handleLynxPmWorkflow} from './features/qbo-intake/lynxPmWorkflowBridge.js';
import {handleLynxAdminBridge} from './features/admin/lynxBridge.js';

import {
  handleSlackEvent
} from "./integrations/slack/router.js";
import { captureJobFromSlack, enqueueCapture, beginBackfill, checkCirclebackSlackAccess, checkCirclebackStorageBridge, checkCirclebackArchiveBridge, checkCirclebackProcessorBridge, runSingleBremerPilot,runConnectedPilot,runStrategicPilot } from './features/intelligence/circlebackCollector.js';

import { handleSlackInteractionPayload } from "./integrations/slack/interactionRouter.js";
import {handleMisInteraction} from "./features/qbo-intake/viktorDiscrepancy.js";
import { handleMeetingFinderImmediateInteraction, openFindMeetingSlashCommand } from "./features/shared/meetingFinderInteractions.js";
import { handleMappingAdminImmediateInteraction } from "./features/mapping-admin/interactions.js";
import { handleCoeDataImmediateInteraction } from "./features/coe/data/interactions.js";
import { openQboIntakeSlashCommand, handleQboIntakeImmediateInteraction } from "./features/qbo-intake/interactions.js";
import {openCoeClientVerificationCommand,handleCoeClientVerificationInteraction} from "./features/coe/clientVerification.js";
import { handleQboReviewInteraction } from "./features/qbo-intake/approvalWorkflow.js";
import { handleOutcomeReminderInteraction } from "./features/qbo-intake/outcomeReminderInteractions.js";
import {openRescheduleSlashCommand,handleRescheduleInteraction,isRescheduleSlashCommand} from "./features/qbo-intake/reschedule.js";
import {isOpsMeetingUpdateCommand,openOpsMeetingUpdateCommand,
  handleOpsMeetingUpdateInteraction} from "./features/qbo-intake/opsMeetingUpdate.js";
import {openSdrConfirmationCommand,handleSdrConfirmationInteraction} from "./features/qbo-intake/sdrMeetingConfirmation.js";

import {
  enqueueSlackEvent,
  enqueueSlackInteraction,
  hasRequestPipeline
} from "./infrastructure/requestPipeline.js";

import {
  getTruthDiagnostics
} from "./brains/truth/reader.js";

import {
  TRUTH_CACHE_SCHEMA
} from "./brains/truth/cache.js";

import {
  CANONICAL_RECORD_SCHEMA
} from "./brains/truth/canonicalRecord.js";

import {
  getCleanerGlobalControl
} from "./features/coe-cleaner/control.js";


import {
  getTrustedBotRateLimits,
  getTrustedBotTurnLimit
} from "./integrations/slack/trustedBots.js";

import {
  getLearningRegistry,
  learningSummary
} from "./learning/registry.js";
import {isAnonymousCommand,openAnonymousCommand,handleAnonymousInteraction} from "./features/admin/anonymousMessage.js";

export async function handleRequest(request, env, ctx) {
  const url = new URL(request.url);

  if(url.pathname==='/internal/lynx-campaigns/v1/enqueue')
    return handleCampaignSyncIngress(request,env);

  // Dedicated service-bound OTP delivery; secret checked server side only.
  if(url.pathname==='/internal/lynx-otp/deliver')
    return handleLynxOtpDispatch(request,env);

  // Same CHUCK Mapping Admin owner as Slack, never routed through Data Engine.
  // A service-only, grant-verified and separately gated administrator adapter.
  if(url.pathname.startsWith('/internal/lynx-admin/'))
    return handleLynxAdminBridge(request,env);

  // Authenticated PM actions reuse original CHUCK workflows.
  if(url.pathname.startsWith('/internal/lynx-pm/'))
    return handleLynxPmWorkflow(request,env,ctx);


  if (request.method === "GET" && url.pathname === "/") {
    const config = getQfrConfig(env);
    const cleanerControl = await getCleanerGlobalControl(env).catch(() => ({ paused: false, changedAt: "", changedBy: "" }));
    const learning = await getLearningRegistry(env).catch(() => ({ aliases: [], candidates: [], commandPatterns: [], updatedAt: 0 }));
    const learningStats = learningSummary(learning);
    const trustedRateLimits = getTrustedBotRateLimits(env);

    return jsonResponse({
      status: "online",
      name: "Chuck",
      version: CHUCK_VERSION,
      phase: CHUCK_PHASE,
      architecture: "deterministic-body-plus-intelligence-core-d1-operational-v1",
      mode: "mentions-and-dm",
      bridgeChannel: env.BRIDGE_CHANNEL_ID || BRIDGE_CHANNEL_ID,
      qfr: {
        configured: Boolean(
          env.MS_TENANT_ID &&
          env.MS_CLIENT_ID &&
          env.MS_CLIENT_SECRET
        ),
        authentication: "application",
        permission: "Sites.Selected",
        filePath: config.filePath,
        truthLayer: {
          modelVersion: 6,
          cacheSchema: TRUTH_CACHE_SCHEMA,
          canonicalRecordSchema: CANONICAL_RECORD_SCHEMA,
          recordIdentity: "response-id"
        },
        phase: CHUCK_PHASE.number
      },
      slack: {
        threadReplies: true,
        trustedBotMentions: true,
        trustedAgents: ["Claude", "Viktor"],
        trustedAgentWorkbookAccess: "read-only",
        interactivity: { enabled: true, requestPath: "/slack/interactions" },
        trustedBotTurnLimit: getTrustedBotTurnLimit(env),
        trustedBotTurnLimitMeaning: getTrustedBotTurnLimit(env) === 0 ? "unlimited-normal-conversation" : "configured-thread-cap",
        trustedBotRateLimits: trustedRateLimits
      },
      intelligence: {
        deterministicTools: true,
        conversationMemory: Boolean(env.CONVERSATION_STATE || env.CHUCK_CACHE || env.MICROSOFT_AUTH),
        conversationState: env.CONVERSATION_STATE ? "durable-object-strong" : "legacy-degraded-fallback",
        conversationEngine: "v2.5.2-core-kv-continuation-metric-isolation",
        coeCleaner: {
          enabled: true,
          command: "COE_Cleaner",
          sessionStore: "durable-object-runtime-value",
          outputs: ["CALL_DATA+EMAIL_DATA.xlsx", "CALL_DATA.csv"],
          domainSource: "RAW Website only; no email-domain rescue",
          mappingQualityGate: ["website-exact", "preserve-unmapped", "zero-mapping-failure-deletion"],
          timezoneMapping: {
            filePath: env.CLEANER_TIMEZONE_FILE_PATH || "1_General/Timezone_Mapping.xlsx",
            sheet: env.CLEANER_TIMEZONE_SHEET || "Timezone Mapping",
            authorityFallback: "bundled InsideJob chart",
            finalFallback: "CST",
            trace: true
          },
          removalGate: {
            placement: "after candidate XLSX/CSV generation, before Slack file upload",
            qbo: "qbo_records.prospect_email only -> remove CALL_DATA + EMAIL_DATA",
            wrongNumbers: "dedicated wrong_numbers -> remove CALL_DATA only",
            undeliveredEmails: "dedicated undelivered_emails -> replacement email or remove EMAIL_DATA",
            reviewMetrics: ["QBOs Removed", "Wrong Numbers Removed", "Undelivered Emails Removed"]
          },
          ownerReview: {
            requiredBeforeDatabase: true,
            buttons: ["Send Notification to Team", "Clean again"],
            databaseOnlyAfterApproval: true,
            removalMetricsAlsoInTeamNotification: true
          },
          database: {
            serviceBinding: "DATA_ENGINE",
            downstreamWorker: "chuck-data-engine",
            writePath: "Slack/Chuck -> DATA_ENGINE -> D1 append -> email dedupe -> appearances merge",
            excelBridgeInCleanerPath: false
          },
          manualDatabaseUpsertCommand: "DB_Upsert",
          legacyDatabaseUpsertAlias: "Bridge_Upsert",
          coeDataOperations: {
            commands: ["DB_Upsert", "COE_Reuse", "Outreach_Update", "Bridge_To_COE_Master"],
            authorization: "DB_Upsert / COE_Reuse / Bridge_To_COE_Master: Preview -> Apply; Outreach_Update: Preview -> password modal -> Commit",
            passwordSource: "CHUCK_ADMIN_PASSWORD secret (Outreach_Update only)",
            maxRowsPerBridgeMasterJob: 10000,
            logicalBatchSize: 1000,
            writeBudget: { warning: 40000, hardStop: 50000 },
            readBudget: { target: "<3000000/day", warning: 3000000, highWarning: 3500000, engineeringCeiling: 4000000 },
            lookupStrategy: "candidate-only chunked indexed identities; no production full-table Cleaner suppression scans"
          },
          globalControl: {
            paused: cleanerControl.paused,
            changedAt: cleanerControl.changedAt,
            changedBy: cleanerControl.changedBy,
            adminUserId: "U0AVDCE4CNB",
            commands: ["pause the cleaning", "Resume Cleaning"]
          },
        },
        agentContract: {
          enabled: true,
          trustedAgents: ["Claude", "Viktor"],
          readOnlyBusinessSystems: true,
          commands: [
            "full record <response_id>",
            "QBOs <period> detail",
            "daily qbo post <date>",
            "account team for <account>",
            "show/no show for <response_id>",
            "show rate by SDR|account|ATL|slot <period>"
          ],
          machineSchema: "chuck-agent-record-v2",
          untruncatedCallSummary: true,
          noSilentFallback: true
        },
        learning: {
          store: "ConversationStateDO durable learning registry",
          workbookWrites: false,
          safeAliasAutoActivation: true,
          coreRuleAutoPromotion: false,
          activeAliases: learningStats.activeAliases,
          candidates: learningStats.candidates,
          commandPatterns: learningStats.commandPatterns
        },
        qboPost: {
          previewCommand: "Preview QBO Update <date>",
          postCommand: "Post QBO Update <date>",
          destination: env.QBO_POST_CHANNEL_ID || "current channel when invoked outside DM",
          qfrWorkbookWrites: false,
          commandIdempotency: "Durable Object posted-ID registry",
          dailySignoff: "deterministic date-based Chuck shop-floor line",
          agentPushEnabled: String(env.CHUCK_AGENT_PUSH_ON_QBO_POST || "false").toLowerCase() === "true"
        },
        mappingDatabase: {
          binding: "CHUCK_DATA_DB",
          configured: Boolean(env.CHUCK_DATA_DB),
          tables: ["account_team_mapping", "sdr_reporting_mapping", "mapping_audit_log"],
          authority: "D1 account/team mapping authority",
          adminWrites: "password-authenticated Slack modal -> queued D1 mutation"
        },
        operationalAnalytics: {
          binding: "CHUCK_DATA_DB",
          configured: Boolean(env.CHUCK_DATA_DB),
          authority: "D1 operational truth",
          qboTable: "qbo_records",
          mappingTables: ["account_team_mapping", "sdr_reporting_mapping"],
          freshnessTable: "qfr_refresh_runs",
          qfrRole: "QFR ingestion/diagnostics only",
          planningSource: "D1 directory + latest refresh",
          executionSource: "plan-scoped qbo_records SQL",
          evidenceSource: "exact Response-ID D1 reads",
          truthSnapshotFallback: false
        },
        intelligenceCore: {
          enabled: true,
          route: "AD_HOC_ANALYSIS",
          semanticLayer: "InsideJob semantic schema v2 / D1 canonical operational records",
          typedQueryPlan: "chuck-query-plan-v1",
          planner: config.aiEnabled && env.AI ? "Workers AI semantic planner + deterministic semantic fallback" : "deterministic semantic fallback",
          executor: "allowlisted deterministic analytical primitives",
          resultValidation: true,
          boundedReplanning: true,
          maxReplans: config.intelligenceMaxReplans,
          maxDataRows: config.intelligenceMaxDataRows,
          maxPipelines: config.intelligenceMaxPipelines,
          maxToolCalls: config.intelligenceMaxToolCalls,
          crossSourceRegistry: true,
          specialists: ["QBO_ANALYST", "MEETING_ANALYST", "RATING_ANALYST", "ACCOUNT_ANALYST", "CLIENT_INTELLIGENCE", "ORGANIZATION_RESOLVER"],
          outputModes: ["aggregate", "records"],
          primitives: ["filter", "dedupe", "join", "count", "count_distinct", "sum", "average", "median", "min", "max", "percentage", "ratio", "rate", "correlation", "presence_bucket", "date_bucket", "rating_band", "difference", "sum_fields", "ratio_fields", "outlier_flag"],
          readOnly: true,
          conversationState: "persistent typed plan in existing ConversationStateDO",
          provenance: true,
          fastPathPreserved: true
        },
        actorRoleContext: true,
        universalAnalysis: true,
        conversationUnderstanding: {
          questionFunctions: ["what", "who", "which", "when", "where", "why", "how"],
          corrections: true,
          pronounReferences: true,
          ordinalReferences: true,
          topicStack: true,
          lastResponseState: true,
          responseBaseState: true,
          responseTransformations: true,
          dialogueManager: true,
          subjectiveRankingClarification: true,
          socialConversation: true,
          socialContextIsolation: true,
          personalityModes: ["business-casual", "celebratory", "supportive", "playful", "flirty"],
          flirtyWhitelist: true,
          coreStabilization: {
            correctionScopeGuard: true,
            compoundThresholds: true,
            completeListSemantics: true,
            methodologyFollowUps: true,
            qboSignalIsolation: true,
            socialRecencyGuard: true,
            responseEntityGrounding: true,
            selfContainedQueryIsolation: true,
            freshRankingDefaults: true,
            continuationMetricSortIsolation: true
          },
          infrastructureStabilization: {
            slackRelevanceBeforeDedup: true,
            slackDedupStore: "durable-object",
            slackDedupKvWrites: 0,
            trustedBotCounterStore: "durable-object",
            trustedBotKvWrites: 0,
            requestPipeline: env.CHUCK_REQUEST_PIPELINE ? "cloudflare-queue-route-inline-business" : "legacy-inline-fallback",
            requestPipelineStages: ["SLACK_EVENT_ROUTE", "inline business PLAN+ANALYZE+PRESENT", "legacy BUSINESS_* replay compatibility"],
            truthPersistentCache: "memory + durable-object-small + workers-kv-large",
            truthKvLargeSnapshotFallback: true,
            truthDurableObjectMaxBytes: 700000,
            answerEnvelopeEvidenceActions: "direct-no-replan",
            stageCpuTelemetry: true
          }
        },
        diagnostics: ["fast", "medium", "detailed"],
        workersAIConfigured: Boolean(env.AI),
        workersAIEnabled: Boolean(config.aiEnabled && env.AI),
        model: config.aiEnabled && env.AI ? config.aiModel : "disabled"
      },
      googleDrive: Boolean(
        env.GOOGLE_DRIVE_FOLDER_ID &&
        env.GOOGLE_CLIENT_EMAIL &&
        env.GOOGLE_PRIVATE_KEY
      ),
      powerAutomate: false
    });
  }


  if (
    request.method === "GET" &&
    ["/test/qfr", "/diagnostics/qfr", "/diagnostics/truth"].includes(url.pathname)
  ) {
    return jsonResponse(
      await getTruthDiagnostics(env, {
        forceRefresh:
          url.searchParams.get("refresh") === "1" ||
          url.searchParams.get("refresh") === "true"
      })
    );
  }


  // Slack slash command: /find-meeting. Verify Slack's signed form request before
  // opening a requester-bound modal; no QFR/D1 read blocks the trigger window.
  if (request.method === "POST" && url.pathname === "/slack/commands") {
    const rawBody = await request.text();
    const valid = await verifySlackRequest(request,env.SLACK_SIGNING_SECRET,rawBody);
    if (!valid) return new Response("Invalid Slack signature",{status:401});
    const params = new URLSearchParams(rawBody);
    const command = params.get('command');
    if (command !== '/find-meeting' && command !== '/qbo-form' && command !== '/coe-client-verification' &&
      !isRescheduleSlashCommand(command) && !isOpsMeetingUpdateCommand(command) && command !== '/sdr-meeting-confirmation' &&
      !isAnonymousCommand(command)) {
      return jsonResponse({response_type:'ephemeral',text:'Unknown Slack command.'},200);
    }
    try {
      const result = isAnonymousCommand(command)
        ? await openAnonymousCommand(params,env)
        : command === '/coe-client-verification'
        ? await openCoeClientVerificationCommand(params,env,ctx)
        : command === '/qbo-form'
          ? await openQboIntakeSlashCommand(params,env,ctx)
        : isRescheduleSlashCommand(command)
          ? await openRescheduleSlashCommand(params,env,ctx)
          : isOpsMeetingUpdateCommand(command)
            ? await openOpsMeetingUpdateCommand(params,env,ctx)
            : command === '/sdr-meeting-confirmation'
              ? await openSdrConfirmationCommand(params,env,ctx)
              : await openFindMeetingSlashCommand(params,env,ctx);
      if (!result.ok) return jsonResponse({response_type:'ephemeral',text:result.error},200);
      return new Response('',{status:200});
    } catch (error) {
      console.error('CHUCK slash command failed',String(error?.message||error).slice(0,160));
      return jsonResponse({response_type:'ephemeral',
        text:'CHUCK could not open this command. Please retry or contact your ATL.'},200);
    }
  }

  if (request.method === "POST" && url.pathname === "/slack/interactions") {
    const rawBody = await request.text();

    const valid = await verifySlackRequest(
      request,
      env.SLACK_SIGNING_SECRET,
      rawBody
    );

    if (!valid) {
      return new Response("Invalid Slack signature", { status: 401 });
    }

    const params = new URLSearchParams(rawBody);
    const payloadText = params.get("payload") || "";
    if (!payloadText) {
      return jsonResponse({ ok: false, error: "Missing interaction payload" }, 400);
    }

    let payload;
    try {
      payload = JSON.parse(payloadText);
    } catch {
      return jsonResponse({ ok: false, error: "Invalid interaction payload" }, 400);
    }

    // Meeting modals need Slack views.open within the three-second trigger window.
    // Handle these only after the existing verified Slack request signature.
    const anonymous = await handleAnonymousInteraction(payload, env);
    if (anonymous.handled) return jsonResponse(anonymous.responseBody || {});
    if(await handleCampaignHomeInteraction(payload,env))return jsonResponse({ok:true});
    const campaignImmediate=await handleCampaignTaskInteraction(payload,env,ctx);
    if(campaignImmediate.handled)return jsonResponse(campaignImmediate.responseBody||{});
    if(await handleMisInteraction(payload,env,ctx))return jsonResponse({ok:true});
    const finderImmediate = await handleMeetingFinderImmediateInteraction(payload, env, ctx);
    if (finderImmediate.handled) {
      return jsonResponse(finderImmediate.responseBody || {});
    }

    const sdrConfirmation = await handleSdrConfirmationInteraction(payload,env,ctx);
    if(sdrConfirmation.handled)return jsonResponse(sdrConfirmation.responseBody||{});
    const outcomeReminder = await handleOutcomeReminderInteraction(payload, env, ctx);
    if (outcomeReminder.handled) return jsonResponse(outcomeReminder.responseBody || {});
    const opsMeetingImmediate = await handleOpsMeetingUpdateInteraction(payload, env, ctx);
    if (opsMeetingImmediate.handled) {
      return jsonResponse(opsMeetingImmediate.responseBody || {});
    }
    const rescheduleImmediate = await handleRescheduleInteraction(payload, env, ctx);
    if (rescheduleImmediate.handled) {
      return jsonResponse(rescheduleImmediate.responseBody || {});
    }
    const coeClientVerification = await handleCoeClientVerificationInteraction(payload,env,ctx);
    if(coeClientVerification.handled)return jsonResponse(coeClientVerification.responseBody||{});

    const qboImmediate = await handleQboIntakeImmediateInteraction(payload, env, ctx);
    if (qboImmediate.handled) {
      return jsonResponse(qboImmediate.responseBody || {});
    }
    const qboReview = await handleQboReviewInteraction(payload,env,ctx);
    if (qboReview.handled) {
      return jsonResponse(qboReview.responseBody || {});
    }

    const mappingImmediate = await handleMappingAdminImmediateInteraction(payload, env);
    if (mappingImmediate.handled) {
      return jsonResponse(mappingImmediate.responseBody || { ok: true });
    }

    const coeDataImmediate = await handleCoeDataImmediateInteraction(payload, env);
    if (coeDataImmediate.handled) {
      return jsonResponse(coeDataImmediate.responseBody || { ok: true });
    }

    if (hasRequestPipeline(env)) {
      await enqueueSlackInteraction(payload, env);
    } else {
      ctx.waitUntil(
        handleSlackInteractionPayload(payload, env).catch(error => {
          console.error("Slack interaction failed:", error);
        })
      );
    }

    return jsonResponse({ ok: true });
  }

  // Safe pre-activation Slack credential probe: no data persistence, no Slack writes.
  // Restricted by the same operator token required for the backfill kickoff.
  if (request.method === 'POST' && url.pathname === '/internal/intelligence/check-slack') {
    const secret=String(env.CHUCK_INTEL_ADMIN_TOKEN||'');
    const supplied=String(request.headers.get('authorization')||'');
    if (secret.length < 32 || supplied !== 'Bearer ' + secret) {
      return jsonResponse({ok:false,error:'Unauthorized.'},403);
    }
    try {
      const result=await checkCirclebackSlackAccess(env);
      return jsonResponse(result,result.ok?200:424);
    } catch {
      return jsonResponse({ok:false,error:'Circleback credential diagnostic unavailable.'},503);
    }
  }

  // Safe pre-activation check of private Worker bridge and D1 tables.
  // Authenticated independently of the ingestion flag; no database writes.
  if (request.method === 'POST' && url.pathname === '/internal/intelligence/check-storage') {
    const secret=String(env.CHUCK_INTEL_ADMIN_TOKEN||'');
    const supplied=String(request.headers.get('authorization')||'');
    if(secret.length<32||supplied!=='Bearer '+secret){
      return jsonResponse({ok:false,error:'Unauthorized.'},403);
    }
    const result=await checkCirclebackStorageBridge(env);
    return jsonResponse(result,result.ok?200:424);
  }

  // Read-only archive preflight; does not activate collection or mutate data.
  if (request.method === 'POST' && url.pathname === '/internal/intelligence/check-archive') {
    const secret=String(env.CHUCK_INTEL_ADMIN_TOKEN||'');
    if (secret.length<32 || request.headers.get('authorization')!=='Bearer '+secret)
      return jsonResponse({ok:false,error:'Unauthorized.'},403);
    const report=await checkCirclebackArchiveBridge(env);
    return jsonResponse(report,report.ok?200:424);
  }

  // Read-only private processor check; never returns raw meeting contents.
  if (request.method === 'POST' && url.pathname === '/internal/intelligence/check-processor') {
    const secret=String(env.CHUCK_INTEL_ADMIN_TOKEN||'');
    if(secret.length<32||request.headers.get('authorization')!=='Bearer '+secret)
      return jsonResponse({ok:false,error:'Unauthorized.'},403);
    const report=await checkCirclebackProcessorBridge(env);
    return jsonResponse(report,report.ok?200:424);
  }

  // Single-thread Bremer pilot. Requires an explicit operator POST for EACH
  // preview/collection and keeps both global ingestion flags disabled.
  if (request.method === 'POST' &&
      (url.pathname === '/internal/intelligence/pilot-preview' ||
       url.pathname === '/internal/intelligence/pilot-diagnose' ||
       url.pathname === '/internal/intelligence/pilot-collect' ||
       url.pathname === '/internal/intelligence/pilot-process')) {
    const admin=String(env.CHUCK_INTEL_ADMIN_TOKEN||'');
    if (admin.length<32 || request.headers.get('authorization')!=='Bearer '+admin)
      return jsonResponse({ok:false,error:'Unauthorized.'},403);
    if (String(env.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true' ||
        String(env.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true')
      return jsonResponse({ok:false,error:'Manual pilot requires global collection OFF.'},409);
    const input=await request.json().catch(()=>null);
    const rootTs=String(input?.rootTs||'');
    const expectedHash=String(input?.expectedHash||'');
    const mode=url.pathname.endsWith('pilot-preview')?'preview':
      url.pathname.endsWith('pilot-diagnose')?'diagnose':
      url.pathname.endsWith('pilot-process')?'process':'collect';
    if (!/^\d{9,13}\.\d{1,9}$/.test(rootTs) ||
        (['collect','process'].includes(mode) && !/^[a-f0-9]{64}$/.test(expectedHash)))
      return jsonResponse({ok:false,error:'Invalid rootTs or missing preview sourceHash.'},400);
    try {
      const result=await runSingleBremerPilot(env,{rootTs,expectedHash,mode});
      return jsonResponse(result.body,result.httpStatus);
    } catch (error) {
      console.error('Circleback manual pilot failed:',String(error?.message||'unavailable').slice(0,120));
      return jsonResponse({ok:false,error:'Manual Circleback pilot unavailable.'},503);
    }
  }

  // CI-403 private operator graph routes, separately bearer-authenticated.
  // No public R2 URLs, no raw Slack body, and no background graph jobs.
  if(request.method==='POST' &&
     /^\/internal\/intelligence\/connected-(?:start|advance|status|read)$/.test(url.pathname)){
    const admin=String(env.CHUCK_INTEL_ADMIN_TOKEN||'');
    if(admin.length<32||request.headers.get('authorization')!=='Bearer '+admin)
      return jsonResponse({ok:false,error:'Unauthorized.'},403);
    const mode=url.pathname.slice('/internal/intelligence/connected-'.length);
    if(['start','advance'].includes(mode)&&
       (String(env.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true'||
        String(env.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true'))
      return jsonResponse({ok:false,error:'Graph pilot requires global ingestion OFF.'},409);
    const body=await request.json().catch(()=>null);
    if(!body||typeof body!=='object'||Array.isArray(body))
      return jsonResponse({ok:false,error:'Invalid JSON body.'},400);
    try{
      const result=await runConnectedPilot(env,mode,body);
      return jsonResponse(result.body,result.httpStatus);
    }catch{
      return jsonResponse({ok:false,error:'Connected graph pilot unavailable.'},503);
    }
  }

  // SI-503: seven explicit strategy operator endpoints, no Slack writeback,
  // no unsigned requests, no arbitrary external URLs or policy JSON accepted.
  if(request.method==='POST' &&
     /^\/internal\/intelligence\/strategy-(?:start|advance|status|read|history|review-read|review-record)$/.test(url.pathname)){
    const admin=String(env.CHUCK_INTEL_ADMIN_TOKEN||'');
    if(admin.length<32||request.headers.get('authorization')!=='Bearer '+admin)
      return jsonResponse({ok:false,error:'Unauthorized.'},403);
    if(String(env.CHUCK_STRATEGY_PILOT_ENABLED||'').toLowerCase()!=='true')
      return jsonResponse({ok:false,error:'Strategic pilot disabled.'},503);
    const mode=url.pathname.slice('/internal/intelligence/strategy-'.length);
    if(['start','advance','review-record'].includes(mode)&&
       ['CHUCK_INTEL_ENABLED','CHUCK_CB_EVIDENCE_ENABLED',
        'CHUCK_INTEL_PROCESS_ENABLED'].some(x=>
         String(env[x]||'').toLowerCase()==='true'))
      return jsonResponse({ok:false,error:'Manual strategic pilot requires ingestion OFF.'},409);
    const body=await request.json().catch(()=>null);
    if(!body||typeof body!=='object'||Array.isArray(body))
      return jsonResponse({ok:false,error:'Invalid JSON body.'},400);
    try{
      const result=await runStrategicPilot(env,mode,body);
      return jsonResponse(result.body,result.httpStatus);
    }catch{
      return jsonResponse({ok:false,error:'Strategic pilot unavailable.'},503);
    }
  }

  // Restricted backfill trigger. A repeat call resumes from saved checkpoint.
  if (request.method === 'POST' && url.pathname === '/internal/intelligence/backfill') {
    const secret=String(env.CHUCK_INTEL_ADMIN_TOKEN || '');
    const supplied=String(request.headers.get('authorization') || '');
    if (secret.length < 32 || supplied !== 'Bearer ' + secret) {
      return jsonResponse({ok:false,error:'Unauthorized.'},403);
    }
    try {
      return jsonResponse(await beginBackfill(env),202);
    } catch (error) {
      console.error('Intelligence backfill kickoff failed:',String(error?.message||'error').slice(0,120));
      return jsonResponse({ok:false,error:'Backfill kickoff failed. Check bindings and configuration.'},503);
    }
  }

  if (request.method === "POST" && url.pathname === "/slack/events") {
    const rawBody = await request.text();

    const valid = await verifySlackRequest(
      request,
      env.SLACK_SIGNING_SECRET,
      rawBody
    );

    if (!valid) {
      return new Response(
        "Invalid Slack signature",
        { status: 401 }
      );
    }

    const payload = JSON.parse(rawBody);

    // Signed Home visits are private task reads, never routed as chat messages.
    if(await handleCampaignHomeEvent(payload,env))return jsonResponse({ok:true});

    // Passive collector uses an independent queue path, never the bot reply path.
    // Identity-only queue bodies; feature disabled until expressly configured.
    if (captureJobFromSlack(payload,env)) {
      try {
        await enqueueCapture(payload,env);
        return jsonResponse({ok:true});
      } catch (error) {
        console.error('Circleback queue unavailable:',String(error?.message||'error').slice(0,100));
        return jsonResponse({ok:false,error:'Circleback collector unavailable; retry delivery.'},503);
      }
    }

    if (payload.type === "url_verification") {
      return jsonResponse({
        challenge: payload.challenge
      });
    }

    if (hasRequestPipeline(env)) {
      await enqueueSlackEvent(payload, env);
    } else {
      ctx.waitUntil(
        handleSlackEvent(payload, env).catch(error => {
          console.error(
            "Background Slack event failed:",
            error
          );
        })
      );
    }

    return jsonResponse({ ok: true });
  }

  return jsonResponse(
    { error: "Not found" },
    404
  );
}

function jsonResponse(data, status = 200) {
  return new Response(
    JSON.stringify(data, null, 2),
    {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      }
    }
  );
}
