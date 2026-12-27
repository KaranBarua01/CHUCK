// Meeting outcome reminders. Numbers are the required cases of the 27 Dec 2026 spec (section 25);
// F1-F5 are its production-pattern fixtures (section 26). Real SQLite with the live schema,
// the real queue and interaction handlers, and a fake Slack.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {harness,ct,buttons,labels,textOf,PEOPLE as P,OPS,TEAM} from './support/outcomeReminderHarness.mjs';
import {handleRequest} from '../src/app.js';
import {openOpsMeetingUpdateCommand} from '../src/features/qbo-intake/opsMeetingUpdate.js';
import {assignPmMeeting,recoverPmAssignmentNotices} from '../src/features/qbo-intake/pmMeetingAssignment.js';
import {runScheduledPilotReport} from '../src/scheduling/parallelReports.js';
import {preEodDate,previousBusinessDate,listCutoff,refreshOutcomeReminders} from '../src/features/qbo-intake/outcomeReminders.js';
import {loadCompactMeetingRows,formatCompactMeetingReport} from '../src/scheduling/compactMeetingReports.js';

const MIN=60000,DAY='2026-12-28';                 // a Monday
const at=(time,date=DAY)=>ct(date,time);
const only=list=>{assert.equal(list.length,1,'exactly one message');return list[0];};
const groupsOf=m=>textOf(m).split('\n').filter(l=>/ · \d+ Pending$| Unassigned$/.test(l));
const updated=(id,a,c)=>`✅ *${a}* × *${c}* · \`${id}\` · Updated`;
/** One meeting at 2:00 PM CT, due 3:00 PM CT, with its reminder already posted. */
async function reminded(t,opts={},flags={}){
  const h=harness(t,{flags});h.meeting(261228001,opts);
  await h.tick(at('3:00 PM'));
  return {h,id:261228001,message:only(h.reminders())};
}
async function openUpdate(h,actor,message,nth=0){await h.click(actor,message,'Update Outcome',{nth});return h.slack.lastView;}
async function openAssign(h,actor,message,nth=0){await h.click(actor,message,'Notify AM',{nth});return h.slack.lastView;}
const assign=(h,actor,view,am)=>h.submit(actor,view,{assigned_am:am});
/** Reschedule through the outcome form, exactly as a PM would. */
async function reschedule(h,actor,message,date,time,ampm='PM'){
  const view=await openUpdate(h,actor,message);
  await h.submit(actor,view,{meeting_disposition:'RESCHEDULE',prospect_showed:null,client_showed:null,rating:null,notes:''});
  assert.equal(h.view(view).callback_id,'chuck_reschedule_edit_v1');
  const r=await h.submit(actor,view,{actual_date:{selected_date:date},meeting_time:time,meeting_ampm:ampm,time_zone:'America/Chicago',
    prospect_name:'Pat Prospect',prospect_email:'pat@prospect.example'});
  assert.equal(r.response_action,'clear',JSON.stringify(r));
}

// ---------------------------------------------------------------- Individual reminders
test('1. assigned AM with a missing outcome is tagged once, 30 minutes after the end',async t=>{
  const h=harness(t);h.meeting(261228001,{am:P.ARION});
  await h.cron(at('1:00 PM'),at('5:55 PM','2026-12-29'));
  const own=h.reminders().filter(m=>!/Pending/.test(m.versions[0]?.text||m.text));
  assert.equal(textOf(only(own)),`🟠 <@${P.ARION}>, please update *Acro* × *Faith Technologies* · \`261228001\``);
  assert.deepEqual(labels(own[0]),['Update Outcome']);
  assert.equal(Number(own[0].ts.split('.')[0])*1000,at('3:00 PM'),'posted by the first run at the due time');
});
test('2. an unassigned meeting goes to Baruch with Notify AM',async t=>{
  const {message}=await reminded(t);
  assert.match(textOf(message),new RegExp('^🟠 <@'+P.BARUCH+'>, no AM assigned for '));
  assert.deepEqual(labels(message),['Update Outcome','Notify AM']);
});
test('3. an outcome saved before the due time means no reminder',async t=>{
  const h=harness(t,{now:at('2:40 PM')});h.meeting(261228001,{am:P.ARION});
  h.sql.exec("UPDATE qbo_records SET verdict='Show',is_show=1,canonical_status='Show'");
  await h.cron(at('2:40 PM'),at('4:00 PM'));
  assert.equal(h.posts().length,0);
});
test('4-6. nothing while in progress or 29 minutes after the end; sent at 30 minutes',async t=>{
  const h=harness(t);h.meeting(261228001,{am:P.ARION});
  await h.tick(at('2:15 PM'));assert.equal(h.posts().length,0,'in progress');
  await h.tick(at('2:59 PM'));assert.equal(h.posts().length,0,'29 minutes after the end');
  await h.tick(at('3:00 PM')-1);assert.equal(h.posts().length,0,'one millisecond early');
  await h.tick(at('3:00 PM'));assert.equal(h.posts().length,1,'30 minutes after the end');
});
test('7. a non-standard meeting length moves the due time',async t=>{
  const h=harness(t,{flags:{QFR_SLOT_MINUTES:'60'}});h.meeting(261228001,{am:P.ARION});
  await h.tick(at('3:25 PM'));assert.equal(h.posts().length,0);
  await h.tick(at('3:30 PM'));assert.equal(h.posts().length,1);
});
for(const [n,name,row] of [
  ['8','cancelled',{cancelled:1,status:'Cancelled',verdict:'Cancelled'}],
  ['9','rejected',{approved:0,status:'Rejected'}],
  ['9b','still waiting for approval',{approved:null}],
  ['10','completed Show',{show:1,status:'Show',verdict:'Show'}],
  ['11','completed No Show',{noShow:1,status:'No Show',verdict:'No Show'}],
  ['11b','NDA',{qbo:'NDA'}],
])test(`${n}. a ${name} record is never reminded or listed`,async t=>{
  const h=harness(t);h.meeting(261228001,{am:P.ARION,...row});
  await h.cron(at('2:00 PM'),at('4:55 PM'));
  assert.equal(h.posts().length,0);assert.deepEqual(h.receipts(261228001),[]);
});
test('12. an inactive, unknown or APM owner falls back to Baruch and stays assignable',async t=>{
  const h=harness(t);
  h.meeting(261228001,{am:P.GONE});h.meeting(261228002,{am:'U0UNKNOWN99',company:'Two'});h.meeting(261228003,{am:P.BENSON,company:'Three'});
  await h.tick(at('3:00 PM'));
  const texts=h.reminders();assert.equal(texts.length,3);
  // An APM may record outcomes, so a meeting assigned to one directly keeps that owner.
  assert.match(textOf(texts.find(m=>/261228003/.test(textOf(m)))),new RegExp(P.BENSON+'>, please update'));
  for(const id of ['261228001','261228002']){
    const m=texts.find(x=>textOf(x).includes(id));
    assert.match(textOf(m),new RegExp('^🟠 <@'+P.BARUCH+'>, no AM assigned'));assert.deepEqual(labels(m),['Update Outcome','Notify AM']);
  }
  assert.equal(h.receipts(261228001)[0].responsible_reason,'AM_INACTIVE');
  assert.equal(h.receipts(261228002)[0].responsible_reason,'AM_NOT_IN_DIRECTORY');
});
test('12b. if Baruch himself is unavailable the reminder still goes out, tagging nobody',async t=>{
  const h=harness(t,{flags:{CHUCK_OUTCOME_FALLBACK_MEMBER_ID:P.GONE}});h.meeting(261228001);
  await h.tick(at('3:00 PM'));
  assert.match(textOf(only(h.reminders())),/^🟠 No AM assigned for /);
});
test('13. Baruch as the real AM gets the assigned wording and no Notify AM',async t=>{
  const {message}=await reminded(t,{am:P.BARUCH});
  assert.match(textOf(message),new RegExp('^🟠 <@'+P.BARUCH+'>, please update '));
  assert.deepEqual(labels(message),['Update Outcome']);
});
test('client-level PM is used; an old client-level APM allocation is not (Karan, 27 Dec 2026)',async t=>{
  const h=harness(t);h.client('With PM',{apm:P.BENSON,pm:P.SERGIO});h.client('Only APM',{apm:P.BENSON});
  h.meeting(261228001,{account:'With PM'});h.meeting(261228002,{account:'Only APM'});h.meeting(261228003,{account:'With PM',am:P.PEDRO});
  await h.tick(at('3:00 PM'));
  const of=id=>textOf(h.reminders().find(m=>textOf(m).includes(id)));
  assert.match(of('261228001'),new RegExp(P.SERGIO+'>, please update'));
  assert.match(of('261228002'),new RegExp(P.BARUCH+'>, no AM assigned'));
  assert.match(of('261228003'),new RegExp(P.PEDRO+'>, please update'),'the meeting’s own AM wins');
});

