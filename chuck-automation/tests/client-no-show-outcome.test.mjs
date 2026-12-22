import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {meetingAttendanceOutcome,meetingAttendanceLabel,isClientNoShowAttempt} from '../src/features/qbo-intake/meetingOutcomeRule.js';
import {opsOutcomeVerdict} from '../src/features/qbo-intake/opsMeetingOutcomeStore.js';
import {opsOutcomeVerdict as compatVerdict} from '../src/features/qbo-intake/opsMeetingOutcomeStore.compat.js';
import {saveTwoTableOpsMeetingOutcome} from '../src/features/qbo-intake/twoTableChuckPmOutcome.js';
import {saveTwoTableQfrMeetingOutcome,legacyAttemptKey} from '../src/features/qbo-intake/twoTableQfrOutcome.js';
import {applyTwoTableReschedule,loadTwoTableRescheduleMeeting} from '../src/features/qbo-intake/twoTableReschedule.js';
import {isCompletedShow} from '../src/features/qbo-intake/reschedule.js';
import {formatMeetingNotice} from '../src/features/qbo-intake/meetingUpdateNotices.js';
import {formatOpsOutcomeReply} from '../src/features/qbo-intake/opsMeetingUpdate.js';

const COMBOS=[
  {p:true,c:true,verdict:'Show',client:false,label:'Show'},
  {p:true,c:false,verdict:'Show',client:true,label:'Show (needs rescheduling)'},
  {p:false,c:true,verdict:'No Show',client:false,label:'No Show'},
  {p:false,c:false,verdict:'No Show',client:false,label:'No Show'}
];
const yn=b=>b?'YES':'NO';

test('one shared rule: SDR Show = prospect attended; client absence is a separate flag',()=>{
  for(const x of COMBOS){
    const o=meetingAttendanceOutcome(x.p,x.c);
    assert.equal(o.verdict,x.verdict);assert.equal(o.clientNoShow,x.client);
    assert.equal(o.isShow,x.p?1:0);assert.equal(o.isNoShow,x.p?0:1);
    assert.equal(meetingAttendanceLabel(x.p?1:0,x.c?1:0),x.label);
    assert.equal(opsOutcomeVerdict(x.p,x.c),x.verdict);
    assert.equal(compatVerdict(x.p,x.c),x.verdict);
  }
  assert.equal(isClientNoShowAttempt({pm_prospect_showed:1,pm_client_showed:0}),true);
  assert.equal(isClientNoShowAttempt({pm_prospect_showed:1,pm_client_showed:null}),false);
  assert.equal(isClientNoShowAttempt({pm_prospect_showed:1,pm_client_showed:1}),false);
  assert.equal(isClientNoShowAttempt({pm_prospect_showed:0,pm_client_showed:0}),false);
});

test('Slack notice and ops reply: Show, or Show (needs rescheduling) when the client was absent; no client no-show wording',()=>{
  const row={response_id:'261209020',account:'Phillips Precision',company_name:'Kochek',prospect_name:'Marcio',actual_date:'2026-12-21'};
  for(const x of COMBOS){
    const ev={event_type:'OPS_MEETING_OUTCOME',prospect_showed:x.p?1:0,client_showed:x.c?1:0,actor_member_id:'U0CJZUQH7AN',happened_at_utc:'2026-12-21T17:27:56.038Z'};
    const text=formatMeetingNotice(row,ev,'ref').split('\n')[0];
    assert.equal(text,'*Meeting Outcome — '+x.label+'*');
    const reply=formatOpsOutcomeReply(row,{prospect_showed:x.p,client_showed:x.c,rating:x.p?5:null,recorded_by:'U1',notes:''},x.verdict);
    assert.ok(reply.includes('*Outcome:* '+x.label),reply);
    assert.doesNotMatch(text+reply,/client absent|client no.?show|rebook/i);
  }
});

