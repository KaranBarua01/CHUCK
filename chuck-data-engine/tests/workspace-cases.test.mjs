import test from 'node:test';
import assert from 'node:assert/strict';
import {createCase,appendCaseEvent,recordCaseReview,readCase,listCaseEvents,listCases} from '../src/features/intelligence/workspaceCases.js';
const actor={userId:'U_'+'a'.repeat(32),roles:['writer','reviewer']};
import {R2Mock} from './support/workspace-r2.mjs';
import {readyWorkspace} from './support/workspace-fixture.mjs';
const env=()=>({CHUCK_CB_ARCHIVE:new R2Mock()});
const info=(idempotencyKey='create-001')=>({question:'Can this supplier fulfill the fictional requirement?',hypothesis:'Demand and capabilities are not yet verified',market:'Precision parts',application:'Unknown',idempotencyKey});
const decision=(caseResult,opts={})=>({caseId:caseResult.caseId,expectedRevision:caseResult.revision,
 category:'decision',code:'defer',reason:'Need drawings and the production certification',
 occurredAt:'2026-10-23T00:00:00.000Z',idempotencyKey:'event-001',...opts});

test('MI-06: minimal case is pending and never manufactures evidence or qualification',async()=>{
 const e=env(),c=await createCase(e,actor,info());
 assert.equal(c.status,'recorded');assert.equal(c.revision,1);
 const got=await readCase(e,actor,{caseId:c.caseId});
 assert.equal(got.case.lifecycle,'investigating');assert.equal(got.case.reviewStatus,'pending');
 assert.deepEqual(got.case.evidenceRefs,[]);
 assert.equal(got.eventsCount,0);
});
test('MI-06: repeat exact create and event requests return the same receipt',async()=>{
 const e=env(),a=await createCase(e,actor,info()),b=await createCase(e,actor,info());
 assert.deepEqual(a,b);
 const event=decision(a),first=await appendCaseEvent(e,actor,event);
 const second=await appendCaseEvent(e,actor,event);
 assert.deepEqual(first,second);assert.equal((await listCaseEvents(e,actor,{caseId:a.caseId})).events.length,1);
 assert.equal((await readCase(e,actor,{caseId:a.caseId})).revision,2);
});
test('MI-06: same idempotency key and different request payload is refused',async()=>{
 const e=env();await createCase(e,actor,info());
 await assert.rejects(createCase(e,actor,{...info(),question:'Unrelated market question'}),/IDEMPOTENCY_CONFLICT/);
});
test('MI-06: stale expected revision cannot overwrite a newer decision',async()=>{
 const e=env(),c=await createCase(e,actor,info());
 await appendCaseEvent(e,actor,decision(c));
 await assert.rejects(appendCaseEvent(e,actor,decision(c,{idempotencyKey:'event-002',code:'advance'})),/STALE_REVISION/);
 assert.equal((await readCase(e,actor,{caseId:c.caseId})).revision,2);
});
test('MI-06: independent human action and reported outcome never imply verified success',async()=>{
 const e=env(),c=await createCase(e,actor,info());
 const a=await appendCaseEvent(e,actor,decision(c));
 const b=await appendCaseEvent(e,actor,decision(c,{category:'action',code:'contacted',reason:'Buyer contacted by phone',
 idempotencyKey:'action-002',expectedRevision:a.revision}));
 await appendCaseEvent(e,actor,decision(c,{category:'outcome',code:'reply_received',reason:'Buyer reported interest but no supporting document',
 idempotencyKey:'outcome-003',expectedRevision:b.revision}));
 const items=(await listCaseEvents(e,actor,{caseId:c.caseId})).events;
 assert.deepEqual(items.map(x=>x.category),['decision','action','outcome']);
 assert(items.every(x=>x.verificationStatus==='unverified'));
 assert(items.every(x=>x.actor.subjectId===actor.userId));
});
test('MI-06: reviewer may record a distinct human review without pretending it is a decision',async()=>{
 const e=env(),c=await createCase(e,actor,info());
 const outcome=await recordCaseReview(e,actor,{caseId:c.caseId,expectedRevision:1,
  status:'in_review',reason:'Original notes must be reconciled',idempotencyKey:'review-001'});
 assert.equal(outcome.revision,2);
 const after=await readCase(e,actor,{caseId:c.caseId});
 assert.equal(after.case.reviewStatus,'in_review');
 assert.equal((await listCaseEvents(e,actor,{caseId:c.caseId})).events[0].category,'review');
});
test('MI-06: viewer and forged actors cannot record events',async()=>{
 const e=env(),c=await createCase(e,actor,info());
 const viewer={userId:'U_'+'b'.repeat(32),roles:['reader']};
 await assert.rejects(appendCaseEvent(e,viewer,decision(c)),/WRITE_DENIED/);
 await assert.rejects(createCase(e,{userId:'browser@example.com',roles:['writer']},info('create-002')),/INVALID_ACTOR/);
 await assert.rejects(recordCaseReview(e,{...viewer,roles:['writer']},{caseId:c.caseId,expectedRevision:1,
  status:'approved',reason:'Try reviewer escalation',idempotencyKey:'review-002'}),/REVIEW_DENIED/);
});
test('MI-06: failure before current manifest publish is not visible as completed',async()=>{
 const e=env(),c=await createCase(e,actor,info());
 e.CHUCK_CB_ARCHIVE.fail=k=>k.includes('/heads/');
 await assert.rejects(appendCaseEvent(e,actor,decision(c)),/INJECTED_R2_FAILURE/);
 assert.equal((await readCase(e,actor,{caseId:c.caseId})).revision,1);
 assert.equal((await listCaseEvents(e,actor,{caseId:c.caseId})).events.length,0);
 e.CHUCK_CB_ARCHIVE.fail=null;
 const accepted=await appendCaseEvent(e,actor,decision(c));assert.equal(accepted.revision,2);
});
test('MI-06: lost receipt finalization replays published event instead of duplicating it',async()=>{
 const e=env(),c=await createCase(e,actor,info());
 let receiptPuts=0;
 e.CHUCK_CB_ARCHIVE.fail=k=>k.includes('/receipts/')&&++receiptPuts===2;
 await assert.rejects(appendCaseEvent(e,actor,decision(c)),/INJECTED_R2_FAILURE/);
 e.CHUCK_CB_ARCHIVE.fail=null;
 const accepted=await appendCaseEvent(e,actor,decision(c));
 assert.equal(accepted.revision,2);
 assert.equal((await listCaseEvents(e,actor,{caseId:c.caseId})).events.length,1);
});
test('MI-06: concurrent revisions commit at most once',async()=>{
 const e=env(),c=await createCase(e,actor,info());
 const [a,b]=await Promise.allSettled([
  appendCaseEvent(e,actor,decision(c,{idempotencyKey:'concurrent-a'})),
  appendCaseEvent(e,actor,decision(c,{idempotencyKey:'concurrent-b'}))]);
 assert.equal([a,b].filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await readCase(e,actor,{caseId:c.caseId})).revision,2);
});
test('MI-06: bounded list and history do not expose unpublished R2 preparations',async()=>{
 const e=env(),c=await createCase(e,actor,info());
 const list=await listCases(e,actor,{});
 assert.equal(list.items.length,1);assert.equal(list.items[0].caseId,c.caseId);
 const bad=await e.CHUCK_CB_ARCHIVE.put('workspace/v1/bremer/prepared/private.json',JSON.stringify({secret:'hidden'}));
 assert.equal(bad.etag!==undefined,true);
 assert.equal((await listCases(e,actor,{})).items.length,1);
});
test('MI-06: changing a source-backed assessment makes subsequent case reads and writes stale',async()=>{
 const fixture=await readyWorkspace(),e=fixture.env,assessmentId=fixture.assessmentId,expectedReportHash=fixture.report.reportHash;
 const c=await createCase(e,actor,{...info('linked-001'),assessmentId,expectedReportHash});
 assert.equal((await readCase(e,actor,{caseId:c.caseId})).status,'current');
 fixture.db.prepare('UPDATE intel_cb_meetings SET source_version=source_version+1').run();
 assert.equal((await readCase(e,actor,{caseId:c.caseId})).status,'stale');
 await assert.rejects(appendCaseEvent(e,actor,decision(c)),/STALE_ASSESSMENT/);
 assert.equal((await listCaseEvents(e,actor,{caseId:c.caseId})).status,'stale');
});

