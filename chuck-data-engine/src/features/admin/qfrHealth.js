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

import {
  syncQfrSnapshotToD1
} from "../qfr-record/d1Sync.js";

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
    const snapshot = await getTruthSnapshot(context.env, {
      forceRefresh
    });
    const d1Sync = forceRefresh
      ? await syncQfrSnapshotToD1(context.env, snapshot)
      : null;

    await reply(
      context,
      [
        `*QFR TRUTH LAYER — SUCCESS*`,
        `Version: ${CHUCK_VERSION}`,
        `Phase: ${CHUCK_PHASE.number} — ${CHUCK_PHASE.name}`,
        `Phase status: ${CHUCK_PHASE.status}`,
        "",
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
              `Master matched: ${Number(d1Sync?.masterMatchedRows || 0)}`,
              `QBO_NA rows: ${Number(d1Sync?.qboNaRows || 0)}`,
              `Invalid prospect email rows: ${Number(d1Sync?.invalidProspectEmailRows || 0)}`,
              `Directory writes: ${Number(d1Sync?.directoryWrites || 0)}`,
              d1Sync?.removalGrid?.skipped
                ? "Removal grid: skipped"
                : `Removal grid: Meeting ${Number(d1Sync?.removalGrid?.meeting || 0)} | NDA ${Number(d1Sync?.removalGrid?.nda || 0)} | RFQ ${Number(d1Sync?.removalGrid?.rfq || 0)}`,
              `Run ID: ${d1Sync?.runId || "Unknown"}`,
              "Historical rows: untouched"
            ].join("\n")
          : "Chuck validated the current Truth Layer. Use `qfr refresh` to force a live re-download."
      ].join("\n")
    );
  }
};