const triggers=readFileSync(new URL('./fixtures/qbo-twotable-journey-triggers.sql',import.meta.url),'utf8');
function fixture(){
  const sql=new DatabaseSync(':memory:');
  sql.exec(
    "CREATE TABLE qbo_records(id INTEGER PRIMARY KEY,record_type TEXT,qbo TEXT,is_approved INTEGER,approved TEXT,refresh_run_id TEXT,"+
    "workflow_submission_id TEXT,workflow_source_channel_id TEXT,workflow_sdr_member_id TEXT,workflow_atl_member_id TEXT,workflow_tl_member_id TEXT,"+
    "account TEXT,company_name TEXT,prospect_name TEXT,prospect_email TEXT,booked_date TEXT,actual_date TEXT,meeting_time TEXT,time_zone TEXT,"+
    "meeting_datetime_ct TEXT,meeting_datetime_ist TEXT,slot_ct TEXT,canonical_status TEXT,verdict TEXT,is_show INTEGER DEFAULT 0,is_no_show INTEGER DEFAULT 0,"+
    "is_cancelled INTEGER DEFAULT 0,is_rescheduled INTEGER DEFAULT 0,is_confirmed INTEGER DEFAULT 0,updated_at TEXT,"+
    "workflow_last_pm_event_json TEXT,workflow_last_reschedule_json TEXT);"+
    "CREATE TABLE qbo_activity(response_id INTEGER PRIMARY KEY,qbo_type TEXT,approval_status TEXT,version INTEGER,journey_events_json TEXT DEFAULT '[]',"+
    "scheduled_actions_json TEXT DEFAULT '[]',next_scheduled_action_due_at_utc TEXT,pm_outcome_history TEXT DEFAULT '[]',pm_prospect_showed INTEGER,"+
    "pm_client_showed INTEGER,pm_rating INTEGER,pm_notes TEXT,pm_update_date_utc TEXT,pm_attempt_key TEXT,pm_actor_member_id TEXT,pm_latest_event_id TEXT,"+
    "sdr_followup_count INTEGER DEFAULT 0,sdr_followup_1 TEXT,sdr_followup_2 TEXT,sdr_followup_3 TEXT,sdr_followup_4 TEXT,sdr_followup_5 TEXT,"+
    "ops_stage_json TEXT DEFAULT '{}',sdr_reschedule_1 TEXT,sdr_reschedule_2 TEXT,sdr_reschedule_3 TEXT,reschedule_count INTEGER DEFAULT 0,"+
    "stage1_sdr_scheduling TEXT,next_sdr_followup_status TEXT,updated_at_utc TEXT);"+
    "CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,email TEXT,team TEXT,role TEXT,manager_member_id TEXT,active INTEGER,created_at TEXT,updated_at TEXT,updated_by_member_id TEXT);"+
    "CREATE TABLE sdr_reporting_mapping(sdr_member_id TEXT PRIMARY KEY,sdr_name TEXT,sdr_email TEXT,atl_member_id TEXT,atl_name TEXT,atl_email TEXT,tl_member_id TEXT,tl_name TEXT,tl_email TEXT,active INTEGER,updated_at TEXT);"+
    "INSERT INTO org_people VALUES('U_SDR','SDR','sdr@x.test','SDR','SDR','U_ATL',1,NULL,NULL,NULL),('U_PM','PM','pm@x.test','APM','PM',NULL,1,NULL,NULL,NULL);"+
    "INSERT INTO sdr_reporting_mapping VALUES('U_SDR','SDR','sdr@x.test','U_ATL',NULL,NULL,'U_TL',NULL,NULL,1,NULL);"
  );
  sql.exec(triggers);
  const wrap=(q,a=[])=>({bind:(...b)=>wrap(q,b),
    async first(){return sql.prepare(q).get(...a)??null},
    async all(){return {results:sql.prepare(q).all(...a)}},
    async run(){const r=sql.prepare(q).run(...a);return {meta:{changes:Number(r.changes)}}}});
  const db={prepare:q=>wrap(q),async batch(list){const out=[];for(const s of list)out.push(await s.run());return out}};
  const env={CHUCK_DATA_DB:db,CHUCK_INTEGER_RESPONSE_IDS_ENABLED:'true',CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C_TEST'};
  const addChuck=id=>{sql.prepare("INSERT INTO qbo_records(id,record_type,qbo,is_approved,approved,refresh_run_id,workflow_submission_id,workflow_source_channel_id,workflow_sdr_member_id,account,company_name,prospect_name,prospect_email,booked_date,actual_date,meeting_time,time_zone,meeting_datetime_ct,meeting_datetime_ist,canonical_status,updated_at) VALUES(?,'Meeting','Meeting',1,'Yes','CHUCK_SLACK','S'||?,'C_PROD','U_SDR','Phillips Precision','Kochek','Marcio','m@kochek.test','2026-12-09','2026-12-21','2:00 PM','America/New_York','2026-12-21T13:00:00','2026-12-22T00:30:00','Approved','2026-12-14T13:57:45.116Z')").run(id,id);
    sql.prepare("INSERT INTO qbo_activity(response_id,qbo_type,approval_status,version) VALUES(?,'Meeting','APPROVED',1)").run(id);};
  const addQfr=id=>{sql.prepare("INSERT INTO qbo_records(id,record_type,qbo,is_approved,approved,refresh_run_id,account,company_name,actual_date,meeting_time,time_zone,canonical_status,verdict,updated_at) VALUES(?,'Meeting','Meeting',1,'Yes','QFR_REFRESH','Client','Co','2026-12-03','10:00 AM','America/Chicago','Approved','','2026-12-01T00:00:00Z')").run(id);
    sql.prepare("INSERT INTO qbo_activity(response_id,qbo_type,approval_status,version) VALUES(?,'Meeting','APPROVED',1)").run(id);};
  return {sql,env,addChuck,addQfr,rec:id=>sql.prepare('SELECT * FROM qbo_records WHERE id=?').get(id),act:id=>sql.prepare('SELECT * FROM qbo_activity WHERE response_id=?').get(id)};
}

test('CHUCK PM writer: stored verdict follows the prospect; raw attendance answers unchanged',async()=>{
  const f=fixture();
  for(const [i,x] of COMBOS.entries()){
    const id=261209100+i;f.addChuck(id);
    const r=await saveTwoTableOpsMeetingOutcome(f.env,{row:{response_id:String(id)},actor:'U_PM',viewId:'V'+i,attemptKey:'original',
      form:{prospectShowed:yn(x.p),clientShowed:yn(x.c),rating:x.p?'5':'',notes:''}});
    assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.verdict,x.verdict);
    const q=f.rec(id),a=f.act(id);
    assert.equal(q.verdict,x.verdict);assert.equal(q.canonical_status,x.verdict);
    assert.equal(q.is_show,x.p?1:0);assert.equal(q.is_no_show,x.p?0:1);
    assert.equal(a.pm_prospect_showed,x.p?1:0);assert.equal(a.pm_client_showed,x.c?1:0);
  }
});

