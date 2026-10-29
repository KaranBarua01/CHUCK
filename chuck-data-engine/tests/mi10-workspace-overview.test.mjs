import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceOverviewService} from '../src/features/intelligence/workspaceOverview.js';
import {R2Mock} from './support/workspace-r2.mjs';
import {readyWorkspace} from './support/workspace-fixture.mjs';
import {createCase,listCases} from '../src/features/intelligence/workspaceCases.js';

const now='2026-10-29T12:00:00.000Z';
const caseId='case_'+'a'.repeat(40);
let nextEvent=0;
const makeCase=(overrides={})=>({caseId,revision:1,status:'current',lifecycle:'investigating',
 reviewStatus:'pending',updatedAt:'2026-10-20T12:00:00.000Z',...overrides});
const makeEvent=(_eventName,category,recordedAt,overrides={})=>({eventId:'event_'+(++nextEvent).toString(16).padStart(40,'0'),category,recordedAt,
 verificationStatus:'unverified',...overrides});
const page=(items,hasMore=false,nextCursor=null)=>({ok:true,status:'current',items,hasMore,nextCursor});
const eventPage=(events,total,offset=0,hasMore=false,nextOffset=null,id=caseId)=>({ok:true,status:'current',
 caseId:id,revision:1,events,total,offset,hasMore,nextOffset});

test('MI-10 overview counts only current scoped cases and distinguishes reported from verified outcomes',async()=>{
 const entries=[makeCase(),makeCase({caseId:'case_'+'b'.repeat(40),status:'stale'})];
 const events=[
  makeEvent('event_decision','decision','2026-10-10T12:00:00.000Z'),
  makeEvent('event_action','action','2026-10-11T12:00:00.000Z'),
  makeEvent('event_outcome','outcome','2026-10-12T12:00:00.000Z',{code:'order_placed'}),
  makeEvent('event_review_approved','review','2026-10-13T12:00:00.000Z',{status:'approved'}),
  makeEvent('event_review_pending','review','2026-10-14T12:00:00.000Z',{status:'in_review'}),
  makeEvent('event_outside','outcome','2026-09-01T12:00:00.000Z'),
  makeEvent('event_end','outcome','2026-10-29T12:00:00.000Z'),
 ];
 const service=createWorkspaceOverviewService({
  clock:()=>new Date(now),
  listCasesImpl:async()=>page(entries),
  listCaseEventsImpl:async(_env,_actor,input)=>eventPage(events,events.length,input.offset)
 });
 const result=await service({}, {userId:'U_'+'a'.repeat(32)}, {});
 const metric=id=>result.metrics.find(value=>value.id===id);
 assert.equal(result.status,'partial');
 assert.equal(metric('visible_cases').value,1);
 assert.equal(metric('visible_cases').sampleSize,1);
 assert.equal(metric('cases_investigating').value,1);
 assert.equal(metric('cases_review_pending').value,1);
 assert.equal(metric('human_reviews_completed').value,1);
 assert.equal(metric('human_decisions').value,1);
 assert.equal(metric('actions_recorded').value,1);
 assert.equal(metric('reported_outcomes_unverified').value,1);
 assert.equal(metric('verified_outcomes').value,null);
 assert.equal(metric('verified_outcomes').state,'unavailable');
 assert.equal(metric('verified_outcomes').denominator,null);
 assert.equal(result.scopeDescriptor,'client_private:bremer');
 assert.equal(JSON.stringify(result).includes(caseId),false);
 assert.equal(JSON.stringify(result).includes('order_placed'),false);
 assert.equal(JSON.stringify(result).includes('question'),false);
 assert.equal(result.sourceAvailability.indexedSearch,'not_used');
});

test('MI-10 incomplete event pagination is partial and drops that case history from event totals',async()=>{
 const service=createWorkspaceOverviewService({
  clock:()=>new Date(now),
  listCasesImpl:async()=>page([makeCase()]),
  listCaseEventsImpl:async(_env,_actor,input)=>input.offset===0
   ?eventPage(Array.from({length:10},(_,i)=>makeEvent('event_'+i,'action','2026-10-10T12:00:00.000Z')),11,0,true,10)
   :{ok:true,status:'stale'}
 });
 const result=await service({}, {userId:'U_'+'a'.repeat(32)}, {});
 const metric=id=>result.metrics.find(value=>value.id===id);
 assert.equal(result.status,'partial');
 assert.equal(metric('actions_recorded').value,0);
 assert.equal(metric('actions_recorded').state,'partial');
});

