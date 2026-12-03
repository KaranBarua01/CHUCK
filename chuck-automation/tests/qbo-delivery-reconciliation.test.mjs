import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {claimDelivery,completeDelivery,checkpointDelivery,getDelivery,reconcileDelivery} from '../src/features/qbo-intake/twoTableApprovalStore.js';
import {postApprovedOps} from '../src/features/qbo-intake/approvalWorkflow.js';
import {OPS_RECOVERY_SQL,enqueueOpsRecovery,processOpsRecovery,recoverApprovedOpsQbo,opsMessageMatches,verifiedFileShare} from '../src/features/qbo-intake/qboOpsDeliveryRecovery.js';
const channel='C0OPSHAND01',thread='1796230863.182819',source='F0SOURCE001',file='F0UPLOAD001';
const rid='261202008',past='2026-12-02T17:01:02.801Z';
const actor={user_id:'U0CHUCK0001',bot_id:'B0CHUCK0001'};
const message={user:actor.user_id,bot_id:actor.bot_id,ts:thread,text:'*Approved Meeting — Ops Handoff*\n*Response ID:* '+rid};
const parent={status:'SENT',channel_id:channel,ts:thread};
const oldClaim={status:'CLAIMED',at:past,attempt:1};
const sent={status:'SENT',channel_id:channel,file_id:file,thread_ts:thread,source_file_id:source};
function fixture(delivery={},id=rid){
 const sql=new DatabaseSync(':memory:');
 const cols=['workflow_submission_id','workflow_submission_key','workflow_slack_team_id','workflow_source_channel_id','workflow_sdr_member_id','workflow_atl_member_id','workflow_tl_member_id','account','qbo','company_name','prospect_name','prospect_email','job_title','phone_number','booked_date','actual_date','meeting_time','time_zone','material','volume','commodity_offered','specific_part','urgency','call_summary','call_recording','call_recording_file_id','sdr_rating','source','os_update','updated_at','approved','refresh_run_id','record_type','workflow_last_decision_json'];
 sql.exec('CREATE TABLE qbo_records(id INTEGER PRIMARY KEY,workflow_delivery_json TEXT NOT NULL DEFAULT \'{}\','+cols.map(c=>c+' TEXT').join(',')+');CREATE TABLE qbo_activity(response_id INTEGER PRIMARY KEY,created_at_utc TEXT)');
 let intercept=null;
 const db={prepare(q){return {bind(...args){return {
  async first(){return sql.prepare(q).get(...args)||null},
  async all(){return {results:sql.prepare(q).all(...args)}},
  async run(){const override=intercept?.(q,args);return override||{meta:{changes:Number(sql.prepare(q).run(...args).changes)}}}
 }}}}};
 const env={CHUCK_DATA_DB:db,CHUCK_QBO_STRICT_TWO_TABLES_ENABLED:'true',CHUCK_INTEGER_RESPONSE_IDS_ENABLED:'true',
  CHUCK_QBO_REVIEW_ENABLED:'true',CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'true',CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C0TEST00001',
  CHUCK_QBO_OPS_CHANNEL_ID:channel,SLACK_BOT_TOKEN:'synthetic',CHUCK_QBO_ATL_CHANNELS_JSON:'{}'};
 const row={response_id:String(id),submission_id:'submission-'+id,source_channel_id:'D0SOURCE001',qbo_type:'Meeting',approval_status:'APPROVED',account:'Example',company_name:'Example Co',call_recording_file_id:source};
 const audit={decision:'APPROVED',rating:4,client_invited:'YES',actor_member_id:'U0REVIEW001',happened_at_utc:past};
 sql.prepare("INSERT INTO qbo_records(id,workflow_submission_id,workflow_source_channel_id,refresh_run_id,record_type,qbo,approved,workflow_last_decision_json,workflow_delivery_json,account,call_recording_file_id) VALUES(?,?,'D0SOURCE001','CHUCK_SLACK','Meeting','Meeting','Yes',?,?,'Example',?)").run(Number(id),row.submission_id,JSON.stringify(audit),JSON.stringify(delivery),source);
 const read=()=>JSON.parse(sql.prepare('SELECT workflow_delivery_json d FROM qbo_records WHERE id=?').get(Number(id)).d);
 const set=(key,v)=>sql.prepare("UPDATE qbo_records SET workflow_delivery_json=json_set(workflow_delivery_json,?,json(?)) WHERE id=?").run('$.'+key,JSON.stringify(v),Number(id));
 return {sql,env,row,audit,read,set,intercept:f=>{intercept=f}};
}
test('unrelated delivery changes cannot steal an acknowledgement; duplicate claim returns actual receipt',async()=>{
 const f=fixture();
 const claim=await claimDelivery(f.env,f.row,'OPS_HANDOFF',{destination:channel,kind:'message'});
 assert.equal(claim.claimed,true);
 f.intercept((q,args)=>{if(q.includes('UPDATE qbo_records')&&args[0]==='$."OPS_HANDOFF"')f.set('ATL_CARD',{status:'SENT',ts:'1796230863.000001'})});
 assert.deepEqual(await completeDelivery(f.env,claim.id,{ok:true,leaseId:claim.leaseId,channelId:channel,ts:thread}),{ok:true});
 assert.equal(f.read().ATL_CARD.status,'SENT');
 const next=await claimDelivery(f.env,f.row,'OPS_HANDOFF');
 assert.equal(next.done,true);assert.equal(next.record.ts,thread);
 f.sql.close();
});
test('expired ambiguous message never republished; file share checkpoint fenced against stale workers',async()=>{
 const f=fixture({OPS_HANDOFF:oldClaim});
 const no=await claimDelivery(f.env,f.row,'OPS_HANDOFF');
 assert.equal(no.claimed,false);assert.equal(no.reason,'reconcile-required');
 const first=await claimDelivery(f.env,f.row,'OPS_RECORDING_FILE',{kind:'file',sourceFileId:source,destination:channel,threadTs:thread});
 f.set('OPS_RECORDING_FILE',{...first.record,at:'2000-01-01T00:00:00.000Z'});
 const second=await claimDelivery(f.env,f.row,'OPS_RECORDING_FILE',{kind:'file',sourceFileId:source,destination:channel,threadTs:thread});
 assert.equal(second.claimed,true);assert.notEqual(second.leaseId,first.leaseId);
 assert.equal((await checkpointDelivery(f.env,first.id,first.leaseId,{upload_file_id:file,size:123,filename:'QBO.wav'})).ok,false);
 assert.equal((await completeDelivery(f.env,first.id,{ok:true,leaseId:first.leaseId,channelId:channel,extra:{file_id:file}})).ok,false);
 assert.equal((await checkpointDelivery(f.env,second.id,second.leaseId,{upload_file_id:file,size:123,filename:'QBO.wav'})).ok,true);
 f.set('OPS_RECORDING_FILE',{...f.read().OPS_RECORDING_FILE,at:'2000-01-01T00:00:00.000Z'});
 assert.equal((await claimDelivery(f.env,f.row,'OPS_RECORDING_FILE',{kind:'file'})).reason,'reconcile-required');
 f.sql.close();
});
test('actual Slack success plus repeated D1 receipt failures returns failure; recovery adopts the existing bot card without reposting',async t=>{
 const f=fixture({OPS_RECORDING_FILE:sent});
 let posts=0,body;
 t.mock.method(globalThis,'fetch',async(url,init={})=>{
  if(String(url).includes('chat.postMessage')){posts++;body=JSON.parse(init.body);return Response.json({ok:true,channel,ts:thread})}
  if(String(url).includes('auth.test'))return Response.json({ok:true,...actor});
  if(String(url).includes('conversations.history'))return Response.json({ok:true,messages:[{...message,text:body.text}],has_more:false});
  throw Error('Unexpected fetch');
 });
 f.intercept((q,args)=>{if(q.includes('UPDATE qbo_records')&&args[0]==='$."OPS_HANDOFF"'&&JSON.parse(args[1]).status==='SENT')return {meta:{changes:0}}});
 const result=await postApprovedOps(f.env,f.row,f.audit,{queueRecording:false});
 assert.equal(result.ok,false);assert.equal(result.reason,'receipt-unconfirmed');assert.equal(posts,1);
 assert.equal(f.read().OPS_HANDOFF.status,'CLAIMED');
 assert.equal((await postApprovedOps(f.env,f.row,f.audit,{queueRecording:false})).ok,false);assert.equal(posts,1);
 // Simulate a lease that expired after the existing Slack send.
 f.set('OPS_HANDOFF',{...f.read().OPS_HANDOFF,at:past,first_attempt_at:past});
 f.intercept(null);
 assert.equal((await recoverApprovedOpsQbo(f.env,rid,{now:Date.parse('2026-12-03T12:00:00Z')})).status,'delivered');
 assert.equal(f.read().OPS_HANDOFF.ts,thread);assert.equal(posts,1);
 f.sql.close();
});
test('recovery matches only exact bot-authored parent; ambiguous matches never cause new posts',async t=>{
 assert.equal(opsMessageMatches(message,actor,rid),true);
 assert.equal(opsMessageMatches({...message,user:'UOTHER',bot_id:'BOTHER'},actor,rid),false);
 assert.equal(opsMessageMatches({...message,thread_ts:'1796230863.000000'},actor,rid),false);
 assert.equal(opsMessageMatches(message,actor,'26120200'),false);
 const f=fixture({OPS_HANDOFF:oldClaim});
 let calls=[];
 t.mock.method(globalThis,'fetch',async(url)=>{
  calls.push(String(url));
  if(String(url).includes('auth.test'))return Response.json({ok:true,...actor});
  if(String(url).includes('conversations.history'))return Response.json({ok:true,messages:[message,{...message,ts:'1796230864.000001'}]});
  throw Error('No post permitted');
 });
 const result=await recoverApprovedOpsQbo(f.env,rid,{now:Date.parse('2026-12-03T12:00:00Z')});
 assert.equal(result.reason,'handoff-not-uniquely-verified');assert.equal(f.read().OPS_HANDOFF.status,'CLAIMED');
 assert.equal(calls.some(x=>x.includes('chat.postMessage')),false);
 f.sql.close();
});
test('lost upload response is reconciled only from exact file, size and parent thread',async t=>{
 const receipt={status:'RECONCILE',at:past,kind:'file',source_file_id:source,upload_file_id:file,size:123,destination:channel,thread_ts:thread};
 const f=fixture({OPS_HANDOFF:parent,OPS_RECORDING_FILE:receipt});
 const info={id:file,size:123,shares:{private:{[channel]:[{ts:'1796230870.000001',thread_ts:thread}]}}};
 assert.equal(verifiedFileShare(info,receipt,channel,thread),'1796230870.000001');
 assert.equal(verifiedFileShare(info,receipt,channel,'1796230000.000001'),null);
 t.mock.method(globalThis,'fetch',async url=>{assert.match(String(url),/files\.info/);return Response.json({ok:true,file:info})});
 const result=await recoverApprovedOpsQbo(f.env,rid);
 assert.equal(result.status,'delivered');assert.equal(result.reconciled,true);
 assert.equal(f.read().OPS_RECORDING_FILE.file_id,file);assert.equal(f.read().OPS_RECORDING_FILE.status,'SENT');
 f.sql.close();
});
test('cron dispatch survives send failure, duplicate cron and duplicate jobs; manual and revised recording receipts are not replayed',async()=>{
 const f=fixture({OPS_HANDOFF:parent});let jobs=[],fail=true;
 f.env.CHUCK_REQUEST_PIPELINE={async send(job){if(fail)throw Error('Queue response lost');jobs.push(job)}};
 const now=Date.now(),first=await enqueueOpsRecovery(f.env,{now});
 assert.equal(first.failed,1);assert.equal(f.read().OPS_RECONCILIATION.status,'RETRY_PENDING');
 assert.equal((await enqueueOpsRecovery(f.env,{now:now+1000})).queued,0);
 fail=false;assert.equal((await enqueueOpsRecovery(f.env,{now:now+61000})).queued,1);
 assert.equal((await enqueueOpsRecovery(f.env,{now:now+62000})).queued,0);
 let recoveries=0;
 const opt={now:now+62000,recover:async()=>{recoveries++;f.set('OPS_RECORDING_FILE',sent);return {status:'delivered'}}};
 assert.equal((await processOpsRecovery(f.env,rid,jobs[0].dispatchId,opt)).status,'COMPLETE');
 assert.equal((await processOpsRecovery(f.env,rid,jobs[0].dispatchId,opt)).status,'stale-dispatch');assert.equal(recoveries,1);
 const due=()=>f.sql.prepare(OPS_RECOVERY_SQL).all('C0TEST00001',new Date(now+100000).toISOString(),12);
 assert.equal(due().length,0);
 f.set('ATL_RECORDING_REVISION',{request_id:'a'.repeat(32),source_file_id:source});
 f.set('OPS_RECORDING_FILE_'+'a'.repeat(32),sent);assert.equal(due().length,0);
 f.set('OPS_RECORDING_FILE_'+'a'.repeat(32),null);assert.equal(due().length,1);
 f.set('OPS_MANUAL_RECORDING',{status:'MANUAL_ATTACHED',file_id:file,expected_source_file_id:source,revision_request_id:'a'.repeat(32),channel_id:channel,thread_ts:thread,attachment_ts:'1796230870.000001'});
 assert.equal(due().length,0);assert.equal((await recoverApprovedOpsQbo(f.env,rid)).status,'manual-attached');
 f.sql.close();
});
