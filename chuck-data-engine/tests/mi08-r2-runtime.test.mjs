import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {createWorkspaceCaseService} from '../src/features/intelligence/workspaceCases.js';
import {assessmentOperation} from '../src/features/intelligence/assessmentWorkspace.js';
import {RULEBOOK_HASH} from '../../chuck-client-intelligence/src/workspace/index.mjs';
import {validateAssessment} from '../../shared/workspace-contract/v1/index.mjs';

const scope={visibility:'company_internal'};
const permissions=['read','context.write','context.review','capability.write','capability.review','assessment.run','assessment.review'];
const actor=letter=>({userId:'U_'+letter.repeat(32),policyVersion:'mi-08/v1',roles:['reader','writer','reviewer'],grants:[{scopeKey:'company_internal',permissions:['read']}],assessmentGrants:[{scopeKey:'company_internal',permissions}]});
function runtime(){
 const options=convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('Fictional MI08 local runtime fixture')}}",compatibilityDate:'2026-08-17',r2Buckets:['CHUCK_CB_ARCHIVE']});
 options.telemetry={enabled:false};return new Miniflare(options);
}
async function fixture(mf,key){
 const bucket=await mf.getR2Bucket('CHUCK_CB_ARCHIVE'),counts={get:0,head:0,put:0,list:0,delete:0},control={fail:null};
 const archive=Object.fromEntries(Object.keys(counts).map(method=>[method,async(...args)=>{counts[method]++;if(method==='put'&&control.fail?.(args[0]))throw Error('MI08_RUNTIME_INJECTED_PUT_FAILURE');return bucket[method](...args);} ]));
 const env={CHUCK_CB_ARCHIVE:archive,CHUCK_LYNX_WRITE_TOKEN:'fictional-local-mi08-signing-key-'.repeat(3),CHUCK_ASSESSMENT_RULEBOOK_APPROVED:RULEBOOK_HASH};
 const submitter=actor('a'),reviewer=actor('b'),otherReviewer=actor('c');
 const c=await createWorkspaceCaseService({scope,authorize:()=>{}}).createCase(env,submitter,{question:'Does fictional bracket production require evidence review?',hypothesis:'All component evidence remains unresolved.',market:'Fictional component market',application:'Fictional bracket',idempotencyKey:key+'-case'});
 const run=(name,input,who=submitter)=>assessmentOperation(name,env,who,{scope,...input});
 const contextInput={caseId:c.caseId,expectedCaseRevision:c.revision,expectedCaseHash:c.revisionHash,expectedRevision:0,idempotencyKey:key+'-context',context:{components:[],claims:[],aliases:[]}};
 return {env,c,run,contextInput,submitter,reviewer,otherReviewer,counts,control};
}
const startInput=(s,key)=>({caseId:s.c.caseId,expectedCaseRevision:s.c.revision,expectedCaseHash:s.c.revisionHash,idempotencyKey:key});
async function approved(s,key){
 await s.run('context-submit',s.contextInput);
 await s.run('context-review',{caseId:s.c.caseId,expectedRevision:1,idempotencyKey:key+'-approve',decision:'approved',reason:'Independent review of fictional empty context.'},s.reviewer);
}

test('MI08 actual workerd R2: conditional context create, competing review CAS and exact retries preserve one accepted revision',async t=>{
 const mf=runtime(),started=performance.now();
 try{
  const s=await fixture(mf,'r2-review');
  const submitted=await s.run('context-submit',s.contextInput);assert.equal(submitted.revision,1);assert.deepEqual(await s.run('context-submit',s.contextInput),submitted);
  const reviews=[{caseId:s.c.caseId,expectedRevision:1,idempotencyKey:'r2-review-approve',decision:'approved',reason:'Fictional independent approval.'},{caseId:s.c.caseId,expectedRevision:1,idempotencyKey:'r2-review-reject',decision:'rejected',reason:'Fictional independent rejection.'}];
  const results=await Promise.allSettled(reviews.map((input,i)=>s.run('context-review',input,i?s.otherReviewer:s.reviewer)));
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const winner=results.findIndex(x=>x.status==='fulfilled');assert.equal(results[winner].value.revision,2);assert.deepEqual(await s.run('context-review',reviews[winner],winner?s.otherReviewer:s.reviewer),results[winner].value);
  const read=await s.run('contexts',{caseId:s.c.caseId});assert.equal(read.revision,2);assert.equal(read.reviewStatus,reviews[winner].decision);
  assert.equal(s.counts.delete,0);t.diagnostic(JSON.stringify({localWallMs:Math.round(performance.now()-started),r2Operations:s.counts,acceptedReviewRevisions:1,productionResourcesTouched:0}));
 }finally{await mf.dispose();}
});