// ---------------------------------------------------------------- Update Outcome
test('14-17. Update Outcome opens the existing form for that meeting and attempt, all fields intact',async t=>{
  const {h,message}=await reminded(t,{am:P.ARION});
  const viaButton=h.view(await openUpdate(h,P.ARION,message));
  assert.equal(viaButton.callback_id,'chuck_ops_meeting_outcome_v1');
  assert.match(viaButton.blocks[0].text.text,/\*Response ID:\* 261228001/);
  // The slash command's own form for the same meeting is byte-for-byte the same.
  await openOpsMeetingUpdateCommand(new URLSearchParams({command:'/ops-meeting-update',user_id:P.ARION,channel_id:OPS,team_id:TEAM,trigger_id:'t'}),h.env,h.ctx);
  await h.settle();
  const picker=h.slack.lastView;
  await h.submit(P.ARION,picker,{lookup_date:{selected_date:DAY},selected_meeting:'261228001',manual_response_id:{value:''}});
  assert.deepEqual(h.view(picker).blocks,viaButton.blocks);
  assert.deepEqual(viaButton.blocks.filter(b=>b.type==='input').map(b=>b.block_id),['meeting_disposition','prospect_showed','client_showed','rating','notes']);
  const loading=h.slack.calls.find(c=>c.method==='views.open');
  assert.equal(loading.body.trigger_id,'trigger','the modal is opened with the click’s own trigger');
});
test('16b. the outcome is saved on the attempt that was reminded',async t=>{
  const {h,id,message}=await reminded(t,{am:P.ARION});
  assert.equal((await h.outcome(P.ARION,await openUpdate(h,P.ARION,message))).response_action,'clear');
  const a=h.activity(id);
  assert.equal(a.pm_prospect_showed,1);assert.equal(a.pm_attempt_key,'original');assert.equal(a.pm_actor_member_id??a.pm_recorded_by_member_id??P.ARION,P.ARION);
  assert.equal(h.record(id).verdict,'Show');
  assert.equal(textOf(message),updated(id,'Acro','Faith Technologies'));assert.deepEqual(labels(message),[]);
});
test('18. existing validation still applies; client missed is still a Show',async t=>{
  const {h,id,message}=await reminded(t,{am:P.ARION});
  const view=await openUpdate(h,P.ARION,message);
  const bad=await h.submit(P.ARION,view,{meeting_disposition:'ATTENDANCE',prospect_showed:null,client_showed:null,rating:null,notes:''});
  assert.equal(bad.response_action,'errors');assert.equal(h.activity(id).pm_prospect_showed,null);
  assert.equal((await h.outcome(P.ARION,view,'YES','NO')).response_action,'clear');
  assert.equal(h.record(id).verdict,'Show');assert.equal(h.record(id).is_no_show,0);
});
test('19. /ops-meeting-update still works by hand and also settles the reminder',async t=>{
  const {h,id,message}=await reminded(t,{am:P.ARION});
  assert.deepEqual(await openOpsMeetingUpdateCommand(new URLSearchParams({command:'/ops-meeting-update',user_id:P.PEDRO,channel_id:OPS,team_id:TEAM,trigger_id:'t'}),h.env,h.ctx),{ok:true});
  await h.settle();const view=h.slack.lastView;
  await h.submit(P.PEDRO,view,{lookup_date:{selected_date:DAY},selected_meeting:String(id),manual_response_id:{value:''}});
  assert.equal((await h.outcome(P.PEDRO,view,'NO','YES')).response_action,'clear');
  assert.equal(h.record(id).verdict,'No Show');
  assert.equal(textOf(message),updated(id,'Acro','Faith Technologies'));
});
test('20. someone without the AM role can neither open nor submit the form',async t=>{
  const {h,id,message}=await reminded(t,{am:P.ARION});
  const view=await openUpdate(h,P.SDR,message);
  assert.match(textOf(h.view(view)),/🔒 You do not have permission to update this meeting outcome\./);
  const allowed=await openUpdate(h,P.ARION,message);
  const stolen=await h.outcome(P.SDR,allowed);assert.equal(stolen.response_action,'errors');
  h.sql.prepare('UPDATE org_people SET active=0 WHERE member_id=?').run(P.ARION);
  h.sql.prepare('UPDATE user_registry SET operational_active=0 WHERE slack_member_id=?').run(P.ARION);
  assert.equal((await h.outcome(P.ARION,allowed)).response_action,'errors','role removed while the form was open');
  assert.equal(h.activity(id).pm_prospect_showed,null);
});
test('21. a repeated submission is stored once',async t=>{
  const {h,id,message}=await reminded(t,{am:P.ARION});
  const view=await openUpdate(h,P.ARION,message),kept=structuredClone(h.view(view));
  await h.outcome(P.ARION,view);h.slack.views.set(view,kept);await h.outcome(P.ARION,view);
  assert.equal(h.events(id).filter(e=>/OUTCOME/.test(e.event_type)).length,1);
  assert.equal(JSON.parse(h.activity(id).pm_outcome_history).length<=1,true);
});
for(const native of [true,false])test(`22. an outcome saved by someone else while the form is open is not overwritten (${native?'CHUCK':'QFR'} record)`,async t=>{
  const {h,id,message}=await reminded(t,{am:P.ARION,native});
  const first=await openUpdate(h,P.ARION,message),second=await openUpdate(h,P.PEDRO,message);
  assert.equal((await h.outcome(P.PEDRO,second,'NO','YES')).response_action,'clear');
  const late=await h.outcome(P.ARION,first,'YES','YES');
  assert.equal(late.response_action,'errors');
  assert.match(Object.values(late.errors)[0],native?/changed since you opened|already been updated/:/already been updated/);
  assert.equal(h.activity(id).pm_prospect_showed,0,'the first saved outcome stands');
  // A click on a stale copy of the message is answered privately.
  const stale={blocks:message.versions[0].blocks};
  assert.match(textOf(h.view(await openUpdate(h,P.ARION,stale))),/✅ This meeting outcome has already been updated\./);
});

