import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePmAssignment,formatPmAssignmentDm,assignPmMeeting} from '../src/features/qbo-intake/pmMeetingAssignment.js';

const base={id:'261125-2',actor:'U0BFWF3T0H5',requestId:'eace1e7b-f932-45dc-87c7-91b073311419',
 expectedVersion:5,expectedUpdatedAt:'2026-11-26T12:00:00Z',assignedPmMemberId:'U0B07Q1JREX'};
test('only the exact assignment payload is accepted',()=>{
 assert.equal(validatePmAssignment(base),true);
 assert.equal(validatePmAssignment({...base,extra:true}),false);
 assert.equal(validatePmAssignment({...base,assignedPmMemberId:'not-a-member'}),false);
 assert.equal(validatePmAssignment({...base,expectedVersion:0}),false);
 assert.equal(validatePmAssignment({...base,id:'RFQ'}),false);
 assert.equal(validatePmAssignment({...base,requestId:'retry'}),false);
});
test('PM assignment DM includes only required client and prospect fields',()=>{
 const message=formatPmAssignmentDm({account:'Bremer',company:'Acme',prospect:'Alex',id:'261125-2'});
 assert.match(message,/Bremer/);
 assert.match(message,/Acme/);
 assert.match(message,/Alex/);
 assert.match(message,/261125-2/);
 assert.doesNotMatch(message,/email|phone|recording/i);
});

