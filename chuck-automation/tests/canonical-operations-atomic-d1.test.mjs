import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {prepareCanonicalPersonStatements,prepareCanonicalClientStatements}
 from "../src/data/db/organization/canonicalWriteStatements.js";

import {legacyBridgeSql,cutoverSql,DEPENDENT_VIEWS,BRIDGE} from "../schema-plans/client-team-integration-20261207.mjs";

function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("PRAGMA foreign_keys=ON;");
 sql.exec(
  "CREATE TABLE user_registry(user_id INTEGER PRIMARY KEY AUTOINCREMENT,slack_member_id TEXT UNIQUE NOT NULL,registration_source TEXT NOT NULL,created_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);"+
  "CREATE TABLE client_registry(client_id INTEGER PRIMARY KEY AUTOINCREMENT,account_key TEXT UNIQUE NOT NULL,registration_source TEXT NOT NULL,created_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);"+
  "CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT,team TEXT NOT NULL,role TEXT NOT NULL,manager_member_id TEXT,active INTEGER NOT NULL DEFAULT 1,created_at TEXT,updated_at TEXT,updated_by_member_id TEXT);"+
  "CREATE TABLE account_team_mapping(account TEXT PRIMARY KEY,coe_member_id TEXT,sdr_member_id TEXT,apm_member_id TEXT,pm_member_id TEXT,updated_at TEXT,updated_by_member_id TEXT,active INTEGER NOT NULL DEFAULT 1,atl_member_id TEXT,atl_name TEXT,sagi_workspace_label TEXT,sagi_api_key_ref TEXT);"+
  "CREATE TABLE sdr_reporting_mapping(sdr_member_id TEXT PRIMARY KEY,sdr_name TEXT,sdr_email TEXT,atl_member_id TEXT,atl_name TEXT,atl_email TEXT,tl_member_id TEXT,tl_name TEXT,tl_email TEXT,active INTEGER NOT NULL DEFAULT 1,updated_at TEXT);"+
  "CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,display_name TEXT,verified_by TEXT,verified_at_utc TEXT);"+
  "INSERT INTO user_registry(user_id,slack_member_id,registration_source) VALUES(1001,'USDR','org_people'),(1002,'UATL','org_people'),(1003,'UTL','org_people'),(1004,'UCOE','org_people'),(1005,'UCOE2','org_people');"+
  "INSERT INTO client_registry(client_id,account_key,registration_source) VALUES(2001,'Acme','account_team_mapping');"+
  "INSERT INTO org_people(member_id,name,email,team,role,manager_member_id,active) VALUES"+
  "('USDR','SDR Alice','sdr@example.org','SDR','SDR','UATL',1),"+
  "('UATL','ATL Bob','atl@example.org','SDR','ATL','UTL',1),"+
  "('UTL','TL Claire','tl@example.org','SDR','TL',NULL,1),"+
  "('UCOE','COE One',NULL,'COE','COE',NULL,1),"+
  "('UCOE2','COE Two',NULL,'COE','COE',NULL,1);"+
  "INSERT INTO account_team_mapping(account,coe_member_id,apm_member_id,active) VALUES('Acme','UCOE','0',1);"+
  "INSERT INTO sdr_reporting_mapping(sdr_member_id,atl_member_id,tl_member_id,active) VALUES('USDR','UATL','UTL',1);"
 );
 for(const name of [
  "chuck-canonical-operations-stage1-005.sql",
  "chuck-canonical-operations-stage2-006a-history.sql",
  "chuck-canonical-operations-stage2-006b-compatibility.sql"
 ])sql.exec(readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8"));
 sql.exec(legacyBridgeSql());
 const wrap=(stmt,args=[])=>({
  bind(...values){return wrap(stmt,values)},
  async run(){const x=stmt.run(...args);return{success:true,meta:{changes:x.changes}};},
  async first(){return stmt.get(...args)||null;},
  async all(){return{success:true,results:stmt.all(...args)};}
 });
 const db={
  prepare(q){return wrap(sql.prepare(q))},
  async batch(stmts){
   sql.exec("BEGIN");
   try{const result=[];for(const st of stmts)result.push(await st.run());sql.exec("COMMIT");return result;}
   catch(e){sql.exec("ROLLBACK");throw e;}
  }
 };
 return {sql,db};
}
const at="2026-11-19T18:00:00.000Z",actor="UADMIN";

