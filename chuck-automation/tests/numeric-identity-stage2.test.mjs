import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {readQboIntakeIdentityLink,readQboIntakeIdentityCoverage}
  from "../src/data/db/identity/intakeIdentityLinks.js";

function mock(rows = []) {
  const sql = [];
  const db = {
    prepare(query) {
      assert.match(query.trim(), /^SELECT\b/i, "Stage 2 reader must not write to D1");
      sql.push(query);
      return {
        bind(...args) {
          return {async first() {return rows.shift() ?? null;},args};
        },
        async first() {return rows.shift() ?? null;}
      };
    }
  };
  return {env: {CHUCK_DATA_DB:db},sql};
}

test("ID-205: a stored numeric QBO identity includes user-facing names",async()=>{
  const data={submission_id:"sub-1",response_id:"A22",client_id:2001,client_name:"Acme",
    sdr_user_id:1001,sdr_name:"SDR A",atl_user_id:1002,atl_name:"ATL B",
    tl_user_id:1003,tl_name:"TL C",client_resolution:"MATCHED_ACCOUNT_KEY"};
  const {env,sql}=mock([data]);
  const res=await readQboIntakeIdentityLink(env," sub-1 ");
  assert.deepEqual(res,data);
  assert.match(sql[0],/v_identity_qbo_intake_persisted/);
  assert.match(sql[0],/client_name/);
  assert.match(sql[0],/sdr_name/);
});

test("ID-205: missing/old links are null, not fabricated",async()=>{
  const {env,sql}=mock([]);
  assert.equal(await readQboIntakeIdentityLink(env,""),null);
  assert.equal(sql.length,0);
  assert.equal(await readQboIntakeIdentityLink(env,"old-intake"),null);
});

test("ID-206: counts are aggregate and do not reveal identities",async()=>{
  const {env,sql}=mock([{linked:5,missing_client_id:1,missing_sdr_user_id:0,
    missing_atl_user_id:1,missing_tl_user_id:0},{records:16}]);
  assert.deepEqual(await readQboIntakeIdentityCoverage(env),{
    linked:5,missing_client_id:1,missing_sdr_user_id:0,
    missing_atl_user_id:1,missing_tl_user_id:0,legacy_unlinked:16
  });
  assert.equal(sql.length,2);
  for(const query of sql)assert.match(query.trim(),/^SELECT\b/i);
});

test("ID-206: empty sidecar does not report NaN",async()=>{
  const {env}=mock([{linked:0,missing_client_id:null,missing_sdr_user_id:null,
    missing_atl_user_id:null,missing_tl_user_id:null},{records:16}]);
  const res=await readQboIntakeIdentityCoverage(env);
  assert.equal(res.linked,0);
  assert.equal(res.missing_client_id,0);
  assert.equal(res.legacy_unlinked,16);
});

test("ID-201–206: Stage 2 migration is additive and QBO response IDs are untouched",()=>{
  const sql=readFileSync(new URL("../migrations/chuck-numeric-identity-stage2-003.sql",import.meta.url),"utf8");
  assert.match(sql,/CREATE TABLE IF NOT EXISTS qbo_intake_identity_links/);
  assert.match(sql,/CREATE TABLE IF NOT EXISTS qbo_intake_identity_correction_audit/);
  assert.match(sql,/CREATE VIEW IF NOT EXISTS v_identity_qbo_intake_persisted/);
  assert.match(sql,/AFTER INSERT ON qbo_intake_submissions/);
  assert.match(sql,/AFTER UPDATE OF account,sdr_member_id,atl_member_id,tl_member_id/);
  assert.doesNotMatch(sql,/AFTER UPDATE OF approval_status/);
  assert.match(sql,/REFERENCES qbo_intake_submissions\(submission_id\)/);
  assert.match(sql,/REFERENCES user_registry\(user_id\)/);
  assert.match(sql,/REFERENCES client_registry\(client_id\)/);
  // The migration must never replace primary IDs or touch existing source rows.
  assert.doesNotMatch(sql,/\bALTER TABLE\s+(qbo_intake_submissions|org_people|account_team_mapping)/i);
  assert.doesNotMatch(sql,/\b(?:DELETE|UPDATE)\s+(?:FROM\s+)?(?:qbo_intake_submissions|org_people|account_team_mapping)\b/i);
  assert.doesNotMatch(sql,/\bDROP\s+(?:TABLE|TRIGGER|VIEW)\b/i);
});

test("ID-206: audit statements are ordered before source-correction upsert",()=>{
  const sql=readFileSync(new URL("../migrations/chuck-numeric-identity-stage2-003.sql",import.meta.url),"utf8");
  const from=sql.indexOf("CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_identity_on_source_correction");
  const start=sql.indexOf("\nBEGIN",from);
  const audit=sql.indexOf("INSERT INTO qbo_intake_identity_correction_audit",start);
  const replace=sql.indexOf("INSERT INTO qbo_intake_identity_links",start);
  const end=sql.indexOf("\nEND;",start);
  assert.ok(from>=0 && start>=0 && audit>start && replace>audit && end>replace);
});