test('MI-10 rejects event IDs duplicated across separate case histories',async()=>{
 const entries=[makeCase(),makeCase({caseId:'case_'+'b'.repeat(40)})];
 const duplicate=makeEvent('shared-event-id','decision','2026-10-10T12:00:00.000Z');
 const service=createWorkspaceOverviewService({
  clock:()=>new Date(now),
  listCasesImpl:async(_env,_actor,input)=>input.cursor
   ?page([entries[1]])
   :page([entries[0]],true,'next'),
  listCaseEventsImpl:async(_env,_actor,input)=>eventPage([duplicate],1,0,false,null,input.caseId)
 });
 await assert.rejects(service({}, {userId:'U_'+'a'.repeat(32)}, {}),/OVERVIEW_CASE_HISTORY_INVALID/);
});

test('MI-10 overview page and event bounds prevent unbounded scans',async()=>{
 let casePages=0,eventPages=0;
 const service=createWorkspaceOverviewService({
  clock:()=>new Date(now),
  listCasesImpl:async()=>{casePages++;return page([makeCase({caseId:'case_'+String(casePages).padStart(40,'a')})],true,'next');},
  listCaseEventsImpl:async(_env,_actor,input)=>{eventPages++;return eventPage([],0,input.offset,false,null,input.caseId);}
 });
 const result=await service({}, {userId:'U_'+'a'.repeat(32)}, {});
 assert.equal(casePages,2);
 assert.equal(eventPages,2);
 assert.equal(result.status,'partial');
 assert.equal(result.metrics.find(value=>value.id==='visible_cases').sampleSize,2);
});

test('MI-10 overview stops at the shared 400-operation R2 request-work limit',async()=>{
 let eventCalls=0;
 const service=createWorkspaceOverviewService({
  clock:()=>new Date(now),
  listCasesImpl:async(env)=>{
   for(let operation=0;operation<401;operation++)await env.CHUCK_CB_ARCHIVE.head('bounded-key');
   return page([makeCase()]);
  },
  listCaseEventsImpl:async()=>{eventCalls++;throw Error('event history must not be read');}
 });
 const result=await service({CHUCK_CB_ARCHIVE:new R2Mock()},{userId:'U_'+'a'.repeat(32)},{});
 assert.equal(result.status,'partial');
 assert.equal(eventCalls,0);
 assert.ok(result.metrics.every(metric=>metric.exclusions.includes('bounded_work_limit_reached')));
 assert.match(result.metrics[0].reliabilityNote,/400 operations/);
});

test('MI-10 overview rejects unbounded, future, malformed, and partial periods',async()=>{
 let calls=0;
 const service=createWorkspaceOverviewService({clock:()=>new Date(now),listCasesImpl:async()=>{calls++;return page([]);}});
 for(const input of [
  {unexpected:true},
  {periodStart:'2025-01-01T00:00:00.000Z'},
  {periodStart:'2025-01-01T00:00:00Z',periodEnd:'2026-10-29T12:00:00.000Z'},
  {periodStart:'2025-01-01T00:00:00.000Z',periodEnd:'2026-10-30T12:00:00.000Z'}
 ])await assert.rejects(service({}, {userId:'U_'+'a'.repeat(32)}, input),/INVALID_OVERVIEW/);
 assert.equal(calls,0);
});

test('MI-10 work exhaustion preserves consistent counts for all already validated case snapshots',async()=>{
 const service=createWorkspaceOverviewService({clock:()=>new Date(now),
  listCasesImpl:async()=>page([makeCase(),makeCase({caseId:'case_'+'b'.repeat(40),lifecycle:'draft'})]),
  listCaseEventsImpl:async(env)=>{
   for(let n=0;n<401;n++)await env.CHUCK_CB_ARCHIVE.head('fictional-bound');
  }
 });
 const result=await service({CHUCK_CB_ARCHIVE:new R2Mock()},{},{});
 const count=id=>result.metrics.find(metric=>metric.id===id).value;
 assert.equal(result.status,'partial');
 assert.equal(count('visible_cases'),2);
 assert.equal(count('cases_investigating')+count('cases_draft'),2);
 assert.equal(count('cases_review_pending'),2);
});

