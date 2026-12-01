import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {integerDatePrefix,isIntegerDatedMeetingRid,integerDatedRidExpression,canonicalIntegerResponseId} from '../src/features/qbo-intake/integerRid.js';

test('fixed-width integer Response IDs',()=>{
 assert.equal(integerDatePrefix('2026-12-01'),'261201');
 assert.equal(isIntegerDatedMeetingRid(261201001,'2026-12-01'),true);
 assert.equal(isIntegerDatedMeetingRid(261201001,'2026-12-02'),false);
 assert.equal(isIntegerDatedMeetingRid(261201000),false);
 assert.equal(isIntegerDatedMeetingRid(25030101),false);
 assert.throws(()=>integerDatePrefix('2025-02-29'));
});
test('integer allocation respects archives, dates and exhaustion without alias table',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE qbo_records(id INTEGER PRIMARY KEY CHECK(id>0)); CREATE TABLE qbo_admin_archives(record_id INTEGER PRIMARY KEY);');
 const allocate=date=>db.prepare('INSERT INTO qbo_records VALUES('+integerDatedRidExpression(date)+') RETURNING id').get().id;
 assert.equal(allocate('2026-12-01'),261201001);
 db.exec('INSERT INTO qbo_admin_archives VALUES(261201005); INSERT INTO qbo_admin_archives VALUES(261201010); INSERT INTO qbo_records VALUES(25030199);');
 assert.equal(allocate('2026-12-01'),261201011);
 assert.equal(allocate('2026-12-02'),261202001);
 db.exec('INSERT INTO qbo_admin_archives VALUES(261201999)');
 assert.throws(()=>allocate('2026-12-01'),/CHECK constraint failed/);
 db.close();
});

test('legacy references resolve without a D1 table',()=>{
 for(const [old,expected] of [['o1',25030101],['o99',25030199],['o100',25030201],['o1203',25031315],['A8',25031408],['261201-1',261201001],['997',997],[261201001,261201001]])assert.equal(canonicalIntegerResponseId(old),expected);
 for(const old of ['o0','o1288','A100','250229-1','261201-1000','CHQ-old','0','-1'])assert.equal(canonicalIntegerResponseId(old),null);
});
