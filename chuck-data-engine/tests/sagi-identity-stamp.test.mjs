import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {SAGI_SCHEMA_STATEMENTS,SAGI_CALL_PROVIDER_FIELD_MIGRATION,SAGI_CALL_IDENTITY_MIGRATION} from '../src/features/sagi/storage/schema.js';
import {stampSagiCallIdentity,normalizeCallerName,sdrUserIdFor,employeeNameIndex} from '../src/features/sagi/identityStamp.js';

const MIGRATION=new URL('../migrations/sagi-004-call-identity.sql',import.meta.url);
const statements=url=>readFileSync(url,'utf8').split('\n').filter(l=>!l.startsWith('--')&&l.trim()).join('\n')
 .split(';').map(x=>x.trim()).filter(Boolean);

function d1(db){
 const wrap=(sql,values=[])=>({
  bind:(...v)=>wrap(sql,v),
  all:async()=>({results:db.prepare(sql).all(...values)}),
  first:async()=>db.prepare(sql).get(...values)??null,
  run:async()=>{const r=db.prepare(sql).run(...values);return {success:true,meta:{changes:Number(r.changes)}}}
 });
 return {prepare:sql=>wrap(sql),batch:async list=>Promise.all(list.map(s=>s.run()))};
}
function setup(){
 const db=new DatabaseSync(':memory:');
 for(const ddl of SAGI_SCHEMA_STATEMENTS)db.exec(ddl);
 for(const ddl of SAGI_CALL_PROVIDER_FIELD_MIGRATION)db.exec(ddl);
 for(const ddl of statements(MIGRATION))db.exec(ddl);
 db.exec(`CREATE TABLE user_registry(user_id INTEGER, slack_member_id TEXT, display_name TEXT, sagi_caller_name TEXT);
  CREATE TABLE org_people(member_id TEXT, name TEXT);
  CREATE TABLE client_registry(client_id INTEGER, account_key TEXT);
  CREATE TABLE sagi_workspace_mapping(workspace_label TEXT, account TEXT);`);
 db.exec(`INSERT INTO user_registry VALUES
  (1,'U1','Sunil Gupta',NULL),(2,'U2','Harsh J','Harshvardhan  Jadhav'),
  (3,'U3','Asha','Asha K'),(4,'U4','Asha K',NULL),(5,'U5','Short',NULL);
  INSERT INTO org_people VALUES ('U5','Priya O''Neil-Rao');
  INSERT INTO client_registry VALUES (2012,'Dura Mold'),(2068,'Electro Erosion Specialties');
  INSERT INTO sagi_workspace_mapping VALUES ('Sagi_Duramold',' dura mold '),('Sagi_Pacrim',NULL),('Sagi_Electro Erosion Specialities','Electro Erosion Specialties');`);
 const ins=db.prepare(`INSERT INTO sagi_call_logs (workspace_label,sagi_call_id,sdr_name,started_at_utc,call_date_local,call_hour_local,call_timezone,direction)
  VALUES (?,?,?,?,?,12,'UTC','outbound')`);
 const rows=[
  ['Sagi_Duramold','1','sunil  GUPTA','2026-12-17'],
  ['Sagi_Duramold','2','Harshvardhan Jadhav','2026-12-17'],
  ['Sagi_Pacrim','3','Asha K','2026-12-18'],
  ['Sagi_Pacrim','4','Unassigned','2026-12-18'],
  ['Sagi_Electro Erosion Specialities','5','Logan Roliff','2026-12-18'],
  ['Sagi_Electro Erosion Specialities','6','priya oneil rao','2026-12-18'],
  ['Sagi_Duramold','7','Sunil Gupta','2026-11-30'],
  ['Sagi_Duramold','8',null,'2026-12-18'],
  ['Sagi_Duramold','9','Nobody Known','2026-12-18']
 ];
 for(const [w,id,n,d] of rows)ins.run(w,id,n,d+'T12:00:00Z',d);
 const env={CHUCK_DATA_DB:d1(db),SAGI_IDENTITY_STAMP_ENABLED:'true',SAGI_BACKFILL_SINCE:'2026-12-01'};
 const ids=()=>Object.fromEntries(db.prepare('SELECT sagi_call_id id,client_id,sdr_user_id FROM sagi_call_logs').all()
  .map(r=>[r.id,[r.client_id,r.sdr_user_id]]));
 return {db,env,ids};
}

test('migration file matches the schema constants and adds only nullable columns plus indexes',()=>{
 assert.deepEqual(statements(MIGRATION),[...SAGI_CALL_IDENTITY_MIGRATION]);
 assert.doesNotMatch(readFileSync(MIGRATION,'utf8'),/CREATE TABLE|DROP|DELETE|UPDATE /i);
 const rollback=statements(new URL('../migrations/sagi-004-call-identity.rollback.sql',import.meta.url));
 assert.equal(rollback.length,4);
 assert(rollback.every(x=>/^(DROP INDEX IF EXISTS idx_sagi_call_logs_(client|sdr_user)_day|ALTER TABLE sagi_call_logs DROP COLUMN (client_id|sdr_user_id))$/.test(x)));
});

