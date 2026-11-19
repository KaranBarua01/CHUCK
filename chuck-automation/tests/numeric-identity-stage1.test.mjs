import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  findUserBySlackMemberId, findUserByNumericId, resolveClientByAccountKey,
  getCurrentEmployeeHierarchy, getCurrentSdrReporting, listCurrentAccountAssignments,
  getIdentityStage1Coverage
} from "../src/data/db/identity/readOnlyResolver.js";

function fixture({ exact = null, normalized = [], rows = [], byDefault = null } = {}) {
  const calls = [];
  const db = {
    prepare(sql) {
      const normalizedSql = sql.trim();
      assert.match(normalizedSql, /^SELECT\b/i, "Stage 1 MUST be read-only");
      return {
        bind(...params) {
          calls.push({ sql: normalizedSql, params });
          return {
            async first() {
              if (normalizedSql.includes("v_identity_clients_current")) return exact;
              return byDefault;
            },
            async all() {
              if (normalizedSql.includes("v_identity_clients_current")) return { results: normalized };
              return { results: rows };
            }
          };
        }
      };
    }
  };
  return { env: { CHUCK_DATA_DB: db }, calls };
}

test("ID-101: users resolve through verified Slack member key only", async () => {
  const t = fixture({ byDefault: { user_id: 1001, display_name: "SDR A" } });
  const found = await findUserBySlackMemberId(t.env, " U1 ");
  assert.equal(found.user_id, 1001);
  assert.deepEqual(t.calls[0].params, ["U1"]);
  assert.match(t.calls[0].sql, /v_identity_users_current/);
  assert.equal(await findUserBySlackMemberId(t.env, " "), null);
  assert.equal(t.calls.length, 1);
});

test("ID-101: numeric ID must be a positive safe integer", async () => {
  const t = fixture({ byDefault: { user_id: 1001 } });
  for (const invalid of [0, -1, "1001 OR 1=1", "1.2", 1.2, Infinity, Number.MAX_SAFE_INTEGER + 1, null]) {
    assert.equal(await findUserByNumericId(t.env, invalid), null);
  }
  assert.equal(t.calls.length, 0);
  assert.equal((await findUserByNumericId(t.env, "1001")).user_id, 1001);
  assert.deepEqual(t.calls[0].params, [1001]);
});

test("ID-101: client exact key preserves display name", async () => {
  const client = { client_id: 2001, account_name: "Acme", identity_class: "MAPPED_ACCOUNT" };
  const t = fixture({ exact: client });
  assert.deepEqual(await resolveClientByAccountKey(t.env, "Acme"), {
    resolution: "MATCHED_ACCOUNT_KEY", client
  });
  assert.equal(t.calls.length, 1);
});

test("ID-101: normalized lookup requires exactly one candidate", async () => {
  const client = { client_id: 2001, account_name: "Acme" };
  const t = fixture({ normalized: [client] });
  assert.deepEqual(await resolveClientByAccountKey(t.env, " acme "), {
    resolution: "MATCHED_NORMALIZED_ACCOUNT_KEY", client
  });
  assert.match(t.calls[1].sql, /LIMIT 2/);
});

test("ID-101: ambiguous client names are not silently linked", async () => {
  const t = fixture({ normalized: [
    { client_id: 2001, account_name: "ACME" },
    { client_id: 2009, account_name: "Acme" }
  ] });
  assert.deepEqual(await resolveClientByAccountKey(t.env, "acme"), {
    resolution: "AMBIGUOUS_ACCOUNT", client: null
  });
});

test("ID-101: missing and unknown client keys remain unresolved", async () => {
  const t = fixture();
  assert.deepEqual(await resolveClientByAccountKey(t.env, ""), {
    resolution: "MISSING_ACCOUNT", client: null
  });
  assert.deepEqual(await resolveClientByAccountKey(t.env, "unverified"), {
    resolution: "UNMAPPED_ACCOUNT", client: null
  });
});

test("ID-102/103: current hierarchy and assignments resolve numeric IDs without writes", async () => {
  const t = fixture({ byDefault: { manager_user_id: 1002 }, rows: [
    { client_id: 2001, assignment_role: "SDR", user_id: 1001, employee_name: "SDR A" }
  ] });
  assert.equal((await getCurrentEmployeeHierarchy(t.env, "U1")).manager_user_id, 1002);
  assert.equal((await getCurrentSdrReporting(t.env, "U1")).manager_user_id, 1002);
  const data = await listCurrentAccountAssignments(t.env, 2001);
  assert.equal(data.length, 1);
  assert.equal(data[0].employee_name, "SDR A");
  assert.deepEqual(t.calls[2].params, [2001]);
  assert.deepEqual(await listCurrentAccountAssignments(t.env, "bad"), []);
});

test("ID-105: coverage summary only runs fixed, read-only aggregate queries", async () => {
  const t = fixture({ rows: [{ status: "MATCHED", records: 5 }] });
  const report = await getIdentityStage1Coverage(t.env);
  assert.equal(t.calls.length, 9);
  assert.deepEqual(Object.keys(report), [
    "users","clients","manager","sdr_hierarchy","account_assignments",
    "qbo","qbo_intake_client","qbo_intake_sdr","sagi_workspaces"
  ]);
  for (const call of t.calls) {
    assert.match(call.sql, /^SELECT /);
    assert.match(call.sql, /GROUP BY/);
    assert.equal(call.params.length, 0);
  }
});

test("ID-106: migration introduces only views and never replaces production tables", () => {
  const sql = readFileSync(new URL("../migrations/chuck-numeric-identity-stage1-002.sql", import.meta.url), "utf8");
  assert.equal((sql.match(/CREATE VIEW IF NOT EXISTS/g) || []).length, 8);
  assert.doesNotMatch(sql, /\b(ALTER|DROP|DELETE|UPDATE|INSERT)\s+(TABLE|INTO|FROM|org_people|account_team_mapping)/i);
  assert.match(sql, /v_identity_sagi_workspaces_current/);
  assert.match(sql, /v_identity_qbo_client_current/);
  assert.match(sql, /AMBIGUOUS_ACCOUNT/);
  assert.match(sql, /MANAGER_NOT_IN_ORG/);
});
