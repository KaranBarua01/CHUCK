import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {createConnectedRefresh,transitionConnectedRefresh,readConnectedRefresh} from '../src/features/intelligence/workspaceConnectedRefreshLedger.js';

const actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]},meta={scope:{visibility:'client_private',clientId:'bremer'},batch:{batchId:'batch_'+'1'.repeat(40),revision:8,revisionHash:'2'.repeat(64)},sources:[{sourceId:'cb_'+'3'.repeat(40),sourceHash:'4'.repeat(64),sourceVersion:2,jobId:'job_'+'5'.repeat(40),workId:'6'.repeat(64),jobRevision:4,executionRevision:2}],previousGraphHash:null,rulebook:{version:'workspace-case-rules/v1',hash:'7'.repeat(64)}};
const state=job=>({phase:'graph_intent',graphJobId:job,graphCheckpoint:0,graphHash:null,affectedCases:[],selectedCases:[],caseCursor:0,assessmentJobs:[],publicationRefs:[],processingStatus:'review_required',verificationStatus:'unverified',reviewStatus:'pending'});

test('MI09C2 actual workerd R2 permits one conditional head winner and retains immutable history',async()=>{
 const options=convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('mi09c2')}}",compatibilityDate:'2026-08-17',r2Buckets:['CHUCK_CB_ARCHIVE']});options.telemetry={enabled:false};const mf=new Miniflare(options);
 try{
  const bucket=await mf.getR2Bucket('CHUCK_CB_ARCHIVE'),env={CHUCK_CB_ARCHIVE:bucket,CHUCK_LYNX_WRITE_TOKEN:'fictional-mi09c2-runtime-signing-secret-00000000'},created=await createConnectedRefresh(env,actor,{meta,idempotencyKey:'runtime-create'}),commands=[{refreshId:created.refreshId,expectedRevision:1,idempotencyKey:'runtime-racer-one',state:state('cg_'+'8'.repeat(40))},{refreshId:created.refreshId,expectedRevision:1,idempotencyKey:'runtime-racer-two',state:state('cg_'+'9'.repeat(40))}],outcomes=await Promise.allSettled(commands.map(x=>transitionConnectedRefresh(env,actor,x)));
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);assert.match(String(outcomes.find(x=>x.status==='rejected').reason),/STALE_REVISION/);
  const current=await readConnectedRefresh(env,actor,{refreshId:created.refreshId});assert.equal(current.revision,2);
  const history=await bucket.list({prefix:`workspace/v1/operations/connected-refresh/client_private/bremer/${created.refreshId}/history/`});assert.equal(history.objects.length,3,'both immutable race candidates remain auditable while one head wins');
 }finally{await mf.dispose();}
});
