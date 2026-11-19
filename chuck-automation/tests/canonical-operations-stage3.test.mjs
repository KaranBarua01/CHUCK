import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolveCleanerD1Scope} from "../src/features/coe/cleaner/preparation.js";
import {
 getCanonicalStage3Readiness,getCanonicalStage3OwnerStatuses,
 listCanonicalHistoricalAccountReview
} from "../src/data/db/organization/canonicalStage3Readiness.js";

function mock(values=[]) {
 const seen=[],out=[...values];
 const db={prepare(sql){
  assert.match(sql.trim(),/^SELECT\b/i,"readiness must be strictly read-only");
  seen.push(sql);
  return {
   async first(){return out.shift()??null;},
   async all(){return{results:out.shift()??[]};},
   bind(...args){seen.push(args);return{
    async first(){return out.shift()??null;},
    async all(){return{results:out.shift()??[]};}
   };}
  };
 }};
 return {env:{CHUCK_DATA_DB:db},seen};
}
test("CAN-301: canonical cutover gate cannot authorize table deletion",async()=>{
 const x=mock([{n:0},{n:0},{n:0},{n:16},{n:14},{n:12},
              {n:2043},{n:2043},{n:39},{n:358}]);
 const result=await getCanonicalStage3Readiness(x.env);
 assert.equal(result.employeeMismatch,0);
 assert.equal(result.unverifiedOwners,16);
 assert.equal(result.nonidentityPlaceholders,14);
 assert.equal(result.legacySqlDependencies,12);
 assert.equal(result.readyForDeletion,false);
 assert.match(result.reason,/SAGI/);
 assert.equal(x.seen.length,10);
});
test("CAN-301: missing audit counts fail to grant retirement",async()=>{
 const x=mock(Array(10).fill(null));
 const r=await getCanonicalStage3Readiness(x.env);
 assert.equal(r.readyForDeletion,false);
 assert.equal(r.unresolvedQbo,0);
});
test("CAN-301: group owner evidence without exporting identities",async()=>{
 const x=mock([[{evidence_status:"NONIDENTITY_SOURCE_PLACEHOLDER",slots:14,clients:14},
  {evidence_status:"UNVERIFIED_IDENTITY",slots:16,clients:16}]]);
 const rows=await getCanonicalStage3OwnerStatuses(x.env);
 assert.deepEqual(rows,[{status:"NONIDENTITY_SOURCE_PLACEHOLDER",slots:14,clients:14},
   {status:"UNVERIFIED_IDENTITY",slots:16,clients:16}]);
 assert.match(x.seen[0],/v_canonical_client_owner_ref_evidence/);
});
test("CAN-302: review queue uses bounded parameters and no fuzzy identity inference",async()=>{
 const x=mock([[{normalized_label:"legacyco",qbo_records:2,evidence_level:"QBO_LABEL_ONLY"}]]);
 const rows=await listCanonicalHistoricalAccountReview(x.env,{limit:10000});
 assert.equal(rows[0].normalized_label,"legacyco");
 assert.deepEqual(x.seen[1],[100]);
 assert.match(x.seen[0],/v_canonical_historical_account_review/);
});
test("CAN-303: migration adds only source evidence, not IDs or SAGI mapping",()=>{
 const sql=readFileSync(new URL("../migrations/chuck-canonical-operations-stage3-007-evidence.sql",import.meta.url),"utf8");
 assert.match(sql,/CREATE TABLE IF NOT EXISTS canonical_client_owner_source_refs/);
 assert.match(sql,/REFERENCES client_registry\(client_id\)/);
 assert.match(sql,/v_canonical_client_owner_ref_evidence/);
 assert.match(sql,/UNVERIFIED_IDENTITY/);
 assert.match(sql,/NONIDENTITY_SOURCE_PLACEHOLDER/);
 assert.match(sql,/INACTIVE_SOURCE/);
 assert.match(sql,/INSERT OR IGNORE INTO client_registry/);
 assert.match(sql,/v_canonical_historical_account_review/);
 assert.match(sql,/trg_can3_owner_refs_update/);
 assert.match(sql,/v_canonical_stage3_dependency_inventory/);
 assert.doesNotMatch(sql,/\b(?:DROP TABLE|ALTER TABLE)\s+(?:org_people|account_team_mapping|sdr_reporting_mapping)\b/i);
 assert.doesNotMatch(sql,/\b(?:INSERT INTO|UPDATE|DELETE FROM)\s+(?:sagi_workspace_mapping|sagi_call|sagi_records)\b/i);
 assert.doesNotMatch(sql,/CHUCK_CHAMPIONSHIP|SUPER_ADMIN/i);
});

test("CAN-304: only verified COE Cleaner opts into canonical directory",async()=>{
 const queries=[];
 const db={prepare(sql){queries.push(sql);return{bind(...args){
  queries.push(args);return{async all(){return{results:[
   {account:"Acme",requester_name:"COE A",requester_user_id:1004,client_id:2001}
  ]};}};}};}};
 const env={CHUCK_DATA_DB:db,CHUCK_NUMERIC_ID_CLEANER_ENABLED:"true",
  CHUCK_CANONICAL_COE_SCOPE_ENABLED:"true",CHUCK_CANONICAL_OPS_READS_ENABLED:"false"};
 const result=await resolveCleanerD1Scope(env,"U_COE");
 assert.deepEqual(result.clients,["Acme"]);
 assert.deepEqual(result.clientOptions,[{name:"Acme",clientId:2001}]);
 assert.equal(result.requesterName,"COE A");
 assert.match(queries[0],/FROM v_canonical_coe_scope_current/);
 assert.deepEqual(queries[1],["U_COE"]);
});
