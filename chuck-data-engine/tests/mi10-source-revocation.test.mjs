import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceCaseService} from '../src/features/intelligence/workspaceCases.js';
import {createWorkspaceOverviewService} from '../src/features/intelligence/workspaceOverview.js';
import {R2Mock} from './support/workspace-r2.mjs';

const scope={visibility:'company_internal'};
const actor={userId:'U_'+'a'.repeat(32),roles:['reader','writer'],
 grants:[{scopeKey:'company_internal',permissions:['read','case.write']}]};
const sourceRef={scope,sourceId:'src_'+'b'.repeat(40),revision:1,contentHash:'c'.repeat(64)};
const clock=()=>new Date();

test('MI-10 overview suppresses case and events when a dependency source is revoked',async()=>{
 let rightsCurrent=true;
 const caseService=createWorkspaceCaseService({
  scope,authorize:()=>{},
  resolveSource:async()=> {
   if(!rightsCurrent)throw Error('SOURCE_DENIED');
   return {source:{sourceId:sourceRef.sourceId,revision:sourceRef.revision,
    sourceHash:sourceRef.contentHash,observations:[]}};
  }
 });
 const env={CHUCK_CB_ARCHIVE:new R2Mock()};
 const receipt=await caseService.createCase(env,actor,{
  question:'Fictional source revocation test?',hypothesis:'Only authorized evidence counts',
  market:'Fictional market',application:'Fictional component',
  sourceRefs:[sourceRef],idempotencyKey:'mi10-source-revocation'
 });
 await caseService.appendCaseEvent(env,actor,{
  caseId:receipt.caseId,expectedRevision:1,category:'decision',code:'defer',
  reason:'Wait for another approved fictional source',occurredAt:new Date(Date.now()-1000).toISOString(),
  idempotencyKey:'mi10-revocation-decision'
 });
 const overview=createWorkspaceOverviewService({
  listCasesImpl:caseService.listCases,listCaseEventsImpl:caseService.listCaseEvents,clock
 });
 const before=await overview(env,actor,{});
 assert.equal(before.status,'current');
 assert.equal(before.metrics.find(metric=>metric.id==='visible_cases').value,1);
 assert.equal(before.metrics.find(metric=>metric.id==='human_decisions').value,1);

 rightsCurrent=false;
 const after=await overview(env,actor,{});
 assert.equal(after.status,'partial');
 assert.equal(after.metrics.find(metric=>metric.id==='visible_cases').value,0);
 assert.equal(after.metrics.find(metric=>metric.id==='human_decisions').value,0);
 assert.equal(after.metrics.find(metric=>metric.id==='verified_outcomes').value,null);
 assert.equal(JSON.stringify(after).includes(receipt.caseId),false);
 assert.equal(JSON.stringify(after).includes('Fictional source revocation test?'),false);
});
