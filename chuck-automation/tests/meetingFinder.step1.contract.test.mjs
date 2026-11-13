import test from 'node:test';
import assert from 'node:assert/strict';
import { readMeetingsForDate, readMeetingsForDateSnapshot, readKnownClientNames, MeetingFinderSourceError } from '../src/data/db/qbo/meetingFinder.js';

const NOW = Date.parse('2026-11-07T00:00:00Z');
const COMPLETED = '2026-11-06T23:45:00.000Z';
const rows = [
  { id:'889', account:'Focal Point', company_name:'Kelvin', prospect_name:'Alex', record_type:'Meeting', actual_date:'2026-11-06', refresh_run_id:'LIVE' },
  { id:'890', account:'Focal Point', company_name:'Kelvin', prospect_name:'Sam', record_type:'Meeting', actual_date:'2026-11-06', refresh_run_id:'LIVE' },
  { id:'891', account:'Other', company_name:'Foobar', record_type:'Meeting', actual_date:'2026-11-07', refresh_run_id:'LIVE' },
  { id:'892', account:'Other', company_name:'Acme', record_type:'NonMeeting', actual_date:'2026-11-06', refresh_run_id:'LIVE' },
  { id:'100', account:'Focal Point', company_name:'Obsolete', record_type:'Meeting', actual_date:'2026-11-06', refresh_run_id:'PREVIOUS' }
];

function fixture(options = {}) {
  const records = structuredClone(rows);
  if (options.partial) records[0].refresh_run_id = 'ABORTED';
  const runs = [{ run_id:'LIVE', status:'Success', completed_at:options.stale?'2026-11-05T00:00:00Z':COMPLETED,
    started_at:'2026-11-06T23:44:00Z', rows_inserted:2, rows_updated:2 }];
  if (options.running) runs.push({ run_id:'NEW', status:'Running', started_at:'2026-11-06T23:59:00.000Z' });
  const calls = [];
  const env = { CHUCK_DATA_DB:{ prepare(sql) { return {
    bind(...params) { this.params=params; return this; },
    async all() {
      const params=this.params||[];
      calls.push({sql,params});
      if (sql.includes('FROM qfr_refresh_runs AS r')) return {results:runs.filter(r=>r.status==='Success'&&records.some(q=>q.refresh_run_id===r.run_id)).slice(0,1)};
      if (sql.includes("WHERE status = 'Running'")) return {results:runs.filter(r=>r.status==='Running'&&r.started_at>=params[0])};
      if (sql.includes('COUNT(*) AS n')) return {results:[{n:records.filter(r=>r.refresh_run_id===params[0]).length}]};
      if (sql.includes("WHERE record_type = 'Meeting' AND SUBSTR(COALESCE(")) {
        const found=records.filter(r=>r.record_type==='Meeting'&&(String(r.meeting_datetime_ct||r.actual_date).slice(0,10)===params[0])&&r.refresh_run_id===params[1]);
        if (options.race) records[0].refresh_run_id='ABORTED';
        return {results:found};
      }
      if (sql.includes('SELECT account FROM (')) return {results:[{account:'Focal Point'},{account:'Other'},{account:'New Active'}]};
      throw new Error('Unexpected query');
    }
  }; }}};
  return {env,records,calls};
}

test('current CT-date lookup excludes historical meeting and other QBO types', async () => {
  const {env,calls}=fixture();
  const result=await readMeetingsForDateSnapshot(env,'2026-11-06',{now:NOW});
  assert.deepEqual(result.rows.map(r=>r.id),['889','890']);
  assert.equal(result.runId,'LIVE');
  const query=calls.find(x=>x.sql.includes("WHERE record_type = 'Meeting'"));
  assert.deepEqual(query.params,['2026-11-06','LIVE',501]);
  assert.match(query.sql,/refresh_run_id = \?/);
});

test('current client directory excludes historical source rows',async()=>{
  const {env}=fixture();
  assert.deepEqual(await readKnownClientNames(env,{now:NOW}),['Focal Point','Other','New Active']);
});

test('no successful snapshot fails closed',async()=>{
  const {env,records}=fixture();
  records.forEach(r=>r.refresh_run_id='OLD');
  await assert.rejects(readMeetingsForDate(env,'2026-11-06',{now:NOW}),MeetingFinderSourceError);
});

test('in-progress refresh fails closed',async()=>{
  const {env}=fixture({running:true});
  await assert.rejects(readMeetingsForDate(env,'2026-11-06',{now:NOW}),/in progress/);
});

test('incomplete previous refresh fails closed',async()=>{
  const {env}=fixture({partial:true});
  await assert.rejects(readMeetingsForDate(env,'2026-11-06',{now:NOW}),/incomplete/);
});

test('reader detects interrupted refresh that modified rows during lookup',async()=>{
  const {env}=fixture({race:true});
  await assert.rejects(readMeetingsForDate(env,'2026-11-06',{now:NOW}),/incomplete/);
});

test('old successful refresh is not accepted as current',async()=>{
  const {env}=fixture({stale:true});
  await assert.rejects(readMeetingsForDate(env,'2026-11-06',{now:NOW}),/not recent enough/);
});

test('midnight boundary uses converted Central date, not prospect date',async()=>{
  const {env,records}=fixture();
  records[2].meeting_datetime_ct='2026-11-06T23:30:00';
  const selected=await readMeetingsForDate(env,'2026-11-06',{now:NOW});
  assert.deepEqual(selected.map(x=>x.id),['889','890','891']);
});

test('wrong date is an empty current result and invalid date is rejected',async()=>{
  const {env}=fixture();
  assert.deepEqual(await readMeetingsForDate(env,'2026-11-05',{now:NOW}),[]);
  await assert.rejects(readMeetingsForDate(env,'2026-02-30',{now:NOW}),/Invalid meeting date/);
});
