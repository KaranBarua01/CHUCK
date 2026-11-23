import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isLegacyQfrMeetingId,isASeriesMeetingId,isDatedMeetingId,isAnyMeetingId,
  listApprovedProductionMeetings,loadApprovedLegacyMeeting
} from '../src/features/qbo-intake/meetingCatalog.js';
import {loadOpsMeeting,listOpsMeetingsByDate,saveOpsMeetingOutcome}
  from '../src/features/qbo-intake/opsMeetingOutcomeStore.js';
import {buildOpsMeetingPicker,buildOpsLegacyInfoView,parseOpsMeetingPick}
  from '../src/features/qbo-intake/opsMeetingUpdateViews.js';
import {loadRescheduleMeeting,rescheduleRecordOriginAllowed,applyReschedule}
  from '../src/features/qbo-intake/reschedule.js';
import {buildReschedulePicker,buildLegacyRescheduleInfoView}
  from '../src/features/qbo-intake/rescheduleViews.js';

function fixture(){
  const queries=[],writes=[];
  const qfr={response_id:'997',account:'Acro',company_name:'Charles Industries',
    prospect_name:'Jay',prospect_email:'jay@example.com',sdr_email:'sdr@example.com',
    actual_date:'2026-11-20',meeting_time:'11:00 AM',time_zone:'America/Chicago',
    meeting_datetime_ct:'2026-11-20T11:00:00',meeting_datetime_ist:'2026-11-20T22:30:00',
    achievement_date:'2026-11-13',verdict:'No Show',is_show:0,is_no_show:1,
    updated_at:'2026-11-19T12:00:00Z',refresh_run_id:'QFR:2026-11-19'};
  const rows=[
    {response_id:'A5',origin:'CHUCK',account:'Phillips Precision',
      company_name:'Test',prospect_name:'Test',actual_date:'2026-11-20',
      meeting_datetime_ct:'2026-11-20T09:00:00'},
    {...qfr,origin:'QFR'},
    {response_id:'261120-1',origin:'CHUCK',account:'Bremer',
      company_name:'Dated Slack Meeting',prospect_name:'New',actual_date:'2026-11-20',
      meeting_datetime_ct:'2026-11-20T12:00:00'},
    {response_id:'1011',origin:'QFR',account:'Bremer',
      company_name:'Test',prospect_name:'Other',actual_date:'2026-11-20',
      meeting_datetime_ct:'2026-11-20T13:30:00'},
    {response_id:'CHQ-invalid',origin:'CHUCK',account:'Error'}
  ];
  const db={
    prepare(sql){
      const query={sql,params:[],
        bind(...params){this.params=params;return this;},
        async all(){queries.push(this);return {results:rows}},
        async first(){queries.push(this);return (sql.includes('FROM qbo_records q WHERE q.id=?') || sql.includes('FROM qbo_activity a JOIN qbo_records q'))?qfr:null;},
        async run(){writes.push(this);throw Error('Read-only catalog attempted a database write')}
      };
      return query;
    },
    async batch(statements){writes.push(...statements);throw Error('Read-only catalog attempted a batch write')}
  };
  const env={
    CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'true',
    CHUCK_QBO_CANONICAL_MEETING_UPDATES_ENABLED:'true',
    CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C_TEST',CHUCK_DATA_DB:db
  };
  return {env,queries,writes,qfr};
}
test('ID parser accepts numeric QFR, historic A and new dated CHUCK IDs',()=>{
  for(const id of ['997','1011','1']){assert.equal(isLegacyQfrMeetingId(id),true);assert.equal(isAnyMeetingId(id),true)}
  for(const id of ['A4','A124']){assert.equal(isASeriesMeetingId(id),true);assert.equal(isAnyMeetingId(id),true)}
  for(const id of ['261120-1','261120-2']){assert.equal(isDatedMeetingId(id),true);assert.equal(isAnyMeetingId(id),true)}
  for(const id of ['0','0001','A0','A01','CHQ-123','A4x','997x','-2','1 OR 1=1','261131-1','261120-01',''])assert.equal(isAnyMeetingId(id),false);
});
test('production Ops picker includes approved numeric QFR, old A and new YYMMDD IDs',async()=>{
  const f=fixture(),out=await listOpsMeetingsByDate(f.env,'2026-11-20','C_OPS');
  assert.deepEqual(out.map(r=>r.response_id),['A5','997','261120-1','1011']);
  const query=f.queries[0];
  assert.match(query.sql,/FROM qbo_activity a JOIN qbo_records q ON q\.id=a\.response_id/);
  assert.match(query.sql,/a\.qbo_type='Meeting'/);
  assert.match(query.sql,/a\.approval_status='APPROVED'/);
  assert.match(query.sql,/q.record_type='Meeting'/);
  assert.match(query.sql,/q.qbo='Meeting'/);
  assert.match(query.sql,/q.is_approved=1/);
  assert.match(query.sql,/q.id NOT GLOB '\*\[\^0-9\]\*'/);
  assert.match(query.sql,/q.workflow_submission_id IS NOT NULL/);
  assert.match(query.sql,/q.workflow_source_channel_id<>\?/);
  assert.deepEqual(query.params,['C_TEST','2026-11-20',96]);
  assert.equal(f.writes.length,0);
  const view=buildOpsMeetingPicker('token','2026-11-20',out);
  const choices=view.blocks.find(b=>b.block_id==='selected_meeting').element.options;
  assert.match(choices[0].text.text,/A5 \(CHUCK\)/);
  assert.match(choices[1].text.text,/997 \(QFR\)/);
  assert.match(choices[2].text.text,/261120-1 \(CHUCK\)/);
  assert.match(choices[3].text.text,/1011 \(QFR\)/);
  assert.ok(view.blocks.some(b=>b.block_id==='manual_response_id'));
  const manual=parseOpsMeetingPick({view:{state:{values:{
    lookup_date:{lookup_date:{selected_date:'2026-11-20'}},
    manual_response_id:{manual_response_id:{value:'997'}}
  }}}});
  assert.equal(manual.manualId,'997');
});
test('production reschedule lists only mapped personal numeric QFR rows or manager-visible records',async()=>{
  const f=fixture();const mine=await listApprovedProductionMeetings(f.env,'2026-11-20',{
    manager:false,actorId:'U_SDR',reschedulable:true
  });
  assert.ok(mine.some(r=>r.response_id==='997'));
  const query=f.queries[0];
  assert.match(query.sql,/q.email/);
  assert.match(query.sql,/me.member_id=\?/);
  assert.match(query.sql,/me.active=1/);
  assert.match(query.sql,/q.is_show,0\)=0/);
  assert.deepEqual(query.params,['C_TEST','2026-11-20','U_SDR','U_SDR',96]);
  const view=buildReschedulePicker('token','2026-11-20',mine);
  const selected=view.blocks.find(b=>b.block_id==='selected_meeting').element.options;
  assert.ok(selected.some(o=>o.value==='997'&&o.text.text.includes('(QFR)')));
  assert.equal(f.writes.length,0);
});
test('numeric QFR meeting can be inspected in both commands without exposing a fake save',async()=>{
  const f=fixture();
  const ops=await loadOpsMeeting(f.env,'997','C_OPS');
  const resched=await loadRescheduleMeeting(f.env,'997');
  assert.equal(ops.legacy,true);assert.equal(resched.legacy,true);
  assert.equal(ops.achievement_date,'2026-11-13');
  assert.equal(ops.account,'Acro');
  assert.equal(rescheduleRecordOriginAllowed(f.env,resched,'C_TEST'),false);
  assert.equal(rescheduleRecordOriginAllowed(f.env,resched,'D_USER_DM'),true);
  const opsView=buildOpsLegacyInfoView('token',ops);
  const rsView=buildLegacyRescheduleInfoView('token',resched);
  for(const view of [opsView,rsView]){
    assert.equal(view.submit,undefined);
    assert.ok(view.blocks.some(x=>x.text?.text?.includes('Read-only QFR record')));
    assert.match(JSON.stringify(view.blocks),/997/);
  }
  assert.equal(await loadOpsMeeting(f.env,'997','C_TEST'),null);
  assert.equal(await loadApprovedLegacyMeeting(f.env,'A5'),null);
  assert.equal(f.writes.length,0);
});
test('legacy numeric outcome and reschedule never write through A-series writers',async()=>{
  const f=fixture(),legacy=await loadApprovedLegacyMeeting(f.env,'997');
  const outcome=await saveOpsMeetingOutcome(f.env,{row:legacy,actor:'U_PM',
    viewId:'V1',attemptKey:'original',originChannel:'C_OPS',
    form:{prospectShowed:'YES',clientShowed:'YES',rating:'9'}});
  assert.deepEqual(outcome,{ok:false,reason:'invalid-request'});
  const change=await applyReschedule(f.env,legacy,'U_SDR',{
    converted:{source_date:'2026-11-23',source_time:'11:00 AM',source_timezone:'America/Chicago'}
  },'V2');
  assert.equal(change.ok,false);
  assert.match(change.message,/workbook-synchronized/);
  assert.equal(f.writes.length,0);
});

test('strict Meeting Catalog does not require retired qbo_intake_submissions',async()=>{
  const f=fixture();f.env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED='true';
  const meetings=await listApprovedProductionMeetings(f.env,'2026-11-20',{
    manager:false,actorId:'U_SDR',reschedulable:true
  });
  assert.ok(meetings.some(r=>r.response_id==='997'));
  const query=f.queries[0];
  assert.doesNotMatch(query.sql,/qbo_intake_submissions/);
  assert.match(query.sql,/q.workflow_submission_id IS NOT NULL/);
  assert.ok(query.sql.includes('q.workflow_sdr_member_id=?'));
  assert.ok(query.sql.includes('q.workflow_source_channel_id<>?'));
  assert.equal(f.writes.length,0);
});
