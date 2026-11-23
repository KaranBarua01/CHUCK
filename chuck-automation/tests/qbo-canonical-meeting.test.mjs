import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canonicalMeetingEnabled,canonicalMeetingColumns,hydrateCanonicalMeeting,
  CANONICAL_OWNERSHIP_SQL,canonicalMeetingSourceId
} from '../src/features/qbo-intake/canonicalMeeting.js';
import {loadOpsMeeting,listOpsMeetingsByDate,saveOpsMeetingOutcome}
  from '../src/features/qbo-intake/opsMeetingOutcomeStore.js';
import {loadRescheduleMeeting} from '../src/features/qbo-intake/reschedule.js';

const base=()=>({
  submission_id:'s-A124',response_id:'A124',qbo_type:'Meeting',
  approval_status:'APPROVED',source_channel_id:'C_PROD',
  account:'Stale account',company_name:'Stale company',
  prospect_name:'Stale prospect',prospect_email:'old@example.com',
  actual_date:'2026-11-20',meeting_time:'2:30 PM',time_zone:'America/New_York',
  updated_at:'2026-11-19T11:00:00.000Z',
  canonical_updated_at:'2026-11-19T12:00:00.000Z',
  official_account:'Bremer',official_company_name:'ABC Manufacturing',
  official_prospect_name:'Official Prospect',official_prospect_email:'new@example.com',
  official_actual_date:'2026-11-21',official_meeting_time:'3:30 PM',
  official_time_zone:'America/Chicago',
  official_meeting_datetime_ct:'2026-11-21T15:30:00',
  official_meeting_datetime_ist:'2026-11-22T03:00:00',
  official_canonical_status:'Approved',official_verdict:null,
  official_is_show:0,official_is_no_show:0,official_is_cancelled:0,
  official_is_rescheduled:0,official_slot_ct:'2026-11-21T15:30:00'
});
const enabled=()=>({
  CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'true',
  CHUCK_QBO_CANONICAL_MEETING_UPDATES_ENABLED:'true',
  CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C_TEST'
});
function fakeDb(){
  const statements=[],batches=[];
  const row=base();
  const db={
    prepare(sql){
      const statement={sql,values:[],
        bind(...values){this.values=values;return this;},
        async first(){
          statements.push(this);
          if(sql.includes('FROM qbo_intake_submissions WHERE response_id=?'))return row;
          if(sql.includes('FROM qbo_records q JOIN qbo_intake_submissions i') ||
             sql.includes('FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id'))return row;
          if(sql.includes("event_type='RESCHEDULED'"))return null;
          if(sql.includes("event_type='OPS_MEETING_OUTCOME'"))return null;
          if(sql.includes('FROM qbo_tracker_test'))throw Error('Production unexpectedly queried test tracker');
          throw Error('Unexpected first(): '+sql);
        },
        async all(){
          statements.push(this);
          if(sql.includes('FROM qbo_activity a JOIN qbo_records q') ||
             sql.includes('FROM qbo_records q LEFT JOIN qbo_intake_submissions i') ||
             sql.includes('FROM qbo_records q JOIN qbo_intake_submissions i'))
            return {results:[{response_id:'A124',account:'Bremer',
              company_name:'ABC Manufacturing',prospect_name:'Official Prospect',
              actual_date:'2026-11-21',meeting_datetime_ct:'2026-11-21T15:30:00'}]};
          throw Error('Unexpected all(): '+sql);
        }
      };
      return statement;
    },
    async batch(items){batches.push(items);return items.map(()=>({meta:{changes:1}}));}
  };
  return {db,row,statements,batches};
}
test('canonical mode is opt-in and never activates in QBO pilot or without test-origin boundary',()=>{
  const env=enabled();
  assert.equal(canonicalMeetingEnabled(env,'C_PROD'),true);
  assert.equal(canonicalMeetingEnabled(env,'C_TEST'),false);
  assert.equal(canonicalMeetingEnabled({...env,CHUCK_QBO_CANONICAL_MEETING_UPDATES_ENABLED:'false'},'C_PROD'),false);
  assert.equal(canonicalMeetingEnabled({...env,CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'false'},'C_PROD'),false);
  assert.equal(canonicalMeetingEnabled({...env,CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:''},'C_PROD'),false);
  assert.equal(canonicalMeetingSourceId(env),'C_TEST');
  assert.match(CANONICAL_OWNERSHIP_SQL,/refresh_run_id='CHUCK_SLACK'/);
  assert.match(CANONICAL_OWNERSHIP_SQL,/is_approved=1/);
});
test('canonical hydration overwrites stale intake meeting values and requires official version',()=>{
  const hydrated=hydrateCanonicalMeeting(base());
  assert.equal(hydrated.account,'Bremer');
  assert.equal(hydrated.prospect_name,'Official Prospect');
  assert.equal(hydrated.meeting_time,'3:30 PM');
  assert.equal(hydrated.actual_date,'2026-11-21');
  assert.equal(hydrated.tracker_updated_at,base().canonical_updated_at);
  assert.throws(()=>hydrateCanonicalMeeting({...base(),canonical_updated_at:''}),/version/);
  assert.match(canonicalMeetingColumns('q'),/q.actual_date AS official_actual_date/);
});
test('production Ops and reschedule selectors read only official approved CHUCK rows',async()=>{
  const fixture=fakeDb(),env={...enabled(),CHUCK_DATA_DB:fixture.db};
  const outcome=await loadOpsMeeting(env,'A124','C_PROD');
  const reschedule=await loadRescheduleMeeting(env,'A124');
  assert.equal(outcome.prospect_email,'new@example.com');
  assert.equal(reschedule.prospect_email,'new@example.com');
  assert.equal(outcome.actual_date,'2026-11-21');
  const listing=await listOpsMeetingsByDate(env,'2026-11-21','C_PROD');
  assert.equal(listing.length,1);
  const canonicalQueries=fixture.statements.filter(s=>s.sql.includes('FROM qbo_records')||
    s.sql.includes('FROM qbo_activity a JOIN qbo_records'));
  assert.equal(canonicalQueries.length,3);
  for(const query of canonicalQueries){
    assert.match(query.sql,/refresh_run_id='CHUCK_SLACK'/);
    assert.match(query.sql,/source_channel_id<>\?/);
    assert.match(query.sql,/approval_status='APPROVED'/);
    assert.ok(query.values.includes('C_TEST'));
  }
  assert.equal(fixture.statements.some(s=>s.sql.includes('qbo_tracker_test')),false);
});
test('production Ops outcome uses guarded canonical UPDATE + append-only audit, never tracker UPSERT',async()=>{
  const fixture=fakeDb(),env={...enabled(),CHUCK_DATA_DB:fixture.db};
  const row=await loadOpsMeeting(env,'A124','C_PROD');
  const result=await saveOpsMeetingOutcome(env,{row,actor:'U_PM',viewId:'V_CANONICAL',
    attemptKey:'original',originChannel:'C_PROD',
    form:{prospectShowed:'YES',clientShowed:'NO',rating:'7',notes:'Prospect attended'}});
  assert.equal(result.ok,true);
  assert.equal(result.verdict,'No Show');
  assert.equal(fixture.batches.length,1);
  const batch=fixture.batches[0];
  assert.equal(batch.length,2);
  assert.match(batch[0].sql,/UPDATE qbo_records AS q/);
  assert.match(batch[0].sql,/refresh_run_id='CHUCK_SLACK'/);
  assert.match(batch[0].sql,/q.updated_at|updated_at=\?/);
  assert.match(batch[0].sql,/COALESCE\(\(SELECT e.event_id/);
  assert.match(batch[1].sql,/INSERT INTO qbo_intake_events/);
  assert.match(batch[1].sql,/THEN \? ELSE NULL END/);
  assert.equal(batch.some(s=>/UPDATE qbo_tracker_test|INSERT INTO qbo_records/.test(s.sql)),false);
});
test('canonical reschedule source refuses unapproved intake, even with an official record',async()=>{
  const fixture=fakeDb(),env={...enabled(),CHUCK_DATA_DB:fixture.db};
  fixture.row.approval_status='REJECTED';
  assert.equal(await loadRescheduleMeeting(env,'A124'),null);
  assert.equal(fixture.statements.some(s=>s.sql.includes('FROM qbo_records')),false);
});
