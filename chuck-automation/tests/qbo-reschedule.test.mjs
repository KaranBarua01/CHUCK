import assert from 'node:assert/strict';
import test from 'node:test';
import {isCompletedShow,rescheduleNotificationText,handleRescheduleInteraction,isRescheduleSlashCommand,reschedulePilotAllowed,openRescheduleSlashCommand,prepareSdrFollowupReschedule} from '../src/features/qbo-intake/reschedule.js';
import {buildReschedulePicker,buildRescheduleEditor,parseReschedulePicker,parseRescheduleEditor,
  identityReviewBlocks,RS_IDENTITY_APPROVE,RS_IDENTITY_REJECT} from '../src/features/qbo-intake/rescheduleViews.js';
const row={response_id:'A124',company_name:'ABC Manufacturing',account:'Bremer',
  prospect_name:'John',prospect_email:'john@example.com',meeting_time:'2:00 PM',
  actual_date:'2026-11-20',time_zone:'America/New_York'};
test('Show outcomes prohibit rescheduling; No Show and Cancelled remain eligible',()=>{
 assert.equal(isCompletedShow({is_show:1}),true);
 assert.equal(isCompletedShow({verdict:'Show'}),true);
 assert.equal(isCompletedShow({canonical_status:'Completed'}),true);
 assert.equal(isCompletedShow({verdict:'No Show',is_no_show:1}),false);
 assert.equal(isCompletedShow({canonical_status:'Cancelled',is_cancelled:1}),false);
});
test('picker defaults to CT date; manual fallback needs Response ID/email; editor uses AM PM',()=>{
 const pick=buildReschedulePicker('token','2026-11-20',[row]);
 assert.equal(pick.callback_id,'chuck_reschedule_pick_v1');
 assert.ok(pick.blocks.some(x=>x.block_id==='search_date'));
 assert.ok(pick.blocks.some(x=>x.block_id==='manual_response_id'));
 const edit=buildRescheduleEditor('token',row);
 assert.equal(edit.blocks.find(x=>x.block_id==='meeting_time').element.initial_value,'2:00');
 assert.equal(edit.blocks.find(x=>x.block_id==='meeting_ampm').element.initial_option.value,'PM');
 const data=parseRescheduleEditor({view:{state:{values:{
  actual_date:{actual_date:{selected_date:'2026-11-23'}},
  meeting_time:{meeting_time:{value:'3:15'}},meeting_ampm:{meeting_ampm:{selected_option:{value:'PM'}}},
  time_zone:{time_zone:{selected_option:{value:'America/New_York'}}},
  prospect_name:{prospect_name:{value:'John'}},prospect_email:{prospect_email:{value:'john@example.com'}}
 }}}});
 assert.equal(data.clock,'3:15');assert.equal(data.ampm,'PM');
 assert.equal(parseReschedulePicker({view:{state:{values:{manual_response_id:{manual_response_id:{value:'A124'}}}}}}).manualId,'A124');
});
test('identity review controls are separate from scheduling changes',()=>{
 const controls=identityReviewBlocks('A124','abc')[0].elements;
 assert.deepEqual(controls.map(x=>x.action_id),[RS_IDENTITY_APPROVE,RS_IDENTITY_REJECT]);
});
test('notifications identify original QBO, prior schedule, converted CT/IST and Ops original link',()=>{
 const change={id:'uuid',type:'schedule',actor:'U12345678',
   old:{date:'2026-11-20',time:'2:00 PM',timezone:'America/New_York',status:'No Show'},
   new:{date:'2026-11-23',time:'3:00 PM',timezone:'America/New_York',
     ct:'2026-11-23T14:00:00',ist:'2026-11-24T01:30:00'}};
 const msg=rescheduleNotificationText(row,change,'https://app.slack.com/archives/C123/p1234567890000001');
 assert.match(msg,/A124/);assert.match(msg,/No Show/);assert.match(msg,/2026-11-20/);
 assert.match(msg,/2026-11-24 1:30 AM IST/);assert.match(msg,/Original Ops meeting card/);
 const identity=rescheduleNotificationText(row,{type:'identity',actor:'U12345678',approver:'U87654321',
   old:{name:'John',email:'john@example.com'},new:{name:'John Smith',email:'js@example.com'}});
 assert.match(identity,/john@example.com/);assert.match(identity,/js@example.com/);
});
test('disabled flag fails closed and unrelated callbacks ignored',async()=>{
 assert.deepEqual(await handleRescheduleInteraction({type:'something'},{}),{handled:false});
});

