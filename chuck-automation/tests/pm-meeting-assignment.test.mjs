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

test('Baruch-only policy denies another PM before any database operation',async()=>{
 let touched=false;
 const env={CHUCK_DATA_DB:{prepare(){touched=true;throw Error('Must not touch D1')},batch(){touched=true}}};
 const result=await assignPmMeeting(env,{...base,actor:'U0CJZUQH7AN'});
 assert.equal(result.status,403);
 assert.equal(touched,false);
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
test('changed assignment saves atomic Journey + outbox, preserving state if Slack unavailable',async()=>{
 let readAfterCommit=false;
 const batches=[];
 const row={id:base.id,account:'Client',company_name:'Company',prospect_name:'Prospect',
  refresh_run_id:'QFR',updated_at:base.expectedUpdatedAt,
  version:base.expectedVersion,assigned_pm_member_id:null};
 const db={prepare(sql){return {
  sql,args:[],bind(...args){this.args=args;return this},
  async first(){
   if(sql.includes('SELECT member_id FROM org_people'))return {member_id:base.actor};
   if(sql.includes('SELECT member_id,name FROM org_people'))return {member_id:base.assignedPmMemberId,name:'Pedro'};
   if(sql.includes('SELECT response_id,assigned_pm_member_id,status FROM pm_assignment_dm_outbox'))return null;
   if(sql.includes('SELECT q.id,q.updated_at'))return row;
   if(sql.includes('SELECT request_id,response_id,assigned_pm_member_id,status,updated_at_utc,attempts'))
    return {request_id:base.requestId,response_id:base.id,
     assigned_pm_member_id:base.assignedPmMemberId,status:'PENDING',attempts:0};
   if(sql.includes('SELECT q.id,q.account'))return {...row,
    assigned_pm_member_id:base.assignedPmMemberId};
   throw Error('Unrecognized query '+sql);
  },async run(){return {meta:{changes:1}}}
 }},async batch(stmts){readAfterCommit=true;batches.push(...stmts);return [{meta:{changes:1}},{meta:{changes:1}}]}};
 const result=await assignPmMeeting({CHUCK_DATA_DB:db},base);
 assert.equal(result.status,200);
 assert.equal(result.body.notification,'FAILED');
 assert.equal(readAfterCommit,true);
 assert.equal(batches.length,2);
 assert.match(batches[0].sql,/journey_events_json=json_insert/);
 assert.match(batches[0].sql,/version=version\+1/);
 assert.match(batches[1].sql,/pm_assignment_dm_outbox/);
 assert.match(batches[1].sql,/json_each\(journey_events_json\)/);
});