test('MI-06: directory does not disclose a revoked assessment case question or source pin',async()=>{
 const f=await readyWorkspace(),e=f.env;
 const c=await createCase(e,actor,{...info('linked-list'),assessmentId:f.assessmentId,expectedReportHash:f.report.reportHash});
 f.db.prepare('UPDATE intel_cb_meetings SET source_version=source_version+1').run();
 const list=await listCases(e,actor,{});
 assert.deepEqual(list.items,[{caseId:c.caseId,status:'stale'}]);
});

test('MI-06: explicit decisions change lifecycle, reviews and reported orders never verify it',async()=>{
 const e=env(),c=await createCase(e,actor,info());
 let receipt=await appendCaseEvent(e,actor,decision(c,{code:'advance'}));
 assert.equal((await readCase(e,actor,{caseId:c.caseId})).case.lifecycle,'advanced');
 receipt=await appendCaseEvent(e,actor,decision(receipt,{code:'close',idempotencyKey:'close-001'}));
 assert.equal((await readCase(e,actor,{caseId:c.caseId})).case.lifecycle,'closed');
 receipt=await recordCaseReview(e,actor,{caseId:c.caseId,expectedRevision:receipt.revision,status:'approved',reason:'Reviewed reported evidence gaps',idempotencyKey:'review-001'});
 await appendCaseEvent(e,actor,decision(receipt,{category:'outcome',code:'order_placed',idempotencyKey:'order-001'}));
 const current=await readCase(e,actor,{caseId:c.caseId});
 assert.equal(current.case.lifecycle,'closed');assert.equal(current.case.verificationStatus,'unverified');
 assert.equal(current.case.reviewStatus,'pending','a new report invalidates earlier review of the case revision');
 const history=await listCaseEvents(e,actor,{caseId:c.caseId});
 assert.equal(history.events.at(-1).verificationStatus,'unverified');
 assert.equal(history.events[2].status,'approved','previous approval remains in immutable history');
});

