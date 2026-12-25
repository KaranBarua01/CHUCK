import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {managementPeriods,formatManagementEod,buildManagementEod} from '../src/scheduling/managementEod.js';
import {runScheduledPilotReport,runManagementEodPreview} from '../src/scheduling/parallelReports.js';
import {handleRequestPipelineMessage} from '../src/infrastructure/requestPipeline.js';
const row=(id,day,qbo='Meeting',extra={})=>({id,booked_date:day,qbo,account:'Client '+id,company_name:'Prospect '+id,source:'Call',sdr_user_id:1,sdr_name:'SDR A',coe_user_id:2,coe_name:'COE A',...extra});
test('Sunday week and month overlap; no future dates',()=>{
  assert.deepEqual(managementPeriods('2026-11-01'),{first:'2026-11-01',monthStart:'2026-11-01',weekStart:'2026-11-01',weekEnd:'2026-11-07',weekLabel:'1–7 Nov',rollupStart:'2026-11-01',previousWeekStart:null,previousMonthStart:null});
  assert.equal(managementPeriods('2026-12-01').first,'2026-11-29');
  assert.throws(()=>managementPeriods('2026-02-30'),/Invalid/);
});
test('monthly weekly daily summaries share eligible facts, all daily actors, no mentions',()=>{
  const data=[row('old','2026-11-29'),row('a','2026-12-01'),row('b','2026-12-01','NDA',{sdr_user_id:3,sdr_name:'SDR B',source:'Email'}),row('c','2026-12-01','RFQ',{sdr_user_id:4,sdr_name:'SDR C'}),row('d','2026-12-01','Meeting',{sdr_user_id:5,sdr_name:'SDR D',coe_user_id:null,coe_name:null,source:'Other'})];
  const r=formatManagementEod(data,'2026-12-01');
  assert.deepEqual(r.totals,{monthly:4,weekly:5,daily:4});
  assert.match(r.message,/MONTHLY PERFORMANCE \| DECEMBER[\s\S]*WEEKLY PERFORMANCE \| 29 NOV–5 DEC[\s\S]*DAILY PERFORMANCE \| 1 DEC/);
  assert.match(r.message,/Meetings \(2\) \| NDA \(1\) \| RFQ \(1\)/);
  assert.match(r.message,/Call \(50\.0%\) \| Email \(25\.0%\) \| Other \(25\.0%\)/);
  assert.match(r.message,/SDR Crew — 4[\s\S]*SDR D \(1\)/);
  assert.match(r.message,/Unresolved \(1\)/);
  assert.doesNotMatch(r.message,/Prospect|<@/);
  assert.match(r.replies.join('\n'),/Prospect d/);
  assert.doesNotMatch(r.replies.join('\n'),/Prospect old|<@/);
  assert.throws(()=>formatManagementEod([data[0],data[0]],'2026-12-01'),/one row per QBO ID/);
});
test('zero day and large threaded details do not truncate records',()=>{
  const zero=formatManagementEod([],'2026-11-25');
  assert.match(zero.message,/Total QBOs — 0/);
  assert.match(zero.replies[0],/No eligible QBOs/);
  const data=Array.from({length:100},(_,i)=>row('ID'+i,'2026-11-25'));
  const r=formatManagementEod(data,'2026-11-25');
  assert.ok(r.replies.length>1);
  assert.ok(r.replies.every(x=>x.length<=3800));
  assert.equal((r.replies.join('\n').match(/\[ID\d+\]/g)||[]).length,100);
});
test('snapshot query bounded by earliest period and report CT date',async()=>{
  let query,params;
  const db={prepare(sql){query=sql;return {bind(...args){params=args;return {async all(){return {results:[]};}};}};}};
  await buildManagementEod(db,'2026-12-01');
  assert.match(query,/FROM v_qbo_eligible_production v WHERE booked_date BETWEEN \? AND \?/);
  assert.deepEqual(params,['2026-11-29','2026-12-01']);
});
test('Management EOD excludes inconsistent meeting approvals but preserves NDA/RFQ production',async()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  sql.exec(`CREATE TABLE qbo_records(id TEXT PRIMARY KEY,approved TEXT,is_approved INTEGER);
   CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,approval_status TEXT);
   CREATE TABLE v_qbo_eligible_production(id TEXT,booked_date TEXT,qbo TEXT,source TEXT,account TEXT,company_name TEXT,sdr_user_id INTEGER,sdr_name TEXT,coe_user_id INTEGER,coe_name TEXT);
   INSERT INTO qbo_records VALUES('yes',' YeS ',1),('rejected','yes',1),('pending','yes',0),('no','no',1),('unknown','yes',1);
   INSERT INTO qbo_activity VALUES('yes','APPROVED'),('rejected','REJECTED'),('pending','PENDING'),('no','APPROVED');`);
  const put=sql.prepare("INSERT INTO v_qbo_eligible_production VALUES (?,'2026-12-01',?,'Call','Client',?,1,'SDR',2,'COE')");
  for(const [id,kind] of [['yes','Meeting'],['rejected','Meeting'],['pending','Meeting'],['no','Meeting'],['unknown','Meeting'],['nda','NDA'],['rfq','RFQ']])put.run(id,kind,id);
  const db={prepare(query){return {bind(...args){return {async all(){return {results:sql.prepare(query).all(...args)}}}}}}};
  const result=await buildManagementEod(db,'2026-12-01');
  assert.deepEqual(result.totals,{monthly:3,weekly:3,daily:3});
  assert.ok(result.message.includes('Meetings (1) | NDA (1) | RFQ (1)'));
  for(const id of ['rejected','pending','unknown','no'])assert.ok(!result.replies.join(' ').includes('['+id+']'));
 }finally{sql.close();}
});
const event={cron:'30 20 * * *',scheduledTime:Date.parse('2026-11-25T20:30:00Z')};
function fixture({duplicate=false,failReply=false,refreshFailed=false}={}){
  const calls=[];
  const db={prepare(sql){return {bind(...args){return {
    async run(){calls.push({sql,args});return {meta:{changes:duplicate&&sql.includes('INSERT OR IGNORE')?0:1}};},
    async all(){calls.push({sql,args});return {results:[row('a','2026-11-25')]};}
  };}};}};
  const env={CHUCK_DATA_DB:db,CHUCK_REPORT_PILOT_ENABLED:'true',CHUCK_REPORT_PILOT_CHANNEL_ID:'C0BH0D13GQK',SLACK_BOT_TOKEN:'fake'};
  const deps={refreshQfr:async(_env,options)=>{calls.push({refresh:options});return refreshFailed?{status:'Failed'}:{status:'Success',d1Sync:{status:'Success',failedRows:0}};},
    post:async(_token,channel,text,opts)=>{calls.push({channel,text,opts});if(failReply&&opts?.threadTs)throw new Error('reply failed');return {ts:opts?.threadTs?'2.2':'1.1'};}};
  return {calls,env,deps};
}
test('QFR fresh publication precedes snapshot; parent receipt precedes reply',async()=>{
  const f=fixture();const result=await runScheduledPilotReport(event,f.env,f.deps);
  assert.equal(result.status,'posted');
  const refresh=f.calls.findIndex(x=>x.refresh);
  const snapshot=f.calls.findIndex(x=>x.sql?.includes('FROM v_qbo_eligible_production'));
  const parent=f.calls.findIndex(x=>x.channel&&!x.opts?.threadTs);
  const receipt=f.calls.findIndex(x=>x.sql?.includes('SET slack_ts='));
  const reply=f.calls.findIndex(x=>x.opts?.threadTs==='1.1');
  const posted=f.calls.findIndex(x=>x.sql?.includes("SET status='posted'"));
  assert.ok(refresh<snapshot&&snapshot<parent&&parent<receipt&&receipt<reply&&reply<posted);
  assert.equal(f.calls[parent].channel,'C0AGVLF0RC2');
  assert.equal(f.calls[reply].channel,'C0AGVLF0RC2');
  assert.ok(f.calls.filter(x=>x.channel).every(x=>x.channel==='C0AGVLF0RC2'));
  assert.ok(f.calls.some(x=>x.sql?.includes('INSERT OR IGNORE')&&x.args[0]==='qbo:2026-11-25'));
});
test('failed refresh sends no misleading report; duplicate does not refresh or post',async()=>{
  const f=fixture({refreshFailed:true});await assert.rejects(runScheduledPilotReport(event,f.env,f.deps),/withheld/);
  assert.equal(f.calls.filter(x=>x.channel).length,0);
  const d=fixture({duplicate:true});assert.equal((await runScheduledPilotReport(event,d.env,d.deps)).status,'duplicate');
  assert.equal(d.calls.filter(x=>x.channel||x.refresh).length,0);
});
test('reply failure records failed with parent receipt, not posted',async()=>{
  const f=fixture({failReply:true});await assert.rejects(runScheduledPilotReport(event,f.env,f.deps),/reply failed/);
  assert.ok(f.calls.some(x=>x.sql?.includes('SET slack_ts=')&&x.args[0]==='1.1'));
  assert.ok(f.calls.some(x=>x.sql?.includes("SET status='failed'")));
  assert.ok(!f.calls.some(x=>x.sql?.includes("SET status='posted'")));
});

