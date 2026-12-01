import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
 verifyCleanerOperationIdentity,resolveKnownUserId,recordCoeDataJobIdentity,
 recordCoeWorkbookIdentity
} from "../src/data/db/cleaner/numericDirectory.js";

function fixture({verified=true,clientFound=true}={}) {
 const reads=[],writes=[];
 const env={CHUCK_NUMERIC_ID_CLEANER_ENABLED:"true",
 CHUCK_DATA_DB:{prepare(sql){return{bind(...args){reads.push({sql,args});return{
  async first(){
   if(sql.includes("FROM account_team_mapping"))return verified?{requester_user_id:1004,client_id:2001}:null;
   if(sql.includes("FROM user_registry"))return{user_id:1004};
   if(sql.includes("FROM v_identity_account_key_evidence"))return clientFound?{client_id:2001}:null;
   throw Error("Unexpected directory read: "+sql);
  }
 };}};}},
 COE_CLEANER_DB:{prepare(sql){return{bind(...args){writes.push({sql,args});return{async run(){return{meta:{changes:1}};}};}};}}};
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
 assert.equal(x.writes.length,1);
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


function selectedFixture(options={}) {
 const x=fixture(options);
 let saved=options.saved||null;
 x.env.COE_CLEANER_DB={prepare(sql){return {bind(...args){return {
   async run(){
    x.writes.push({sql,args});
    if(!saved)saved={requester_slack_member_id:args[1],requester_user_id:args[2],
      client_id:args[4],client_resolution:"MATCHED_ACCOUNT_KEY"};
    return {meta:{changes:1}};
   },
   async first(){return saved;}
 };}};}};
 return x;
}
const selectedClient={clientAccount:"Acme",clientId:2001,requesterUserId:1004};
const selectedInput={workbookId:"w-selected",requesterSlackMemberId:"U4",
 headers:["First Name","Client"],rows:[["A","Acme"],["B","acme"]],selectedClient};

test("Selected client is stored directly with immutable numeric IDs",async()=>{
 const x=selectedFixture();
 const result=await recordCoeWorkbookIdentity(x.env,selectedInput);
 assert.deepEqual(result,{status:"MATCHED_ACCOUNT_KEY",requesterUserId:1004,clientId:2001});
 assert.deepEqual(x.writes[0].args,["w-selected","U4",1004,"Acme",2001]);
 assert.match(x.writes[0].sql,/numeric-id-v2-selected-client/);
 assert.equal(x.reads.some(r=>r.sql.includes("v_identity_account_key_evidence")),false);
 await recordCoeWorkbookIdentity(x.env,selectedInput);
 assert.equal(x.writes.length,2); // idempotent INSERT ON CONFLICT
});

test("Selected client is retained even when all contacts are filtered out",async()=>{
 const x=selectedFixture();
 const r=await recordCoeWorkbookIdentity(x.env,{...selectedInput,headers:[],rows:[]});
 assert.equal(r.clientId,2001);
});

test("Wrong, missing, mixed or duplicate Client columns are rejected before writes",async()=>{
 for(const [headers,rows] of [[["Client"],[["Other"]]],[["Name"],[["A"]]],[["Client"],[["Acme"],["Other"]]],[["Client"],[[""]]],[["Client","Client"],[["Acme","Other"]]]]){
   const x=selectedFixture();
   await assert.rejects(recordCoeWorkbookIdentity(x.env,{...selectedInput,headers,rows}),/does not match the selected client/);
   assert.equal(x.writes.length,0);
 }
});

test("Revoked assignment, mismatched IDs and missing selection fail closed",async()=>{
 const revoked=selectedFixture({verified:false});
 await assert.rejects(recordCoeWorkbookIdentity(revoked.env,selectedInput),/unverified or revoked/);
 for(const value of [{...selectedClient,clientId:2999},{...selectedClient,requesterUserId:9999},null]){
   const x=selectedFixture();
   await assert.rejects(recordCoeWorkbookIdentity(x.env,{...selectedInput,selectedClient:value}),/identity changed|requires a verified/);
   assert.equal(x.writes.length,0);
 }
});

test("Selected import cannot overwrite an existing immutable client or owner",async()=>{
 const x=selectedFixture({saved:{requester_slack_member_id:"U4",requester_user_id:1004,client_id:2999,client_resolution:"MATCHED_ACCOUNT_KEY"}});
 await assert.rejects(recordCoeWorkbookIdentity(x.env,selectedInput),/conflicting immutable client identity/);
});

test("Selected identity crosses the import API and queue boundary",()=>{
 const api=readFileSync(new URL("../src/data-engine-worker.js",import.meta.url),"utf8");
 const pipeline=readFileSync(new URL("../src/data/db/cleaner/d1Pipeline.js",import.meta.url),"utf8");
 const remote=readFileSync(new URL("../src/features/coe/cleaner/remoteTransform.js",import.meta.url),"utf8");
 assert.match(api,/selectedClient:body\.selectedClient/);
 assert.match(pipeline,/selectedClient:message\.selectedClient/);
 assert.match(pipeline,/\.\.\.\(selectedClient\?\{selectedClient\}:\{\}\)/);
 assert.match(remote,/clientId:verified\.clientId,requesterUserId:verified\.requesterUserId/);
});
