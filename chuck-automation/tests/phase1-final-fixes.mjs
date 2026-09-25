import assert from "node:assert/strict";

import qfrHealth from "../src/features/admin/qfrHealth.js";
import {
  initializeRequestLifecycle,
  writeRequestLifecycle
} from "../src/infrastructure/requestLifecycle.js";
import { loadD1DirectorySnapshot } from "../src/data/db/qbo/operationalReader.js";
import { resolvePersonIdentity, PERSON_STATUSES } from "../src/universal/identity/personSemantics.js";
import { resolveAccountTeamFromD1 } from "../src/data/db/organization/store.js";
import { renderD1AccountTeamHuman } from "../src/features/shared/accountTeam.js";
import { compileStatusIntent } from "../src/core/statusIntentCompiler.js";
import { runMeetingSearch } from "../src/universal/analytics/meetings.js";

function lifecycleEnv() {
  const calls = { get: 0, put: 0 };
  const namespace = {
    getByName() {
      return {
        async fetch(_url, options = {}) {
          const method = String(options.method || "GET").toUpperCase();
          if (method === "GET") {
            calls.get += 1;
            return new Response("", { status: 404 });
          }
          if (method === "PUT") {
            calls.put += 1;
            return new Response("{}", {
              status: 200,
              headers: { "Content-Type": "application/json" }
            });
          }
          return new Response("{}", { status: 200 });
        }
      };
    }
  };
  return { env: { CONVERSATION_STATE: namespace }, calls };
}

function fakeDirectoryDb() {
  return {
    prepare(sql) {
      const text = String(sql);
      const statement = {
        bind() { return statement; },
        async all() {
          if (text.includes("FROM account_team_mapping")) {
            return {
              results: [{
                account: "Sigma",
                coe_member_id: "U_KARAN",
                sdr_member_id: "",
                apm_member_id: "0",
                pm_member_id: "",
                active: 1
              }]
            };
          }
          if (text.includes("FROM sdr_reporting_mapping")) return { results: [] };
          if (text.includes("FROM org_people")) {
            return {
              results: [{
                member_id: "U_KARAN",
                name: "Karan Barua",
                email: "karan@example.test",
                team: "COE",
                role: "COE",
                manager_member_id: "",
                active: 1
              }]
            };
          }
          return { results: [] };
        },
        async first() {
          if (text.includes("FROM qfr_refresh_runs")) {
            return {
              run_id: "test-run",
              started_at: "2026-09-25T00:00:00Z",
              completed_at: "2026-09-25T00:01:00Z",
              status: "success"
            };
          }
          if (text.includes("FROM qbo_records")) {
            return {
              response_ids: 1,
              meeting_rows: 1,
              approved_meetings: 1,
              nda_qbos: 0,
              rfq_qbos: 0,
              call_summaries: 0
            };
          }
          return null;
        }
      };
      return statement;
    }
  };
}

function fakeAccountTeamDb() {
  let capturedSql = "";
  return {
    get capturedSql() { return capturedSql; },
    prepare(sql) {
      capturedSql = String(sql);
      const statement = {
        bind() { return statement; },
        async first() {
          return {
            account: "Sigma",
            coe_member_id: "U_KARAN",
            sdr_member_id: "U_SDR",
            apm_member_id: "0",
            pm_member_id: "",
            active: 1,
            updated_at: "",
            updated_by_member_id: "",
            sdr_name: "Example SDR",
            sdr_email: "sdr@example.test",
            atl_member_id: "U_ATL",
            atl_name: "Example ATL",
            atl_email: "atl@example.test",
            tl_member_id: "U_TL",
            tl_name: "Example TL",
            tl_email: "tl@example.test",
            sdr_active: 1,
            coe_name: "Karan Barua",
            coe_email: "karan@example.test",
            apm_name: "",
            apm_email: "",
            pm_name: "",
            pm_email: "",
            derived_pm_member_id: ""
          };
        }
      };
      return statement;
    }
  };
}

function meeting(id, verdict) {
  return {
    id,
    responseId: id,
    kind: "Meeting",
    qboType: "Meeting",
    account: "Test Account",
    company: "Test Company",
    sdrName: "Test SDR",
    actualDate: "2026-09-25",
    executionDate: "2026-09-25",
    startEpoch: Date.parse("2026-09-25T15:00:00Z"),
    verdict,
    rawVerdict: verdict,
    event: "Yes",
    inviteAccepted: "Yes",
    blocksCapacity: false
  };
}