test('QFR PM writer returns the same verdicts and never touches the QFR master',async()=>{
  const f=fixture();
  for(const [i,x] of COMBOS.entries()){
    const id=9100+i;f.addQfr(id);const row={...f.rec(id),response_id:String(id)};
    const r=await saveTwoTableQfrMeetingOutcome(f.env,{row,actor:'U_PM',viewId:'Q'+i,attemptKey:legacyAttemptKey(row),
      form:{prospectShowed:yn(x.p),clientShowed:yn(x.c),rating:x.p?'5':'',notes:''}});
    assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.verdict,x.verdict);
    assert.equal(f.rec(id).verdict,'');
    assert.equal(f.act(id).pm_client_showed,x.c?1:0);
  }
});

const form={prospectName:'Marcio',prospectEmail:'m@kochek.test',converted:{utc_iso:'2026-12-28T16:00:00.000Z',source_date:'2026-12-28',
  source_time:'11:00 AM',source_timezone:'America/New_York',meeting_datetime_ct:'2026-12-28T10:00:00',meeting_datetime_ist:'2026-12-28T21:30:00',slot_ct:'10:00 AM'}};

test('a client no-show can be rebooked as a new attempt; a full Show cannot',async()=>{
  const f=fixture();f.addChuck(261209020);f.addChuck(261209021);
  await saveTwoTableOpsMeetingOutcome(f.env,{row:{response_id:'261209020'},actor:'U_PM',viewId:'A',attemptKey:'original',form:{prospectShowed:'YES',clientShowed:'NO',rating:'1',notes:'Client absent'}});
  await saveTwoTableOpsMeetingOutcome(f.env,{row:{response_id:'261209021'},actor:'U_PM',viewId:'B',attemptKey:'original',form:{prospectShowed:'YES',clientShowed:'YES',rating:'5',notes:''}});
  const cns=await loadTwoTableRescheduleMeeting(f.env,'261209020'),full=await loadTwoTableRescheduleMeeting(f.env,'261209021');
  assert.equal(isCompletedShow(cns),false);assert.equal(isCompletedShow(full),true);
  assert.equal((await applyTwoTableReschedule(f.env,full,'U_SDR',form,'VIEW-FULL')).ok,false);
  const out=await applyTwoTableReschedule(f.env,cns,'U_SDR',form,'VIEW-CNS');
  assert.equal(out.ok,true,JSON.stringify(out));
  const q=f.rec(261209020),a=f.act(261209020);
  assert.equal(q.actual_date,'2026-12-28');assert.equal(q.verdict,null);assert.equal(q.is_show,0);
  assert.equal(a.pm_prospect_showed,null);
  const history=JSON.parse(a.pm_outcome_history);
  assert.deepEqual(history.map(h=>[h.prospect_showed,h.client_showed]),[[1,0]]);
  assert.equal(a.reschedule_count,1);
});
