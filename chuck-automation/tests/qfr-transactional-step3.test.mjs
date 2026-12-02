import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { acquireQfrRefreshLease, readQfrRefreshHealth } from '../src/data/qfr/sync/refreshLease.js';
import { syncQfrSnapshotToD1 } from '../src/data/qfr/sync/d1Sync.js';
import { refreshQfrToD1, runScheduledQfrRefresh, isScheduledQfrWindow, scheduledQfrRunId, QFR_SCHEDULE_CRONS } from '../src/scheduling/qfrReconciliation.js';

const now=Date.parse('2026-11-07T09:30:00.000Z');
function snapshot(n=2) {
  return {meetings:Array.from({length:n},(_,i)=>({
    responseId:String(889+i),account:'Focal Point',company:'Kelvin Manufacturing',
    prospectName:'Alex '+i,actualDate:'2026-11-06',bookedDate:'2026-11-05',
    meetingMinutes:540+i*30,approved:'Yes',callSummary:'Test call '+i,
    startEpoch:Date.parse('2026-11-06T15:00:00Z')+i*1800000
  })),nonMeetingQbos:[],counts:{meetingRows:n,nonMeetingRows:0}};
}

class FakeD1 {
  constructor() {this.state={runs:new Map(),qbo:new Map()};this.failBatchAfter=0;this.failOnBatchCall=0;this.batchCalls=0;}
  prepare(sql) {
    const db=this;
    return {
      sql, params:[],
      bind(...params){this.params=params;return this;},
      async run(){return db.execute(this,db.state);},
      async all(){return db.execute(this,db.state);},
    };
  }
  async batch(statements) {
    this.batchCalls++;
    if (this.failOnBatchCall && this.batchCalls===this.failOnBatchCall) throw new Error('Injected D1 later-batch failure');
    const staged=structuredClone(this.state);
    const results=[];
    for(let i=0;i<statements.length;i++){
      if (this.failBatchAfter && i>=this.failBatchAfter) throw new Error('Injected D1 transactional failure');
      results.push(this.execute(statements[i],staged));
    }
    this.state=staged;
    return results;
  }
  execute(stmt,state) {
    const sql=stmt.sql,params=stmt.params||[];
    if (/INSERT INTO qfr_refresh_runs/i.test(sql)) {
      const [id,startedAt,staleBefore]=params;
      const duplicate=state.runs.has(id);
      const busy=[...state.runs.values()].some(r=>r.status==='Running'&&r.started_at>staleBefore);
      if(duplicate||busy)return {meta:{changes:0}};
      state.runs.set(id,{run_id:id,status:'Running',started_at:startedAt,
        rows_inserted:0,rows_updated:0});
      return {meta:{changes:1}};
    }
    if(/SELECT rows_inserted, rows_updated FROM qfr_refresh_runs/i.test(sql)) {
      const results=[...state.runs.values()].filter(x=>x.status==='Success'&&x.run_id!==params[0]);
      results.sort((a,b)=>String(b.completed_at).localeCompare(String(a.completed_at)));
      return {results:results.slice(0,1)};
    }
    if(/SELECT id FROM qbo_records WHERE id IN/i.test(sql)) {
      return {results:params.filter(id=>state.qbo.has(id)).map(id=>({id}))};
    }
    if(/INSERT INTO qbo_records/i.test(sql)) {
      const columns=sql.match(/INSERT INTO qbo_records\s*\(([^)]+)\)/i)?.[1].split(',').map(s=>s.trim());
      assert.ok(columns && columns.length===params.length);
      const row=Object.fromEntries(columns.map((col,i)=>[col,params[i]]));
      state.qbo.set(row.id,row);
      return {meta:{changes:1}};
    }
    if(/UPDATE qfr_refresh_runs/i.test(sql) && /status = 'Success'/i.test(sql)) {
      const [completedAt,meetings,nonmeetings,inserted,updated,id]=params;
      const row=state.runs.get(id);
      if (!row || row.status!=='Running') return {meta:{changes:0}};
      Object.assign(row,{status:'Success',completed_at:completedAt,
        meeting_rows_seen:meetings,nonmeeting_rows_seen:nonmeetings,
        rows_inserted:inserted,rows_updated:updated,rows_failed:0,error_message:null});
      return {meta:{changes:1}};
    }
    if(/UPDATE qfr_refresh_runs/i.test(sql) && /status = 'Failed'/i.test(sql)) {
      const [completedAt,failed,message,id]=params;
      const row=state.runs.get(id);
      if (row && row.status==='Running')
        Object.assign(row,{status:'Failed',completed_at:completedAt,rows_failed:failed,error_message:message});
      return {meta:{changes:row?1:0}};
    }
    if(/FROM qfr_refresh_runs/i.test(sql)&&/ORDER BY completed_at DESC LIMIT 1/i.test(sql)) {
      const rs=[...state.runs.values()].filter(r=>r.status==='Success').sort((a,b)=>String(b.completed_at).localeCompare(String(a.completed_at)));
      return {results:rs.slice(0,1)};
    }
    if(/FROM qfr_refresh_runs/i.test(sql)&&/ORDER BY started_at DESC LIMIT 1/i.test(sql)) {
      const failed=/status = 'Failed'/i.test(sql);
      const rs=[...state.runs.values()].filter(r=>r.status===(failed?'Failed':'Running')).sort((a,b)=>String(b.started_at).localeCompare(String(a.started_at)));
      return {results:rs.slice(0,1)};
    }
    throw new Error('Unexpected fake D1 query: '+sql.slice(0,120));
  }
}
function env(db,enabled='true') {
  return {CHUCK_DATA_DB:db,CHUCK_QFR_SCHEDULED_REFRESH_ENABLED:enabled};
}

