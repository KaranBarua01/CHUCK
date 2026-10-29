import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {createCase,appendCaseEvent,readCase} from '../src/features/intelligence/workspaceCases.js';
import {readWorkspaceOverview} from '../src/features/intelligence/workspaceOverview.js';

test('MI10 actual workerd R2 overview counts only committed events across head/receipt recovery and exact replay',async()=>{
 const options=convertV4MiniflareOptions({modules:true,
  script:"export default {fetch(){return new Response('fictional MI10 local fixture')}}",
  compatibilityDate:'2026-08-17',r2Buckets:['CHUCK_CB_ARCHIVE']});
 options.telemetry={enabled:false};const mf=new Miniflare(options);
 try{
  const bucket=await mf.getR2Bucket('CHUCK_CB_ARCHIVE');
  let fail=null,operations=0,writes=0,receiptPuts=0;
  const archive={};
  for(const method of ['get','head','list','put','delete'])archive[method]=async(...args)=>{
   operations++;if(method==='put'||method==='delete')writes++;
   if(method==='put'&&fail?.(args[0]))throw Error('FICTIONAL_MI10_R2_FAILURE');
   return bucket[method](...args);
  };
  const env={CHUCK_CB_ARCHIVE:archive},actor={userId:'U_'+'e'.repeat(32),roles:['reader','writer']};
  const created=await createCase(env,actor,{question:'Fictional local recovery?',hypothesis:'Needs source review',
   market:'Fictional market',application:'Fictional component',idempotencyKey:'mi10-runtime-case'});
  const command={caseId:created.caseId,expectedRevision:1,category:'decision',code:'defer',
   reason:'Fictional evidence pending',occurredAt:'2020-01-01T00:00:00Z',idempotencyKey:'mi10-runtime-decision'};
  fail=key=>key.includes('/heads/');
  await assert.rejects(appendCaseEvent(env,actor,command),/FICTIONAL_MI10_R2_FAILURE/);
  fail=null;
  const read=async()=>{
   operations=0;writes=0;const result=await readWorkspaceOverview(env,actor,{});
   assert.ok(operations<=400);assert.equal(writes,0,'Overview must remain read-only');
   return Object.fromEntries(result.metrics.map(metric=>[metric.id,metric.value]));
  };
  const before=await read();assert.equal(before.visible_cases,1);assert.equal(before.human_decisions,0);
  const decision=await appendCaseEvent(env,actor,command);
  assert.deepEqual(await appendCaseEvent(env,actor,command),decision);
  assert.equal((await read()).human_decisions,1);
  const action={...command,expectedRevision:2,category:'action',code:'research_requested',idempotencyKey:'mi10-runtime-action'};
  fail=key=>key.includes('/receipts/')&&++receiptPuts===2;
  await assert.rejects(appendCaseEvent(env,actor,action),/FICTIONAL_MI10_R2_FAILURE/);
  fail=null;
  assert.equal((await read()).actions_recorded,1,'committed head survives lost receipt finalization');
  const recovered=await appendCaseEvent(env,actor,action);
  assert.deepEqual(await appendCaseEvent(env,actor,action),recovered);
  const after=await read();assert.equal(after.actions_recorded,1);assert.equal(after.human_decisions,1);
  assert.equal(after.verified_outcomes,null);
 }finally{await mf.dispose();}
});

test('MI10 disposable R2 backup restores accepted identities, rejects tampered exports and preserves exact retry',async()=>{
 const options=convertV4MiniflareOptions({modules:true,
  script:"export default {fetch(){return new Response('fictional MI10 backup drill')}}",
  compatibilityDate:'2026-08-17',r2Buckets:['FIXTURE_SOURCE','FIXTURE_RESTORE']});
 options.telemetry={enabled:false};const mf=new Miniflare(options);
 try{
  const original=await mf.getR2Bucket('FIXTURE_SOURCE'),restored=await mf.getR2Bucket('FIXTURE_RESTORE');
  const actor={userId:'U_'+'b'.repeat(32),roles:['reader','writer']};
  const env={CHUCK_CB_ARCHIVE:original},target={CHUCK_CB_ARCHIVE:restored};
  const created=await createCase(env,actor,{question:'Fictional backup scope?',hypothesis:'Unverified',
   market:'Fictional market',application:'Fictional component',idempotencyKey:'mi10-backup-case'});
  const command={caseId:created.caseId,expectedRevision:1,category:'decision',code:'defer',
   reason:'Fictional evidence absent',occurredAt:'2020-01-01T00:00:00Z',idempotencyKey:'mi10-backup-decision'};
  const receipt=await appendCaseEvent(env,actor,command);
  const directory=await original.list({prefix:'workspace/v1/bremer/',limit:1000});
  assert.equal(directory.truncated,false,'fixture backup must be complete');
  const hash=async text=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))).toString('hex');
  const entries=await Promise.all(directory.objects.map(async({key})=>{
   const body=await (await original.get(key)).text();return {key,body,hash:await hash(body)};
  }));
  const restore=async backup=>{
   for(const entry of backup)assert.equal(await hash(entry.body),entry.hash,'export hash mismatch');
   for(const entry of backup)assert.ok(await restored.put(entry.key,entry.body,{onlyIf:{etagDoesNotMatch:'*'}}));
  };
  await assert.rejects(restore(entries.map((entry,i)=>i===0?{...entry,body:'{}'}:entry)),/export hash mismatch/);
  assert.equal((await restored.list()).objects.length,0,'validate full export before any restore writes');
  await restore(entries);
  const before=await readCase(env,actor,{caseId:created.caseId});
  assert.deepEqual(await readCase(target,actor,{caseId:created.caseId}),before);
  assert.deepEqual(await appendCaseEvent(target,actor,command),receipt);
  await assert.rejects(readCase(target,{...actor,roles:[]},{caseId:created.caseId}),/READ_DENIED/);
  const summary=await readWorkspaceOverview(target,actor,{});
  assert.equal(summary.metrics.find(metric=>metric.id==='human_decisions').value,1);
  assert.equal(summary.metrics.find(metric=>metric.id==='verified_outcomes').value,null);
  assert.deepEqual(await readCase(env,actor,{caseId:created.caseId}),before,'original fixture remains unchanged');
 }finally{await mf.dispose();}
});
