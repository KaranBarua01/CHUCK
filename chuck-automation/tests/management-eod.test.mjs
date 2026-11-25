import test from 'node:test';
import assert from 'node:assert/strict';
import {managementPeriods,formatManagementEod,buildManagementEod} from '../src/scheduling/managementEod.js';
import {runScheduledPilotReport} from '../src/scheduling/parallelReports.js';
const row=(id,day,qbo='Meeting',extra={})=>({id,booked_date:day,qbo,account:'Client '+id,company_name:'Prospect '+id,source:'Call',sdr_user_id:1,sdr_name:'SDR A',coe_user_id:2,coe_name:'COE A',...extra});
test('Sunday week and month overlap; no future dates',()=>{
  assert.deepEqual(managementPeriods('2026-11-01'),{first:'2026-11-01',monthStart:'2026-11-01',weekStart:'2026-11-01',weekEnd:'2026-11-07',weekLabel:'1–7 Nov'});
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
  assert.match(query,/FROM v_qbo_eligible_production WHERE booked_date BETWEEN \? AND \?/);
  assert.deepEqual(params,['2026-11-29','2026-12-01']);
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
  assert.equal(f.calls[parent].channel,'C0BH0D13GQK');
  assert.equal(f.calls[reply].channel,'C0BH0D13GQK');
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
