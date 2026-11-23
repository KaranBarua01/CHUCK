import test from 'node:test';
import assert from 'node:assert/strict';
import {
 earliestDueUtc,loadTwoTableJourney,planTwoTableFollowup,
 recordTwoTableEvent,changeTwoTableFollowup,claimTwoTableReminder,
 completeTwoTableReminder,listDueTwoTableReminders
} from '../src/features/qbo-intake/twoTableJourneyStore.js';

function fakeEnv(){
 const data={
   response_id:'Q-TEST',qbo_type:'Meeting',approval_status:'APPROVED',version:1,
   journey_events_json:'[]',scheduled_actions_json:'[]',
   next_scheduled_action_due_at_utc:null
 };
 const env={CHUCK_DATA_DB:{
   prepare(sql){return {
     params:[],
     bind(...args){this.params=args;return this},
     async first(){
       if(sql.includes('FROM qbo_activity WHERE response_id=?'))
         return this.params[0]==='Q-TEST'?{...data}:null;
       return null;
     },
     async all(){
       if(sql.includes('FROM qbo_activity a JOIN qbo_records q'))
         return {results:[{...data,account:'Example',company_name:'Example LLC',
           prospect_name:'Customer'}]};
       return {results:[]};
     },
     async run(){
       if(!sql.startsWith('UPDATE qbo_activity SET scheduled_actions_json='))
         throw Error('Unexpected SQL: '+sql);
       const [tasks,events,due,at,id,version]=this.params;
       if(id!==data.response_id||data.version!==version)return{meta:{changes:0}};
       data.scheduled_actions_json=tasks;
       data.journey_events_json=events;
       data.next_scheduled_action_due_at_utc=due;
       data.version++;
       return{meta:{changes:1}};
     }
   }}
 }};
 return {env,data};
}
const base={
 task_id:'sdr-sop:Q-TEST:H2',meeting_id:'Q-TEST',
 assigned_member_id:'U_SDR',due_at_utc:'2026-11-24T13:00:00Z',
 followup_stage:'H2',task_status:'PLANNED',reminder_status:'QUEUED'
};

test('Tasks and events live on one QBO Meeting journey row, no third table',async()=>{
 const {env,data}=fakeEnv();
 const created=await planTwoTableFollowup(env,base);
 assert.equal(created.ok,true);
 assert.equal(created.already,false);
 assert.equal(data.version,2);
 assert.equal(data.next_scheduled_action_due_at_utc,'2026-11-24T13:00:00.000Z');
 assert.equal(JSON.parse(data.scheduled_actions_json).length,1);
 const dupe=await planTwoTableFollowup(env,base);
 assert.equal(dupe.already,true);
 assert.equal(JSON.parse(data.scheduled_actions_json).length,1);
 const event=await recordTwoTableEvent(env,'Q-TEST',{
   event_id:'EV-1',event_type:'APPROVED',actor_member_id:'U_ATL',
   happened_at_utc:'2026-11-23T09:30:00Z'
 });
 assert.equal(event.ok,true);
 assert.equal((await recordTwoTableEvent(env,'Q-TEST',{
   event_id:'EV-1',event_type:'APPROVED'})).already,true);
 const row=await loadTwoTableJourney(env,'Q-TEST');
 assert.equal(row.events.length,1);
 assert.equal(row.tasks[0].data.task_id,base.task_id);
});

test('Claims, retry guards and sent receipt are optimistic on one journey row',async()=>{
 const {env,data}=fakeEnv();
 await planTwoTableFollowup(env,base);
 let result=await claimTwoTableReminder(env,'Q-TEST',base.task_id,'2026-11-24T13:01:00Z');
 assert.equal(result.found,true);
 assert.equal(result.task.reminder_status,'CLAIMED');
 assert.equal(result.task.reminder_attempts,1);
 result=await claimTwoTableReminder(env,'Q-TEST',base.task_id,'2026-11-24T13:03:00Z');
 assert.equal(result.already,true);
 assert.equal(JSON.parse(data.scheduled_actions_json)[0].data.reminder_attempts,1);
 result=await completeTwoTableReminder(env,'Q-TEST',base.task_id,{sent:true,at:'2026-11-24T13:05:00Z'});
 assert.equal(result.task.reminder_status,'SENT');
 assert.equal(data.next_scheduled_action_due_at_utc,null);
 const due=await listDueTwoTableReminders(env,'2026-11-24T13:10:00Z');
 assert.equal(due.length,0);
});

test('Multiple scheduled tasks retain independently addressable due times',async()=>{
 const {env,data}=fakeEnv();
 await planTwoTableFollowup(env,base);
 await planTwoTableFollowup(env,{...base,task_id:'CALLBACK-2',
   due_at_utc:'2026-11-24T12:00:00Z',followup_stage:'CALLBACK'});
 const due=await listDueTwoTableReminders(env,'2026-11-24T13:10:00Z');
 assert.deepEqual(due.map(x=>x.task.task_id),['CALLBACK-2','sdr-sop:Q-TEST:H2']);
 assert.equal(data.next_scheduled_action_due_at_utc,'2026-11-24T12:00:00.000Z');
 await changeTwoTableFollowup(env,'Q-TEST','CALLBACK-2',()=>({task_status:'SKIPPED'}));
 assert.equal(data.next_scheduled_action_due_at_utc,'2026-11-24T13:00:00.000Z');
 assert.equal(earliestDueUtc(JSON.parse(data.scheduled_actions_json)),
   '2026-11-24T13:00:00.000Z');
});
