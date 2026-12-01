import {
  CHUCK_PHASE,
  CHUCK_VERSION
} from "../../config.js";

import {
  getTruthSnapshot
} from "../../brains/truth/reader.js";

import {
  reply
} from "../../actions/slack/reply.js";

import { refreshQfrToD1, readQfrRefreshHealth } from "../../scheduling/qfrReconciliation.js";
import {qboD1PrimaryEnabled,readPublishedQfrRun} from "../../data/db/qbo/meetingFinder.js";

export default {
  id: "qfr-health",
  label: "QFR health",
  priority: 2990,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    return /^(?:qfr\s+(?:test|status|health|check|refresh)|(?:test|check)\s+qfr|phase\s+status|what\s+phase(?:\s+are\s+we\s+in)?|chuck\s+version|version)$/i.test(context.text);
  },

  async run(context) {
    const phaseOnly = /^(?:phase\s+status|what\s+phase(?:\s+are\s+we\s+in)?|chuck\s+version|version)$/i.test(context.text);

    if (phaseOnly) {
      await reply(
        context,
        [
          `*CHUCK PHASE STATUS*`,
          `Version: ${CHUCK_VERSION}`,
          `Phase: ${CHUCK_PHASE.number} — ${CHUCK_PHASE.name}`,
          `Phase status: ${CHUCK_PHASE.status}`,
          `Acceptance: ${CHUCK_PHASE.acceptance}`
        ].join("\n")
      );
      return;
    }

    const forceRefresh = /\brefresh\b/i.test(context.text);
    if(qboD1PrimaryEnabled(context.env)){
      if(forceRefresh){
        await reply(context,'QFR ingestion is retired. CHUCK and LYNX use the live D1 QBO records; no workbook refresh or database write was attempted.');
        return;
      }
      const [live,legacy]=await Promise.all([
        readPublishedQfrRun(context.env),
        readQfrRefreshHealth(context.env)
      ]);
      await reply(context,[
        '*CHUCK D1 — PRIMARY QBO SOURCE*',
        'QFR ingestion: retired (scheduled and manual)',
        'Canonical QBO records: '+live.expectedRows,
        'Latest record update: '+(live.completedAt||'Not recorded'),
        'Last successful legacy QFR import: '+(legacy.lastSuccess?.completed_at||'None recorded'),
        legacy.activeRun?'Warning: legacy refresh journal has an active run. Investigate before any recovery.':'Legacy workbook retained as historical source; no refresh required.'
      ].join('\n'));
      return;
    }
    let snapshot, d1Sync = null;
    if (forceRefresh) {
      const outcome = await refreshQfrToD1(context.env,{mode:'manual'});
      if (outcome.status === 'Skipped') {
        await reply(context,'QFR refresh skipped: another refresh is running or this request was already claimed. No concurrent D1 write was attempted. Use `qfr status` to inspect the last run.');
        return;
      }
      snapshot=outcome.snapshot;
      d1Sync=outcome.d1Sync;
    } else {
      snapshot=await getTruthSnapshot(context.env);
    }
    const refreshHealth = await readQfrRefreshHealth(context.env).catch(error => {
      console.warn('QFR refresh health query unavailable',String(error?.message||error).slice(0,150));
      return null;
    });

    await reply(
      context,
      [
        `*QFR TRUTH LAYER — SUCCESS*`,
        `Version: ${CHUCK_VERSION}`,
        `Phase: ${CHUCK_PHASE.number} — ${CHUCK_PHASE.name}`,
        `Phase status: ${CHUCK_PHASE.status}`,
        "",
        refreshHealth ? `D1 last successful refresh: ${refreshHealth.lastSuccess?.completed_at || 'None'}` : 'D1 refresh health: unavailable',
        refreshHealth ? `D1 sync freshness: ${refreshHealth.minutesSinceSuccess === null ? 'Unknown' : refreshHealth.minutesSinceSuccess+' minutes'} · ${refreshHealth.stale?'STALE':'CURRENT'}` : '',
        refreshHealth?.activeRun ? `D1 active refresh: ${refreshHealth.activeRun.run_id}` : '',
        refreshHealth?.lastFailure ? `D1 last failed refresh: ${refreshHealth.lastFailure.run_id} at ${refreshHealth.lastFailure.completed_at || 'NA'}` : '',
        `Workbook: ${snapshot.metadata?.name || "QBO Form Results.xlsx"}`,
        `Meeting rows: ${snapshot.counts.meetingRows}`,
        `Approved Meeting QBOs: ${snapshot.counts.approvedMeetingQbos}`,
        `NDA QBOs: ${snapshot.counts.ndaQbos}`,
        `RFQ QBOs: ${snapshot.counts.rfqQbos}`,
        `Total eligible QBOs: ${snapshot.counts.totalEligibleQbos}`,
        `Call summaries: ${snapshot.counts.callSummaries}`,
        `Response IDs tracked: ${snapshot.counts.responseIds || snapshot.allRecords?.length || 0}`,
        `Record identity: Response ID (row numbers are not used as record identity)`,
        `Accounts: ${snapshot.accounts.length}`,
        `People mapped: ${snapshot.people.length}`,
        `Organization actors: ${snapshot.organization?.actors?.length || 0}`,
        `Organization roles: SDR ${snapshot.organization?.roleMembers?.SDR?.length || 0} · COE ${snapshot.organization?.roleMembers?.COE?.length || 0} · APM ${snapshot.organization?.roleMembers?.APM?.length || 0} · TL ${snapshot.organization?.roleMembers?.TL?.length || 0} · ATL ${snapshot.organization?.roleMembers?.ATL?.length || 0}`,
        `Truth model: ${snapshot.truthVersion || "Unknown"}`,
        `Cache schema: ${snapshot.cacheSchema || "Unknown"}`,
        `Loaded from: ${snapshot.cacheSource || "Unknown"}`,
        `Last modified: ${snapshot.metadata?.lastModified || "Unknown"}`,
        "",
        forceRefresh
          ? [
              "Chuck downloaded and reparsed the live workbook. The workbook itself was not changed.",
              `D1 sync: ${String(d1Sync?.status || "Unknown").toUpperCase()}`,
              `Synced rows: ${Number(d1Sync?.syncedRows || 0)}`,
              `Inserted: ${Number(d1Sync?.insertedRows || 0)}`,
              `Updated: ${Number(d1Sync?.updatedRows || 0)}`,
              `Failed: ${Number(d1Sync?.failedRows || 0)}`,
              `Run ID: ${d1Sync?.runId || "Unknown"}`,
              "Historical rows: untouched"
            ].join("\n")
          : "Chuck validated the current Truth Layer. Use `qfr refresh` to force a live re-download."
      ].join("\n")
    );
  }
};
