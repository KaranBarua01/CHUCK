import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import {workbookIdBase,fingerprintWorkbook,reserveCanonicalWorkbookId,findPossibleDuplicateWorkbook} from "../src/data/db/cleaner/workbookIds.js";
const schema=readFileSync(new URL("../migrations/coe-canonical-workbook-id-20261201.sql",import.meta.url),"utf8");
const adapter=readFileSync(new URL("../migrations/coe-workbook-id-write-adapter-20261201.sql",import.meta.url),"utf8");
function fixture(){
 const sqlite=new DatabaseSync(":memory:");
 sqlite.exec("CREATE TABLE coe_workbooks(workbook_id TEXT PRIMARY KEY,workbook_name TEXT,workbook_owner TEXT,total_rows INTEGER,status TEXT NOT NULL DEFAULT 'COMPLETED'); CREATE TABLE coe_workbook_identity_links(workbook_id TEXT PRIMARY KEY,client_id INTEGER,client_resolution TEXT);"+schema+adapter);
 const db={prepare(sql){const s=sqlite.prepare(sql);return {bind(...params){return {
  async run(){if(sql.includes("?1"))return s.run(Object.fromEntries(params.map((p,i)=>[String(i+1),p])));return s.run(...params);},
  async first(){return s.get(...params)||null;}
 };}};}};
 const add=(id,cid,status="COMPLETED")=>{
  sqlite.prepare("INSERT INTO coe_workbooks(workbook_id,status) VALUES (?,?)").run(id,status);
  sqlite.prepare("INSERT INTO coe_workbook_identity_links VALUES (?,?,'MATCHED_ACCOUNT_KEY')").run(id,cid);
 };
 const read=id=>sqlite.prepare("SELECT * FROM coe_workbooks WHERE workbook_id=?").get(id);
 return {db,sqlite,add,read};
}
const date="2026-12-01T06:00:00Z";
test("Client ID + CT YYMMDD + three digits, including previous local day",()=>{
 assert.equal(workbookIdBase(2002,date),2002261201000);
 assert.equal(workbookIdBase(2002,"2026-12-01T05:59:59Z"),2002261130000);
 assert.throws(()=>workbookIdBase(0,date),/positive integer/);
 assert.throws(()=>workbookIdBase(999999999,date),/safe integer/);
 assert.throws(()=>workbookIdBase(2002,"invalid"),/Invalid workbook/);
});
test("Atomic daily sequences; retries keep reservation, even across midnight",async()=>{
 const {db,add,read}=fixture();
 add("a",2002);add("b",2002);add("c",2003);add("d",2002);
 const ids=await Promise.all(["a","b"].map(workbookId=>reserveCanonicalWorkbookId(db,{workbookId,clientId:2002,when:date})));
 assert.deepEqual(ids,[2002261201001,2002261201002]);
 assert.equal(await reserveCanonicalWorkbookId(db,{workbookId:"c",clientId:2003,when:date}),2003261201001);
 assert.equal(await reserveCanonicalWorkbookId(db,{workbookId:"a",clientId:2002,when:"2026-12-02T12:00:00Z"}),ids[0]);
 assert.equal(await reserveCanonicalWorkbookId(db,{workbookId:"d",clientId:2002,when:"2026-12-02T12:00:00Z"}),2002261202001);
 assert.equal(read("a").canonical_workbook_id,ids[0]);
});
test("Verified link required, full day cannot overflow, allocated IDs cannot be changed/deleted",async()=>{
 const {db,sqlite,add,read}=fixture();add("a",2002);add("b",2002);
 await assert.rejects(reserveCanonicalWorkbookId(db,{workbookId:"a",clientId:2003,when:date}),/allocation failed/);
 sqlite.prepare("UPDATE coe_workbooks SET canonical_workbook_id=? WHERE workbook_id='a'").run(2002261201999);
 await assert.rejects(reserveCanonicalWorkbookId(db,{workbookId:"b",clientId:2002,when:date}),/999 daily/);
 assert.equal(read("b").canonical_workbook_id,null);
 assert.throws(()=>sqlite.exec("UPDATE coe_workbooks SET canonical_workbook_id=NULL WHERE workbook_id='a'"),/immutable/);
 assert.throws(()=>sqlite.exec("DELETE FROM coe_workbooks WHERE workbook_id='a'"),/cannot be reused/);
});
test("Identical parsed content is flagged within the same client; retry mutation is rejected",async()=>{
 const {db,add,read}=fixture();add("a",2002);add("b",2002);add("c",2003);
 const fingerprint=await fingerprintWorkbook(["Client","Email"],[["Acme","test@example.invalid"]]);
 const changed=await fingerprintWorkbook(["Client","Email"],[["Acme","other@example.invalid"]]);
 assert.match(fingerprint,/^[a-f0-9]{64}$/);assert.notEqual(fingerprint,changed);
 assert.equal(await fingerprintWorkbook(["Client"],[]),null);
 for(const [workbookId,clientId] of [["a",2002],["b",2002],["c",2003]])await reserveCanonicalWorkbookId(db,{workbookId,clientId,when:date,fingerprint});
 assert.equal(await findPossibleDuplicateWorkbook(db,read("b")),2002261201001);
 assert.equal(await findPossibleDuplicateWorkbook(db,read("c")),null);
 await assert.rejects(reserveCanonicalWorkbookId(db,{workbookId:"a",clientId:2002,when:date,fingerprint:changed}),/content changed/);
});