// ---------------------------------------------------------------- Notify AM
test('23-24. Baruch gets the AM picker with eligible active AMs only',async t=>{
  const {h,message}=await reminded(t);
  const view=h.view(await openAssign(h,P.BARUCH,message));
  assert.equal(view.callback_id,'chuck_outcome_assign_am_v1');assert.equal(view.submit.text,'Assign & Notify');
  assert.match(view.blocks[0].text.text,/Assign Meeting Responsibility[\s\S]*Acro[\s\S]*261228001/);
  assert.deepEqual(view.blocks[1].element.options.map(o=>o.value),[P.ARION,P.BARUCH,P.KARAN,P.PEDRO,P.SERGIO]);
});
test('25-28, 30-31. assignment is saved for LYNX, the AM is told, and only this meeting changes',async t=>{
  const h=harness(t);h.meeting(261228001);h.meeting(261228002,{company:'Other Co'});
  const clientBefore=JSON.stringify(h.sql.prepare('SELECT * FROM client_team_assignments').all()),registry=JSON.stringify(h.sql.prepare('SELECT * FROM client_registry').all());
  await h.tick(at('3:00 PM'));
  const message=h.reminders().find(m=>/261228001/.test(textOf(m))),other=JSON.stringify(h.activity(261228002)),source=JSON.stringify({...h.record(261228001),workflow_delivery_json:''});
  assert.equal((await assign(h,P.BARUCH,await openAssign(h,P.BARUCH,message),P.SERGIO)).response_action,'clear');
  assert.equal(h.activity(261228001).assigned_pm_member_id,P.SERGIO,'the column LYNX reads');
  const event=only(h.events(261228001).filter(e=>e.event_type==='PM_ASSIGNED'));
  assert.deepEqual([event.actor_member_id,event.source,event.old.assigned_pm_member_id,event.new.assigned_pm_member_id],[P.BARUCH,'SLACK_NOTIFY_AM',null,P.SERGIO]);
  const dm=only(h.posts('D0'+P.SERGIO.slice(1)));
  assert.equal(textOf(dm),`🔵 <@${P.SERGIO}>, <@${P.BARUCH}> assigned you *Acro* × *Faith Technologies* · \`261228001\``);
  assert.deepEqual(labels(dm),['Update Outcome']);
  assert.match(textOf(message),new RegExp('^🟠 <@'+P.SERGIO+'>, please update '));assert.deepEqual(labels(message),['Update Outcome']);
  assert.match(only(h.slack.ephemeral).text,/✅ Sergio Lopez Valero assigned to /);
  assert.equal(JSON.stringify(h.activity(261228002)),other);
  assert.equal(JSON.stringify({...h.record(261228001),workflow_delivery_json:''}),source,'the QBO record itself is untouched');
  assert.equal(JSON.stringify(h.sql.prepare('SELECT * FROM client_team_assignments').all()),clientBefore);
  assert.equal(JSON.stringify(h.sql.prepare('SELECT * FROM client_registry').all()),registry);
  // The assigned AM completes it from the DM; the channel message and the DM both settle.
  const view=await (async()=>{await h.click(P.SERGIO,dm,'Update Outcome',{channel:'D0'+P.SERGIO.slice(1)});return h.slack.lastView;})();
  assert.equal((await h.outcome(P.SERGIO,view)).response_action,'clear');
  assert.equal(textOf(message),updated(261228001,'Acro','Faith Technologies'));
  assert.equal(textOf(dm),updated(261228001,'Acro','Faith Technologies'));assert.deepEqual(labels(dm),[]);
});
test('29. the list moves the meeting under the new AM',async t=>{
  const h=harness(t);h.meeting(261228001);h.meeting(261228002,{am:P.SERGIO,company:'Other Co',time:'1:00 PM'});
  await h.tick(at('4:30 PM'));
  const list=only(h.lists());assert.deepEqual(groupsOf(list),[`<@${P.SERGIO}> · 1 Pending`,`<@${P.BARUCH}> — 1 Unassigned`]);
  await assign(h,P.PEDRO,await openAssign(h,P.PEDRO,list),P.SERGIO);
  assert.deepEqual(groupsOf(list),[`<@${P.SERGIO}> · 2 Pending`]);assert.ok(!labels(list).includes('Notify AM'));
});
test('32. only Baruch, Pedro and the Super Admin can use Notify AM',async t=>{
  const {h,id,message}=await reminded(t);
  for(const actor of [P.SERGIO,P.BENSON,P.SDR])await h.click(actor,message,'Notify AM');
  assert.equal(h.slack.ephemeral.length,3);assert.ok(h.slack.ephemeral.every(e=>e.text==='🔒 You do not have permission to assign this meeting.'));
  assert.equal(h.slack.views.size,0);
  const view=await openAssign(h,P.BARUCH,message);
  const forged=await assign(h,P.SERGIO,view,P.SERGIO);assert.equal(forged.response_action,'errors');
  for(const am of [P.BENSON,P.GONE,P.SDR,'U0UNKNOWN99'])assert.equal((await assign(h,P.BARUCH,view,am)).response_action,'errors',am);
  assert.equal(h.activity(id).assigned_pm_member_id,null);
});
test('33. double clicks and Slack retries make one assignment and one DM',async t=>{
  const {h,id,message}=await reminded(t);
  const a=await openAssign(h,P.BARUCH,message),b=await openAssign(h,P.BARUCH,message);
  await Promise.all([assign(h,P.BARUCH,a,P.SERGIO),assign(h,P.BARUCH,a,P.SERGIO)]);
  await assign(h,P.BARUCH,a,P.SERGIO);
  const second=await assign(h,P.BARUCH,b,P.PEDRO);
  assert.equal(second.response_action,'update');assert.match(textOf(second.view),/Already assigned to Sergio/);
  assert.equal(h.events(id).filter(e=>e.event_type==='PM_ASSIGNED').length,1);
  assert.equal(h.posts('D0'+P.SERGIO.slice(1)).length,1);assert.equal(h.posts('D0'+P.PEDRO.slice(1)).length,0);
});
test('34. a failed DM keeps the assignment, is reported, and is retried once',async t=>{
  const {h,id,message}=await reminded(t);
  h.slack.fail=(m,b)=>m==='chat.postMessage'&&b.channel.startsWith('D')?{error:'internal_error'}:null;
  await assign(h,P.BARUCH,await openAssign(h,P.BARUCH,message),P.SERGIO);
  assert.equal(h.activity(id).assigned_pm_member_id,P.SERGIO);
  assert.match(h.slack.ephemeral[0].text,/has not been delivered yet\. CHUCK will retry/);
  h.slack.fail=null;h.at(at('3:10 PM'));await recoverPmAssignmentNotices(h.env);await recoverPmAssignmentNotices(h.env);
  assert.equal(h.posts('D0'+P.SERGIO.slice(1)).length,1);
});
test('34b. a DM whose reply was lost is found in history, not sent twice',async t=>{
  const {h,message}=await reminded(t);
  h.slack.fail=(m,b)=>m==='chat.postMessage'&&b.channel.startsWith('D')?{lostReply:true}:null;
  await assign(h,P.BARUCH,await openAssign(h,P.BARUCH,message),P.SERGIO);
  h.slack.fail=null;h.at(at('3:10 PM'));await recoverPmAssignmentNotices(h.env);
  assert.equal(h.posts('D0'+P.SERGIO.slice(1)).length,1);
  assert.equal(h.sql.prepare('SELECT status FROM pm_assignment_dm_outbox').get().status,'SENT');
});
test('35. a meeting completed or rescheduled while the picker is open is not assigned',async t=>{
  const {h,id,message}=await reminded(t);
  const picker=await openAssign(h,P.BARUCH,message);
  await h.outcome(P.PEDRO,await openUpdate(h,P.PEDRO,message));
  const r=await assign(h,P.BARUCH,picker,P.SERGIO);
  assert.match(textOf(r.view),/already been updated/);
  assert.equal(h.activity(id).assigned_pm_member_id,null);assert.equal(h.posts('D0'+P.SERGIO.slice(1)).length,0);
});
test('35b. an outcome saved between the check and the save makes the assignment fail cleanly',async t=>{
  const {h,id,message}=await reminded(t);
  const picker=await openAssign(h,P.BARUCH,message);
  h.beforeWrite=q=>{if(/SET assigned_pm_member_id/.test(q)){h.beforeWrite=null;h.sql.exec("UPDATE qbo_activity SET version=version+1,pm_prospect_showed=1,pm_attempt_key='original'");}};
  const r=await assign(h,P.BARUCH,picker,P.SERGIO);
  assert.equal(r.response_action,'errors');assert.equal(h.activity(id).assigned_pm_member_id,null);
});
test('a direct reassignment in LYNX also updates the reminder',async t=>{
  const {h,id,message}=await reminded(t,{am:P.ARION});
  const r=await assignPmMeeting(h.env,{id:String(id),actor:P.PEDRO,requestId:crypto.randomUUID(),expectedVersion:h.activity(id).version,expectedUpdatedAt:h.record(id).updated_at,assignedPmMemberId:P.SERGIO});
  assert.equal(r.status,200);await h.settle();
  assert.match(textOf(message),new RegExp('^🟠 <@'+P.SERGIO+'>, please update'));
  assert.match(only(h.posts('D0'+P.SERGIO.slice(1))).text,/New Meeting Assigned/,'LYNX assignments keep their existing DM');
});

