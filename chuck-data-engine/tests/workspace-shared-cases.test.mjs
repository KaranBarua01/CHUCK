import test from 'node:test';
import assert from 'node:assert/strict';
import * as cases from '../src/features/intelligence/workspaceCases.js';
import {R2Mock} from './support/workspace-r2.mjs';
import {submitExternalEvidence,reviewExternalEvidence,resolveExternalDependency} from '../src/features/intelligence/externalEvidence.js';
import {setup,submission,review,actor as sourceActor} from './support/external-fixture.mjs';
const scope={visibility:'company_internal'};
const actor={userId:'U_'+'a'.repeat(32),roles:['writer','reviewer'],grants:[{scopeKey:'company_internal',permissions:['read','case.write','case.review']}]};
const info=(key='shared-case-001')=>({question:'Where is fictional repair capacity required?',hypothesis:'Independent evidence needs review',market:'Fictional aerospace',application:'Repair',idempotencyKey:key});
test('MI07 cases expose a scope-generalized adapter over the MI06 event store',()=>assert.equal(typeof cases.createWorkspaceCaseService,'function'));
test('company case needs no client or meeting; existing Bremer routes never expose it',async()=>{
 const service=cases.createWorkspaceCaseService({scope,authorize:(a,permission)=>{
  assert(a.grants?.some(g=>g.scopeKey==='company_internal'&&g.permissions.includes(permission)),'DENIED');
 }}),env={CHUCK_CB_ARCHIVE:new R2Mock()};
 const receipt=await service.createCase(env,actor,info());
 const got=await service.readCase(env,actor,{caseId:receipt.caseId});
 assert.deepEqual(got.case.scope,scope);assert.equal(got.case.domain,'external');
 assert.equal(got.case.verificationStatus,'unverified');assert.deepEqual(got.case.evidenceRefs,[]);
 assert.equal((await cases.readCase(env,actor,{caseId:receipt.caseId})).status,'not_found');
 await assert.rejects(service.readCase(env,{...actor,grants:[]},{caseId:receipt.caseId}),/DENIED/);
 const e=await service.appendCaseEvent(env,actor,{caseId:receipt.caseId,expectedRevision:1,category:'outcome',code:'qualified',reason:'Human report only; evidence not verified',occurredAt:'2026-10-23T00:00:00Z',idempotencyKey:'shared-outcome-001'});
 assert.equal(e.verificationStatus,'unverified');
 assert.equal((await service.listCaseEvents(env,actor,{caseId:receipt.caseId})).events[0].verificationStatus,'unverified');
});
test('dependency rights are revalidated on every case projection, history, retry and event write',async()=>{
 let current=true,calls=0;
 const ref={scope:{visibility:'client_private',clientId:'bremer'},sourceId:'src_'+'b'.repeat(40),revision:1,contentHash:'c'.repeat(64)};
 const service=cases.createWorkspaceCaseService({scope,authorize:()=>{},resolveSource:async()=>{
  calls++;if(!current)throw Error('SOURCE_DENIED');
  return {source:{sourceId:ref.sourceId,revision:1,sourceHash:ref.contentHash,observations:[]}};
 }}),env={CHUCK_CB_ARCHIVE:new R2Mock()},input={...info(),sourceRefs:[ref]};
 const receipt=await service.createCase(env,actor,input);
 assert(calls>=2);current=false;
 assert.equal((await service.readCase(env,actor,{caseId:receipt.caseId})).status,'stale');
 assert.deepEqual((await service.listCases(env,actor,{})).items,[{caseId:receipt.caseId,status:'stale'}]);
 assert.equal((await service.listCaseEvents(env,actor,{caseId:receipt.caseId})).status,'stale');
 await assert.rejects(service.createCase(env,actor,input),/SOURCE_DENIED/);
 await assert.rejects(service.recordCaseReview(env,actor,{caseId:receipt.caseId,expectedRevision:1,status:'approved',reason:'Must recheck source rights',idempotencyKey:'shared-review-001'}),/SOURCE_DENIED/);
});
test('shared case validation rejects browser-selected raw evidence and unexpected scope keys',async()=>{
 assert.throws(()=>cases.createWorkspaceCaseService({scope:{visibility:'company_internal',clientId:'bremer'}}),/INVALID_SCOPE/);
 const service=cases.createWorkspaceCaseService({scope,authorize:()=>{}}),env={CHUCK_CB_ARCHIVE:new R2Mock()};
 await assert.rejects(service.createCase(env,actor,{...info(),evidenceRefs:[{}]}),/INVALID_CASE_FIELDS/);
 assert.equal(env.CHUCK_CB_ARCHIVE.objects.size,0);
});
async function twoSourceCase(){
 const env=setup(),analyst={...sourceActor(),roles:['writer','reader'],grants:[{scopeKey:'company_internal',permissions:['read','source.submit','case.write']}]},reviewer=sourceActor('b');
 const refs=[];
 for(const key of ['source-for-case-A','source-for-case-B']){
  const s=await submitExternalEvidence(env,analyst,submission(key));
  const a=await reviewExternalEvidence(env,reviewer,review(s,'approved','review-'+key));
  refs.push({scope,sourceId:s.sourceId,revision:a.revision,contentHash:a.sourceHash});
 }
 const service=cases.createWorkspaceCaseService({scope,authorize:()=>{},resolveSource:resolveExternalDependency});
 const receipt=await service.createCase(env,analyst,{...info(),sourceRefs:refs});
 return {env,analyst,reviewer,refs,service,receipt};
}
test('case read rechecks all captured source heads when earlier dependency changes during later validation',async()=>{
 const {env,analyst,reviewer,refs,service,receipt}=await twoSourceCase();
 const b=env.CHUCK_CB_ARCHIVE,original=b.get.bind(b);let changed=false;
 b.get=async key=>{if(!changed&&key.endsWith('/heads/'+refs[1].sourceId+'.json')){changed=true;await reviewExternalEvidence(env,reviewer,{scope,sourceId:refs[0].sourceId,expectedRevision:2,decision:'rights_revoked',reason:'Fictional concurrent rights withdrawal',idempotencyKey:'race-revoke-read'});}return original(key);};
 const result=await service.readCase(env,analyst,{caseId:receipt.caseId});assert.equal(changed,true);assert.equal(result.status,'stale');assert(!JSON.stringify(result).includes(info().question));
});
test('case write never publishes when an earlier source changes while the last dependency is checked',async()=>{
 const {env,analyst,reviewer,refs,service,receipt}=await twoSourceCase();
 const b=env.CHUCK_CB_ARCHIVE,original=b.get.bind(b);let changed=false,revisionPrepared=false;
 const oldPut=b.put.bind(b);b.put=async(key,...args)=>{if(key.includes('/revisions/'+receipt.caseId+'/000002-'))revisionPrepared=true;return oldPut(key,...args);};
 b.get=async key=>{if(revisionPrepared&&!changed&&key.endsWith('/heads/'+refs[1].sourceId+'.json')){changed=true;await reviewExternalEvidence(env,reviewer,{scope,sourceId:refs[0].sourceId,expectedRevision:2,decision:'rights_revoked',reason:'Fictional concurrent rights withdrawal',idempotencyKey:'race-revoke-write'});}return original(key);};
 await assert.rejects(service.appendCaseEvent(env,analyst,{caseId:receipt.caseId,expectedRevision:1,category:'decision',code:'defer',reason:'Need further fictional evidence',occurredAt:'2020-01-01T00:00:00Z',idempotencyKey:'dependency-race-event'}),/STALE_SOURCE_DEPENDENCY/);
 const head=[...b.objects.entries()].find(([k])=>k==='workspace/v1/company_internal/heads/'+receipt.caseId+'.json')[1];assert.equal(head.value.revision,1);
});
test('directory rechecks earlier case dependencies after a later case is loaded',async()=>{
 const {env,analyst,reviewer,refs,service,receipt}=await twoSourceCase();
 const more=await service.createCase(env,analyst,{...info('directory-other-case'),sourceRefs:refs});
 const ids=[receipt.caseId,more.caseId].sort(),b=env.CHUCK_CB_ARCHIVE,original=b.get.bind(b);let changed=false;
 b.get=async key=>{if(!changed&&key==='workspace/v1/company_internal/heads/'+ids[1]+'.json'){changed=true;await reviewExternalEvidence(env,reviewer,{scope,sourceId:refs[0].sourceId,expectedRevision:2,decision:'rights_revoked',reason:'Fictional directory concurrent withdrawal',idempotencyKey:'directory-concurrent-revoke'});}return original(key);};
 const result=await service.listCases(env,analyst,{});assert.equal(changed,true);assert.deepEqual(result.items,[{caseId:ids[0],status:'stale'},{caseId:ids[1],status:'stale'}]);
});
test('history rechecks source proofs after event objects were loaded',async()=>{
 const {env,analyst,reviewer,refs,service,receipt}=await twoSourceCase();
 await service.appendCaseEvent(env,analyst,{caseId:receipt.caseId,expectedRevision:1,category:'decision',code:'defer',reason:'Need original source evidence',occurredAt:'2020-01-01T00:00:00Z',idempotencyKey:'history-race-event'});
 const b=env.CHUCK_CB_ARCHIVE,original=b.get.bind(b);let changed=false;
 b.get=async key=>{if(!changed&&key.startsWith('workspace/v1/company_internal/events/')){changed=true;await reviewExternalEvidence(env,reviewer,{scope,sourceId:refs[0].sourceId,expectedRevision:2,decision:'rights_revoked',reason:'Fictional history concurrent withdrawal',idempotencyKey:'history-concurrent-revoke'});}return original(key);};
 const result=await service.listCaseEvents(env,analyst,{caseId:receipt.caseId});assert.equal(changed,true);assert.deepEqual(result,{ok:true,status:'stale'});
});