test('normalization is byte-for-byte the LYNX rule',()=>{
 assert.equal(normalizeCallerName("  Priya O’Neil-Rao_jr., "),'priya oneil rao jr');
 assert.equal(normalizeCallerName('Harshvardhan  Jadhav'),'harshvardhan jadhav');
 assert.equal(normalizeCallerName(null),'');
});

test('stamps December rows with exact LYNX attribution and leaves older rows untouched',async()=>{
 const {env,ids}=setup();
 const r=await stampSagiCallIdentity(env);
 assert.equal(r.status,'stamped');assert.equal(r.since,'2026-12-01');
 const got=ids();
 assert.deepEqual(got['1'],[2012,1]);
 assert.deepEqual(got['2'],[2012,2]);
 assert.deepEqual(got['3'],[null,null]);
 assert.deepEqual(got['4'],[null,null]);
 assert.deepEqual(got['5'],[2068,null]);
 assert.deepEqual(got['6'],[2068,5]);
 assert.deepEqual(got['7'],[null,null]);
 assert.deepEqual(got['8'],[2012,null]);
 assert.deepEqual(got['9'],[2012,null]);
 const again=await stampSagiCallIdentity(env);
 assert.equal(again.rowsChanged,0);
});

test('changed and removed links propagate on the next pass',async()=>{
 const {db,env,ids}=setup();
 await stampSagiCallIdentity(env);
 db.exec("UPDATE user_registry SET sagi_caller_name='Nobody Known' WHERE user_id=5");
 db.exec("UPDATE sagi_workspace_mapping SET account='Electro Erosion Specialties' WHERE workspace_label='Sagi_Duramold'");
 await stampSagiCallIdentity(env);
 assert.deepEqual(ids()['9'],[2068,5]);
 db.exec("DELETE FROM sagi_workspace_mapping WHERE workspace_label='Sagi_Duramold'");
 db.exec("UPDATE user_registry SET display_name='Sunil G' WHERE user_id=1");
 await stampSagiCallIdentity(env);
 assert.deepEqual(ids()['1'],[null,null]);
 assert.deepEqual(ids()['7'],[null,null]);
});

test('disabled flag never touches D1',async()=>{
 assert.deepEqual(await stampSagiCallIdentity({CHUCK_DATA_DB:{prepare(){throw Error('no')}}}),{status:'disabled'});
});

test('ambiguous names never attribute',()=>{
 const index=employeeNameIndex([{user_id:3,display_name:'Asha',sagi_caller_name:'Asha K'},{user_id:4,display_name:'Asha K'}]);
 assert.equal(sdrUserIdFor(index,'asha k'),null);
 assert.equal(sdrUserIdFor(index,'Asha'),3);
});

import {IDENTITY_STATE_SQL,IDENTITY_EMPLOYEE_SQL,IDENTITY_WORKSPACE_SQL,workspaceClientIndex} from '../src/features/sagi/identityStamp.js';

/** The stamp as it was before the bounded read (CHUCK c9718c05): two DISTINCT scans, every UPDATE. */
async function referenceStamp(db,since){
 const all=sql=>db.prepare(sql).all(since);
 const index=employeeNameIndex(db.prepare(IDENTITY_EMPLOYEE_SQL).all()),clients=workspaceClientIndex(db.prepare(IDENTITY_WORKSPACE_SQL).all());
 let changed=0;
 for(const {sdr_name:name} of all('SELECT DISTINCT sdr_name FROM sagi_call_logs WHERE call_date_local>=?')){
  const id=sdrUserIdFor(index,name);
  changed+=Number(db.prepare('UPDATE sagi_call_logs SET sdr_user_id=? WHERE sdr_name IS ? AND call_date_local>=? AND sdr_user_id IS NOT ?').run(id,name??null,since,id).changes);
 }
 for(const {workspace_label:label} of all('SELECT DISTINCT workspace_label FROM sagi_call_logs WHERE call_date_local>=?')){
  const id=clients.has(label)?clients.get(label):null;
  changed+=Number(db.prepare('UPDATE sagi_call_logs SET client_id=? WHERE workspace_label=? AND call_date_local>=? AND client_id IS NOT ?').run(id,label,since,id).changes);
 }
 return changed;
}

