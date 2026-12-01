import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
 verifyCleanerOperationIdentity,resolveKnownUserId,recordCoeDataJobIdentity,
 recordCoeWorkbookIdentity
} from "../src/data/db/cleaner/numericDirectory.js";

function fixture({verified=true,clientFound=true,existing=false}={}) {
 const reads=[],writes=[];
 const env={CHUCK_NUMERIC_ID_CLEANER_ENABLED:"true",
 CHUCK_DATA_DB:{prepare(sql){return{bind(...args){reads.push({sql,args});return{
  async first(){
   if(sql.includes("FROM account_team_mapping"))return verified?{requester_user_id:1004,client_id:2001}:null;
   if(sql.includes("FROM user_registry"))return{user_id:1004};
   if(sql.includes("FROM v_identity_account_key_evidence"))return clientFound?{client_id:2001}:null;
   throw Error("Unexpected directory read: "+sql);
  },
  async all(){
    if(sql.includes("FROM client_team_assignments"))return{results:[{user_id:1004}]};
    throw Error("Unexpected directory scan: "+sql);
  }
 };}};}},
 COE_CLEANER_DB:{
  prepare(sql){return{bind(...args){
    if(sql.trimStart().startsWith("SELECT"))reads.push({sql,args});
    else writes.push({sql,args});
    return{
      async first(){
        if(sql.includes("FROM coe_workbook_identity_links"))
          return existing?{client_id:2001,client_resolution:"MATCHED_ACCOUNT_KEY",requester_user_id:1004}:null;
        throw Error("Unexpected Cleaner read: "+sql);
      },
      async run(){return{meta:{changes:1}};}
    };
  }};},
  async batch(statements){
    for(const statement of statements)await statement.run();
    return statements.map(()=>({meta:{changes:1}}));
  }
 }};
 return{env,reads,writes};
}

test("Stage 3: canonical COE/client scope verified; mismatched/revoked IDs rejected",async()=>{
 const a=fixture();
 const matched=await verifyCleanerOperationIdentity(a.env,{
   requesterSlackMemberId:"U4",clientAccount:"Acme",requesterUserId:1004,clientId:2001
 });
 assert.equal(matched.requesterUserId,1004);
 assert.equal(matched.clientId,2001);
 assert.deepEqual(a.reads[0].args,["U4","Acme"]);
 assert.match(a.reads[0].sql,/JOIN client_registry/);
 assert.match(a.reads[0].sql,/p.active=1/);
 await assert.rejects(verifyCleanerOperationIdentity(a.env,{
   requesterSlackMemberId:"U4",clientAccount:"Acme",requesterUserId:1999,clientId:2001
 }),/requester numeric identity changed/);
 await assert.rejects(verifyCleanerOperationIdentity(a.env,{
   requesterSlackMemberId:"U4",clientAccount:"Acme",requesterUserId:1004,clientId:2999
 }),/client numeric identity changed/);
 const bad=fixture({verified:false});
 await assert.rejects(verifyCleanerOperationIdentity(bad.env,{
   requesterSlackMemberId:"U4",clientAccount:"Acme"
 }),/unverified or revoked/);
});

test("Stage 3: disabled flag is complete no-op",async()=>{
 const x=fixture();x.env.CHUCK_NUMERIC_ID_CLEANER_ENABLED="false";
 assert.equal(await verifyCleanerOperationIdentity(x.env,{}),null);
 assert.deepEqual(await recordCoeDataJobIdentity(x.env,{jobId:"j1",requesterSlackMemberId:"U4"}),{status:"disabled"});
 assert.equal(x.reads.length,0);assert.equal(x.writes.length,0);
});

test("Stage 3: all COE data commands receive a stable requester ID snapshot",async()=>{
 const x=fixture();
 assert.equal(await resolveKnownUserId(x.env,"U4"),1004);
 const r=await recordCoeDataJobIdentity(x.env,{jobId:"j1",requesterSlackMemberId:"U4"});
 assert.equal(r.requesterUserId,1004);
 assert.match(x.writes[0].sql,/INSERT INTO coe_job_identity_links/);
 assert.deepEqual(x.writes[0].args,["j1","U4",1004,"MATCHED_USER_ID"]);
});