test('only four QFR cron slots per day (15, 19, 23 and 03 IST) are accepted',()=>{
  assert.deepEqual(QFR_SCHEDULE_CRONS,['30 9,13,17,21 * * *']);
  const dates=[];
  for(let h=0;h<24;h++)for(const m of [0,30]) {
    const epoch=Date.parse('2026-11-07T00:00:00Z')+(h*60+m)*60000;
    if(isScheduledQfrWindow(epoch)) dates.push(epoch);
  }
  assert.deepEqual(dates.map(d=>new Date(d).toISOString()),[
    '2026-11-07T09:30:00.000Z',
    '2026-11-07T13:30:00.000Z',
    '2026-11-07T17:30:00.000Z',
    '2026-11-07T21:30:00.000Z'
  ]);
  assert.equal(scheduledQfrRunId(dates[0]),'SCHEDULE_202611070930');
  assert.equal(scheduledQfrRunId(dates.at(-1)),'SCHEDULE_202611072130');
  assert.equal(isScheduledQfrWindow(Date.parse('2026-11-07T10:00:00Z')),false);
  assert.throws(()=>scheduledQfrRunId(Date.parse('2026-11-07T10:00:00Z')),/Invalid scheduled/);
});

test('Wrangler retires QFR while preserving shared cron slots and independent SOP triggers',()=>{
  const config = readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  assert.match(config,/"CHUCK_QFR_SCHEDULED_REFRESH_ENABLED": "false"/);
  assert.match(config,/"CHUCK_QBO_DB_PRIMARY_ENABLED": "true"/);
  assert.match(config,/"crons": \["30 9,13,17,21 \* \* \*", "30 20 \* \* \*", "0 22,23 \* \* \*", "30 10 \* \* \*", "30 14 \* \* \*", "\*\/5 \* \* \* \*"\]/);
  assert.match(config,/"CHUCK_QFR_ALERT_CHANNEL_ID": "C0BH0D13GQK"/);
  // Keep the separate intelligence-ingestion flags OFF.
  assert.match(config,/"CHUCK_INTEL_ENABLED": "false"/);
  assert.match(config,/"CHUCK_CB_EVIDENCE_ENABLED": "false"/);
});

test('existing 40-row QFR batching is preserved and success is marked after all batches',async()=>{
  const db=new FakeD1();
  const result=await syncQfrSnapshotToD1(env(db),snapshot(85),{runId:'TEST_BATCHED'});
  assert.equal(result.status,'Success');
  assert.equal(result.syncedRows,85);
  assert.equal(db.batchCalls,3);
  assert.equal(db.state.qbo.get('889').refresh_run_id,'TEST_BATCHED');
  assert.equal(db.state.qbo.get('973').refresh_run_id,'TEST_BATCHED');
  assert.equal(db.state.runs.get('TEST_BATCHED').status,'Success');
});

test('no artificial 2,000-row cap: 2,001 QFR rows synchronize in batches',async()=>{
  const db=new FakeD1();
  const result=await syncQfrSnapshotToD1(env(db),snapshot(2001),{runId:'LARGE'});
  assert.equal(result.status,'Success');
  assert.equal(result.syncedRows,2001);
  assert.equal(db.batchCalls,51);
  assert.equal(db.state.qbo.size,2001);
  assert.equal(db.state.runs.get('LARGE').status,'Success');
});

test('later-batch failure records Failed without publishing a Success marker',async()=>{
  const db=new FakeD1();
  await syncQfrSnapshotToD1(env(db),snapshot(85),{runId:'EARLIER'});
  db.failOnBatchCall=db.batchCalls+2;
  await assert.rejects(syncQfrSnapshotToD1(env(db),snapshot(85),{runId:'INTERRUPTED'}),/Injected D1 later-batch failure/);
  assert.equal(db.state.runs.get('INTERRUPTED').status,'Failed');
  assert.equal(db.state.runs.get('EARLIER').status,'Success');
  // The first batch can commit, but the run never becomes published.
  assert.equal(db.state.qbo.get('889').refresh_run_id,'INTERRUPTED');
  assert.equal(db.state.qbo.get('929').refresh_run_id,'EARLIER');
});

