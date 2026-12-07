import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
  getOrgPerson,listOrgPeople,getAccountMapping,getSdrMapping,
  resolveAccountTeamFromD1
} from "../src/data/db/organization/store.js";
import {resolveCleanerD1Scope} from "../src/features/coe/cleaner/preparation.js";
import {buildQboPilotMessage,buildMeetingPilotMessage}
 from "../src/scheduling/parallelReports.js";
import {buildQboProductionUpsertSql}
 from "../src/features/qbo-intake/qboProductionWriter.js";
import {prepareCanonicalPersonStatements,prepareCanonicalClientStatements}
 from "../src/data/db/organization/canonicalWriteStatements.js";

const canonicalFlag="CHUCK_CANONICAL_OPS_READS_ENABLED";
function dbFixture(single={}) {
 const seen=[];
 const db={prepare(sql){seen.push(sql);return{
   bind(...args){return{async first(){return single;},
     async all(){return{results:[single]};},args};},
   async all(){return{results:[single]};},
   async first(){return single;}
 };}};
 return {db,seen};
}
test("CAN-201: canonical person read returns names and Slack contract, not just numeric ID",async()=>{
 const {db,seen}=dbFixture({
  user_id:1001,member_id:"U_PERSON",name:"Employee",email:"employee@example.org",
  team:"COE",role:"COE",manager_member_id:"U_MANAGER",active:1
 });
 const env={CHUCK_DATA_DB:db,[canonicalFlag]:"true"};
 const person=await getOrgPerson(env,"U_PERSON");
 assert.equal(person.member_id,"U_PERSON");
 assert.equal(person.name,"Employee");
 assert.equal(person.manager_member_id,"U_MANAGER");
 assert.match(seen[0],/FROM v_canonical_org_people_current/);
 assert.equal((await listOrgPeople(env))[0].role,"COE");
 assert.match(seen[1],/FROM v_canonical_org_people_current/);
});

test("CAN-204: account ownership reads numeric projection with original names",async()=>{
 const {db,seen}=dbFixture({account:"Acme",coe_member_id:"U_COE",
  sdr_member_id:"U_SDR",apm_member_id:null,pm_member_id:null,active:1});
 const env={CHUCK_DATA_DB:db,[canonicalFlag]:"true"};
 const account=await getAccountMapping(env,"Acme");
 assert.equal(account.coe_member_id,"U_COE");
 assert.equal(account.account,"Acme");
 assert.match(seen[0],/FROM v_canonical_account_team_current/);
});

test("CAN-206: SDR mapping reader uses verified hierarchy in cutover mode",async()=>{
 const {db,seen}=dbFixture({
  sdr_member_id:"U_SDR",sdr_name:"SDR One",atl_member_id:"U_ATL",
  tl_member_id:"U_TL",active:1
 });
 const env={CHUCK_DATA_DB:db,[canonicalFlag]:"true"};
 const result=await getSdrMapping(env,"U_SDR");
 assert.equal(result.atl_member_id,"U_ATL");
 assert.match(seen[0],/FROM v_canonical_sdr_reporting_current/);
});

test("CAN-201: disabling cutover preserves original mapped reads",async()=>{
 const {db,seen}=dbFixture({member_id:"U_PERSON",name:"Employee",team:"SDR",role:"SDR",active:1});
 const env={CHUCK_DATA_DB:db};
 await getOrgPerson(env,"U_PERSON");
 assert.match(seen[0],/FROM org_people/);
 assert.doesNotMatch(seen[0],/FROM v_canonical_org_people_current/);
});

test("CAN-208: cleaner exact COE membership uses verified canonical scope and single key",async()=>{
 const {db,seen}=dbFixture({
   account:"Acme",requester_name:"COE",requester_user_id:1004,client_id:2001
 });
 const rows=await resolveCleanerD1Scope({
  CHUCK_DATA_DB:db,CHUCK_NUMERIC_ID_CLEANER_ENABLED:"true",[canonicalFlag]:"true"
 },"U_COE");
 assert.deepEqual(rows.clients,["Acme"]);
 assert.equal(rows.requesterUserId,1004);
 assert.deepEqual(rows.clientOptions,[{name:"Acme",clientId:2001}]);
 assert.match(seen[0],/FROM v_canonical_coe_scope_current/);
});

