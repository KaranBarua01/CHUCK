// Exercise the actual local workerd/R2 implementation, not just a Map substitute.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {createCase,appendCaseEvent,readCase,listCaseEvents} from '../src/features/intelligence/workspaceCases.js';
test('MI-06 local workerd R2 conditional creates, CAS revisions and exact retries preserve one commit',async()=>{
 const options=convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('local fixture')}}",compatibilityDate:'2026-08-17',r2Buckets:['CHUCK_CB_ARCHIVE']});
 options.telemetry={enabled:false};
 const mf=new Miniflare(options);
 try{
  const bucket=await mf.getR2Bucket('CHUCK_CB_ARCHIVE'),env={CHUCK_CB_ARCHIVE:bucket},actor={userId:'U_'+'f'.repeat(32),roles:['reader','writer']};
  const input={question:'Fictional R2 conditional case?',hypothesis:'Requires evidence',market:'Fictional parts',application:'Unknown',idempotencyKey:'local-r2-create'};
  const created=await Promise.all([createCase(env,actor,input),createCase(env,actor,input)]);
  assert.deepEqual(created[0],created[1]);const c=created[0];
  const event={caseId:c.caseId,expectedRevision:1,category:'decision',code:'defer',reason:'Fictional source check needed',occurredAt:'2020-01-01T00:00:00Z',idempotencyKey:'local-r2-event'};
  const results=await Promise.allSettled([appendCaseEvent(env,actor,event),appendCaseEvent(env,actor,{...event,idempotencyKey:'local-r2-competing'})]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const winner=results.find(x=>x.status==='fulfilled').value;
  const winningInput=results[0].status==='fulfilled'?event:{...event,idempotencyKey:'local-r2-competing'};
  assert.deepEqual(await appendCaseEvent(env,actor,winningInput),winner);
  assert.equal((await readCase(env,actor,{caseId:c.caseId})).revision,2);
  assert.equal((await listCaseEvents(env,actor,{caseId:c.caseId})).events.length,1);
 }finally{await mf.dispose();}
});