test('MI-06: same-key concurrent events replay the one committed event',async()=>{
 const e=env(),c=await createCase(e,actor,info()),input=decision(c);
 const receipts=await Promise.all([appendCaseEvent(e,actor,input),appendCaseEvent(e,actor,input)]);
 assert.deepEqual(receipts[0],receipts[1]);
 assert.equal((await listCaseEvents(e,actor,{caseId:c.caseId})).events.length,1);
});

test('MI-06: manifest event substitution fails closed instead of returning another case history',async()=>{
 const e=env(),a=await createCase(e,actor,info()),b=await createCase(e,actor,info('second-case'));
 await appendCaseEvent(e,actor,decision(a));
 await appendCaseEvent(e,actor,decision(b,{idempotencyKey:'other-event'}));
 const key=id=>'workspace/v1/bremer/heads/'+id+'.json';
 const ah=await e.CHUCK_CB_ARCHIVE.get(key(a.caseId)),bh=await e.CHUCK_CB_ARCHIVE.get(key(b.caseId));
 const bad=await ah.json(),other=await bh.json();bad.events=other.events;
 await e.CHUCK_CB_ARCHIVE.put(key(a.caseId),JSON.stringify(bad));
 await assert.rejects(listCaseEvents(e,actor,{caseId:a.caseId}),/INTEGRITY|MANIFEST/);
});

test('MI-06: revocation during event preparation prevents head publication',async()=>{
 const f=await readyWorkspace(),e=f.env;
 const c=await createCase(e,actor,{...info('linked-race'),assessmentId:f.assessmentId,expectedReportHash:f.report.reportHash});
 e.CHUCK_CB_ARCHIVE.beforePut=async key=>{
  if(key.includes('/events/')){f.db.prepare('UPDATE intel_cb_meetings SET source_version=source_version+1').run();e.CHUCK_CB_ARCHIVE.beforePut=null;}
 };
 await assert.rejects(appendCaseEvent(e,actor,decision(c)),/STALE_ASSESSMENT/);
 const pointer=await (await e.CHUCK_CB_ARCHIVE.get('workspace/v1/bremer/heads/'+c.caseId+'.json')).json();
 assert.equal(pointer.revision,1);assert.equal(pointer.events.length,0);
});

test('MI-06: concurrent creates respect the 50-case storage budget',async()=>{
 const e=env();
 for(let n=0;n<49;n++)await createCase(e,actor,info('capacity-'+n));
 const results=await Promise.allSettled([createCase(e,actor,info('last-available')),createCase(e,actor,info('over-capacity'))]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const page=await e.CHUCK_CB_ARCHIVE.list({prefix:'workspace/v1/bremer/heads/',limit:100});
 assert.equal(page.objects.length,50);
});

test('MI-06: oversized market and impossible dates fail before any write',async()=>{
 const e=env();
 await assert.rejects(createCase(e,actor,{...info(),market:'a'.repeat(251)}),/INVALID_CASE_MARKET/);
 assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,0);
 const c=await createCase(e,actor,info()),before=e.CHUCK_CB_ARCHIVE.objects.size;
 await assert.rejects(appendCaseEvent(e,actor,decision(c,{occurredAt:'2026-02-30T00:00:00Z'})),/INVALID_OCCURRENCE_TIME/);
 assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,before);
});

test('MI-06: rejected missing/stale cases do not allocate permanent receipts',async()=>{
 const e=env(),c=await createCase(e,actor,info()),before=e.CHUCK_CB_ARCHIVE.objects.size;
 for(let n=0;n<10;n++){
  await assert.rejects(appendCaseEvent(e,actor,decision(c,{caseId:'case_'+'f'.repeat(40),idempotencyKey:'missing-'+n})),/CASE_NOT_FOUND/);
  await assert.rejects(appendCaseEvent(e,actor,decision(c,{expectedRevision:2,idempotencyKey:'stale-'+n})),/STALE_REVISION/);
 }
 assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,before);
});

test('MI-06: exhausted pilot command budget blocks new preparations while retaining accepted replays',async()=>{
 const e=env(),c=await createCase(e,actor,info());
 const path='workspace/v1/bremer/capacity.json',capacity=await (await e.CHUCK_CB_ARCHIVE.get(path)).json();
 capacity.reservations=Array.from({length:5100},(_,n)=>n.toString(16).padStart(64,'0'));
 await e.CHUCK_CB_ARCHIVE.put(path,JSON.stringify(capacity));
 const before=e.CHUCK_CB_ARCHIVE.objects.size;
 await assert.rejects(appendCaseEvent(e,actor,decision(c)),/COMMAND_LIMIT_REACHED/);
 assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,before);
 assert.deepEqual(await createCase(e,actor,info()),c);
});
