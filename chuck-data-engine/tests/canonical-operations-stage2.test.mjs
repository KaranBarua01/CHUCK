import test from "node:test";
import assert from "node:assert/strict";
import {verifyCleanerOperationIdentity}
  from "../src/data/db/cleaner/numericDirectory.js";

test("CAN-208: Data Engine independently rechecks canonical COE assignment",async()=>{
 const calls=[];
 const env={
  CHUCK_NUMERIC_ID_CLEANER_ENABLED:"true",
  CHUCK_CANONICAL_OPS_READS_ENABLED:"true",
  CHUCK_DATA_DB:{prepare(sql){return{bind(...params){calls.push({sql,params});return{
   async first(){return{requester_user_id:1004,client_id:2001};}
  };}};}}
 };
 const result=await verifyCleanerOperationIdentity(env,{
  requesterSlackMemberId:"U4",clientAccount:"Acme",requesterUserId:1004,clientId:2001
 });
 assert.equal(result.requesterUserId,1004);
 assert.equal(result.clientId,2001);
 assert.deepEqual(calls[0].params,["U4","Acme"]);
 assert.match(calls[0].sql,/FROM v_canonical_coe_scope_current/);
 assert.doesNotMatch(calls[0].sql,/\bFROM account_team_mapping\b/);
});

test("CAN-208: canonical owner ID mismatch denies queued operation",async()=>{
 const env={
  CHUCK_NUMERIC_ID_CLEANER_ENABLED:"true",
  CHUCK_CANONICAL_OPS_READS_ENABLED:"true",
  CHUCK_DATA_DB:{prepare(){return{bind(){return{async first(){
   return{requester_user_id:1004,client_id:2001};
  }};}};}}
 };
 await assert.rejects(verifyCleanerOperationIdentity(env,{
  requesterSlackMemberId:"U4",clientAccount:"Acme",requesterUserId:1004,clientId:2999
 }),/client numeric identity changed/);
});

test("CAN-208: missing canonical scope denies even with correct-looking ID",async()=>{
 const env={
  CHUCK_NUMERIC_ID_CLEANER_ENABLED:"true",
  CHUCK_CANONICAL_OPS_READS_ENABLED:"true",
  CHUCK_DATA_DB:{prepare(){return{bind(){return{async first(){return null;}};}};}}
 };
 await assert.rejects(verifyCleanerOperationIdentity(env,{
  requesterSlackMemberId:"U4",clientAccount:"Acme",requesterUserId:1004,clientId:2001
 }),/unverified or revoked/);
});

test("CAN-304: queued COE jobs use narrow canonical scope while global cutover remains off",async()=>{
 const calls=[];
 const env={
  CHUCK_NUMERIC_ID_CLEANER_ENABLED:"true",
  CHUCK_CANONICAL_OPS_READS_ENABLED:"false",
  CHUCK_CANONICAL_COE_SCOPE_ENABLED:"true",
  CHUCK_DATA_DB:{prepare(sql){calls.push(sql);return{
   bind(...args){calls.push(args);return{async first(){
    return{requester_user_id:1004,client_id:2001};}};}
  };}}
 };
 const r=await verifyCleanerOperationIdentity(env,{
  requesterSlackMemberId:"U_COE",clientAccount:"Acme",requesterUserId:1004,clientId:2001
 });
 assert.equal(r.clientId,2001);
 assert.match(calls[0],/FROM v_canonical_coe_scope_current/);
 assert.deepEqual(calls[1],["U_COE","Acme"]);
});