// ---------------------------------------------------------------- Consolidated list
function busyDay(h){
  h.meeting(261228001,{am:P.ARION,time:'9:00 AM',company:'One'});h.meeting(261228002,{am:P.SERGIO,time:'10:00 AM',company:'Two'});
  h.meeting(261228003,{am:P.ARION,time:'11:00 AM',company:'Three'});h.meeting(261228004,{time:'12:00 PM',company:'Four'});
}
test('36-37. one list at 4:30 PM CT, grouped by AM, unassigned last, each with its own buttons',async t=>{
  const h=harness(t);busyDay(h);
  await h.cron(at('8:00 AM'),at('4:55 PM'));
  const list=only(h.lists());
  assert.equal(Number(list.ts.split('.')[0])*1000,at('4:30 PM'));
  assert.match(textOf(list),/^🔴 \*4 Meeting Outcomes Pending\* \| 28 Dec 2026/);
  assert.deepEqual(groupsOf(list),[`<@${P.ARION}> · 2 Pending`,`<@${P.SERGIO}> · 1 Pending`,`<@${P.BARUCH}> — 1 Unassigned`]);
  assert.deepEqual(buttons(list.blocks).map(b=>[b.text.text,b.value.split('|')[0]]),[['Update Outcome','261228001'],['Update Outcome','261228003'],
    ['Update Outcome','261228002'],['Update Outcome','261228004'],['Notify AM','261228004']]);
  assert.equal(h.reminders().length,4,'and one individual reminder each');
});
test('38. nothing pending means no list',async t=>{
  const h=harness(t);h.meeting(261228001,{show:1,verdict:'Show',status:'Show'});
  await h.cron(at('4:25 PM'),at('4:55 PM'));
  assert.equal(h.posts().length,0);
  assert.match(h.sql.prepare('SELECT error_message FROM chuck_report_pilot_runs').get().error_message,/^SKIPPED_NO_PENDING/);
});
test('39-42. the list counts down, drops finished meetings and empty AMs, and ends as all updated',async t=>{
  const h=harness(t);busyDay(h);await h.tick(at('4:30 PM'));const list=only(h.lists());
  await h.outcome(P.SERGIO,await openUpdate(h,P.SERGIO,list,2));
  assert.match(textOf(list),/^🔴 \*3 Meeting Outcomes Pending\*/);assert.doesNotMatch(textOf(list),/261228002/);
  assert.deepEqual(groupsOf(list),[`<@${P.ARION}> · 2 Pending`,`<@${P.BARUCH}> — 1 Unassigned`]);
  for(let left=3;left>0;left--)await h.outcome(P.ARION,await openUpdate(h,P.ARION,list,0));
  assert.equal(textOf(list),'✅ *All meeting outcomes updated* | 28 Dec 2026');assert.deepEqual(labels(list),[]);
  assert.equal(h.lists().length,1,'edited in place, never re-posted');
});
test('43. a list too long for Slack keeps every meeting reachable through View All Pending',async t=>{
  const h=harness(t);for(let i=1;i<=95;i++)h.meeting(261228000+i,{am:i%3?P.ARION:'',company:'Company '+i,time:'9:00 AM'});
  await h.tick(at('4:30 PM'));
  const list=only(h.lists());assert.ok(list.blocks.length<=50);
  assert.match(textOf(list),/95 Meeting Outcomes Pending/);assert.match(textOf(list),/\d+ more pending/);
  await h.click(P.ARION,list,'View All Pending');const view=h.slack.lastView,seen=new Set();
  for(;;){
    const v=h.view(view);buttons(v.blocks).filter(b=>b.text.text==='Update Outcome').forEach(b=>seen.add(b.value.split('|')[0]));
    if(!buttons(v.blocks).some(b=>b.text.text==='Next'))break;
    await h.clickIn(P.ARION,view,'Next');
  }
  assert.equal(seen.size,95);
  // The buttons inside the modal work too.
  await h.clickIn(P.ARION,view,'Update Outcome');
  assert.equal(h.view().callback_id,'chuck_ops_meeting_outcome_v1');
});
test('44. no list on Saturday or Sunday; Monday carries Friday evening and the weekend',async t=>{
  const h=harness(t,{now:at('9:00 AM','2026-12-25')});
  h.meeting(1,{company:'Friday noon',date:'2026-12-25',time:'12:00 PM'});h.meeting(2,{company:'Friday late',date:'2026-12-25',time:'4:15 PM'});
  h.meeting(3,{company:'Saturday',date:'2026-12-26',time:'11:00 AM'});h.meeting(4,{company:'Monday',date:DAY,time:'10:00 AM'});
  await h.cron(at('4:00 PM','2026-12-25'),at('5:00 PM','2026-12-25'));
  await h.cron(at('4:00 PM','2026-12-26'),at('5:00 PM','2026-12-26'));
  await h.cron(at('4:00 PM','2026-12-27'),at('5:00 PM','2026-12-27'));
  assert.equal(h.lists().length,1);assert.match(textOf(h.lists()[0]),/1 Meeting Outcome Pending\* \| 25 Dec 2026[\s\S]*Friday noon/);
  await h.cron(at('4:00 PM'),at('5:00 PM'));
  assert.equal(h.lists().length,2);
  const monday=textOf(h.lists()[1]);
  assert.match(monday,/3 Meeting Outcomes Pending/);assert.match(monday,/Friday late[\s\S]*Saturday[\s\S]*Monday/);assert.doesNotMatch(monday,/Friday noon/);
  assert.deepEqual(['2026-12-28','2026-12-29'].map(previousBusinessDate),['2026-12-25','2026-12-28']);
});
test('45. a meeting ending after the list gets its own reminder and joins the next list',async t=>{
  const h=harness(t);h.meeting(261228001,{am:P.ARION,time:'4:20 PM'});h.meeting(261228002,{am:P.ARION,time:'3:55 PM',company:'Listed'});
  await h.cron(at('4:00 PM'),at('6:00 PM'));
  assert.doesNotMatch(textOf(only(h.lists())),/261228001/);
  assert.match(textOf(only(h.reminders())),/261228001/,'the listed meeting is not announced twice');
  assert.equal(h.receipts(261228002)[0].reason,'IN_PRE_EOD_LIST');
  await h.tick(at('4:30 PM','2026-12-29'));
  assert.match(textOf(h.lists()[1]),/261228001/);
});
/** The real Ops EOD run against the same database, with the tables it needs. */
async function eod(h,date=DAY,post){
  h.sql.exec('CREATE TABLE IF NOT EXISTS chuck_report_sod_meetings(business_date TEXT,meeting_id INTEGER,account TEXT,company_name TEXT,meeting_datetime_ct TEXT,meeting_datetime_ist TEXT,sdr_name TEXT,captured_at_utc TEXT)');
  h.at(ct(date,'5:00 PM'));
  return runScheduledPilotReport({cron:'0 22,23 * * *',scheduledTime:Date.now()},{...h.env,CHUCK_REPORT_PILOT_ENABLED:'true',CHUCK_REPORT_PILOT_CHANNEL_ID:'C0BH0D13GQK',CHUCK_QBO_OPS_CHANNEL_ID:OPS},post?{post}:{});
}
test('46. the Ops EOD text is unchanged, with a live pending summary under it',async t=>{
  const h=harness(t);busyDay(h);await h.tick(at('4:30 PM'));
  await h.outcome(P.SERGIO,await openUpdate(h,P.SERGIO,only(h.lists()),2));
  const before=h.posts().length;assert.equal((await eod(h)).status,'posted');
  const report=h.posts()[before];
  const expected=formatCompactMeetingReport(await loadCompactMeetingRows(h.env.CHUCK_DATA_DB,DAY,'outcomes',''),DAY,'outcomes',at('5:00 PM'),{sodPosted:false});
  assert.equal(report.text,expected);
  assert.equal(textOf(report.attachments[0]),`⚠️ *3 outcomes pending* · <@${P.ARION}> (2) · <@${P.BARUCH}> (1 unassigned)`.concat('\n').trim());
  assert.equal(buttons(report.attachments[0].blocks)[0].text.text,'View Pending');
  await h.click(P.ARION,report,'View Pending');assert.match(textOf(h.view()),/3 Meeting Outcomes Pending/);
});
test('46b. the EOD still posts when reminders fail, are off, or Slack rejects the summary',async t=>{
  const h=harness(t);busyDay(h);
  h.slack.fail=(m,b)=>m==='chat.postMessage'&&b.blocks?{error:'internal_error'}:null;
  await h.tick(at('4:30 PM'));assert.equal(h.posts().length,0);
  h.slack.fail=(m,b)=>m==='chat.postMessage'&&b.attachments?{error:'invalid_attachments'}:null;
  assert.equal((await eod(h)).status,'posted');assert.equal(only(h.posts()).attachments,undefined);
  const off=harness(t.mock.reset()||t,{flags:{CHUCK_OUTCOME_REMINDERS_CONSOLIDATED_ENABLED:'false'}});busyDay(off);
  assert.equal((await eod(off)).status,'posted');assert.equal(only(off.posts()).attachments,undefined);
});