const previewAt=Date.parse('2026-11-25T17:00:00Z');
const previewJob={requestId:'management-eod-preview:2026-11-25:a1b2c3d4e5f6',requestedAt:previewAt};
test('operator preview refreshes and posts as bot without claiming scheduled EOD',async()=>{
  const f=fixture();const result=await runManagementEodPreview(f.env,previewJob,{...f.deps,now:()=>previewAt});
  assert.equal(result.status,'posted');
  assert.ok(f.calls.some(x=>x.sql?.includes('INSERT OR IGNORE')&&x.args[0]==='qbo:preview:2026-11-25:a1b2c3d4e5f6'));
  assert.ok(!f.calls.some(x=>x.args?.includes('qbo:2026-11-25')));
  assert.deepEqual(f.calls.find(x=>x.refresh).refresh,{mode:'manual',runId:'EOD_PREVIEW_20261125_a1b2c3d4e5f6'});
  assert.match(f.calls.find(x=>x.channel&&!x.opts?.threadTs).text,/Manual preview/);
  assert.ok(f.calls.some(x=>x.opts?.threadTs==='1.1'));
  assert.ok(f.calls.filter(x=>x.channel).every(x=>x.channel==='C0BH0D13GQK'));
});
test('preview rejects expired or malformed requests and duplicate deliveries',async()=>{
  const f=fixture();
  assert.equal((await runManagementEodPreview(f.env,previewJob,{...f.deps,now:()=>previewAt+16*60000})).status,'invalid-or-expired-preview');
  assert.equal((await runManagementEodPreview(f.env,{...previewJob,requestId:'bad'},{...f.deps,now:()=>previewAt})).status,'invalid-or-expired-preview');
  assert.equal(f.calls.length,0);
  const d=fixture({duplicate:true});
  assert.equal((await runManagementEodPreview(d.env,previewJob,{...d.deps,now:()=>previewAt})).status,'duplicate');
  assert.ok(!d.calls.some(x=>x.channel||x.refresh));
});
test('queue preview accepts only narrow private job envelope',async()=>{
  const f=fixture();let called=0;
  const hook={runManagementEodPreview:async(env,job)=>{called++;assert.equal(env,f.env);assert.deepEqual(job,previewJob);return {status:'posted'};}};
  const body={schema:'chuck-request-pipeline-v1',type:'MANAGEMENT_EOD_PREVIEW',...previewJob};
  assert.equal((await handleRequestPipelineMessage({...body,destination:'wrong'},f.env,null,hook)).status,'invalid-preview-job');
  assert.equal((await handleRequestPipelineMessage(body,f.env,null,hook)).status,'posted');
  assert.equal(called,1);
});

