import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {startConnectedRefresh,advanceConnectedRefresh,selectConnectedRefreshCases,readConnectedRefreshStatus} from '../src/features/intelligence/workspaceConnectedRefresh.js';

const scope={visibility:'client_private',clientId:'bremer'},HASH='1'.repeat(64),actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}],policyVersion:'mi-08/v1',assessmentGrants:[{scopeKey:'client_private:bremer',permissions:['read','assessment.run']}]};
const source={sourceId:'cb_'+'2'.repeat(40),sourceHash:'3'.repeat(64),sourceVersion:2,phase:'completed',jobId:'job_'+'4'.repeat(40),workId:'5'.repeat(64),jobRevision:4,executionRevision:2,sourcePreview:null,reasonCode:null,attemptKey:null,attemptFingerprint:null};
const batch={schema:'CHUCK_MI09C_BATCH_HEAD/v1',batchId:'batch_'+'6'.repeat(40),actorId:actor.userId,revision:8,revisionHash:'7'.repeat(64),meta:{selectedSources:[{sourceId:source.sourceId,sourceHash:source.sourceHash,sourceVersion:source.sourceVersion}]},state:{phase:'completed',cursor:1,items:[source]}};
const affected={caseId:'case_'+'8'.repeat(40),revision:3,revisionHash:'9'.repeat(64),profileId:null,previousAssessmentId:'asm_'+'a'.repeat(40),previousAssessmentHash:'b'.repeat(64),reasonCodes:['source_revision_changed','connected_graph_changed']};
function fixture(){
 const e={CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:'fictional-mi09c2-controller-secret-000000000',MI09C_CONNECTED_ENABLED:'true'},graphSteps=['part_saved','published'],calls=[];
 const options={
  readBatch:async()=>structuredClone(batch),loadGraph:async()=>options.published?{pointer:{jobId:'cg_'+'c'.repeat(40),graphHash:'d'.repeat(64)},graph:{}}:null,
  startGraph:async(_env,input)=>{calls.push(['graph-start',input]);return {status:'created',jobId:'cg_'+'c'.repeat(40)}},
  advanceGraph:async()=>{const status=graphSteps.shift();calls.push(['graph-advance',status]);if(status==='published')options.published=true;return {status,...(status==='published'?{graphHash:'d'.repeat(64)}:{})}},
  invalidate:async(_env,_actor,input)=>{calls.push(['invalidate',input]);return [affected]},
  readCase:async()=>({ok:true,status:'current',caseId:affected.caseId,revision:affected.revision,revisionHash:affected.revisionHash}),
  startAssessment:async()=>({caseId:affected.caseId,jobId:'job_'+'e'.repeat(40),jobRevision:1,assessmentId:'asm_'+'f'.repeat(40),status:'running'}),
  advanceAssessment:async(_e,_a,_s,job)=>({...job,jobRevision:job.jobRevision+1,status:job.jobRevision===6?'published':'running'}),
  readAssessment:async()=>({caseId:affected.caseId,assessmentId:'asm_'+'f'.repeat(40),assessmentHash:'0'.repeat(64),verificationStatus:'unverified',reviewStatus:'pending'})
 };
 return {e,options,calls};
}
const advance=async(s,current,n)=>advanceConnectedRefresh(s.e,actor,{refreshId:current.refreshId,expectedRevision:current.revision,idempotencyKey:'advance-'+String(n).padStart(3,'0')},s.options);