test('Non-PM actor is denied by the live-directory role check before any write',async()=>{
 let writes=0,reads=0;
 const env={CHUCK_DATA_DB:{prepare(sql){assert.match(sql,/active=1 AND role='PM' AND team='APM'/);return {bind(){return this},async first(){reads++;return null}}},batch(){writes++}}};
 const result=await assignPmMeeting(env,{...base,actor:'U0BH0RG8DHU'});
 assert.equal(result.status,403);
 assert.equal(reads,1);
 assert.equal(writes,0);
});
test('exact PM eligibility denies APM without persisting an assignment',async()=>{
 let batches=0;
 const env={CHUCK_DATA_DB:{batch(){batches++},prepare(sql){
  return {bind(){return this},async first(){
   return sql.includes('SELECT member_id FROM org_people')?{member_id:base.actor}:null;
  }}}
 }};
 const result=await assignPmMeeting(env,base);
 assert.equal(result.status,422);
 assert.equal(batches,0);
});
test('assigning the current owner is idempotent and sends no Slack DM',async()=>{
 const queries=[];
 const env={CHUCK_DATA_DB:{prepare(sql){queries.push(sql);return {
  bind(){return this},async first(){
   if(sql.includes('SELECT member_id FROM org_people'))return {member_id:base.actor};
   if(sql.includes('SELECT member_id,name FROM org_people'))return {member_id:base.assignedPmMemberId,name:'Pedro'};
   if(sql.includes('FROM pm_assignment_dm_outbox'))return null;
   if(sql.includes('FROM qbo_records q JOIN qbo_activity'))return {
    id:base.id,updated_at:base.expectedUpdatedAt,version:base.expectedVersion,
    assigned_pm_member_id:base.assignedPmMemberId,refresh_run_id:'QFR'
   };
   throw Error('Unexpected D1 query '+sql);
  }}},batch(){throw Error('No-op must not write')}}
 };
 const result=await assignPmMeeting(env,base);
 assert.equal(result.status,200);
 assert.equal(result.body.notification,'UNCHANGED');
 assert.equal(result.body.already,true);
});
const activePms=['U0BFWF3T0H5','U0B07Q1JREX','U0AVDCE4CNB','U0CJZUQH7AN','U0C3ZASSW81','U0FUTUREPM123'];
const permitted=[...activePms.map(actor=>({actor,oldOwner:null})),...['U0BFWF3T0H5','U0B07Q1JREX'].map(actor=>({actor,oldOwner:'U0C3ZASSW81'}))];
for(const {actor,oldOwner} of permitted)test('atomic '+(oldOwner?'reassignment':'initial assignment')+' for '+actor+', preserving state if Slack unavailable',async()=>{
 let readAfterCommit=false;
 const batches=[];
 const row={id:base.id,account:'Client',company_name:'Company',prospect_name:'Prospect',
  refresh_run_id:'QFR',updated_at:base.expectedUpdatedAt,
  version:base.expectedVersion,assigned_pm_member_id:oldOwner};
 const db={prepare(sql){return {
  sql,args:[],bind(...args){this.args=args;return this},
  async first(){
   if(sql.includes('SELECT member_id FROM org_people')){assert.equal(this.args[0],actor);return {member_id:actor};}
   if(sql.includes('SELECT member_id,name FROM org_people'))return {member_id:base.assignedPmMemberId,name:'Pedro'};
   if(sql.includes('SELECT response_id,assigned_pm_member_id,actor_member_id,status FROM pm_assignment_dm_outbox'))return null;
   if(sql.includes('SELECT q.id,q.updated_at'))return row;
   if(sql.includes('SELECT request_id,response_id,assigned_pm_member_id,actor_member_id,status,updated_at_utc,attempts'))
    return {request_id:base.requestId,response_id:base.id,
     assigned_pm_member_id:base.assignedPmMemberId,status:'PENDING',attempts:0};
   if(sql.includes("'$.data.source')='SLACK_NOTIFY_AM'"))return null;
   if(sql.includes('SELECT q.id,q.account'))return {...row,
    assigned_pm_member_id:base.assignedPmMemberId};
   throw Error('Unrecognized query '+sql);
  },async run(){return {meta:{changes:1}}}
 }},async batch(stmts){readAfterCommit=true;batches.push(...stmts);return [{meta:{changes:1}},{meta:{changes:1}}]}};
 const result=await assignPmMeeting({CHUCK_DATA_DB:db},{...base,actor});
 assert.equal(result.status,200);
 assert.equal(result.body.notification,'FAILED');
 assert.equal(readAfterCommit,true);
 assert.equal(batches.length,2);
 assert.match(batches[0].sql,/journey_events_json=json_insert/);
 assert.match(batches[0].sql,/version=version\+1/);
 assert.match(batches[1].sql,/pm_assignment_dm_outbox/);
 assert.match(batches[1].sql,/json_each\(journey_events_json\)/);
 assert.equal(batches[1].args[3],actor);
 // Execute the real captured SQL against SQLite, not only a mock.
 // The previous missing closing parenthesis passed all mock assertions.
 const {DatabaseSync}=await import('node:sqlite');
 const sqlite=new DatabaseSync(':memory:');
 try{
  sqlite.exec("CREATE TABLE qbo_records(id TEXT PRIMARY KEY,qbo TEXT,record_type TEXT,updated_at TEXT);"+
   "CREATE TABLE qbo_activity(response_id TEXT,qbo_type TEXT,version INTEGER,assigned_pm_member_id TEXT,updated_at_utc TEXT,journey_events_json TEXT);"+
   "CREATE TABLE pm_assignment_dm_outbox(request_id TEXT PRIMARY KEY,response_id TEXT,assigned_pm_member_id TEXT,actor_member_id TEXT,status TEXT,created_at_utc TEXT,updated_at_utc TEXT);");
  sqlite.prepare("INSERT INTO qbo_records VALUES (?,'Meeting','Meeting',?)").run(base.id,base.expectedUpdatedAt);
  sqlite.prepare("INSERT INTO qbo_activity VALUES (?,'Meeting',?,?,NULL,'[]')").run(base.id,base.expectedVersion,oldOwner);
  sqlite.exec('BEGIN');
  for(const statement of batches)assert.equal(Number(sqlite.prepare(statement.sql).run(...statement.args).changes),1);
  sqlite.exec('COMMIT');
  const activity=sqlite.prepare('SELECT assigned_pm_member_id,version,journey_events_json FROM qbo_activity').get();
  const outbox=sqlite.prepare('SELECT assigned_pm_member_id,actor_member_id,status FROM pm_assignment_dm_outbox').get();
  assert.equal(activity.assigned_pm_member_id,base.assignedPmMemberId);
  assert.equal(activity.version,base.expectedVersion+1);
  assert.equal(JSON.parse(activity.journey_events_json)[0].data.actor_member_id,actor);
  assert.equal(JSON.parse(activity.journey_events_json)[0].data.old.assigned_pm_member_id,oldOwner);
  assert.equal(outbox.assigned_pm_member_id,base.assignedPmMemberId);
  assert.equal(outbox.actor_member_id,actor);
  assert.equal(outbox.status,'PENDING');
 }finally{sqlite.close();}
});
test('inactive PMs including privileged reassignment actors cannot write or notify',async()=>{
 for(const actor of activePms){
  const env={CHUCK_DATA_DB:{prepare(sql){assert.match(sql,/active=1 AND role='PM' AND team='APM'/);return {bind(id){assert.equal(id,actor);return this},async first(){return null}}},batch(){throw Error('Inactive actor must not write')}}};
  assert.equal((await assignPmMeeting(env,{...base,actor})).status,403);
 }
});