test('an active manual writer stops the scheduled writer from acquiring a second lease',async()=>{
  const db=new FakeD1();
  const lease=await acquireQfrRefreshLease(env(db),{runId:'MANUAL',now:Date.now()});
  assert.equal(lease.acquired,true);
  const result=await runScheduledQfrRefresh({scheduledTime:now},env(db),{
    getTruthSnapshot:async()=>{throw new Error('Should not download source while busy');}
  });
  assert.equal(result.status,'Skipped');
  assert.equal(db.batchCalls,0);
});

test('repeated run ID is idempotent, even after success',async()=>{
  const db=new FakeD1();
  const first=await syncQfrSnapshotToD1(env(db),snapshot(),{runId:'SAME'});
  assert.equal(first.status,'Success');
  const second=await syncQfrSnapshotToD1(env(db),snapshot(),{runId:'SAME'});
  assert.equal(second.status,'Skipped');
  assert.equal(db.batchCalls,1);
});

test('unexpected source row collapse is blocked before publishing',async()=>{
  const db=new FakeD1();
  await syncQfrSnapshotToD1(env(db),snapshot(25),{runId:'BASELINE'});
  await assert.rejects(syncQfrSnapshotToD1(env(db),snapshot(2),{runId:'COLLAPSE'}),/source row count fell/);
  assert.equal(db.state.runs.get('COLLAPSE').status,'Failed');
  assert.equal(db.state.qbo.get('889').refresh_run_id,'BASELINE');
});

test('duplicated Response IDs are rejected without modifying published D1 records',async()=>{
  const db=new FakeD1();
  await syncQfrSnapshotToD1(env(db),snapshot(),{runId:'BASE'});
  const duplicated=snapshot();
  duplicated.meetings[1].responseId='889';
  await assert.rejects(syncQfrSnapshotToD1(env(db),duplicated,{runId:'DUPE'}),/Duplicate QFR Response ID/);
  assert.equal(db.state.runs.get('DUPE').status,'Failed');
  assert.equal(db.state.qbo.get('889').refresh_run_id,'BASE');
});

test('scheduled refresh downloads only after acquiring lease and publishes using same run',async()=>{
  const db=new FakeD1();
  let called=0;
  const result=await runScheduledQfrRefresh({scheduledTime:now},env(db),{
    getTruthSnapshot:async(_env,opts)=>{called++;assert.equal(opts.forceRefresh,true);return snapshot();}
  });
  assert.equal(result.status,'Success');
  assert.equal(called,1);
  assert.equal(db.state.qbo.get('889').refresh_run_id,'SCHEDULE_202611070930');
  assert.equal(db.state.runs.get('SCHEDULE_202611070930').status,'Success');
});

test('source failure marks the lease failed and sends an isolated alert',async()=>{
  const db=new FakeD1();
  let alerts=0;
  await assert.rejects(refreshQfrToD1(env(db),{runId:'FAIL_SOURCE'},{
    getTruthSnapshot:async()=>{throw new Error('Mock SharePoint unavailable');},
    notifyFailure:async()=>{alerts++;}
  }),/Mock SharePoint unavailable/);
  assert.equal(alerts,1);
  assert.equal(db.state.runs.get('FAIL_SOURCE').status,'Failed');
});

test('health reporting includes a successful run and recent failures',async()=>{
  const db=new FakeD1();
  await syncQfrSnapshotToD1(env(db),snapshot(),{runId:'HEALTH'});
  const status=await readQfrRefreshHealth(env(db));
  assert.equal(status.lastSuccess.run_id,'HEALTH');
  assert.equal(status.lastFailure,null);
});

test('D1 cutover blocks scheduled, manual and direct QFR ingestion before side effects',async()=>{
 const noTouch=()=>{throw Error('Retired import touched an external dependency or D1');};
 const primary={CHUCK_QBO_DB_PRIMARY_ENABLED:'true',CHUCK_QFR_SCHEDULED_REFRESH_ENABLED:'true',CHUCK_DATA_DB:{prepare:noTouch,batch:noTouch}};
 const hooks={acquireLease:noTouch,getTruthSnapshot:noTouch,syncQfrSnapshotToD1:noTouch,deliverLegacyQfrOps:noTouch,notifyFailure:noTouch};
 const schedule=await runScheduledQfrRefresh({scheduledTime:now},primary,hooks);
 assert.equal(schedule.status,'disabled');
 for(const mode of ['manual','scheduled']){
   const result=await refreshQfrToD1(primary,{mode,runId:'RETIRED'},hooks);
   assert.equal(result.status,'Retired');
   assert.equal(result.reason,'d1-primary');
 }
 await assert.rejects(syncQfrSnapshotToD1(primary,snapshot(),{runId:'DIRECT'}),/disabled after CHUCK D1-primary cutover/);
});