test('MI09C2 explicit checkpoints refresh graph, invalidate dependencies and publish one selected reassessment',async()=>{
 const s=fixture();let current=await startConnectedRefresh(s.e,actor,{batchId:batch.batchId,idempotencyKey:'refresh-start-001'},s.options);assert.equal(current.phase,'extraction_committed');
 current=await advance(s,current,1);assert.equal(current.phase,'graph_intent');assert.deepEqual(s.calls[0][1],{sources:[{meetingId:source.sourceId,expectedHash:source.sourceHash}]});
 current=await advance(s,current,2);assert.equal(current.phase,'graph_intent');assert.equal(current.graphCheckpoint,1);
 current=await advance(s,current,3);assert.equal(current.phase,'graph_committed');assert.equal(current.graphHash,'d'.repeat(64));
 current=await advance(s,current,4);assert.equal(current.phase,'invalidation_committed');assert.deepEqual(current.affectedCases,[affected]);
 current=await advance(s,current,5);assert.equal(current.phase,'case_batch_ready');
 current=await selectConnectedRefreshCases(s.e,actor,{refreshId:current.refreshId,expectedRevision:current.revision,caseIds:[affected.caseId],idempotencyKey:'select-case-001'},s.options);assert.equal(current.phase,'case_batch_running');
 current=await advance(s,current,6);assert.equal(current.assessmentJobs[0].jobRevision,1);
 for(let n=7;n<=12;n++)current=await advance(s,current,n);
 assert.equal(current.phase,'assessment_committed');assert.equal(current.caseCursor,1);
 current=await advance(s,current,13);assert.equal(current.phase,'publication_committed');assert.equal(current.publicationRefs[0].verificationStatus,'unverified');
 current=await advance(s,current,14);assert.equal(current.phase,'completed');assert.equal(current.processingStatus,'processed');assert.equal(current.verificationStatus,'unverified');assert.equal(current.reviewStatus,'pending');
 assert.deepEqual(await readConnectedRefreshStatus(s.e,actor,{refreshId:current.refreshId},s.options),current);
});

test('MI09C2 retries do not repeat engine side effects and stale batch anchors fail closed',async()=>{
 const s=fixture();let current=await startConnectedRefresh(s.e,actor,{batchId:batch.batchId,idempotencyKey:'refresh-start-002'},s.options),input={refreshId:current.refreshId,expectedRevision:1,idempotencyKey:'same-advance'};
 const first=await advanceConnectedRefresh(s.e,actor,input,s.options),calls=s.calls.length;assert.equal(first.phase,'graph_intent');
 const replay=await advanceConnectedRefresh(s.e,actor,input,s.options);assert.equal(replay.status,'replayed');assert.equal(replay.revision,first.revision);assert.equal(replay.phase,first.phase);assert.equal(s.calls.length,calls);
 const original=s.options.readBatch;s.options.readBatch=async()=>({...await original(),revisionHash:'f'.repeat(64)});
 await assert.rejects(advance(s,first,20),/STALE_MI09C2_BATCH/);
 assert.equal((await readConnectedRefreshStatus(s.e,actor,{refreshId:first.refreshId},s.options)).revision,first.revision);
});

test('MI09C2 case selection is reviewer bounded and stale case pins cannot start reassessment',async()=>{
 const s=fixture();let current=await startConnectedRefresh(s.e,actor,{batchId:batch.batchId,idempotencyKey:'refresh-start-003'},s.options);for(let n=1;n<=5;n++)current=await advance(s,current,n);
 await assert.rejects(advance(s,current,6),/CASE_SELECTION_REQUIRED/);
 await assert.rejects(selectConnectedRefreshCases(s.e,actor,{refreshId:current.refreshId,expectedRevision:current.revision,caseIds:[affected.caseId,affected.caseId],idempotencyKey:'duplicate-cases'},s.options),/INVALID/);
 s.options.readCase=async()=>({...await fixture().options.readCase(),revision:4});
 await assert.rejects(selectConnectedRefreshCases(s.e,actor,{refreshId:current.refreshId,expectedRevision:current.revision,caseIds:[affected.caseId],idempotencyKey:'stale-case'},s.options),/STALE_CASE/);
});

test('MI09C2 remains dark unless its dedicated flag is explicitly enabled',async()=>{
 const s=fixture();delete s.e.MI09C_CONNECTED_ENABLED;await assert.rejects(startConnectedRefresh(s.e,actor,{batchId:batch.batchId,idempotencyKey:'flag-off'},s.options),/DISABLED/);
 assert.equal(s.e.CHUCK_CB_ARCHIVE.objects.size,0);
});