test('MI08 actual workerd R2: six explicit checkpoint advances publish strict assessment only after final commit',async t=>{
 const mf=runtime(),started=performance.now();
 try{
  const s=await fixture(mf,'r2-publish');await approved(s,'r2-publish');
  const input=startInput(s,'r2-publish-start');let job=await s.run('assessment-start',input);assert.equal(job.phase,'requested');assert.deepEqual(await s.run('assessment-start',input),job);
  const expected=['sources_checked','normalized','graph_created','assessed','validated','published'];
  for(let n=1;n<=6;n++){
   const advance={jobId:job.jobId,expectedRevision:n,idempotencyKey:'r2-publish-advance-'+n};job=await s.run('assessment-advance',advance);assert.equal(job.phase,expected[n-1]);assert.deepEqual(await s.run('assessment-advance',advance),job);
   if(n<6)assert.deepEqual(await s.run('assessment-read',{caseId:s.c.caseId}),{ok:true,status:'not_found',caseId:s.c.caseId});
  }
  const result=await s.run('assessment-read',{caseId:s.c.caseId});assert.equal(result.status,'current');assert.equal(validateAssessment(result.assessment).ok,true);assert.equal(result.assessment.verificationStatus,'unverified');assert.equal(result.assessment.proposedAction.requiresHumanReview,true);assert.deepEqual(Object.values(result.assessment.dimensions).map(d=>d.state),['unknown','unknown','unknown']);assert.equal(s.counts.delete,0);
  t.diagnostic(JSON.stringify({localWallMs:Math.round(performance.now()-started),r2Operations:s.counts,explicitAdvances:6,sourceCount:0,productionResourcesTouched:0}));
 }finally{await mf.dispose();}
});

test('MI08 actual workerd R2: failure after result preparation withholds publication and exact retry recovers',async t=>{
 const mf=runtime(),started=performance.now();
 try{
  const s=await fixture(mf,'r2-partial');await approved(s,'r2-partial');let job=await s.run('assessment-start',startInput(s,'r2-partial-start'));
  for(let n=1;n<=5;n++)job=await s.run('assessment-advance',{jobId:job.jobId,expectedRevision:n,idempotencyKey:'r2-partial-advance-'+n});
  s.control.fail=key=>key.includes('/jobs/heads/');
  const final={jobId:job.jobId,expectedRevision:6,idempotencyKey:'r2-partial-final'};await assert.rejects(s.run('assessment-advance',final),/MI08_RUNTIME_INJECTED_PUT_FAILURE/);
  assert.deepEqual(await s.run('assessment-read',{caseId:s.c.caseId}),{ok:true,status:'incomplete',caseId:s.c.caseId});
  const checkpoint=await s.run('assessment-job',{jobId:job.jobId});assert.equal(checkpoint.phase,'validated');
  s.control.fail=null;const recovered=await s.run('assessment-advance',final);assert.equal(recovered.phase,'published');assert.deepEqual(await s.run('assessment-advance',final),recovered);assert.equal((await s.run('assessment-read',{caseId:s.c.caseId})).status,'current');assert.equal(s.counts.delete,0);
  t.diagnostic(JSON.stringify({localWallMs:Math.round(performance.now()-started),r2Operations:s.counts,injectedFailuresRecovered:1,productionResourcesTouched:0}));
 }finally{await mf.dispose();}
});