test('ordinary active PMs cannot overwrite another owner, including their own assignment',async()=>{
 for(const actor of activePms.filter(id=>!['U0BFWF3T0H5','U0B07Q1JREX'].includes(id))){
  for(const oldOwner of [actor,'U0C3ZASSW81']){
   let batches=0;
   const env={CHUCK_DATA_DB:{prepare(sql){return {bind(){return this},async first(){
    if(sql.includes('SELECT member_id FROM org_people'))return {member_id:actor};
    if(sql.includes('SELECT member_id,name FROM org_people'))return {member_id:base.assignedPmMemberId,name:'Pedro'};
    if(sql.includes('FROM pm_assignment_dm_outbox'))return null;
    if(sql.includes('SELECT q.id,q.updated_at'))return {id:base.id,updated_at:base.expectedUpdatedAt,version:base.expectedVersion,assigned_pm_member_id:oldOwner,refresh_run_id:'QFR'};
    throw Error('Unexpected query '+sql);
   }}},batch(){batches++;throw Error('Forbidden reassignment must never write')}}};
   const result=await assignPmMeeting(env,{...base,actor});
   assert.equal(result.status,403);
   assert.equal(batches,0);
  }
 }
});
test('initial assignment racing with another owner change fails CAS without notifying',async()=>{
 let batches=0;
 const env={CHUCK_DATA_DB:{prepare(sql){return {bind(){return this},async first(){
  if(sql.includes('SELECT member_id FROM org_people'))return {member_id:'U0AVDCE4CNB'};
  if(sql.includes('SELECT member_id,name FROM org_people'))return {member_id:base.assignedPmMemberId,name:'Pedro'};
  if(sql.includes('FROM pm_assignment_dm_outbox'))return null;
  if(sql.includes('SELECT q.id,q.updated_at'))return {id:base.id,updated_at:base.expectedUpdatedAt,version:base.expectedVersion,assigned_pm_member_id:null,refresh_run_id:'QFR'};
  throw Error('Unexpected query '+sql);
 }}},async batch(){batches++;return [{meta:{changes:0}},{meta:{changes:0}}]}}};
 assert.equal((await assignPmMeeting(env,{...base,actor:'U0AVDCE4CNB'})).status,409);
 assert.equal(batches,1);
});
test('an existing request ID cannot be reused by a different actor to retry notifications',async()=>{
 const env={CHUCK_DATA_DB:{prepare(sql){return {bind(){return this},async first(){
  if(sql.includes('SELECT member_id FROM org_people'))return {member_id:'U0AVDCE4CNB'};
  if(sql.includes('SELECT member_id,name FROM org_people'))return {member_id:base.assignedPmMemberId,name:'Pedro'};
  if(sql.includes('FROM pm_assignment_dm_outbox'))return {response_id:base.id,assigned_pm_member_id:base.assignedPmMemberId,actor_member_id:base.actor,status:'PENDING'};
  throw Error('Unexpected query '+sql);
 }}},batch(){throw Error('Must not write')}}};
 assert.equal((await assignPmMeeting(env,{...base,actor:'U0AVDCE4CNB'})).status,409);
});