test('unapproved configuration fails closed before refreshing or posting',async()=>{
  const f=fixture();
  f.env.CHUCK_REPORT_PILOT_CHANNEL_ID='C_OTHER';
  await assert.rejects(runScheduledPilotReport(event,f.env,f.deps),/destination/);
  assert.equal(f.calls.length,0);
});

test('D1-primary scheduled EOD reads canonical data without refreshing QFR',async()=>{
 const f=fixture({refreshFailed:true});
 f.env.CHUCK_QBO_DB_PRIMARY_ENABLED='true';
 f.deps.refreshQfr=async()=>{throw Error('Must not refresh retired workbook');};
 assert.equal((await runScheduledPilotReport(event,f.env,f.deps)).status,'posted');
 assert.ok(f.calls.some(x=>x.sql?.includes('FROM v_qbo_eligible_production')));
 assert.ok(f.calls.filter(x=>x.channel).every(x=>x.channel==='C0AGVLF0RC2'));
 assert.ok(!f.calls.some(x=>x.refresh||x.sql?.includes('qfr_refresh_runs')));
 const duplicate=fixture({duplicate:true});
 duplicate.env.CHUCK_QBO_DB_PRIMARY_ENABLED='true';
 assert.equal((await runScheduledPilotReport(event,duplicate.env,duplicate.deps)).status,'duplicate');
 assert.equal(duplicate.calls.filter(x=>x.channel||x.refresh).length,0);
});
test('D1-primary preview remains private and does not claim scheduled EOD',async()=>{
 const f=fixture({refreshFailed:true});
 f.env.CHUCK_QBO_DB_PRIMARY_ENABLED='true';
 f.deps.refreshQfr=async()=>{throw Error('Must not refresh retired workbook');};
 assert.equal((await runManagementEodPreview(f.env,previewJob,{...f.deps,now:()=>previewAt})).status,'posted');
 assert.ok(f.calls.some(x=>x.args?.includes('qbo:preview:2026-11-25:a1b2c3d4e5f6')));
 assert.ok(!f.calls.some(x=>x.args?.includes('qbo:2026-11-25')));
 assert.ok(f.calls.filter(x=>x.channel).every(x=>x.channel==='C0BH0D13GQK'));
 assert.match(f.calls.find(x=>x.channel&&!x.opts?.threadTs).text,/live D1 snapshot/);
});
test('D1-primary EOD fails closed on a real canonical read failure',async()=>{
 const f=fixture();
 f.env.CHUCK_QBO_DB_PRIMARY_ENABLED='true';
 const original=f.env.CHUCK_DATA_DB.prepare;
 f.env.CHUCK_DATA_DB.prepare=sql=>sql.includes('FROM v_qbo_eligible_production')?
   {bind(){return {async all(){throw Error('D1 unavailable');}};}}:original(sql);
 await assert.rejects(runScheduledPilotReport(event,f.env,f.deps),/D1 unavailable/);
 assert.equal(f.calls.filter(x=>x.channel||x.refresh).length,0);
 assert.ok(f.calls.some(x=>x.sql?.includes("SET status='failed'")));
});