test('MI-10 a dependency revoked during event read suppresses that case from every aggregate',async()=>{
 const service=createWorkspaceOverviewService({clock:()=>new Date(now),
  listCasesImpl:async()=>page([makeCase()]),
  listCaseEventsImpl:async()=>({ok:true,status:'stale'})
 });
 const result=await service({}, {}, {});
 assert.equal(result.status,'partial');
 for(const metric of result.metrics)assert.equal(metric.value,metric.id==='verified_outcomes'?null:0);
});

test('MI-10 changed case revision during pagination excludes inconsistent case and event totals',async()=>{
 const service=createWorkspaceOverviewService({clock:()=>new Date(now),
  listCasesImpl:async()=>page([makeCase()]),
  listCaseEventsImpl:async()=>({...eventPage([makeEvent('changed','action','2026-10-10T12:00:00.000Z')],1),revision:2})
 });
 const result=await service({}, {}, {});
 assert.equal(result.status,'partial');
 assert.equal(result.metrics.find(metric=>metric.id==='visible_cases').value,0);
 assert.equal(result.metrics.find(metric=>metric.id==='actions_recorded').value,0);
});

test('MI-10 incomplete middle pages cannot masquerade as complete event histories',async()=>{
 const service=createWorkspaceOverviewService({clock:()=>new Date(now),
  listCasesImpl:async()=>page([makeCase()]),
  listCaseEventsImpl:async(_env,_actor,{offset})=>eventPage(
   Array.from({length:5},()=>makeEvent('gap','action','2026-10-10T12:00:00.000Z')),
   15,offset,offset===0,offset===0?10:null)
 });
 await assert.rejects(service({}, {}, {}),/OVERVIEW_CASE_HISTORY_INVALID/);
});

test('MI-10 bounded archive preserves assessment-linked case reads and denies mutations',async()=>{
 const fixture=await readyWorkspace(),actor={userId:'U_'+'a'.repeat(32),roles:['reader','writer']};
 await createCase(fixture.env,actor,{question:'Fictional source-linked overview?',hypothesis:'Needs review',
  market:'Fictional market',application:'Fictional component',idempotencyKey:'mi10-assessment-link',
  assessmentId:fixture.assessmentId,expectedReportHash:fixture.report.reportHash});
 assert.equal((await listCases(fixture.env,actor,{})).items[0].status,'current');
 const result=await createWorkspaceOverviewService()(fixture.env,actor,{});
 assert.equal(result.status,'current');
 assert.equal(result.metrics.find(metric=>metric.id==='visible_cases').value,1);
 const denyWrites=createWorkspaceOverviewService({clock:()=>new Date(now),listCasesImpl:async(env)=>{
  await assert.rejects(async()=>env.CHUCK_CB_ARCHIVE.put('fictional','{}'),/OVERVIEW_READ_ONLY/);
  await assert.rejects(async()=>env.CHUCK_CB_ARCHIVE.delete('fictional'),/OVERVIEW_READ_ONLY/);
  return page([]);
 }});
 await denyWrites({CHUCK_CB_ARCHIVE:new R2Mock()},actor,{});
});

test('MI-10 computation completion time follows concurrently updated included records',async()=>{
 let calls=0;
 const updatedAt='2026-10-29T12:00:00.001Z',completedAt='2026-10-29T12:00:00.002Z';
 const service=createWorkspaceOverviewService({clock:()=>new Date(calls++===0?now:completedAt),
  listCasesImpl:async()=>page([makeCase({updatedAt})]),
  listCaseEventsImpl:async()=>eventPage([],0)
 });
 const result=await service({}, {}, {});
 assert.equal(result.period.end,now,'period cutoff remains fixed at request admission');
 assert.equal(result.computedAt,completedAt);
 assert.equal(result.metrics[0].dataAsOf,updatedAt);
 assert.equal(result.metrics[0].lastComputedAt,completedAt);
});