function reportDb(){
 const queries=[];
 const row={id:"A1",qbo:"Meeting",source:"CHUCK_SLACK",account:"Acme",
  company_name:"Plant",email:"a@example.org",booked_date:"2026-11-19",
  actual_date:"2026-11-19",is_approved:1,sdr_name:"SDR A",
  sdr_member_id:"U_SDR",coe_name:"COE A",coe_member_id:"U_COE",
  meeting_datetime_ct:"2026-11-19T10:00",meeting_datetime_ist:"2026-11-19T21:30",
  verdict:"",event:"",canonical_status:"",is_show:0,is_no_show:0,
  is_cancelled:0,is_rescheduled:0};
 return {queries,db:{prepare(sql){return{bind(...args){return{async all(){
   queries.push({sql,args});return{results:sql.includes("FROM chuck_report_sod_meetings")?[]:[row]};}};}};},
   async batch(stmts){return stmts.map(()=>({meta:{changes:1}}));}}};
}
test("CAN-209: canonical management QBO report has same human-facing identity format",async()=>{
 const {db,queries}=reportDb();
 const text=await buildQboPilotMessage(db,"2026-11-19",{numeric:true,canonical:true});
 assert.match(queries[0].sql,/JOIN v_canonical_daily_qbo_current/);
 assert.match(queries[0].sql,/JOIN v_canonical_org_people_current/);
 assert.match(text,/SDR A/);
 assert.match(text,/COE A/);
 assert.doesNotMatch(text,/\b100[0-9]\b|\b200[0-9]\b/);
});

test("CAN-209: Chicago date report queries canonical numeric source",async()=>{
 const {db,queries}=reportDb();
 const text=await buildMeetingPilotMessage(db,"2026-11-19","meetings",{numeric:true,canonical:true});
 assert.match(queries[0].sql,/JOIN v_canonical_daily_qbo_current/);
 assert.match(queries[0].sql,/q.actual_date=\?/);
 assert.match(text,/Meetings Aligned Today/);
});

test("CAN-207: production QBO accepts only mapped current SDR",()=>{
 const sql=buildQboProductionUpsertSql({sourceMode:"production",canonical:true});
 assert.match(sql,/JOIN qbo_tracker_test/);
 assert.match(sql,/v_canonical_sdr_reporting_current AS m/);
 assert.match(sql,/m.active=1/);
 assert.match(sql,/WHERE i\.approval_status IN \('PENDING','APPROVED','REJECTED'\)/);
 assert.match(sql,/CASE WHEN i\.approval_status='APPROVED' THEN 1 ELSE 0 END/);
 assert.match(sql,/WHERE qbo_records\.refresh_run_id='CHUCK_SLACK'/);
});

test("CAN-201..213: no legacy source deletion and no SAGI mapping or authorization changes",()=>{
 const migrationFiles=[
  "../migrations/chuck-canonical-operations-stage2-006a-history.sql",
  "../migrations/chuck-canonical-operations-stage2-006b-compatibility.sql",
  "../migrations/chuck-canonical-operations-stage2-006c-readmodels.sql"
 ];
 const sql=migrationFiles.map(p=>readFileSync(new URL(p,import.meta.url),"utf8")).join("\n");
 assert.match(sql,/CREATE VIEW IF NOT EXISTS v_canonical_org_people_current/);
 assert.match(sql,/CREATE VIEW IF NOT EXISTS v_canonical_coe_scope_current/);
 assert.match(sql,/AFTER UPDATE ON org_people/);
 assert.match(sql,/AFTER UPDATE ON account_team_mapping/);
 assert.match(sql,/AFTER UPDATE ON sdr_reporting_mapping/);
 assert.doesNotMatch(sql,/\b(?:DROP TABLE|DELETE FROM|ALTER TABLE)\s+(?:org_people|account_team_mapping|sdr_reporting_mapping)\b/i);
 assert.doesNotMatch(sql,/\b(?:CREATE|ALTER|UPDATE|DROP)\s+(?:TABLE\s+)?sagi_/i);
});