test("CAN numeric-first promotion keeps immutable unknown historical start",async()=>{
 const {sql,db}=fixture();
 const cmds=prepareCanonicalPersonStatements(db,{
  after:{member_id:"USDR",name:"SDR Alice",email:"sdr@example.org",
   team:"SDR",role:"ATL",manager_member_id:"UTL",active:1},actor,at
 });
 cmds.push(db.prepare("UPDATE org_people SET role='ATL',manager_member_id='UTL',updated_at=?,updated_by_member_id=? WHERE member_id='USDR'").bind(at,actor));
 await db.batch(cmds);
 const roles=sql.prepare("SELECT role_code,effective_from_utc,effective_to_utc FROM user_role_assignments WHERE user_id=1001 ORDER BY role_assignment_id").all();
 assert.equal(roles.length,2);
 assert.equal(roles[0].role_code,"SDR");
 assert.equal(roles[0].effective_from_utc,null);
 assert(roles[0].effective_to_utc);
 assert.equal(roles[1].role_code,"ATL");
 assert.equal(roles[1].effective_to_utc,null);
 const live=sql.prepare("SELECT relation_scope,manager_user_id FROM user_reporting_lines WHERE user_id=1001 AND effective_to_utc IS NULL ORDER BY relation_scope").all();
 assert(live.some(x=>x.relation_scope==="ORG_MANAGER"&&x.manager_user_id===1003));
 assert(live.some(x=>x.relation_scope==="ATL_TL"&&x.manager_user_id===1003));
 assert(!live.some(x=>x.relation_scope==="SDR_ATL"));
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
});

test("CAN numeric-first owner transfer never converts placeholder into a user",async()=>{
 const {sql,db}=fixture();
 const cmds=prepareCanonicalClientStatements(db,{
  account:"Acme",after:{active:1,coe_member_id:"UCOE2",apm_member_id:"0"},actor,at
 });
 cmds.push(db.prepare("UPDATE account_team_mapping SET coe_member_id=?,updated_at=? WHERE account='Acme'").bind("UCOE2",at));
 await db.batch(cmds);
 const owners=sql.prepare("SELECT responsibility,user_id FROM client_team_assignments WHERE client_id=2001 AND effective_to_utc IS NULL").all();
 assert.deepEqual(owners.map(row=>({...row})),[{responsibility:"COE",user_id:1005}]);
 assert.equal(sql.prepare("SELECT apm_member_id FROM account_team_mapping WHERE account='Acme'").get().apm_member_id,"0");
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM client_team_assignments WHERE responsibility='APM'").get().n,0);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
});

test("CAN deactivation closes client ownership assignments",async()=>{
 const {sql,db}=fixture();
 const cmds=prepareCanonicalClientStatements(db,{
  account:"Acme",after:{active:0,coe_member_id:"UCOE",apm_member_id:"0"},actor,at
 });
 cmds.push(db.prepare("UPDATE account_team_mapping SET active=0 WHERE account='Acme'"));
 await db.batch(cmds);
 assert.equal(sql.prepare("SELECT operational_active FROM client_registry WHERE client_id=2001").get().operational_active,0);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM client_team_assignments WHERE client_id=2001 AND effective_to_utc IS NULL").get().n,0);
});

test("CAN failure rolls back numeric identities even when source write fails",async()=>{
 const {sql,db}=fixture();
 const cmds=prepareCanonicalPersonStatements(db,{
  after:{member_id:"USDR",name:"Promotion",email:"sdr@example.org",
   team:"SDR",role:"ATL",manager_member_id:"UTL",active:1},actor,at
 });
 cmds.push(db.prepare("INSERT INTO org_people(member_id,name,team,role) VALUES('UTL','Duplicate','SDR','TL')"));
 await assert.rejects(db.batch(cmds));
 assert.equal(sql.prepare("SELECT primary_role_code FROM user_registry WHERE user_id=1001").get().primary_role_code,"SDR");
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM user_role_assignments WHERE user_id=1001 AND effective_to_utc IS NULL").get().n,1);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM canonical_sync_events").get().n,0);
});