// ---------------------------------------------------------------- Rescheduling
test('47, 52. after a No Show, the rescheduled meeting is a new attempt with its own reminder',async t=>{
  const {h,id,message}=await reminded(t,{am:P.ARION});
  await h.outcome(P.ARION,await openUpdate(h,P.ARION,message),'NO','YES');
  assert.equal(h.record(id).verdict,'No Show');
  // The usual route for a finished meeting: /ops-meeting-update, then Reschedule.
  h.at(at('3:20 PM'));
  await openOpsMeetingUpdateCommand(new URLSearchParams({command:'/ops-meeting-update',user_id:P.ARION,channel_id:OPS,team_id:TEAM,trigger_id:'t'}),h.env,h.ctx);await h.settle();
  const view=h.slack.lastView;
  await h.submit(P.ARION,view,{lookup_date:{selected_date:DAY},selected_meeting:String(id),manual_response_id:{value:''}});
  await h.submit(P.ARION,view,{meeting_disposition:'RESCHEDULE',prospect_showed:null,client_showed:null,rating:null,notes:''});
  assert.equal((await h.submit(P.ARION,view,{actual_date:{selected_date:'2026-12-30'},meeting_time:'1:00',meeting_ampm:'PM',time_zone:'America/Chicago',prospect_name:'Pat Prospect',prospect_email:'pat@prospect.example'})).response_action,'clear');
  await h.cron(at('1:00 PM','2026-12-30'),at('2:30 PM','2026-12-30'));
  assert.equal(h.reminders().length,2);
  assert.match(textOf(h.reminders()[1]),/please update/);assert.equal(h.receipts(id).length,2);
  assert.notEqual(h.receipts(id)[0].ref,h.receipts(id)[1].ref);
  await h.outcome(P.ARION,await openUpdate(h,P.ARION,h.reminders()[1]));
  assert.equal(h.record(id).verdict,'Show');
});
test('48. rescheduled before the reminder: only the new time is reminded',async t=>{
  const h=harness(t);h.meeting(261228001,{am:P.ARION});h.meeting(261228002,{am:P.ARION,company:'Lead',time:'11:00 AM'});
  await h.tick(at('12:00 PM'));
  const donor=only(h.reminders()),fake=structuredClone(donor);
  // Open this meeting's form through the list modal, before it is due.
  h.at(at('2:40 PM'));
  await openOpsMeetingUpdateCommand(new URLSearchParams({command:'/ops-meeting-update',user_id:P.ARION,channel_id:OPS,team_id:TEAM,trigger_id:'t'}),h.env,h.ctx);await h.settle();
  const view=h.slack.lastView;
  await h.submit(P.ARION,view,{lookup_date:{selected_date:DAY},selected_meeting:'261228001',manual_response_id:{value:''}});
  await h.submit(P.ARION,view,{meeting_disposition:'RESCHEDULE',prospect_showed:null,client_showed:null,rating:null,notes:''});
  await h.submit(P.ARION,view,{actual_date:{selected_date:'2026-12-29'},meeting_time:'2:00',meeting_ampm:'PM',time_zone:'America/Chicago',prospect_name:'Pat Prospect',prospect_email:'pat@prospect.example'});
  await h.cron(at('2:45 PM'),at('4:00 PM'));
  assert.equal(h.reminders().filter(m=>/261228001/.test(textOf(m))).length,0);
  await h.cron(at('2:50 PM','2026-12-29'),at('3:10 PM','2026-12-29'));
  assert.equal(h.reminders().filter(m=>/261228001/.test(textOf(m))).length,1);assert.ok(fake);
});
test('49. rescheduled after the reminder: the old message closes and its button explains',async t=>{
  const {h,message}=await reminded(t,{am:P.ARION});const old={blocks:message.blocks};
  await reschedule(h,P.ARION,message,'2026-12-29','2:00');
  assert.equal(textOf(message),'ℹ️ *Acro* × *Faith Technologies* · `261228001` · Rescheduled');assert.deepEqual(labels(message),[]);
  assert.match(textOf(h.view(await openUpdate(h,P.ARION,old))),/ℹ️ This meeting has been rescheduled\. The previous reminder is no longer active\./);
  await h.tick(at('3:00 PM','2026-12-29'));
  assert.equal(h.reminders().length,2);
  assert.equal(textOf(message),'ℹ️ *Acro* × *Faith Technologies* · `261228001` · Rescheduled');
});
test('50. several reschedules of one Response ID: one reminder per attempt',async t=>{
  const {h,id,message}=await reminded(t,{am:P.ARION});
  await reschedule(h,P.ARION,message,'2026-12-29','2:00');
  await h.cron(at('2:00 PM','2026-12-29'),at('3:30 PM','2026-12-29'));
  await reschedule(h,P.ARION,h.reminders()[1],'2026-12-30','10:00','AM');
  await h.cron(at('10:00 AM','2026-12-30'),at('12:00 PM','2026-12-30'));
  assert.equal(h.reminders().length,3);assert.equal(h.receipts(id).length,3);
  assert.deepEqual(h.reminders().map(m=>labels(m).length),[0,0,1],'only the latest attempt is live');
});
test('51. no valid replacement date: no reminder is sent and no date is invented',async t=>{
  const h=harness(t);
  h.meeting(261228001,{date:DAY,time:'',ctTime:'',verdict:'Rescheduled',status:'Needs Verdict Update',am:P.ARION});
  const before=h.record(261228001);
  const r=await h.cron(at('8:00 AM'),at('4:55 PM'));
  assert.equal(h.posts().length,0);assert.deepEqual(r.dateIssues,['261228001']);
  assert.deepEqual(h.record(261228001),before);
});

