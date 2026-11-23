import test from 'node:test';
import assert from 'node:assert/strict';
import {
 legacyAttemptKey,readLegacyOutcomeAttempt,saveLegacyMeetingOutcome
} from '../src/features/qbo-intake/meetingOutcomeLedger.js';

const meeting=()=>({response_id:'997',actual_date:'2026-11-18',
  meeting_time:'9:00 AM',time_zone:'America/Chicago',
  updated_at:'2026-11-18T09:00:00.000Z'});
function fixture({shadowTriggerChanges=1}={}){
  const entries=new Map(),source=meeting();
  const db={prepare(sql){
    let args=[];
    const stmt={
      bind(...values){args=values;return this},
      async first(){
        if(sql.includes('FROM meeting_outcome_current')){
          const xs=[...entries.values()].filter(e=>e.response_id===args[0]&&e.attempt_key===args[1]);
          return xs.at(-1)||null;
        }
        if(sql.includes('FROM meeting_outcome_ledger WHERE event_id=?'))
          return entries.has(args[0])?{event_id:args[0]}:null;
        throw Error('unexpected first SQL');
      },
      async all(){
        if(sql.includes('FROM meeting_outcome_ledger WHERE response_id=?')){
          const xs=[...entries.values()].filter(e=>e.response_id===args[0]&&e.attempt_key===args[1]);
          return {results:xs.reverse().slice(0,args[2])};
        }
        throw Error('unexpected all SQL');
      },
      async run(){
        assert.ok(sql.includes("q.record_type='Meeting'"));
        assert.ok(sql.includes("q.is_approved=1"));
        assert.ok(sql.includes("COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK'"));
        assert.equal(args.length,20);
        const [event_id,attempt_key,source_event_id,event_kind,prospect_showed,
          client_showed,verdict,ops_rating,notes,recorded_by_member_id,recorded_at_utc,
          previous_event_id,meeting_date_snapshot,meeting_time_snapshot,time_zone_snapshot,
          response_id,updated_at,actual_date,meeting_time,time_zone]=args;
        if(updated_at!==source.updated_at||response_id!==source.response_id||
           actual_date!==source.actual_date||meeting_time!==source.meeting_time||
           time_zone!==source.time_zone)return {meta:{changes:0}};
        if(entries.has(event_id))throw Error('duplicate');
        const last=[...entries.values()].filter(e=>e.attempt_key===attempt_key).at(-1);
        assert.equal(previous_event_id,last?.event_id||null);
        entries.set(event_id,{event_id,response_id,attempt_key,source_event_id,event_kind,
          prospect_showed,client_showed,verdict,ops_rating,notes,recorded_by_member_id,
          recorded_at_utc,previous_event_id,meeting_date_snapshot,meeting_time_snapshot,
          time_zone_snapshot});
        // D1 includes AFTER-trigger mutations in meta.changes.
        return {meta:{changes:shadowTriggerChanges}};
      }
    };
    return stmt;
  }};
  return {env:{CHUCK_DATA_DB:db,CHUCK_QFR_MEETING_OUTCOME_LEDGER_ENABLED:'true'},source,entries};
}
test('QFR ledger requires a release flag and valid original numeric ID',async()=>{
  const f=fixture();
  assert.equal(legacyAttemptKey(f.source),'qfr|2026-11-18|9:00 AM|America/Chicago');
  const off=await saveLegacyMeetingOutcome({...f.env,
    CHUCK_QFR_MEETING_OUTCOME_LEDGER_ENABLED:'false'},{
      row:f.source,actor:'U_TEST',viewId:'V1',attemptKey:legacyAttemptKey(f.source),
      form:{prospectShowed:'YES',clientShowed:'YES',rating:'9',notes:''}});
  assert.equal(off.reason,'feature-disabled');
  assert.equal(f.entries.size,0);
});
test('QFR outcome preserves independent attendance, quality rating and corrections',async()=>{
  const f=fixture(),attempt=legacyAttemptKey(f.source);
  const first=await saveLegacyMeetingOutcome(f.env,{row:f.source,actor:'U_PM',
    viewId:'V1',attemptKey:attempt,
    form:{prospectShowed:'YES',clientShowed:'NO',rating:'7',notes:'Client absent'}});
  assert.equal(first.ok,true);
  assert.equal(first.verdict,'No Show');
  assert.equal((await saveLegacyMeetingOutcome(f.env,{row:f.source,actor:'U_PM',
    viewId:'V1',attemptKey:attempt,
    form:{prospectShowed:'YES',clientShowed:'NO',rating:'7',notes:'Client absent'}})).already,true);
  assert.equal(f.entries.size,1);
  const second=await saveLegacyMeetingOutcome(f.env,{row:f.source,actor:'U_PM',
    viewId:'V2',attemptKey:attempt,
    form:{prospectShowed:'YES',clientShowed:'YES',rating:'9',notes:'Correction'}});
  assert.equal(second.ok,true);
  const history=await readLegacyOutcomeAttempt(f.env,f.source);
  assert.equal(history.prior.rating,9);
  assert.equal(history.history.length,2);
  assert.equal([...f.entries.values()][1].previous_event_id,first.eventId);
  assert.equal(f.source.updated_at,'2026-11-18T09:00:00.000Z');
});
test('stale QFR refresh rejects save and malformed rating is rejected',async()=>{
  const f=fixture(),row=meeting();
  const attempt=legacyAttemptKey(row);
  row.updated_at='stale';
  const stale=await saveLegacyMeetingOutcome(f.env,{row,actor:'U_PM',viewId:'V3',
    attemptKey:attempt,form:{prospectShowed:'YES',clientShowed:'YES',rating:'9',notes:''}});
  assert.equal(stale.reason,'stale-or-not-authorized');
  const invalid=await saveLegacyMeetingOutcome(f.env,{row:f.source,actor:'U_PM',
    viewId:'V4',attemptKey:attempt,
    form:{prospectShowed:'YES',clientShowed:'NO',rating:'',notes:''}});
  assert.equal(invalid.reason,'validation');
});

