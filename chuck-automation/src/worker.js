// ======================================================
// CHUCK AUTOMATION 3.2 / CONVERSATION ENGINE - CLOUDFLARE ENTRYPOINT
// ======================================================

import {
  handleRequest
} from "./app.js";


import { handleRequestPipelineQueue } from "./infrastructure/requestPipeline.js";
import {scheduleCampaignSweep} from "./features/campaigns/slackCampaignProjection.js";
import { runScheduledQfrRefresh } from "./scheduling/qfrReconciliation.js";
import { runScheduledPilotReport } from "./scheduling/parallelReports.js";
import { runSdrConfirmationCron } from "./features/qbo-intake/sdrMeetingConfirmation.js";
import { recoverPmAssignmentNotices } from './features/qbo-intake/pmMeetingAssignment.js';
import {recoverMisDiscrepancies} from './features/qbo-intake/viktorDiscrepancy.js';
import {enqueueOpsRecovery} from './features/qbo-intake/qboOpsDeliveryRecovery.js';
import {recoverMeetingUpdateNotices} from './features/qbo-intake/meetingUpdateNotices.js';
import { recoverFailedPilotNda } from "./features/qbo-intake/recoverNda.js";
import {withIntegerResponseIdMode} from "./features/qbo-intake/integerRid.js";

export {
  ConversationStateDO
} from "./memory/conversationStateDO.js";

export { DeveloperServices } from './developer-services/entrypoint.js';

export default {
  async fetch(request, env, ctx) {
    try {
      env=await withIntegerResponseIdMode(env);
      return await handleRequest(
        request,
        env,
        ctx
      );
    } catch (error) {
      console.error(
        "Chuck Worker Error:",
        error
      );

      return new Response(
        JSON.stringify({
          success: false,
          error:
            error instanceof Error
              ? error.message
              : String(error || "Unknown error")
        }),
        {
          status: 500,
          headers: {
            "Content-Type":
              "application/json; charset=utf-8"
          }
        }
      );
    }
  },

  async scheduled(event, env, ctx) {
    env=await withIntegerResponseIdMode(env);
    // Dedicated SOP triggers must not run QFR / report / NDA recovery every 5 minutes.
    if(['30 14 * * *','*/5 * * * *'].includes(String(event?.cron||''))){
      if(String(event?.cron||'')==='*/5 * * * *')
        ctx.waitUntil(recoverPmAssignmentNotices(env).catch(error=>
          console.warn('PM assignment DM recovery failed',String(error?.message||error).slice(0,160))));
      if(String(event?.cron||'')==='*/5 * * * *')ctx.waitUntil(enqueueOpsRecovery(env).then(result=>{
        if(result.queued||result.failed)console.log(JSON.stringify({event:'qbo_ops_delivery_recovery',...result}));
      }).catch(()=>console.warn('QBO Ops reconciliation enqueue failed')));
      if(String(event?.cron||'')==='*/5 * * * *')ctx.waitUntil(recoverMeetingUpdateNotices(env).then(r=>{if(r.checked)console.log(JSON.stringify({event:'meeting_notice_recovery',...r}));}).catch(e=>console.warn('Meeting notice recovery sweep failed',String(e?.message||e).slice(0,120))));
      if(String(event?.cron||'')==='*/5 * * * *')ctx.waitUntil(import('./features/qbo-intake/approvalWorkflow.js')
        .then(m=>m.sendDecisionPendingReminders(env)).then(r=>{if(r.sent||r.failed)console.log(JSON.stringify({event:'qbo_decision_pending_reminders',...r}));})
        .catch(e=>console.warn('Decision Pending reminder sweep failed',String(e?.message||e).slice(0,120))));
      if(String(event?.cron||'')==='*/5 * * * *')ctx.waitUntil(import('./features/qbo-intake/outcomeReminders.js')
        .then(m=>m.runOutcomeReminderSweep(event,env))
        .catch(e=>console.warn('Outcome reminder sweep failed',String(e?.message||e).slice(0,120))));
      if(String(event?.cron||'')==='*/5 * * * *')ctx.waitUntil(recoverMisDiscrepancies(env).catch(()=>console.warn('MIS discrepancy recovery failed')));
      if(String(event?.cron||'')==='*/5 * * * *'&&env.CHUCK_CAMPAIGN_SLACK_ENABLED==='true')ctx.waitUntil(scheduleCampaignSweep(env).catch(()=>console.warn('Campaign Slack recovery sweep failed')));
      ctx.waitUntil(runSdrConfirmationCron(event,env).catch(error=>
        console.warn('SDR SOP reminder cron failed',String(error?.message||error).slice(0,160))));
      return;
    }
    // Independent tasks; NDA replay must not block or corrupt QFR refresh.
    ctx.waitUntil(runScheduledQfrRefresh(event, env));
    ctx.waitUntil(runScheduledPilotReport(event, env));
    ctx.waitUntil(recoverFailedPilotNda(env).then(result=>{
      console.log(JSON.stringify({event:'qbo_pilot_nda_recovery',
        status:result.status,reason:result.reason||''}));
    }).catch(error=>console.warn('QBO pilot NDA recovery failed',
      String(error?.message||error).slice(0,160))));
  },

  async queue(batch, env, ctx) {
    try {
      env=await withIntegerResponseIdMode(env);
      await handleRequestPipelineQueue(batch, env, ctx);
    } catch (error) {
      console.error("Chuck Request Queue Error:", error);
      throw error;
    }
  }
};
