import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

function dbWrap(sql){function w(stmt,p=[]){return{bind(...n){return w(stmt,n)},async run(){const o=stmt.run(...p);return{meta:{changes:Number(o.changes||0)} }},async all(){return{results:stmt.all(...p)}},async first(){return stmt.get(...p)||null}}}return{prepare(q){return w(sql.prepare(q))},async batch(a){const o=[];for(const s of a)o.push(await s.run());return o},_sql:sql}}
const {readCleanedCallData}=await import('../src/features/coe/cleaner/workbook.js');
const headers=['Date','Company Name','Industry','First Name','Last Name','Email Address','Job Title','Contact Phone','Extension','Company Phone','LinkedIn URL','Company Domain Name','State','Country','Time zone ','Campaign','Week Number','Month','Year','Special Lead Set ','Client','Tags','Product','Manufacturing Process'];
const csv=[headers.join(','),['9/24/2026','Acme','Mfg','John','Doe','john@example.com','Buyer','13125551000','','','','acme.com','IL','USA','CST','C','4','September','2026','','Bremer','TagA','P','Casting'].join(','),['9/24/2026','NoEmail','Mfg','Jane','Doe','not found','Buyer','13125551001','','','','x.com','IL','USA','CST','C','4','September','2026','','Bremer','TagB','P','Casting'].join(',')].join('\n');
const parsed=readCleanedCallData({fileData:new TextEncoder().encode(csv),fileName:'clean.csv'});
assert.equal(parsed.callHeaders.includes('Email ID'),true); assert.equal(parsed.callRows.length,2);
const sql=new DatabaseSync(':memory:'); sql.exec(`CREATE TABLE bridge_contacts(bridge_id TEXT PRIMARY KEY,email_id TEXT,appearances TEXT); INSERT INTO bridge_contacts VALUES('B1','john@example.com','OldTag');`);
const {previewDbUpsert}=await import('../src/data/db/cleaner/coeDataQueue.js');
const preview=await previewDbUpsert({COE_CLEANER_DB:dbWrap(sql)},parsed);
assert.equal(preview.totalRows,2); assert.equal(preview.usableEmailRows,1); assert.equal(preview.appearanceUpdates,1); assert.equal(preview.newContacts,0); assert.equal(preview.invalidEmailRows,1);
assert.equal(sql.prepare('SELECT appearances FROM bridge_contacts').get().appearances,'OldTag');
const src=await (await import('node:fs/promises')).readFile(new URL('../src/features/coe/bridgeUpsert.js',import.meta.url),'utf8');
assert.match(src,/buildCoeDataApprovalBlocks/); assert.match(src,/\.csv/); assert.doesNotMatch(src,/queueCleanedWorkbookDatabaseImport\(\{\s*context,\s*fileRef/);
console.log('3.9.99.5 DB_Upsert PASS');