test("Stage 3: Cleaner workbook exact client ID, no per-contact writes",async()=>{
 const x=fixture();
 const r=await recordCoeWorkbookIdentity(x.env,{
  workbookId:"w1",requesterSlackMemberId:"U4",
  headers:["First Name","Client"],rows:[["A","Acme"],["B","Acme"]]
 });
 assert.equal(r.clientId,2001);
 assert.equal(r.status,"MATCHED_ACCOUNT_KEY");
 assert.deepEqual(x.writes[0].args,["w1","U4",1004,"Acme",2001,"MATCHED_USER_ID","MATCHED_ACCOUNT_KEY"]);
 assert.equal(x.writes.length,2);
 assert.match(x.writes[1].sql,/INSERT INTO coe_workbook_assignment_snapshots/);
 assert.deepEqual(x.writes[1].args,["w1",2001,1004,"VERIFIED_AT_CREATION"]);
});

test("Stage 3: multiple or unrecognized client labels remain unresolved",async()=>{
 const m=fixture(),u=fixture({clientFound:false});
 const multiple=await recordCoeWorkbookIdentity(m.env,{
  workbookId:"w2",requesterSlackMemberId:"U4",headers:["Client"],rows:[["Acme"],["Other"]]
 });
 assert.equal(multiple.status,"MULTIPLE_CLIENTS");
 assert.equal(multiple.clientId,null);
 const unknown=await recordCoeWorkbookIdentity(u.env,{
  workbookId:"w3",requesterSlackMemberId:"U4",headers:["Client"],rows:[["Legacy"]]
 });
 assert.equal(unknown.status,"UNRESOLVED_CLIENT");
 assert.equal(unknown.clientId,null);
});

test("Stage 3: no SAGI mapping or source-table mutation; queued Cleaner validates first",()=>{
 const sql=readFileSync(new URL("../migrations/chuck-numeric-identity-stage3-coe-001.sql",import.meta.url),"utf8");
 assert.match(sql,/coe_workbook_identity_links/);
 assert.match(sql,/coe_job_identity_links/);
 assert.doesNotMatch(sql,/\b(?:ALTER|DROP|UPDATE)\s+(?:TABLE\s+)?(?:bridge_contacts|coe_workbooks|coe_data_jobs)\b/i);
 assert.doesNotMatch(sql,/\b(?:FROM|JOIN|UPDATE)[^\n;]*sagi/i);
 const source=readFileSync(new URL("../src/features/coe/cleaner/remoteTransform.js",import.meta.url),"utf8");
 assert.ok(source.indexOf("await verifyCleanerOperationIdentity")<source.indexOf("const token = requireSlackToken"));
 assert.match(source,/clientId:payload\.runSettings\?\.clientId/);
});

test("new snapshot is not retroactively added to a previously recorded workbook",async()=>{
 const x=fixture({existing:true});
 const result=await recordCoeWorkbookIdentity(x.env,{
  workbookId:"w1",requesterSlackMemberId:"U4",
  headers:["Client"],rows:[["Acme"]]
 });
 assert.equal(result.clientId,2001);
 assert.equal(result.status,"MATCHED_ACCOUNT_KEY");
 assert.equal(x.writes.length,0);
});

test("unverified client's historical COE is never inferred from a current mapping",async()=>{
 const x=fixture({clientFound:false});
 await recordCoeWorkbookIdentity(x.env,{
  workbookId:"w-unknown",requesterSlackMemberId:"U4",
  headers:["Client"],rows:[["Unknown"]]
 });
 assert.deepEqual(x.writes[1].args,["w-unknown",null,null,"UNVERIFIED_AT_CREATION"]);
});