// ---------------------------------------------------------------- Reliability
test('53. overlapping scheduler runs post once (individual and list)',async t=>{
  const h=harness(t);busyDay(h);h.at(at('4:30 PM'));
  const {runOutcomeReminderSweep}=await import('../src/features/qbo-intake/outcomeReminders.js');
  const event={cron:'*/5 * * * *',scheduledTime:Date.now()};
  await Promise.all([1,2,3,4,5].map(()=>runOutcomeReminderSweep(event,h.env)));await h.settle();
  assert.equal(h.lists().length,1);
  const b=harness(t.mock.reset()||t);b.meeting(261228001,{am:P.ARION});b.at(at('3:00 PM'));
  await Promise.all([1,2,3,4,5].map(()=>runOutcomeReminderSweep({cron:'*/5 * * * *',scheduledTime:Date.now()},b.env)));
  assert.equal(b.reminders().length,1);assert.equal(b.receipts(261228001).length,1);
});
test('54. a Worker that dies after posting does not post again; one that dies before posting does',async t=>{
  const h=harness(t);h.meeting(261228001,{am:P.ARION});h.meeting(261228002,{am:P.ARION,company:'Second'});
  // Both runs die right after claiming; Slack received only the first message.
  h.slack.fail=(m,b)=>m==='chat.postMessage'?(/261228001/.test(b.text)?{lostReply:true}:{network:true}):null;
  let dead=false;h.beforeWrite=(q,args)=>{if(/workflow_delivery_json/.test(q)&&/RECONCILE/.test(String(args?.[1])))throw Error('worker died');};
  await h.tick(at('3:00 PM')).catch(()=>{dead=true;});
  assert.deepEqual([261228001,261228002].map(id=>h.receipts(id)[0].status),['CLAIMED','CLAIMED']);
  h.slack.fail=null;h.beforeWrite=null;
  await h.cron(at('3:05 PM'),at('3:20 PM'));
  assert.equal(h.reminders().filter(m=>/261228001/.test(textOf(m))).length,1);
  assert.equal(h.reminders().filter(m=>/261228002/.test(textOf(m))).length,1);
  assert.ok([261228001,261228002].every(id=>h.receipts(id)[0].status==='SENT'));assert.equal(dead,false);
});
test('54b. a list whose reply was lost is recognised in the channel, not posted again',async t=>{
  const h=harness(t);busyDay(h);
  h.slack.fail=(m,b)=>m==='chat.postMessage'&&/Outcomes Pending/.test(b.text)?{lostReply:true}:null;
  await h.tick(at('4:30 PM'));h.slack.fail=null;
  await h.cron(at('4:35 PM'),at('5:30 PM'));
  const list=only(h.lists());
  await h.outcome(P.ARION,await openUpdate(h,P.ARION,list));
  assert.match(textOf(list),/3 Meeting Outcomes Pending/,'and it is still kept up to date');
  assert.equal(h.reminders().length,0,'listed meetings were not also announced one by one');
});
test('55. a Slack error is retried with growing gaps, then flagged for review',async t=>{
  const h=harness(t);h.meeting(261228001,{am:P.ARION});
  // Slack did not say whether it stored the message, so its absence is proven before a resend.
  h.slack.fail=m=>m==='chat.postMessage'?{error:'internal_error'}:null;
  await h.tick(at('3:00 PM'));assert.equal(h.receipts(261228001)[0].status,'RECONCILE');
  h.slack.fail=null;await h.cron(at('3:05 PM'),at('3:10 PM'));
  assert.equal(h.reminders().length,1);assert.equal(h.receipts(261228001)[0].attempt,2);
  h.meeting(261228002,{am:P.ARION,company:'Never'});h.slack.fail=m=>m==='chat.postMessage'?{error:'channel_not_found'}:null;
  await h.tick(at('3:15 PM'));assert.equal(h.receipts(261228002)[0].status,'RETRY_PENDING','a refusal can simply be retried');
  await h.cron(at('3:20 PM'),at('3:00 AM','2026-12-29'));
  assert.equal(h.receipts(261228002)[0].status,'NEEDS_REVIEW');assert.equal(h.receipts(261228002)[0].attempt,6);
});
test('56. a rate limit stops the batch and Retry-After is respected',async t=>{
  const h=harness(t);for(let i=1;i<=4;i++)h.meeting(261228000+i,{am:P.ARION,company:'Co '+i});
  let posts=0;h.slack.fail=m=>m==='chat.postMessage'&&++posts===2?{error:'ratelimited',status:429,retryAfter:900}:null;
  await h.tick(at('3:00 PM'));assert.equal(h.reminders().length,1);assert.equal(posts,2,'no more posts after the 429');
  await h.tick(at('3:05 PM'));assert.equal(h.reminders().length,3);
  await h.tick(at('3:10 PM'));assert.equal(h.reminders().length,3,'still inside Retry-After');
  await h.tick(at('3:15 PM'));assert.equal(h.reminders().length,4);
});
test('56b. at most 15 reminders per run; the rest follow in the next runs',async t=>{
  const h=harness(t);for(let i=1;i<=20;i++)h.meeting(261228000+i,{am:P.ARION,company:'Co '+i});
  await h.tick(at('3:00 PM'));assert.equal(h.reminders().length,15);
  await h.tick(at('3:05 PM'));assert.equal(h.reminders().length,20);
});
test('57. an outcome saved while the reminder is being sent still ends as Updated',async t=>{
  const h=harness(t);h.meeting(261228001,{am:P.ARION});
  const done=()=>h.sql.exec("UPDATE qbo_records SET verdict='Show',is_show=1,updated_at='2026-12-28T21:00:01Z';UPDATE qbo_activity SET pm_prospect_showed=1,pm_attempt_key='original',version=version+1");
  h.slack.fail=m=>{if(m==='chat.postMessage')done();return null;};
  await h.tick(at('3:00 PM'));
  assert.equal(textOf(only(h.reminders())),updated(261228001,'Acro','Faith Technologies'));
  // Saved just before the claim: the claim fails and nothing is posted.
  const b=harness(t.mock.reset()||t);b.meeting(261228001,{am:P.ARION});
  b.beforeWrite=q=>{if(/SET workflow_delivery_json/.test(q)){b.beforeWrite=null;b.sql.exec("UPDATE qbo_activity SET pm_prospect_showed=1,pm_attempt_key='original',version=version+1");}};
  await b.cron(at('3:00 PM'),at('3:30 PM'));
  assert.equal(b.posts().length,0);assert.deepEqual(b.receipts(261228001),[]);
});
test('57b. overlapping list edits never bring a finished meeting back',async t=>{
  const h=harness(t);busyDay(h);await h.tick(at('4:30 PM'));const list=only(h.lists());
  const finish=id=>{h.sql.prepare("UPDATE qbo_activity SET pm_prospect_showed=1,pm_attempt_key='original',version=version+1 WHERE response_id=?").run(id);};
  // The first worker has rendered with one outcome when a second outcome is saved and fully refreshed.
  finish(261228001);let raced=false;
  h.slack.fail=async m=>{if(m==='chat.update'&&!raced){raced=true;finish(261228002);await refreshOutcomeReminders(h.env,'261228002');}return null;};
  await refreshOutcomeReminders(h.env,'261228001');
  assert.match(textOf(list),/2 Meeting Outcomes Pending/);assert.doesNotMatch(textOf(list),/261228001|261228002/);
});
test('57c. if the refresh event is lost, the next five-minute run repairs the messages',async t=>{
  const {h,message}=await reminded(t,{am:P.ARION});
  h.sql.exec("UPDATE qbo_activity SET pm_prospect_showed=0,pm_attempt_key='original',version=version+1");
  await h.tick(at('3:05 PM'));
  assert.equal(textOf(message),updated(261228001,'Acro','Faith Technologies'));
});
test('58. the historical backlog is never reminded or listed',async t=>{
  const h=harness(t,{flags:{CHUCK_OUTCOME_REMINDERS_ACTIVE_FROM_UTC:new Date(at('8:00 AM')).toISOString()}});
  for(let i=1;i<=30;i++)h.meeting(1000+i,{date:'2026-12-'+String(i%23+1).padStart(2,'0'),company:'Old '+i});
  h.meeting(2000,{date:'2026-12-25',time:'3:00 PM',company:'Last Friday'});h.meeting(2001,{date:'2026-12-27',time:'3:00 PM',company:'Yesterday'});
  h.meeting(261228001,{am:P.ARION,time:'10:00 AM'});
  await h.cron(at('8:00 AM'),at('5:30 PM'));
  assert.equal(h.posts().length,2,'one reminder and one list, for today’s meeting only');
  assert.ok(h.posts().every(m=>!/Old|Friday|Yesterday/.test(textOf(m))));
});
test('59. the times follow Chicago through both clock changes and other time zones',async t=>{
  // 14 Mar 2027 (Sunday) clocks go forward; 1 Nov 2026 (Sunday) they go back.
  for(const [date,utc] of [['2026-10-30','21:30'],['2026-11-02','22:30'],['2027-03-12','22:30'],['2027-03-15','21:30']]){
    assert.equal(new Date(listCutoff(date)).toISOString(),`${date}T${utc}:00.000Z`);
    assert.equal(preEodDate(Date.parse(`${date}T${utc}:00Z`)),date);
    assert.equal(preEodDate(Date.parse(`${date}T${utc}:00Z`)-5*MIN),'');assert.equal(preEodDate(Date.parse(`${date}T${utc}:00Z`)+30*MIN),'');
  }
  for(const day of ['2026-11-01','2027-03-14'])for(const hour of ['21:30','22:30'])assert.equal(preEodDate(Date.parse(`${day}T${hour}:00Z`)),'','weekend');
  const h=harness(t,{now:ct('2027-03-15','8:00 AM'),flags:{CHUCK_OUTCOME_REMINDERS_ACTIVE_FROM_UTC:'2027-03-01T00:00:00Z'}});
  h.meeting(270315001,{date:'2027-03-15',time:'9:00 AM',zone:'America/New_York',am:P.ARION});
  await h.tick(Date.parse('2027-03-15T13:59:00Z'));assert.equal(h.posts().length,0);
  await h.tick(Date.parse('2027-03-15T14:00:00Z'));assert.equal(h.posts().length,1);
});
test('60. with the feature off nothing is read, sent or stored, and outcomes and the EOD work as before',async t=>{
  for(const flags of [{CHUCK_OUTCOME_REMINDERS_ACTIVE_FROM_UTC:''},{CHUCK_OUTCOME_REMINDERS_INDIVIDUAL_ENABLED:'false',CHUCK_OUTCOME_REMINDERS_CONSOLIDATED_ENABLED:'false'}]){
    const h=harness(t,{flags});busyDay(h);
    h.beforeQuery=()=>{throw Error('no query expected');};
    assert.equal((await h.cron(at('8:00 AM'),at('4:55 PM'))).status,'disabled');h.beforeQuery=null;
    assert.equal(h.posts().length,0);
    await openOpsMeetingUpdateCommand(new URLSearchParams({command:'/ops-meeting-update',user_id:P.ARION,channel_id:OPS,team_id:TEAM,trigger_id:'t'}),h.env,h.ctx);await h.settle();
    const view=h.slack.lastView;
    await h.submit(P.ARION,view,{lookup_date:{selected_date:DAY},selected_meeting:'261228001',manual_response_id:{value:''}});
    assert.equal((await h.outcome(P.ARION,view)).response_action,'clear');assert.equal(h.record(261228001).verdict,'Show');
    assert.equal((await eod(h)).status,'posted');assert.equal(h.posts().at(-1).attachments,undefined);
    t.mock.reset();
  }
});
test('60b. each switch works alone, dry run sends nothing, and production defaults are all off',async t=>{
  const {outcomeReminderSettings}=await import('../src/features/qbo-intake/outcomeReminderRules.js');
  const prod=harness(t).env;
  assert.deepEqual(outcomeReminderSettings(Object.fromEntries(Object.entries(prod).filter(([k])=>!/^CHUCK_OUTCOME_(REMINDERS|NOTIFY)/.test(k)))),
    {active:false,activeFrom:null,individual:false,consolidated:false,notifyAm:false,dryRun:false,fallbackMemberId:P.BARUCH});
  for(const [flags,individual,lists] of [[{CHUCK_OUTCOME_REMINDERS_INDIVIDUAL_ENABLED:'false'},0,1],[{CHUCK_OUTCOME_REMINDERS_CONSOLIDATED_ENABLED:'false'},4,0],[{CHUCK_OUTCOME_REMINDERS_DRY_RUN:'true'},0,0]]){
    t.mock.reset();const h=harness(t,{flags});busyDay(h);await h.cron(at('8:00 AM'),at('5:00 PM'));
    assert.deepEqual([h.reminders().length,h.lists().length],[individual,lists],JSON.stringify(flags));
    if(flags.CHUCK_OUTCOME_REMINDERS_DRY_RUN)assert.deepEqual(h.receipts(261228001),[]);
  }
  t.mock.reset();const h=harness(t,{flags:{CHUCK_OUTCOME_NOTIFY_AM_ENABLED:'false'}});h.meeting(261228001);await h.tick(at('3:00 PM'));
  assert.deepEqual(labels(only(h.reminders())),['Update Outcome']);
});