test('D1 trigger-inclusive change count accepts outcomes and audited corrections',async()=>{
 const f=fixture({shadowTriggerChanges:3}),attempt=legacyAttemptKey(f.source);
 const first=await saveLegacyMeetingOutcome(f.env,{row:f.source,actor:'U_PM',
   viewId:'V_SHADOW1',attemptKey:attempt,
   form:{prospectShowed:'NO',clientShowed:'YES',rating:'',notes:'Voicemail'}});
 assert.equal(first.ok,true,'successful ledger insert should not be labeled stale');
 assert.equal(first.already,false);
 assert.equal(f.entries.size,1);
 const next=await saveLegacyMeetingOutcome(f.env,{row:f.source,actor:'U_PM',
   viewId:'V_SHADOW2',attemptKey:attempt,
   form:{prospectShowed:'YES',clientShowed:'YES',rating:'8',notes:'Corrected'}});
 assert.equal(next.ok,true);
 assert.equal(f.entries.size,2);
 assert.equal([...f.entries.values()][1].previous_event_id,first.eventId);
 assert.equal((await saveLegacyMeetingOutcome(f.env,{row:f.source,actor:'U_PM',
   viewId:'V_SHADOW2',attemptKey:attempt,
   form:{prospectShowed:'YES',clientShowed:'YES',rating:'8',notes:'Corrected'}})).already,true);
 assert.equal(f.entries.size,2,'view ID replay cannot duplicate corrections');
 const stale={...f.source,updated_at:'stale'};
 const reject=await saveLegacyMeetingOutcome(f.env,{row:stale,actor:'U_PM',
   viewId:'V_SHADOW3',attemptKey:attempt,
   form:{prospectShowed:'YES',clientShowed:'YES',rating:'8',notes:''}});
 assert.equal(reject.reason,'stale-or-not-authorized');
 assert.equal(f.entries.size,2,'CAS rejection still protects the original history');
});