test('bounded stamp gives exactly the reference results over many randomized passes, and skips no-op updates',async()=>{
 let seed=7;const rnd=n=>{seed=(seed*1103515245+12345)%2147483648;return seed%n};
 const names=['Sunil Gupta','sunil  GUPTA','Harshvardhan Jadhav','Asha K','Asha','Unassigned','Logan Roliff','priya oneil rao','Nobody Known',null,'Short'];
 const labels=['Sagi_Duramold','Sagi_Pacrim','Sagi_Electro Erosion Specialities','Sagi_New'];
 const a=setup(),b=setup();
 const both=sql=>{a.db.exec(sql);b.db.exec(sql)};
 let id=100;
 for(let pass=0;pass<40;pass++){
  for(let k=rnd(8);k>0;k--){const n=names[rnd(names.length)],d='2026-1'+(rnd(2)?'2-'+String(1+rnd(23)).padStart(2,'0'):'1-'+String(1+rnd(28)).padStart(2,'0'));
   const sql=`INSERT INTO sagi_call_logs (workspace_label,sagi_call_id,sdr_name,started_at_utc,call_date_local,call_hour_local,call_timezone,direction) VALUES ('${labels[rnd(labels.length)]}','${id++}',${n===null?'NULL':"'"+n.replace(/'/g,"''")+"'"},'${d}T12:00:00Z','${d}',12,'UTC','outbound')`;both(sql)}
  const change=rnd(10);
  if(change===0)both("UPDATE user_registry SET sagi_caller_name=CASE WHEN sagi_caller_name IS NULL THEN 'Nobody Known' ELSE NULL END WHERE user_id=5");
  if(change===1)both("UPDATE sagi_workspace_mapping SET account=CASE WHEN account='Electro Erosion Specialties' THEN ' dura mold ' ELSE 'Electro Erosion Specialties' END WHERE workspace_label='Sagi_Duramold'");
  if(change===2)both("INSERT INTO sagi_workspace_mapping VALUES ('Sagi_New','Dura Mold')");
  if(change===3)both("DELETE FROM sagi_workspace_mapping WHERE workspace_label='Sagi_New'");
  if(change===4)both("UPDATE user_registry SET display_name=CASE WHEN display_name='Sunil Gupta' THEN 'Sunil G' ELSE 'Sunil Gupta' END WHERE user_id=1");
  if(change===5)both("UPDATE sagi_call_logs SET sdr_user_id=999 WHERE sagi_call_id='1'");
  const want=await referenceStamp(a.db,'2026-12-01');
  const got=await stampSagiCallIdentity(b.env);
  assert.equal(got.rowsChanged,want,'pass '+pass+': rows changed');
  assert.deepEqual(b.ids(),a.ids(),'pass '+pass+': stamped ids');
 }
 const steady=await stampSagiCallIdentity(b.env);
 assert.deepEqual([steady.updates,steady.rowsChanged],[0,0],'nothing to change: no UPDATE runs at all');
});

test('the state read is bounded by the date index, not a full scan',()=>{
 const {db}=setup();
 const plan=db.prepare('EXPLAIN QUERY PLAN '+IDENTITY_STATE_SQL).all('2026-12-01').map(r=>r.detail).join(' | ');
 assert.match(plan,/SEARCH sagi_call_logs USING INDEX idx_sagi_call_logs_day_workspace \(call_date_local>\?\)/,plan);
});

import {stampErrorText} from '../src/features/sagi/identityStamp.js';
test('stamp failures are logged with their class and message, never row data',()=>{
 assert.equal(stampErrorText(Error('SAGI_D1_UNAVAILABLE')),'SAGI_D1_UNAVAILABLE');
 const d1=Object.assign(Error("D1_ERROR: UPDATE sagi_call_logs SET sdr_user_id=? WHERE sdr_name IS 'Sunil Gupta' failed: database is locked (ray 1234567890)"),{name:'D1Error'});
 assert.equal(stampErrorText(d1),'D1Error: D1_ERROR: UPDATE sagi_call_logs SET sdr_user_id=? WHERE sdr_name IS ? failed: database is locked (ray #)');
 assert.equal(stampErrorText(Object.assign(Error('D1 DB storage operation exceeded timeout which caused object to be reset.'),{name:'Error'})),'Error: D1 DB storage operation exceeded timeout which caused object to be reset.');
 assert.ok(stampErrorText(Error('x'.repeat(500))).length<=207);
 assert.equal(stampErrorText(null),'Error: no message');
 assert.doesNotMatch(stampErrorText(Error('contact "Jane Roe" jane@x.example')),/Jane Roe/);
 assert.equal(stampErrorText(Error('contact "Jane Roe" jane@x.example')),'Error: contact ? ?');
});
test('each run reports rows read and D1 time',async()=>{
 const {env}=setup();
 const r=await stampSagiCallIdentity(env);
 assert.equal(typeof r.rowsRead,'number');assert.equal(typeof r.d1Ms,'number');
});