function mutationDb() {
 const statements=[];
 return {statements,prepare(sql){
  return {bind(...args){const rec={sql,args};statements.push(rec);return rec;}};
 },async batch(){}};
}
test("CAN-202: canonical writer audits effective-dated role and manager before compatibility writes",()=>{
 const db=mutationDb();
 const all=prepareCanonicalPersonStatements(db,{
  after:{member_id:"U1",name:"SDR A",team:"SDR",role:"SDR",
   email:"a@example.org",manager_member_id:"U2",active:1},
  actor:"U_ADMIN",at:"2026-11-19T10:00:00Z"
 });
 assert.equal(all.length,9);
 assert.match(all[0].sql,/INSERT OR IGNORE INTO user_registry/);
 assert.match(all[1].sql,/UPDATE user_registry/);
 assert.match(all[2].sql,/UPDATE user_role_assignments SET effective_to_utc/);
 assert.match(all[3].sql,/INSERT INTO user_role_assignments/);
 assert(all.some(x=>x.sql.includes("'VERIFIED_EFFECTIVE_DATE'")));
 assert(all.some(x=>x.sql.includes("ORG_MANAGER")||x.args.includes("ORG_MANAGER")));
 assert(all.some(x=>x.sql.includes("SDR_ATL")||x.args.includes("SDR_ATL")));
 assert(!all.some(x=>/\b(?:INSERT INTO|UPDATE)\s+(?:org_people|account_team_mapping)\b/i.test(x.sql)));
});
test("CAN-203: deactivation closes previous live role and manager links",()=>{
 const db=mutationDb();
 const all=prepareCanonicalPersonStatements(db,{
  after:{member_id:"U1",name:"SDR A",team:"SDR",role:"SDR",
    manager_member_id:null,active:0},actor:"U_ADMIN",at:"2026-11-19T10:00:00Z"
 });
 assert(all.some(x=>x.sql.includes("UPDATE user_role_assignments")));
 assert.equal(all.filter(x=>x.sql.includes("UPDATE user_reporting_lines")).length,3);
 assert.equal(all.filter(x=>x.sql.includes("INSERT INTO user_reporting_lines")).length,0);
 assert.equal(all[1].args[4],0);
});
test("CAN-205: canonical client owner update uses only verified numeric references",()=>{
 const db=mutationDb();
 const all=prepareCanonicalClientStatements(db,{
  account:"Acme",after:{active:1,coe_member_id:"U4",apm_member_id:null},
  actor:"U_ADMIN",at:"2026-11-19T10:00:00Z"
 });
 assert.equal(all.filter(x=>x.sql.includes("INSERT INTO v_client_team_assignment_rows")).length,2);
 assert(all.some(x=>x.args.includes("U4")&&x.args.includes("COE")));
 assert(all.some(x=>x.args.includes(null)&&x.args.includes("APM")));
 assert(all.every(x=>!x.sql.includes("sagi_workspace")));
});
test("CAN-205: invalid role/status does not generate a permission-bearing write",()=>{
 const db=mutationDb();
 assert.throws(()=>prepareCanonicalPersonStatements(db,{
  after:{member_id:"U1",name:"A",team:"SDR",role:"SUPER_ADMIN",active:1},
  actor:"U_ADMIN",at:"2026-11-19T10:00:00Z"
 }),/Invalid canonical employee profile/);
 assert.throws(()=>prepareCanonicalClientStatements(db,{
  account:"Acme",after:{active:7},actor:"U_ADMIN",at:"2026-11-19T10:00:00Z"
 }),/Invalid canonical client/);
 assert.equal(db.statements.length,0);
});