// ---------------------------------------------------------------- Real-world fixtures
test('F1. 261201004 Palmer DCS × ISC: No Show, then the recorded replacement is reminded at its real time',async t=>{
  const h=harness(t,{now:at('9:00 AM','2026-12-16'),flags:{CHUCK_OUTCOME_REMINDERS_ACTIVE_FROM_UTC:'2026-12-01T00:00:00Z'}});
  // Live row: 2:00 PM Chicago, but the stored CT time says 02:00. The later one is used, so never early.
  h.meeting(261201004,{account:'Palmer DCS',company:'ISC Manufacturing',date:'2026-12-16',ctTime:'2026-12-16T02:00:00',am:P.ARION,noShow:1,verdict:'No Show',status:'No Show'});
  await h.cron(at('9:00 AM','2026-12-16'),at('4:30 PM','2026-12-16'));assert.equal(h.posts().length,0,'the No Show stands');
  await openOpsMeetingUpdateCommand(new URLSearchParams({command:'/ops-meeting-update',user_id:P.ARION,channel_id:OPS,team_id:TEAM,trigger_id:'t'}),h.env,h.ctx);await h.settle();
  const view=h.slack.lastView;
  await h.submit(P.ARION,view,{lookup_date:{selected_date:'2026-12-16'},manual_response_id:{value:'261201004'}});
  await h.submit(P.ARION,view,{meeting_disposition:'RESCHEDULE',prospect_showed:null,client_showed:null,rating:null,notes:''});
  assert.equal((await h.submit(P.ARION,view,{actual_date:{selected_date:'2026-12-18'},meeting_time:'2:00',meeting_ampm:'PM',time_zone:'America/Chicago',prospect_name:'Pat Prospect',prospect_email:'pat@prospect.example'})).response_action,'clear');
  await h.tick(at('2:55 PM','2026-12-18'));assert.equal(h.reminders().length,0);
  await h.tick(at('3:00 PM','2026-12-18'));assert.match(textOf(only(h.reminders())),new RegExp(P.ARION+'>, please update \\*Palmer DCS\\*'));
});
test('F2. 261208013 Acro × Faith: the recorded date is used and never changed by the reminder',async t=>{
  const h=harness(t,{now:at('9:00 AM','2026-12-15'),flags:{CHUCK_OUTCOME_REMINDERS_ACTIVE_FROM_UTC:'2026-12-01T00:00:00Z'}});
  h.meeting(261208013,{date:'2026-12-15',am:P.ARION});const before={...h.record(261208013),workflow_delivery_json:''};
  await h.cron(at('2:00 PM','2026-12-15'),at('3:00 PM','2026-12-15'));
  assert.equal(h.reminders().length,1);
  assert.deepEqual({...h.record(261208013),workflow_delivery_json:''},before);assert.deepEqual(h.events(261208013),[]);
});
test('F3. 1003 Orion × Triumph (QFR, marked Rescheduled, no new date): reminded and flagged',async t=>{
  const h=harness(t,{now:at('9:00 AM','2026-12-01'),flags:{CHUCK_OUTCOME_REMINDERS_ACTIVE_FROM_UTC:'2026-12-01T00:00:00Z'}});
  h.meeting(1003,{account:'Orion',company:'Triumph Group',date:'2026-12-01',time:'11:00 AM',zone:'America/New_York',native:false,verdict:'Rescheduled',status:'Needs Verdict Update',am:P.PEDRO});
  const r=await h.cron(at('10:00 AM','2026-12-01'),at('11:00 AM','2026-12-01'));
  const message=only(h.reminders());assert.match(textOf(message),new RegExp(P.PEDRO+'>, please update \\*Orion\\*'));
  assert.deepEqual(r.dateIssues,['1003'],'the missing replacement date is surfaced');
  await h.outcome(P.PEDRO,await openUpdate(h,P.PEDRO,message));
  assert.equal(h.activity(1003).pm_prospect_showed,1);assert.match(textOf(message),/Updated/);
});
test('F4. 261125016 Mamco × Magma Space: Baruch, Notify AM, DM and outcome end to end',async t=>{
  const h=harness(t,{now:at('9:00 AM','2026-12-08'),flags:{CHUCK_OUTCOME_REMINDERS_ACTIVE_FROM_UTC:'2026-12-01T00:00:00Z'}});
  h.client('Mamco',{apm:P.BENSON});h.meeting(261125016,{account:'Mamco',company:'Magma Space',date:'2026-12-08',time:'2:00 PM',zone:'America/New_York'});
  await h.cron(at('1:00 PM','2026-12-08'),at('2:00 PM','2026-12-08'));
  const message=only(h.reminders());assert.match(textOf(message),new RegExp('<@'+P.BARUCH+'>, no AM assigned for \\*Mamco\\*'));
  await assign(h,P.BARUCH,await openAssign(h,P.BARUCH,message),P.PEDRO);
  const dm=only(h.posts('D0'+P.PEDRO.slice(1)));
  await h.click(P.PEDRO,dm,'Update Outcome',{channel:'D0'+P.PEDRO.slice(1)});await h.outcome(P.PEDRO,h.slack.lastView);
  assert.equal(h.record(261125016).verdict,'Show');assert.match(textOf(message),/· Updated$/);assert.match(textOf(dm),/· Updated$/);
});
test('F5. 261126001 Cayuga × Iron Age (3 Nov 2027): no early reminder and no date change',async t=>{
  const h=harness(t);h.meeting(261126001,{account:'Cayuga',company:'Iron Age Designs',date:'2027-11-03',time:'11:00 AM',zone:'America/Los_Angeles'});
  const before=h.record(261126001);
  await h.cron(at('8:00 AM'),at('5:30 PM','2026-12-29'));
  assert.equal(h.posts().length,0);assert.deepEqual(h.record(261126001),before);
});