test('registered /qbo-reschedule command is recognized; legacy alias remains supported',()=>{
 assert.equal(isRescheduleSlashCommand('/qbo-reschedule'),true);
 assert.equal(isRescheduleSlashCommand('/reschedule'),true);
 assert.equal(isRescheduleSlashCommand('/qbo-form'),false);
 assert.equal(isRescheduleSlashCommand('/qbo-reschedule-other'),false);
});
test('reschedule pilot is limited to the configured Slack identity and test channel',async()=>{
 const env={CHUCK_QBO_RESCHEDULE_ENABLED:'true',
  CHUCK_QBO_RESCHEDULE_PILOT_TESTER_ID:'U_TESTER',
  CHUCK_QBO_RESCHEDULE_PILOT_CHANNEL_ID:'C_TEST'};
 assert.equal(reschedulePilotAllowed(env,'U_TESTER','C_TEST'),true);
 assert.equal(reschedulePilotAllowed(env,'U_TESTER','C_OTHER'),false);
 assert.equal(reschedulePilotAllowed(env,'U_OTHER','C_TEST'),false);
 assert.equal(reschedulePilotAllowed({...env,CHUCK_QBO_RESCHEDULE_PILOT_CHANNEL_ID:''},'U_TESTER','C_TEST'),false);
 const args=new URLSearchParams({command:'/qbo-reschedule',user_id:'U_TESTER',
  channel_id:'C_OTHER',trigger_id:'123.123.x'});
 const denied=await openRescheduleSlashCommand(args,env,{});
 assert.equal(denied.ok,false);
 assert.match(denied.error,/pilot user/);
 const wrong=new URLSearchParams({command:'/other',user_id:'U_TESTER',
  channel_id:'C_TEST',trigger_id:'123.123.x'});
 assert.match((await openRescheduleSlashCommand(wrong,env,{})).error,/Unknown/);
});
test('identity actions outside the real QBO approval channel are ignored',async()=>{
 const env={CHUCK_QBO_RESCHEDULE_ENABLED:'true',CHUCK_QBO_APPROVAL_CHANNEL_ID:'C_REAL'};
 const result=await handleRescheduleInteraction({type:'block_actions',
  actions:[{action_id:RS_IDENTITY_APPROVE,value:'A124|550e8400-e29b-41d4-a716-446655440000'}],
  user:{id:'U_SDR'},channel:{id:'C_WRONG'}},env);
 assert.deepEqual(result,{handled:true,responseBody:{}});
});

test('Direct SDR reschedule handoff fails closed for disabled workflows and unauthorized locations',async()=>{
 const actor='U_SDR',channel='D0123456789',team='T_TEAM',meetingId='261123-1';
 const disabled=await prepareSdrFollowupReschedule({CHUCK_QBO_RESCHEDULE_ENABLED:'false'},
  {actor,channel,team,meetingId});
 assert.equal(disabled.ok,false);
 assert.match(disabled.message,/disabled/i);
 const unauthorized=await prepareSdrFollowupReschedule({
  CHUCK_QBO_RESCHEDULE_ENABLED:'true',CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'false',
  CHUCK_QBO_RESCHEDULE_PILOT_TESTER_ID:'U_OWNER',
  CHUCK_QBO_RESCHEDULE_PILOT_CHANNEL_ID:'C_TEST'
 },{actor,channel,team,meetingId});
 assert.equal(unauthorized.ok,false);
 assert.match(unauthorized.message,/not authorized/i);
 const unknown=await prepareSdrFollowupReschedule({
  CHUCK_QBO_STRICT_TWO_TABLES_ENABLED:'true',
  CHUCK_QBO_RESCHEDULE_ENABLED:'true',CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'true'
 },{actor,channel,team,meetingId:'invalid'});
 assert.equal(unknown.ok,false);
 assert.match(unknown.message,/Unsupported/i);
});
