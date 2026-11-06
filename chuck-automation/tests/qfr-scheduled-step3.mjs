import assert from "node:assert/strict";
import { isScheduledQfrWindow, runScheduledQfrRefresh } from "../src/scheduling/qfrReconciliation.js";

assert.equal(isScheduledQfrWindow(Date.parse("2026-11-07T09:30:00Z")), true);
assert.equal(isScheduledQfrWindow(Date.parse("2026-11-07T23:00:00Z")), true);
assert.equal(isScheduledQfrWindow(Date.parse("2026-11-07T23:30:00Z")), false);
assert.equal(isScheduledQfrWindow(Date.parse("2026-11-07T09:00:00Z")), false);
assert.equal(isScheduledQfrWindow(Date.parse("2026-11-07T10:15:00Z")), false);

const disabled = await runScheduledQfrRefresh({ scheduledTime: Date.parse("2026-11-07T09:30:00Z") }, {});
assert.equal(disabled.status, "disabled");

const db = {
  prepare(sql) {
    return {
      bind(...params) {
        return {
          async run() { return { meta: { changes: sql.includes("INSERT INTO") ? 1 : 1 } }; }
        };
      }
    };
  }
};
let fetched = 0, synced = 0;
const result = await runScheduledQfrRefresh(
  { scheduledTime: Date.parse("2026-11-07T09:30:00Z") },
  { CHUCK_QFR_SCHEDULED_REFRESH_ENABLED: "true", CHUCK_DATA_DB: db },
  {
    getTruthSnapshot: async (_, options) => { assert.equal(options.forceRefresh, true); fetched++; return { meetings: [] }; },
    syncQfrSnapshotToD1: async () => { synced++; return { status: "Success", insertedRows: 2, updatedRows: 3 }; }
  }
);
assert.equal(result.status, "Success");
assert.equal(fetched, 1);
assert.equal(synced, 1);
console.log("PASS scheduled QFR reconciliation focused tests");