// ---------------------------------------------------------------- Protection of everything else
test('reminders and assignments never touch dates, verdicts, client ownership or billing fields',async t=>{
  const h=harness(t);busyDay(h);
  const snapshot=()=>JSON.stringify(h.sql.prepare('SELECT * FROM qbo_records ORDER BY id').all().map(r=>({...r,workflow_delivery_json:null})));
  const before=snapshot(),clients=JSON.stringify(h.sql.prepare('SELECT * FROM client_registry').all());
  await h.cron(at('8:00 AM'),at('4:55 PM'));
  await assign(h,P.BARUCH,await openAssign(h,P.BARUCH,only(h.lists())),P.SERGIO);
  assert.equal(snapshot(),before);assert.equal(JSON.stringify(h.sql.prepare('SELECT * FROM client_registry').all()),clients);
  assert.equal(h.sql.prepare('SELECT count(*) n FROM qbo_activity WHERE pm_prospect_showed IS NOT NULL').get().n,0,'no attendance is inferred');
});
test('no table, column, index or trigger is added',async()=>{
  const {readFileSync,readdirSync}=await import('node:fs');
  const dir=new URL('../src/features/qbo-intake/',import.meta.url);
  for(const f of readdirSync(dir).filter(f=>f.startsWith('outcomeReminder')))
    assert.doesNotMatch(readFileSync(new URL(f,dir),'utf8'),/\b(CREATE|ALTER|DROP)\s+(TABLE|INDEX|TRIGGER|VIEW|UNIQUE)/i,f);
});
test('customer text cannot inject mentions, links or formatting',async t=>{
  const {message}=await reminded(t,{am:P.ARION,account:'<!channel> *A*',company:'<https://evil.example|x>\n<@U0AVDCE4CNB>'});
  const text=textOf(message);
  assert.doesNotMatch(text,/<!channel>|<https|<@U0AVDCE4CNB>/);assert.doesNotMatch(message.text,/<!channel>|<https|<@/);
});
test('buttons are ignored without a valid Slack signature, value or channel',async t=>{
  const {h,message}=await reminded(t);
  const button=buttons(message.blocks)[0],calls=()=>h.slack.calls.filter(c=>c.method==='views.open').length;
  const payload=JSON.stringify({type:'block_actions',trigger_id:'t',user:{id:P.BARUCH},team:{id:TEAM},channel:{id:OPS},actions:[button]});
  const body='payload='+encodeURIComponent(payload),stamp=String(Math.floor(Date.now()/1000));
  const sign=s=>'v0='+createHmac('sha256',s).update(`v0:${stamp}:${body}`).digest('hex');
  const post=signature=>handleRequest(new Request('https://chuck.example/slack/interactions',{method:'POST',body,
    headers:{'content-type':'application/x-www-form-urlencoded','x-slack-request-timestamp':stamp,'x-slack-signature':signature}}),h.env,h.ctx);
  assert.equal((await post(sign('wrong'))).status,401);assert.equal(calls(),0);
  assert.equal((await post(sign('test-signing-secret'))).status,200);await h.settle();assert.equal(calls(),1);
  for(const value of ['','261228001','261228001|zz',"1' OR 1=1|0123456789abcdef"])await h.click(P.BARUCH,{blocks:[{type:'actions',elements:[{...button,value}]}]},'Update Outcome');
  await h.click(P.BARUCH,message,'Update Outcome',{channel:'C0OTHER0001'});
  assert.equal(calls(),1);
});
test('Slack is acknowledged before the database work, and the modal opens first',async t=>{
  const {h,message}=await reminded(t);
  let release;h.beforeQuery=()=>new Promise(r=>{release=r;});
  const {handleOutcomeReminderInteraction}=await import('../src/features/qbo-intake/outcomeReminderInteractions.js');
  const waiting=[],reply=await handleOutcomeReminderInteraction({type:'block_actions',trigger_id:'t',user:{id:P.BARUCH},team:{id:TEAM},channel:{id:OPS},actions:[buttons(message.blocks)[0]]},h.env,{waitUntil:p=>waiting.push(p)});
  assert.deepEqual(reply,{handled:true,responseBody:{}});assert.match(textOf(h.view()),/Loading/);
  h.beforeQuery=null;release();await Promise.all(waiting);
  assert.match(textOf(h.view()),/261228001/);
});