test("CAN account ATL and SDR changes preserve ownership history and rollback",async()=>{
 const {sql,db}=fixture();
 try{
 const change=async(atl,sdr,stamp,fail=false)=>{
  const cmds=prepareCanonicalClientStatements(db,{account:"Acme",after:{active:1,atl_member_id:atl,sdr_member_id:sdr},actor,at:stamp});
  cmds.push(db.prepare("UPDATE account_team_mapping SET atl_member_id=?,sdr_member_id=?,updated_at=? WHERE account='Acme'").bind(atl,sdr,stamp));
  if(fail)cmds.push(db.prepare("INSERT INTO org_people(member_id,name,team,role) VALUES('UTL','Duplicate','SDR','TL')"));
  return db.batch(cmds);
 };
 const current=()=>sql.prepare("SELECT responsibility,user_id FROM client_team_assignments WHERE client_id=2001 AND responsibility IN ('ATL','SDR') AND effective_to_utc IS NULL ORDER BY responsibility").all().map(row=>({...row}));
 await change("UATL",null,at);
 assert.deepEqual(current(),[{responsibility:"ATL",user_id:1002}]);
 const second="2026-11-19T18:01:00.000Z";
 await change("UATL","USDR",second);
 assert.deepEqual(current(),[{responsibility:"ATL",user_id:1002},{responsibility:"SDR",user_id:1001}]);
 assert.deepEqual({...sql.prepare("SELECT atl_member_id,sdr_member_id FROM account_team_mapping WHERE account='Acme'").get()},{atl_member_id:"UATL",sdr_member_id:"USDR"});
 await assert.rejects(change(null,null,"2026-11-19T18:02:00.000Z",true));
 assert.equal(current().length,2);
 assert.equal(sql.prepare("SELECT atl_member_id FROM account_team_mapping WHERE account='Acme'").get().atl_member_id,"UATL");
 await change(null,null,"2026-11-19T18:03:00.000Z");
 assert.deepEqual(current(),[]);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM client_team_assignments WHERE client_id=2001 AND responsibility IN ('ATL','SDR') AND effective_to_utc IS NOT NULL").get().n,2);
 assert.equal(sql.prepare("SELECT user_id FROM client_team_assignments WHERE client_id=2001 AND responsibility='COE' AND effective_to_utc IS NULL").get().user_id,1004);
 assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{sql.close()}
});

test("Wide client team view retains five role-specific prior assignments without deleting source history",async()=>{
 const {sql,db}=fixture();
 try{
  sql.exec(readFileSync(new URL("../migrations/chuck-client-team-wide-20261207.sql",import.meta.url),"utf8"));
  const read=()=>sql.prepare("SELECT * FROM v_client_current_team WHERE client_id=2001").get();
  assert.equal(read().coe_id,1004);
  assert.equal(read().atl_id,null);
  assert.equal(JSON.parse(read().current_assignment).COE.effective_from_utc,null);
  assert.equal(read().previous_assignment_1,null);
  for(let i=0;i<7;i++){
   const stamp="2026-11-20T"+String(10+i).padStart(2,"0")+":00:00.000Z";
   const owner=i%2===0?"UCOE2":"UCOE";
   const after={active:1,coe_member_id:owner,atl_member_id:"UATL"};
   const q=prepareCanonicalClientStatements(db,{account:"Acme",after,actor,at:stamp});
   q.push(db.prepare("UPDATE account_team_mapping SET coe_member_id=?,atl_member_id=?,updated_at=? WHERE account='Acme'").bind(owner,"UATL",stamp));
   await db.batch(q);
  }
  const v=read();
  assert.equal(v.coe_id,1005);
  assert.equal(v.atl_id,1002);
  for(let slot=1;slot<=5;slot++){
   const h=JSON.parse(v["previous_assignment_"+slot]);
   assert.equal(h.COE.user_id,slot%2===1?1004:1005);
   assert.equal(h.ATL,undefined);
  }
  assert.equal(sql.prepare("SELECT count(*) n FROM client_team_assignments WHERE client_id=2001 AND responsibility='COE' AND effective_to_utc IS NOT NULL").get().n,7);
  sql.exec("INSERT INTO client_registry(client_id,account_key,registration_source) VALUES(2002,'Unassigned','verified_onboarding')");
  const empty=sql.prepare("SELECT * FROM v_client_current_team WHERE client_id=2002").get();
  assert.equal(empty.coe_id,null);
  assert.equal(empty.current_assignment,null);
  assert.equal(empty.previous_assignment_5,null);
  assert.equal(sql.prepare("SELECT count(*) n FROM v_client_current_team").get().n,2);
  assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{sql.close()}
});

test("Step 1 physical replacement round-trips assignments and rotates five previous owners atomically",async()=>{
 const {prepareSql,rotationSql,ROLES,HISTORY}=await import("../schema-plans/client-team-wide-20261207.mjs");
 const {sql}=fixture();
 try{
  sql.exec(prepareSql());
  const read=()=>({...sql.prepare("SELECT * FROM client_team_assignments_next WHERE client_id=2001").get()});
  const original=sql.prepare("SELECT * FROM client_team_assignments WHERE client_id=2001 ORDER BY client_assignment_id").all().map(r=>({...r}));
  const reconstructed=[];
  for(const col of ["current_assignment",...HISTORY])for(const [responsibility,metadata] of Object.entries(JSON.parse(read()[col]??'{}')))reconstructed.push({client_id:2001,responsibility,...metadata});
  assert.deepEqual(reconstructed.sort((a,b)=>a.client_assignment_id-b.client_assignment_id),original);
  const n=sql.prepare("SELECT COUNT(*) n FROM client_team_assignments_next").get().n;
  assert.equal(n,sql.prepare("SELECT COUNT(*) n FROM client_registry").get().n);
  assert.equal(read().coe_id,1004);
  assert.equal(read().atl_id,null);
  const change=(role,id,stamp)=>sql.prepare(rotationSql(role,"client_team_assignments_next")).run({"?1":id,"?2":stamp,"?3":2001,"?4":"Acme"});
  const stamp=i=>"2026-11-21T"+String(10+i).padStart(2,'0')+":00:00.000Z";
  for(let i=0;i<8;i++)change("ATL",i%2===0?1002:1003,stamp(i));
  const row=read();
  assert.equal(row.atl_id,1003);
  assert.equal(row.coe_id,1004);
  for(let i=0;i<5;i++){
   const h=JSON.parse(row[HISTORY[i]]);
   assert.equal(h.ATL.user_id,i%2===0?1002:1003);
   assert.equal(h.COE,undefined);
  }
  assert.equal(change("ATL",1003,stamp(8)).changes,0);
  assert.deepEqual(read(),row);
  change("ATL",null,stamp(9));
  assert.equal(read().atl_id,null);
  assert.equal(JSON.parse(read().previous_assignment_1).ATL.user_id,1003);
  const history=HISTORY.map(k=>read()[k]);
  change("ATL",1002,stamp(10));
  assert.deepEqual(HISTORY.map(k=>read()[k]),history);
  const before=read();
  assert.throws(()=>change("ATL",999999,stamp(11)));
  assert.deepEqual(read(),before);
  assert.throws(()=>change("ATL",1003,stamp(0)));
  assert.deepEqual(read(),before);
  sql.exec("BEGIN");
  try{change("ATL",1003,stamp(11));assert.throws(()=>change("COE",999999,stamp(11)));}finally{sql.exec("ROLLBACK");}
  assert.deepEqual(read(),before);
  assert.throws(()=>sql.prepare("UPDATE client_team_assignments_next SET atl_id=1003 WHERE client_id=2001").run());
  assert.deepEqual(read(),before);
  assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
  assert.equal(sql.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  assert.equal(ROLES.length,5);
 }finally{sql.close()}
});

test("Step 2 same-name cutover preserves all records and routes numeric-first and legacy changes through one wide writer",async()=>{
 const {sql,db}=fixture();
 try{
  const read=()=>sql.prepare("SELECT * FROM "+BRIDGE+" ORDER BY client_id,responsibility,effective_to_utc,client_assignment_id").all().map(x=>({...x}));
  // Use representative dependent views; exact production DDL is separately
  // captured and checked by the cutover planner before any live execution.
  for(const name of DEPENDENT_VIEWS)sql.exec('CREATE VIEW IF NOT EXISTS "'+name+'" AS SELECT client_id,user_id,responsibility FROM client_team_assignments WHERE effective_to_utc IS NULL');
  const before=read();
  const inventory=()=>sql.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL").all();
  const migration=cutoverSql(inventory());
  sql.exec("BEGIN");
  try{sql.exec(migration);sql.exec("COMMIT");}catch(error){sql.exec("ROLLBACK");throw error;}
  assert.deepEqual(read(),before);
  assert.equal(sql.prepare("SELECT count(*) n FROM client_team_assignments").get().n,1);
  assert.equal(sql.prepare("SELECT count(*) n FROM sqlite_master WHERE name='client_team_assignments_next' OR name='client_team_cutover_guard' OR name='v_client_current_team'").get().n,0);
  const stamp="2026-11-21T18:00:00.000Z";
  const after={active:1,coe_member_id:"UCOE2",atl_member_id:"UATL",sdr_member_id:"USDR"};
  const stmts=prepareCanonicalClientStatements(db,{account:"Acme",after,actor,at:stamp});
  stmts.push(db.prepare("UPDATE account_team_mapping SET coe_member_id=?,atl_member_id=?,sdr_member_id=?,updated_at=? WHERE account='Acme'").bind("UCOE2","UATL","USDR",stamp));
  await db.batch(stmts);
  let row=sql.prepare("SELECT * FROM client_team_assignments WHERE client_id=2001").get();
  assert.equal(row.coe_id,1005);assert.equal(row.atl_id,1002);assert.equal(row.sdr_id,1001);
  assert.equal(JSON.parse(row.previous_assignment_1).COE.user_id,1004);
  assert.equal(JSON.parse(row.previous_assignment_1).ATL,undefined);
  assert.equal(JSON.parse(row.current_assignment).ATL.effective_from_utc,stamp);
  assert.equal(sql.prepare("SELECT count(*) n FROM "+BRIDGE+" WHERE responsibility='COE' AND effective_to_utc IS NOT NULL").get().n,1);
  // A legacy edit must preserve other roles and rotate only its former owner.
  sql.exec("UPDATE account_team_mapping SET atl_member_id=NULL WHERE account='Acme'");
  row=sql.prepare("SELECT * FROM client_team_assignments WHERE client_id=2001").get();
  assert.equal(row.atl_id,null);assert.equal(row.sdr_id,1001);
  assert.equal(JSON.parse(row.previous_assignment_1).ATL.user_id,1002);
  const afterLegacy=read();
  const fail=prepareCanonicalClientStatements(db,{account:"Acme",after:{active:1,coe_member_id:"UCOE"},actor,at:"2026-11-22T18:00:00.000Z"});
  fail.push(db.prepare("INSERT INTO org_people(member_id,name,team,role) VALUES('UTL','Duplicate','SDR','TL')"));
  await assert.rejects(db.batch(fail));assert.deepEqual(read(),afterLegacy);
  sql.exec("INSERT INTO account_team_mapping(account,active) VALUES('New unassigned',1)");
  assert.equal(sql.prepare("SELECT count(*) n FROM client_team_assignments").get().n,2);
  assert.equal(sql.prepare("SELECT count(*) n FROM "+BRIDGE+" WHERE effective_to_utc IS NULL").get().n,2);
  assert.throws(()=>sql.exec("DELETE FROM user_registry WHERE user_id=1004"));
  assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(),[]);
  assert.equal(sql.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
 }finally{sql.close()}
});
test("Step 2 cutover refuses to silently discard a sixth historical assignment",()=>{
 const {sql}=fixture();
 try{
  for(const name of DEPENDENT_VIEWS)sql.exec('CREATE VIEW IF NOT EXISTS "'+name+'" AS SELECT client_id FROM client_team_assignments');
  for(let i=1;i<=6;i++)sql.prepare("INSERT INTO client_team_assignments(client_id,user_id,responsibility,effective_to_utc,source_key) VALUES(2001,1004,'COE',?,'Acme')").run("2026-11-"+String(i).padStart(2,"0")+"T00:00:00.000Z");
  const migration=cutoverSql(sql.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL").all());
  sql.exec("BEGIN");
  try{assert.throws(()=>sql.exec(migration),/CHECK constraint failed/);}finally{sql.exec("ROLLBACK");}
  assert.equal(sql.prepare("SELECT count(*) n FROM client_team_assignments").get().n,7);
  assert.equal(sql.prepare("SELECT count(*) n FROM sqlite_master WHERE name='client_team_assignments_next'").get().n,0);
 }finally{sql.close()}
});