async function main() {
  assert.equal(qfrHealth.match({ text: "version" }), true);
  assert.equal(qfrHealth.match({ text: "qfr health" }), true);
  assert.equal(qfrHealth.match({ text: "QFR Refresh" }), true);

  {
    const { env, calls } = lifecycleEnv();
    const context = {
      env,
      eventId: "Ev-test",
      requestId: "slack-event:Ev-test",
      executionIdentity: "C:test:U:top",
      channelId: "C",
      userId: "U",
      actorId: "U",
      messageTs: "1.0",
      text: "version"
    };
    initializeRequestLifecycle(context, { event_id: "Ev-test" });
    await writeRequestLifecycle(context, { status: "PROCESSING" });
    await writeRequestLifecycle(context, { status: "REPLIED", reply_count: 1 });
    assert.equal(calls.get, 0, "request-local lifecycle cache should avoid repeated Durable Object GETs");
    assert.equal(calls.put, 2);
  }

  {
    const snapshot = await loadD1DirectorySnapshot({ CHUCK_DATA_DB: fakeDirectoryDb() });
    assert.equal(snapshot.organization.accountOwnership.sigma.coe.owner, "Karan Barua");
    assert.equal(snapshot.organization.accountOwnership.sigma.apm, null);
    assert.ok(snapshot.organization.roleMembers.COE.includes("Karan Barua"));

    const resolved = resolvePersonIdentity("Karan", snapshot, { roleHint: "COE" });
    assert.equal(resolved.status, PERSON_STATUSES.MATCHED);
    assert.equal(resolved.canonical_name, "Karan Barua");
  }

  {
    const db = fakeAccountTeamDb();
    const team = await resolveAccountTeamFromD1({ CHUCK_DATA_DB: db }, "Sigma");
    assert.match(db.capturedSql, /coe\.name AS coe_name/);
    assert.match(db.capturedSql, /apm\.name AS apm_name/);
    assert.equal(team.coe_name, "Karan Barua");

    const rendered = renderD1AccountTeamHuman(team);
    assert.match(rendered, /COE: Karan Barua/);
    assert.match(rendered, /APM: Not assigned/);
    assert.doesNotMatch(rendered, /<@0>/);
    assert.doesNotMatch(rendered, /<@U_/);
  }

  {
    const cancelledIntent = compileStatusIntent("show cancelled meetings");
    assert.ok(cancelledIntent.filters.some(item => item.field === "raw_verdict_family" && item.value === "CANCELLED"));

    const snapshot = {
      meetings: [
        meeting("1", "Cancelled"),
        meeting("2", "No Show")
      ]
    };
    const basePlan = {
      question: "show cancelled meetings",
      questionFunction: "records",
      dateBasis: "execution",
      dates: ["2026-09-25"],
      statuses: ["No Show"],
      rawVerdictFamilies: ["CANCELLED"],
      statusAggregation: null,
      period: { kind: "day", startDate: "2026-09-25", endDate: "2026-09-25", label: "September 25, 2026" },
      displayTimeZone: "America/Chicago",
      timeWindow: {},
      accounts: [],
      people: []
    };
    const explicit = runMeetingSearch(snapshot, basePlan);
    assert.equal(explicit.recordIds.length, 1);
    assert.equal(explicit.metadata.meetings[0].currentStatus, "No Show", "canonical analytics must remain No Show");
    assert.equal(explicit.rows[0].currentStatus, "Cancelled", "explicit raw subset should render literally");

    const nested = compileStatusIntent("No Shows this week - how many of those were Cancelled?");
    const aggregated = runMeetingSearch(snapshot, {
      ...basePlan,
      question: "No Shows this week - how many of those were Cancelled?",
      questionFunction: "count",
      rawVerdictFamilies: [],
      statusAggregation: nested.aggregation
    });
    assert.equal(aggregated.metadata.statusAggregation.canonicalCount, 2);
    assert.equal(aggregated.metadata.statusAggregation.subsetCount, 1);
  }

  console.log("Phase 1 final latency/identity regressions: PASS");
}

await main();
