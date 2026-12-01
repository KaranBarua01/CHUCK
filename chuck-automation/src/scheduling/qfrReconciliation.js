// QFR -> D1 reconciliation. Scheduled and manual refreshes acquire ONE
// D1-backed lease before SharePoint download and transactional publication.
import { getTruthSnapshot } from '../brains/truth/reader.js';
import { syncQfrSnapshotToD1 } from '../data/qfr/sync/d1Sync.js';
import { acquireQfrRefreshLease, markQfrRefreshFailed, readQfrRefreshHealth } from '../data/qfr/sync/refreshLease.js';
import { postSlackMessage } from '../integrations/slack/client.js';
import {deliverVerifiedLegacyQfrOps} from './legacyQfrOps.js';
import {qboD1PrimaryEnabled} from '../data/db/qbo/meetingFinder.js';

// Four bounded QFR refreshes per day, at 15:00, 19:00, 23:00 and
// 03:00 IST (UTC 09:30, 13:30, 17:30 and 21:30).
// This prevents the 24h Meeting Finder freshness gate from expiring under
// normal operation without running 28 expensive SharePoint downloads per day.
export const QFR_SCHEDULE_CRONS = Object.freeze([
  '30 9,13,17,21 * * *'
]);
const SCHEDULED_UTC_MINUTES = new Set([570,810,1050,1290]);

export function isScheduledQfrWindow(epoch) {
  const date = new Date(epoch);
  if (!Number.isFinite(date.getTime())) return false;
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return SCHEDULED_UTC_MINUTES.has(minutes);
}

export function scheduledQfrRunId(scheduledTime) {
  if (!isScheduledQfrWindow(scheduledTime)) throw new Error('Invalid scheduled QFR slot.');
  return 'SCHEDULE_' + new Date(scheduledTime).toISOString().slice(0,16).replace(/[^0-9]/g,'');
}

export async function notifyQfrRefreshFailure(env, runId, error) {
  const channel=String(env?.CHUCK_QFR_ALERT_CHANNEL_ID || '').trim();
  if (!channel || !env?.SLACK_BOT_TOKEN) {
    console.warn('QFR alert channel is not configured; failure is recorded in D1 and Worker logs.',{runId});
    return {delivered:false,reason:'not-configured'};
  }
  try {
    // No SharePoint contents, business data, token details or workbook rows.
    await postSlackMessage(env.SLACK_BOT_TOKEN,channel,
      `*CHUCK QFR refresh failed*\nRun: ${runId}\nReason: ${String(error?.message || error).slice(0,200)}\nUse \`qfr status\` and \`qfr refresh\` after investigating.`);
    return {delivered:true};
  } catch(alertError) {
    console.error('QFR failure alert could not be sent',{runId,reason:String(alertError?.message||alertError).slice(0,200)});
    return {delivered:false,reason:'slack-failed'};
  }
}

export async function refreshQfrToD1(env, options = {}, dependencies = {}) {
  // Reject retired ingestion before acquiring a lease, reading the workbook,
  // delivering legacy Ops cards, or writing refresh/failure journals.
  if(qboD1PrimaryEnabled(env))return {status:'Retired',reason:'d1-primary',snapshot:null,d1Sync:null};
  const mode = options.mode === 'scheduled' ? 'scheduled' : 'manual';
  const runId = String(options.runId || (
    'MANUAL_'+new Date().toISOString().replace(/[^0-9]/g,'').slice(0,17)+'_'+crypto.randomUUID().slice(0,8)
  ));
  const lease = await (dependencies.acquireLease || acquireQfrRefreshLease)(env,{runId,now:options.now ?? Date.now()});
  if (!lease.acquired) return {
    runId,status:'Skipped',reason:lease.reason,
    snapshot:null,d1Sync:null
  };

  try {
    const load=dependencies.getTruthSnapshot || getTruthSnapshot;
    const sync=dependencies.syncQfrSnapshotToD1 || syncQfrSnapshotToD1;
    const snapshot=await load(env,{forceRefresh:true});
    const d1Sync=await sync(env,snapshot,{runId,lockAcquired:true});
    if (d1Sync?.status !== 'Success') {
      throw new Error(`QFR D1 publication returned ${String(d1Sync?.status || 'unknown')}.`);
    }
    // Publish only source-verified NDA/RFQ records after the QFR lease and
    // complete snapshot have succeeded. Slack delivery errors must never
    // retroactively invalidate a successful D1 publication.
    const legacyOps=await (dependencies.deliverLegacyQfrOps||deliverVerifiedLegacyQfrOps)(env,runId)
      .catch(error=>({status:'error',reason:String(error?.message||error).slice(0,150)}));
    if(legacyOps?.status==='error')console.warn('QFR Ops delivery warning',legacyOps.reason);
    console.log(JSON.stringify({
      event:'chuck_qfr_reconciliation',run_id:runId,mode,status:'Success',
      synced_rows:Number(d1Sync.syncedRows || 0)
    }));
    return {runId,status:'Success',snapshot,d1Sync,legacyOps};
  } catch(error) {
    await markQfrRefreshFailed(env,runId,error);
    console.error(JSON.stringify({
      event:'chuck_qfr_reconciliation',run_id:runId,mode,status:'Failed',
      reason:String(error?.message||error).slice(0,300)
    }));
    await (dependencies.notifyFailure || notifyQfrRefreshFailure)(env,runId,error);
    throw error;
  }
}

export async function runScheduledQfrRefresh(event, env, dependencies = {}) {
  if(qboD1PrimaryEnabled(env))return {status:'disabled',reason:'d1-primary'};
  if (String(env?.CHUCK_QFR_SCHEDULED_REFRESH_ENABLED || '').toLowerCase() !== 'true') {
    return {status:'disabled'};
  }
  const epoch=Number(event?.scheduledTime);
  if (!isScheduledQfrWindow(epoch)) return {status:'outside-window'};
  const runId=scheduledQfrRunId(epoch);
  return refreshQfrToD1(env,{mode:'scheduled',runId},dependencies);
}

export { readQfrRefreshHealth };
