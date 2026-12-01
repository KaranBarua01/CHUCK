import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  getCleanerPreparationSnapshot,resolveCleanerD1Scope
} from "../src/features/coe/cleaner/preparation.js";
import {
  buildQboPilotMessage,buildMeetingPilotMessage
} from "../src/scheduling/parallelReports.js";

function verifiedDirectory(rows) {
  const statements=[];
  const db={
    prepare(sql){
      statements.push(sql);
      return { bind(...args){
        assert.deepEqual(args,["U_COE","U_COE"]);
        return { async all(){return {results:rows};} };
      }};
    }
  };
  return {db,statements};
}

test("Stage 3 Cleaner: numeric directory provides only verified client names and hidden IDs",async()=>{
  const o=verifiedDirectory([
    {account:"Acme",requester_name:"COE Alice",requester_user_id:1001,client_id:2001},
    {account:"Beta",requester_name:"COE Alice",requester_user_id:1001,client_id:2002}
  ]);
  const env={CHUCK_DATA_DB:o.db,CHUCK_NUMERIC_ID_CLEANER_ENABLED:"true"};
  const prep=await getCleanerPreparationSnapshot({context:{env,userId:"U_COE"}});
  assert.deepEqual(prep.clients,["Acme","Beta"]);
  assert.equal(prep.requesterName,"COE Alice");
  assert.equal(prep.requesterUserId,1001);
  assert.deepEqual(prep.clientOptions,[{name:"Acme",clientId:2001},{name:"Beta",clientId:2002}]);
  assert.equal(prep.qfrCacheSource,"d1-verified-numeric-directory");
  assert.match(o.statements[0],/JOIN user_registry u/);
  assert.match(o.statements[0],/JOIN client_registry c/);
  assert.match(o.statements[0],/p.active=1/);
  assert.match(o.statements[0],/a.active=1/);
});

test("Stage 3 Cleaner: reassigned account cannot be authorized by QFR fallback",async()=>{
  const o=verifiedDirectory([]);
  const env={CHUCK_DATA_DB:o.db,CHUCK_NUMERIC_ID_CLEANER_ENABLED:"true"};
  assert.equal(await resolveCleanerD1Scope(env,"U_COE"),null);
  await assert.rejects(
    getCleanerPreparationSnapshot({context:{env,userId:"U_COE"}}),
    /active verified COE account assignment/
  );
});

test("Stage 3 Cleaner: canonical outage fails closed and does not reuse cached QFR",async()=>{
  const env={CHUCK_NUMERIC_ID_CLEANER_ENABLED:"true",CHUCK_DATA_DB:{prepare(){throw Error("D1 unavailable");}}};
  await assert.rejects(
    getCleanerPreparationSnapshot({context:{env,userId:"U_COE"}}),
    /D1 unavailable/
  );
});

function reportsFixture() {
  const queries=[];
  const row={id:"A1",record_type:"Meeting",qbo:"Meeting",account:"Acme",company_name:"Factory",
    source:"CHUCK_SLACK",booked_date:"2026-11-19",actual_date:"2026-11-19",is_approved:1,
    sdr_name:"SDR Alice",sdr_member_id:"U_COE",coe_name:"COE Alice",coe_member_id:"U_COE",
    meeting_datetime_ct:"2026-11-19T10:00:00",meeting_datetime_ist:"2026-11-19T21:30:00",
    verdict:"Pending",event:"",canonical_status:"",is_show:0,is_no_show:0,is_cancelled:0,is_rescheduled:0};
  const db={prepare(sql){return{bind(...args){return {async all(){queries.push({sql,args});
    return {results:sql.includes("FROM chuck_report_sod_meetings")?[]:[row]};}};}};},
    async batch(statements){return statements.map(()=>({meta:{changes:1}}));}};
  return {db,queries};
}

test("Stage 3 today report: canonical path uses directory internally but prints names",async()=>{
  const {db,queries}=reportsFixture();
  const text=await buildQboPilotMessage(db,"2026-11-19",{numeric:true});
  assert.match(queries[0].sql,/JOIN v_identity_daily_qbo_current d/);
  assert.match(queries[0].sql,/LEFT JOIN user_registry su/);
  assert.match(text,/SDR Alice/);
  assert.match(text,/COE Alice/);
  assert.doesNotMatch(text,/\b1001\b|\b2001\b/);
});

test("Stage 3 today SOD uses canonical directory and maintains original CT date",async()=>{
  const {db,queries}=reportsFixture();
  const text=await buildMeetingPilotMessage(db,"2026-11-19","meetings",{numeric:true});
  assert.match(queries[0].sql,/JOIN v_identity_daily_qbo_current d/);
  assert.match(queries[0].sql,/WHERE q.qbo='Meeting' AND q.actual_date=\?/);
  assert.match(text,/Meetings Aligned Today/);
  assert.match(text,/SDR Alice/);
});

test("Stage 3 schema: no changes to SAGI, historical source data, or QBO IDs",()=>{
  const sql=readFileSync(new URL("../migrations/chuck-numeric-identity-stage3-004.sql",import.meta.url),"utf8");
  assert.match(sql,/v_identity_qbo_historical_evidence/);
  assert.match(sql,/v_identity_coe_master_client_evidence/);
  assert.match(sql,/v_identity_daily_qbo_current/);
  assert.match(sql,/numeric-id-v1-backfill-observed-20261119/);
  assert.doesNotMatch(sql,/\b(?:UPDATE|DELETE FROM|ALTER TABLE|DROP TABLE)\s+(?:qbo_records|COE_MASTER|org_people|account_team_mapping)\b/i);
  assert.doesNotMatch(sql,/\b(?:FROM|JOIN|UPDATE|CREATE\s+VIEW)[^\n;]*sagi/i);
});


test("Cleaner approval sends the selected Client ID and user ID to Data Engine",async()=>{
 const {queueCleanerDatabaseImportRemote}=await import("../src/infrastructure/dataEngineClient.js");
 let request;
 const context={userId:"U_COE",env:{DATA_ENGINE:{async fetch(req){
  request=await req.json();return Response.json({ok:true,queued:true});
 }}}};
 await queueCleanerDatabaseImportRemote({context,session:{userId:"U_COE",
   reviewCsvFile:{id:"F_TEST",name:"Acme.csv"},reviewNonce:"nonce",
   runSettings:{client:"Acme",clientId:2001,requesterUserId:1001},
   reviewSummary:{callRows:5,client:"Different label"}}});
 assert.deepEqual(request.selectedClient,{clientAccount:"Acme",clientId:2001,requesterUserId:1001});
 assert.equal(request.ownerUserId,"U_COE");
 assert.equal(request.reviewNonce,"nonce");
});
