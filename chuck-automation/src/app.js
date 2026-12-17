// ======================================================
// CHUCK AUTOMATION - HTTP ROUTER
// ======================================================

import {
  CHUCK_VERSION,
  CHUCK_PHASE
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

// LYNX reaches these bridges only through its service binding, whose request
// URLs use a private *.internal hostname. The public workers.dev hostname must
// never serve them, even when the caller presents a valid bridge token.
const SERVICE_BINDING_ONLY_PREFIXES = Object.freeze(["/internal/lynx-"]);

export function isServiceBindingHost(hostname) {
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.internal$/i.test(String(hostname || ""));
}

export function isServiceBindingOnlyPath(pathname) {
  return SERVICE_BINDING_ONLY_PREFIXES.some(prefix => String(pathname || "").startsWith(prefix));
}

function equalSecret(expected, provided) {
  if (typeof expected !== "string" || expected.length < 32 || typeof provided !== "string") return false;
  const a = new TextEncoder().encode(expected), b = new TextEncoder().encode(provided);
  let different = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) different |= (a[i] || 0) ^ (b[i] || 0);
  return different === 0;
}

export function hasOperatorToken(request, env) {
  const supplied = String(request.headers.get("authorization") || "");
  return supplied.startsWith("Bearer ") &&
    equalSecret(env?.CHUCK_INTEL_ADMIN_TOKEN, supplied.slice("Bearer ".length));
}

export async function handleRequest(request, env, ctx) {
  const url = new URL(request.url);

  if (isServiceBindingOnlyPath(url.pathname) && !isServiceBindingHost(url.hostname))
    return jsonResponse({ error: "Not found" }, 404);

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

  // Public liveness only. Configuration and business detail stay private.
  if (request.method === "GET" && url.pathname === "/") {
    return jsonResponse({
      status: "online",
      name: "Chuck",
      version: CHUCK_VERSION,
      phase: CHUCK_PHASE.number
    });
  }

  // Legacy QFR diagnostics can force a Microsoft Graph download; operators only.
  if (
    request.method === "GET" &&
    ["/test/qfr", "/diagnostics/qfr", "/diagnostics/truth"].includes(url.pathname)
  ) {
    if (!hasOperatorToken(request, env)) return jsonResponse({ error: "Not found" }, 404);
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
      !isRescheduleSlashCommand(command) && !isOpsMeetingUpdateCommand(command) && command !== '/sdr-meeting-confirmation') {
      return jsonResponse({response_type:'ephemeral',text:'Unknown Slack command.'},200);
    }
    try {
      const result = command === '/coe-client-verification'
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
