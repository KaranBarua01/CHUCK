import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {prepareDeactivationAllocationStatements} from '../src/features/admin/allocationDeactivation.js';

const AT='2026-12-21T10:00:00.000Z';
function fixture(){
  const sql=new DatabaseSync(':memory:');
  sql.exec(
    "CREATE TABLE user_registry(user_id INTEGER PRIMARY KEY,slack_member_id TEXT UNIQUE NOT NULL);"+
    "CREATE TABLE client_registry(client_id INTEGER PRIMARY KEY);"+
    "INSERT INTO user_registry VALUES(1005,'UADMIN'),(1009,'UATL'),(1118,'ULEAVER'),(1120,'USTAY');"+
    "INSERT INTO client_registry VALUES(2001),(2002),(2003);"+
    "CREATE TABLE sdr_call_allocation (id INTEGER PRIMARY KEY CHECK(id>=0),client_id INTEGER UNIQUE REFERENCES client_registry(client_id),atl_id INTEGER REFERENCES user_registry(user_id),target_calls INTEGER,"+
    "current_allocation TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(current_allocation) AND json_type(current_allocation)='object' AND length(current_allocation)<=65536),"+
    "allocation_history TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(allocation_history) AND json_type(allocation_history)='array' AND length(allocation_history)<=524288),"+
    "default_sdr_capacity INTEGER,sdr_capacity TEXT NOT NULL DEFAULT '{}',atl_capacity TEXT NOT NULL DEFAULT '{}',capacity_history TEXT NOT NULL DEFAULT '[]',"+
    "version INTEGER NOT NULL DEFAULT 0,updated_by INTEGER REFERENCES user_registry(user_id),updated_at TEXT,write_nonce TEXT,"+
    "CHECK((id=0 AND client_id IS NULL AND atl_id IS NULL AND target_calls IS NULL AND current_allocation='{}' AND allocation_history='[]' AND default_sdr_capacity IS NOT NULL)"+
    " OR (id>0 AND client_id=id AND atl_id IS NOT NULL AND default_sdr_capacity IS NULL AND sdr_capacity='{}' AND atl_capacity='{}' AND capacity_history='[]' AND write_nonce IS NULL))) STRICT;"+
    "INSERT INTO sdr_call_allocation(id,default_sdr_capacity,sdr_capacity,version) VALUES(0,350,'{\"1118\":200,\"1120\":300}',7);"+
    "INSERT INTO sdr_call_allocation(id,client_id,atl_id,target_calls,current_allocation,allocation_history,version) VALUES"+
    "(2001,2001,1009,500,'{\"1118\":150,\"1120\":100}','[{\"at\":\"2026-12-01T00:00:00.000Z\",\"before\":null,\"after\":{\"atlId\":1009,\"target\":500,\"alloc\":{\"1118\":150,\"1120\":100}}}]',3),"+
    "(2002,2002,1009,200,'{\"1120\":200}','[]',1),(2003,2003,1009,100,'{\"1118\":50}','[]',2);"
  );
  const db={prepare:q=>({bind:(...a)=>({q,a})})};
  const run=stmts=>{sql.exec('BEGIN');try{for(const s of stmts)sql.prepare(s.q).run(...s.a);sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}};
  const row=id=>sql.prepare('SELECT * FROM sdr_call_allocation WHERE id=?').get(id);
  return {db,run,row};
}
const deactivate=(f,memberId)=>f.run(prepareDeactivationAllocationStatements(f.db,{memberId,actorMemberId:'UADMIN',at:AT,requestId:'abcdefabcdefabcdefabcdefabcdefab'}));

test('deactivation removes the leaver from every current allocation with a dated, versioned history entry',()=>{
  const f=fixture();deactivate(f,'ULEAVER');
  const a=f.row(2001),c=f.row(2003),b=f.row(2002),cfg=f.row(0);
  assert.deepEqual(JSON.parse(a.current_allocation),{'1120':100});
  assert.deepEqual(JSON.parse(c.current_allocation),{});
  assert.equal(a.version,4);assert.equal(c.version,3);
  assert.equal(b.version,1);assert.equal(b.allocation_history,'[]');
  const h=JSON.parse(a.allocation_history);
  assert.equal(h.length,2);
  assert.deepEqual(h[1],{at:AT,actor:1005,before:{atlId:1009,target:500,alloc:{'1118':150,'1120':100}},after:{atlId:1009,target:500,alloc:{'1120':100}},source:'deactivation'});
  assert.equal(a.updated_by,1005);assert.equal(a.updated_at,AT);assert.equal(a.write_nonce,null);
  assert.equal(cfg.version,8);
  assert.equal(cfg.write_nonce,'deactivation:abcdefabcdefabcdefabcdefabcdefab');
  assert.deepEqual(JSON.parse(cfg.sdr_capacity),{'1120':300});
  const ch=JSON.parse(cfg.capacity_history);
  assert.deepEqual(ch,[{at:AT,actor:1005,before:{standard:350,sdr:{'1118':200,'1120':300},atl:{}},after:{standard:350,sdr:{'1120':300},atl:{}},source:'deactivation'}]);
});

test('history replays the leaver for dates before the exit and drops them from the exit day',()=>{
  const f=fixture();deactivate(f,'ULEAVER');
  const h=JSON.parse(f.row(2001).allocation_history);
  const asOf=end=>{let s;for(const e of h)if(Date.parse(e.at)<Date.parse(end))s=e.after;return s?.alloc};
  assert.deepEqual(asOf('2026-12-18T06:00:00.000Z'),{'1118':150,'1120':100});
  assert.deepEqual(asOf('2026-12-22T06:00:00.000Z'),{'1120':100});
});

test('deactivating someone with no allocation changes nothing, including the plan version',()=>{
  const f=fixture();const before=[0,2001,2002,2003].map(f.row);
  deactivate(f,'UATL');
  assert.deepEqual([0,2001,2002,2003].map(f.row),before);
});

test('the audited LYNX deactivation batch carries the allocation removal',()=>{
  const src=readFileSync(new URL('../src/features/admin/lynxBridge.js',import.meta.url),'utf8');
  const block=src.slice(src.indexOf("if(kind==='person.update'&&Number(after.active)===0){"));
  assert.match(block.slice(0,block.indexOf('INSERT INTO mapping_audit_log')),/prepareDeactivationAllocationStatements\(db,\{memberId:key,actorMemberId:actor,at,requestId\}\)/);
});
