import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOpsMeetingPicker,parseOpsMeetingPick} from
  '../src/features/qbo-intake/opsMeetingUpdateViews.js';
import {opsFollowupPilotAllowed} from
  '../src/features/qbo-intake/opsMeetingUpdate.js';
import {
  OPS_PICK_ACTIONS,OPS_FOLLOWUP_PLAN_CALLBACK,OPS_FOLLOWUP_DONE_CALLBACK,
  OPS_FOLLOWUP_HISTORY_CALLBACK,buildOpsFollowupPlanView,
  parseOpsFollowupPlan,validateOpsFollowupPlan,buildOpsFollowupDoneView,
  parseOpsFollowupDone,validateOpsFollowupDone,buildOpsMeetingHistoryView
} from '../src/features/qbo-intake/opsFollowupViews.js';
const example={response_id:'1001',account:'Bremer',company_name:'Acme',
  actual_date:'2026-11-20',meeting_datetime_ct:'2026-11-20T10:00:00'};
const sel=(key,value)=>({[key]:{[key]:{selected_option:{value}}}});

test('pilot requires explicit feature flag, exact tester AND exact channel',()=>{
  const env={CHUCK_OPS_FOLLOWUP_PILOT_ENABLED:'true',
    CHUCK_OPS_MEETING_UPDATE_PILOT_TESTER_ID:'U_TEST',
    CHUCK_OPS_MEETING_UPDATE_PILOT_CHANNEL_ID:'C_TEST'};
  assert.equal(opsFollowupPilotAllowed(env,'U_TEST','C_TEST'),true);
  assert.equal(opsFollowupPilotAllowed(env,'U_OTHER','C_TEST'),false);
  assert.equal(opsFollowupPilotAllowed(env,'U_TEST','D_DM'),false);
  assert.equal(opsFollowupPilotAllowed({...env,CHUCK_OPS_FOLLOWUP_PILOT_ENABLED:'false'},
    'U_TEST','C_TEST'),false);
  assert.equal(opsFollowupPilotAllowed({CHUCK_OPS_FOLLOWUP_PILOT_ENABLED:'true'},
    'U_TEST','C_TEST'),false);
});

test('existing outcome option stays default; pilot gets follow-up choices',()=>{
  const old=buildOpsMeetingPicker('token','2026-11-20',[example]);
  assert.equal(old.blocks.some(x=>x.block_id==='workflow_action'),false);
  const next=buildOpsMeetingPicker('token','2026-11-20',[example],'',
    {followupsEnabled:true});
  const action=next.blocks.find(x=>x.block_id==='workflow_action');
  assert.deepEqual(action.element.options.map(x=>x.value),[
    OPS_PICK_ACTIONS.OUTCOME,OPS_PICK_ACTIONS.PLAN,
    OPS_PICK_ACTIONS.DONE,OPS_PICK_ACTIONS.HISTORY
  ]);
  assert.equal(action.element.initial_option.value,OPS_PICK_ACTIONS.OUTCOME);
  const selected=buildOpsMeetingPicker('token','2026-11-20',[example],'',
    {followupsEnabled:true,action:OPS_PICK_ACTIONS.DONE});
  assert.equal(selected.blocks.find(x=>x.block_id==='workflow_action')
    .element.initial_option.value,OPS_PICK_ACTIONS.DONE);
  const parsed=parseOpsMeetingPick({view:{state:{values:{
    lookup_date:{lookup_date:{selected_date:'2026-11-20'}},
    selected_meeting:{selected_meeting:{selected_option:{value:'1001'}}},
    ...sel('workflow_action','FOLLOWUP_PLAN')
  }}}});
  assert.deepEqual(parsed,{date:'2026-11-20',responseId:'1001',manualId:'',
    action:'FOLLOWUP_PLAN'});
});

test('schedule form uses UTC instant from Slack datetimepicker and validates fields',()=>{
  const v=buildOpsFollowupPlanView('tok',example);
  assert.equal(v.callback_id,OPS_FOLLOWUP_PLAN_CALLBACK);
  assert.equal(v.blocks.find(x=>x.block_id==='followup_due').element.type,'datetimepicker');
  const future=Math.floor(Date.parse('2026-11-21T18:45:00.000Z')/1000);
  const form=parseOpsFollowupPlan({view:{state:{values:{
    followup_due:{followup_due:{selected_date_time:future}},
    ...sel('followup_target','CLIENT'),
    ...sel('followup_method','CALL'),
    followup_notes:{followup_notes:{value:'Call after a reminder'}}
  }}}});
  assert.deepEqual(form,{dueAtUtc:'2026-11-21T18:45:00.000Z',
    contactTarget:'CLIENT',contactMethod:'CALL',notes:'Call after a reminder'});
  assert.deepEqual(validateOpsFollowupPlan(form,Date.parse('2026-11-19T18:00:00Z')),{});
  assert.ok(validateOpsFollowupPlan(form,Date.parse('2026-11-21T18:46:00Z'))
    .followup_due);
  const invalid=parseOpsFollowupPlan({view:{state:{values:{
    followup_due:{followup_due:{selected_date_time:9999999999999999}}
  }}}});
  assert.equal(invalid.dueAtUtc,'');
});

test('follow-up result requires task and explicit status; empty queue is read-only',()=>{
  const t={task_id:'followup:slack-test-id',due_at_utc:'2026-11-21T18:45:00Z',
    contact_target:'CLIENT',contact_method:'CALL'};
  const v=buildOpsFollowupDoneView('tok',example,[t]);
  assert.equal(v.callback_id,OPS_FOLLOWUP_DONE_CALLBACK);
  assert.equal(v.blocks.find(x=>x.block_id==='followup_task').element.options[0]
    .value,t.task_id);
  const empty=buildOpsFollowupDoneView('tok',example,[]);
  assert.equal(empty.callback_id,OPS_FOLLOWUP_HISTORY_CALLBACK);
  assert.equal(empty.submit,undefined);
  const form=parseOpsFollowupDone({view:{state:{values:{
    ...sel('followup_task',t.task_id),
    ...sel('followup_result','NO_ANSWER'),
    followup_notes:{followup_notes:{value:'  Voicemail  '}}
  }}}});
  assert.deepEqual(form,{taskId:t.task_id,callResult:'NO_ANSWER',notes:'Voicemail'});
  assert.deepEqual(validateOpsFollowupDone(form),{});
  assert.ok(validateOpsFollowupDone({...form,callResult:''}).followup_result);
  assert.ok(validateOpsFollowupDone({...form,taskId:''}).followup_task);
});

test('meeting history uses verified intake events and no write controls',()=>{
  const v=buildOpsMeetingHistoryView('tok',example,[{
    event_type:'RESCHEDULED',happened_at_utc:'2026-11-19T12:01:00Z',
    actor_member_id:'U_TEST',event_status:'VERIFIED'
  }]);
  assert.equal(v.callback_id,OPS_FOLLOWUP_HISTORY_CALLBACK);
  assert.equal(v.submit,undefined);
  assert.match(v.blocks[1].text.text,/RESCHEDULED/);
  assert.match(v.blocks[1].text.text,/U_TEST/);
});
