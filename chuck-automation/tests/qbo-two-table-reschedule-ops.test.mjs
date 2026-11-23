import test from 'node:test';
import assert from 'node:assert/strict';
import {applyTwoTableReschedule,loadTwoTableRescheduleMeeting} from
  '../src/features/qbo-intake/twoTableReschedule.js';
import {
  recordTwoTableOpsEvent,updateTwoTableOpsStage,
  planTwoTableOpsFollowup,completeTwoTableOpsFollowup
} from '../src/features/qbo-intake/twoTableOpsStage.js';

function fixture(){
 const id='261123-1',state={
  master:{response_id:id,id,record_type:'Meeting',qbo:'Meeting',is_approved:1,
   refresh_run_id:'CHUCK_SLACK',workflow_submission_id:'S1',
   source_channel_id:'C_PROD',sdr_member_id:'U_SDR',account:'Client',
   company_name:'ACME',prospect_name:'Prospect',prospect_email:'old@example.test',
   actual_date:'2026-12-02',meeting_time:'15:00',time_zone:'America/Chicago',
   meeting_datetime_ct:'2026-12-02T15:00:00',meeting_datetime_ist:'2026-12-03T02:30:00',
   canonical_status:'Approved',updated_at:'2026-11-23T12:00:00Z',is_show:0,is_cancelled:0},
  activity:{response_id:id,qbo_type:'Meeting',approval_status:'APPROVED',version:1,
   journey_events_json:'[]',scheduled_actions_json:'[]',pm_outcome_history:'[]',
   ops_stage_json:'{}',sdr_followup_count:0},
  queries:[]
 };
 const db={prepare(sql){
  const stmt={params:[],bind(...values){this.params=values;return this;},
   async first(){
    state.queries.push({type:'first',sql,values:this.params});
    if(sql.includes('FROM qbo_records q JOIN qbo_activity a')||
       sql.includes('FROM qbo_records q JOIN qbo_activity a'))return state.master;
    if(sql.includes('FROM qbo_activity WHERE response_id=?'))
      return {...state.activity};
    if(sql.includes('FROM org_people')||sql.includes('FROM v_canonical_org_people_current'))
      return {member_id:'U_SDR',name:'SDR',team:'SDR',role:'SDR',active:1,email:'sdr@example.test'};
    if(sql.includes('FROM sdr_reporting_mapping')||sql.includes('FROM v_canonical_sdr_reporting_current'))
      return {sdr_member_id:'U_SDR',sdr_name:'SDR',sdr_email:'sdr@example.test',
       atl_member_id:'U_ATL',tl_member_id:'U_TL',active:1};
    if(sql.includes('SELECT q.id,q.refresh_run_id,q.updated_at'))
      return state.master;
    throw Error('Unexpected select: '+sql);
   },
   async run(){
    state.queries.push({type:'run',sql,values:this.params});
    if(sql.startsWith('UPDATE qbo_records SET actual_date='))return {meta:{changes:1}};
    if(sql.startsWith('UPDATE qbo_activity SET scheduled_actions_json=')){
      const [tasks,events,due]=this.params;
      state.activity.scheduled_actions_json=tasks;
      state.activity.journey_events_json=events;
      state.activity.version+=1;
      return{meta:{changes:1}};
    }
    if(sql.startsWith('UPDATE qbo_activity SET ops_stage_json=')){
      const [stage,events]=this.params;
      state.activity.ops_stage_json=stage;
      state.activity.journey_events_json=events;
      state.activity.version+=1;
      return{meta:{changes:1}};
    }
    throw Error('Unexpected write: '+sql);
   }
  };
  return stmt;
 }};
 return {env:{CHUCK_DATA_DB:db},state,id};
}
test('Direct reschedule never accesses legacy intake or event tables',async()=>{
 const {env,state,id}=fixture();
 const loaded=await loadTwoTableRescheduleMeeting(env,id);
 assert.equal(loaded.response_id,id);
 const form={prospectName:'Prospect',prospectEmail:'old@example.test',
  converted:{utc_iso:'2026-12-09T21:00:00.000Z',source_date:'2026-12-09',
   source_time:'15:00',source_timezone:'America/Chicago',
   meeting_datetime_ct:'2026-12-09T15:00:00',
   meeting_datetime_ist:'2026-12-10T02:30:00',slot_ct:'2026-12-09 15:00'}};
 const out=await applyTwoTableReschedule(env,loaded,'U_SDR',form,'SLACK-VIEW');
 assert.equal(out.ok,true);
 assert.equal(out.schedule.new.date,'2026-12-09');
 const update=state.queries.find(x=>x.type==='run'&&x.sql.startsWith('UPDATE qbo_records SET actual_date='));
 assert.ok(update,'The authoritative Meeting master should be updated');
 assert.match(update.sql,/workflow_last_reschedule_json/);
 assert.match(update.sql,/a\.version=\?/);
 assert.ok(update.values.some(x=>String(x).includes('"old_meeting_utc"')));
 for(const q of state.queries)
  assert.doesNotMatch(q.sql,/qbo_intake_events|qbo_intake_submissions|chuck_meeting_ops_followups/);
});
test('OPS event/state/plan live in activity JSON with deduplication',async()=>{
 const {env,state,id}=fixture();
 const ev=await recordTwoTableOpsEvent(env,{meetingId:id,actorId:'U_SDR',
  actionId:'ACTION-1',eventType:'SCHEDULE_NOTE',notes:'Call tomorrow'});
 assert.equal(ev.ok,true);
 assert.equal((await recordTwoTableOpsEvent(env,{meetingId:id,actorId:'U_SDR',
  actionId:'ACTION-1',eventType:'SCHEDULE_NOTE'})).already,true);
 const stage=await updateTwoTableOpsStage(env,{meetingId:id,actorId:'U_SDR',
  actionId:'STATE-1',patch:{workflow_status:'IN_PROGRESS',next_action:'Call'}});
 assert.equal(stage.ok,true);
 assert.equal(JSON.parse(state.activity.ops_stage_json).next_action,'Call');
 const plan=await planTwoTableOpsFollowup(env,{meetingId:id,actorId:'U_SDR',
  actionId:'FOLLOW-1',dueAtUtc:'2026-12-01T12:00:00.000Z',assignedMemberId:'U_SDR'});
 assert.equal(plan.ok,true);
 assert.equal(JSON.parse(state.activity.scheduled_actions_json).length,1);
 const done=await completeTwoTableOpsFollowup(env,{meetingId:id,actorId:'U_SDR',
  actionId:'COMPLETE-1',taskId:'followup:FOLLOW-1',callResult:'NO_ANSWER'});
 assert.equal(done.ok,true);
 assert.equal(JSON.parse(state.activity.scheduled_actions_json)[0].data.task_status,'COMPLETED');
});
