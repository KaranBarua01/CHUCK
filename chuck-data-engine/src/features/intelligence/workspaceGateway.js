/** MI-06 distinct write capability (never served from the read-only handler). */
import {createCase,appendCaseEvent,recordCaseReview,readCase,listCases,listCaseEvents} from './workspaceCases.js';
import {readWorkspaceJobStatus} from './workspaceCheckpoints.js';
import {
 previewWorkspaceManualRefresh,startWorkspaceManualRefresh,advanceWorkspaceManualRefresh,
 pauseWorkspaceManualRefresh,resumeWorkspaceManualRefresh,readWorkspaceManualRefreshStatus
} from './workspaceManualRefresh.js';
import {discoverSelectiveSources} from './workspaceChangeDiscovery.js';
import {startSelectiveBatch,advanceSelectiveBatch,pauseSelectiveBatch,resumeSelectiveBatch,reconcileSelectiveBatch,readSelectiveBatchStatus} from './workspaceSelectiveBatch.js';
import {startConnectedRefresh,advanceConnectedRefresh,selectConnectedRefreshCases,readConnectedRefreshStatus} from './workspaceConnectedRefresh.js';
import {queueConnectedRefreshAdvance,readConnectedRefreshDispatchStatus,pauseConnectedRefreshDispatch,resumeConnectedRefreshDispatch,reconcileConnectedRefreshDispatch} from './workspaceConnectedDispatch.js';
import {queueApprovedWorkDispatch,readApprovedWorkDispatchStatus,reconcileApprovedWorkDispatch,controlApprovedWorkDispatch} from './workspaceApprovedDispatch.js';
import {readWorkspaceOverview} from './workspaceOverview.js';
const URL_PREFIX='/v1/lynx/bremer/workspace/';
const WRITE={ 'case-create':createCase,'event-record':appendCaseEvent,'review-record':recordCaseReview};
const REFRESH={
 'refresh-preview':previewWorkspaceManualRefresh,'refresh-start':startWorkspaceManualRefresh,
 'refresh-advance':advanceWorkspaceManualRefresh,'refresh-pause':pauseWorkspaceManualRefresh,
 'refresh-resume':resumeWorkspaceManualRefresh,'refresh-status':readWorkspaceManualRefreshStatus
};
const BATCH={
 'batch-preview':discoverSelectiveSources,'batch-start':startSelectiveBatch,
 'batch-advance':advanceSelectiveBatch,'batch-pause':pauseSelectiveBatch,
 'batch-resume':resumeSelectiveBatch,'batch-reconcile':reconcileSelectiveBatch,
 'batch-status':readSelectiveBatchStatus
};
const CONNECTED={
 'connected-start':startConnectedRefresh,'connected-advance':advanceConnectedRefresh,
 'connected-select':selectConnectedRefreshCases,'connected-status':connectedStatus,
 'connected-dispatch':connectedDispatch,'connected-dispatch-pause':connectedDispatchPause,
 'connected-dispatch-resume':connectedDispatchResume,'connected-dispatch-reconcile':connectedDispatchReconcile
};
const APPROVED={
 'approved-dispatch':approvedDispatch,
 'approved-dispatch-status':approvedDispatchStatus,
 'approved-dispatch-reconcile':approvedDispatchReconcile,
 'approved-dispatch-pause':approvedDispatchPause,
 'approved-dispatch-resume':approvedDispatchResume
};
async function approvedDispatch(env,actor,input){return queueApprovedWorkDispatch(env,actor,input);}
async function approvedDispatchStatus(env,actor,input){return readApprovedWorkDispatchStatus(env,actor,input);}
async function approvedDispatchReconcile(env,actor,input){return reconcileApprovedWorkDispatch(env,actor,input);}
async function approvedDispatchPause(env,actor,input){return controlApprovedWorkDispatch(env,actor,input,'pause');}
async function approvedDispatchResume(env,actor,input){return controlApprovedWorkDispatch(env,actor,input,'resume');}
async function connectedStatus(env,actor,input){const status=await readConnectedRefreshStatus(env,actor,input);if(status.status!=='current')return status;return {...status,dispatch:await readConnectedRefreshDispatchStatus(env,actor,{refreshId:input.refreshId})};}
async function connectedDispatch(env,actor,input){await queueConnectedRefreshAdvance(env,actor,input);return connectedStatus(env,actor,{refreshId:input.refreshId});}
async function connectedDispatchPause(env,actor,input){const dispatch=await pauseConnectedRefreshDispatch(env,actor,input);return connectedStatus(env,actor,{refreshId:dispatch.refreshId});}
async function connectedDispatchResume(env,actor,input){const dispatch=await resumeConnectedRefreshDispatch(env,actor,input);return connectedStatus(env,actor,{refreshId:dispatch.refreshId});}
async function connectedDispatchReconcile(env,actor,input){const dispatch=await reconcileConnectedRefreshDispatch(env,actor,input);if(!dispatch.refreshId)return dispatch;return connectedStatus(env,actor,{refreshId:dispatch.refreshId});}
const jobStatus=(env,actor,input)=>{
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==1||!Object.hasOwn(input,'jobId'))throw Error('INVALID_MI09_JOB_READ');
 return readWorkspaceJobStatus(env,{...actor,grants:[{scopeKey:'client_private:bremer',permissions:['read']}]},
  {scope:{visibility:'client_private',clientId:'bremer'},jobId:input.jobId});
};
const READ={cases:listCases,case:readCase,'case-events':listCaseEvents,overview:readWorkspaceOverview,'job-status':jobStatus};
const SUBJECT=/^U_[a-f0-9]{32}$/;
const HEADERS={'Cache-Control':'private, no-store','Content-Type':'application/json; charset=utf-8',
 'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const json=(x,code)=>Response.json(x,{status:code,headers:HEADERS});
function constantTime(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||a.length>256||b.length>256)return false;
 const x=new TextEncoder().encode(a),y=new TextEncoder().encode(b);let diff=x.length^y.length;
 for(let i=0;i<Math.max(x.length,y.length);i++)diff|=(x[i]||0)^(y[i]||0);
 return diff===0;
}
const notFound=()=>json({ok:false,error:'Not found'},404);
export async function serveLynxWorkspace(request,env){
 const path=new URL(request.url).pathname;
 if(!path.startsWith(URL_PREFIX))return notFound();
 const name=path.slice(URL_PREFIX.length),batch=Object.hasOwn(BATCH,name),connected=Object.hasOwn(CONNECTED,name),approved=Object.hasOwn(APPROVED,name),dispatch=connected&&name.startsWith('connected-dispatch'),refresh=Object.hasOwn(REFRESH,name)||batch||connected||approved,write=Object.hasOwn(WRITE,name)||refresh,read=Object.hasOwn(READ,name);
 if(!write&&!read)return notFound();
 if(request.method!=='POST')return json({ok:false,error:'Method not allowed'},405);
 if(write){
  if(env.CHUCK_LYNX_WRITE_ENABLED!=='true'||!constantTime(request.headers.get('x-chuck-lynx-write-token'),env.CHUCK_LYNX_WRITE_TOKEN)||
   constantTime(env.CHUCK_LYNX_READ_TOKEN,env.CHUCK_LYNX_WRITE_TOKEN))return notFound();
 }else if(env.CHUCK_LYNX_READ_ENABLED!=='true'||!constantTime(request.headers.get('x-chuck-lynx-read-token'),env.CHUCK_LYNX_READ_TOKEN)||
   constantTime(env.CHUCK_LYNX_READ_TOKEN,env.CHUCK_LYNX_WRITE_TOKEN))return notFound();
 const subject=request.headers.get('x-mi-actor-subject'),role=request.headers.get('x-mi-actor-role');
 if(!SUBJECT.test(String(subject))||!['reader','writer','reviewer'].includes(role))return json({ok:false,error:'Access denied'},403);
 if(write&&((refresh&&role!=='reviewer')||(!refresh&&name==='review-record'&&role!=='reviewer')||(!refresh&&name!=='review-record'&&role!=='writer')))
  return json({ok:false,error:'Access denied'},403);
 const actor={userId:subject,roles:[role],grants:[{scopeKey:'client_private:bremer',permissions:refresh?['read','source.review']:['read']}],
  ...(connected?{policyVersion:'mi-08/v1',assessmentGrants:[{scopeKey:'client_private:bremer',permissions:['read','assessment.run']}]}:{})};
 if(batch&&env.MI09C_SELECTIVE_BATCH_ENABLED!=='true')return json({ok:false,error:'Refresh disabled',code:'disabled'},503);
 if(connected&&env.MI09C_CONNECTED_ENABLED!=='true')return json({ok:false,error:'Refresh disabled',code:'disabled'},503);
 if(dispatch&&env.MI09C_QUEUE_DISPATCH_ENABLED!=='true')return json({ok:false,error:'Refresh disabled',code:'disabled'},503);
 if(approved&&['approved-dispatch','approved-dispatch-resume'].includes(name)&&env.MI09C_QUEUE_DISPATCH_ENABLED!=='true')return json({ok:false,error:'Refresh disabled',code:'disabled'},503);
 if((request.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='application/json')return json({ok:false,error:'JSON required'},415);
 let input;
 try{
  const body=await request.text();if(body.length>8192)return json({ok:false,error:'Request too large'},413);
  input=JSON.parse(body);if(!input||typeof input!=='object'||Array.isArray(input))return json({ok:false,error:'Invalid request'},400);
 }catch{return json({ok:false,error:'Invalid request'},400);}
 try{
  return json(await (approved?APPROVED[name]:connected?CONNECTED[name]:batch?BATCH[name]:refresh?REFRESH[name]:write?WRITE[name]:READ[name])(env,actor,input),200);
 }catch(err){
  const m=String(err?.message||'');
  if(/(IDEMPOTENCY_CONFLICT|STALE_REVISION|CASE_RACE|STALE_ASSESSMENT|IMMUTABLE_OBJECT_CONFLICT|MI09C_ACTIVE_LEASE|MI09C_DISPATCH_IN_PROGRESS|MI09C_DISPATCH_NOT_ADVANCEABLE|MI09_DISPATCH_(?:IN_PROGRESS|OUTCOME_UNRESOLVED|CANNOT_PAUSE|NOT_PAUSED)|MI09C_BATCH_(?:NOT_BLOCKED|NEEDS_OPERATOR)|(?:MI09C_)?PREVIEW_(EXPIRED|UTC_DAY_STALE|QUOTA_STALE)|SOURCE_CHANGED|SOURCE_NOT_CURRENT|SOURCE_MISMATCH)/.test(m))return json({ok:false,error:'Conflicting or stale revision',code:'stale'},409);
  if(/(READ_DENIED|WRITE_DENIED|REVIEW_DENIED|INVALID_ACTOR|ASSESSMENT_PERMISSION_DENIED|DISPATCH_POLICY_DENIED|MI09_DISPATCH_ACTOR_MISMATCH)/.test(m))return json({ok:false,error:'Access denied'},403);
  if(/(INVALID_|CASE_CONTRACT_INVALID|EVENT_CONTRACT_INVALID|FUTURE_EVENT_OCCURRENCE)/.test(m))return json({ok:false,error:'Invalid request',code:'invalid'},400);
  if(m==='MI09C_BATCH_NOT_FOUND')return json({ok:false,error:'Batch not found'},404);
  if(m==='CASE_NOT_FOUND')return json({ok:false,error:'Case not found'},404);
  if(/(MI09C_BATCH_DISABLED|MI09C2_CONNECTED_DISABLED|MI09C_DISPATCH_DISABLED|MI09_DISPATCH_(?:DISABLED|TARGET_DISABLED)|MI09_ADMISSION_DISABLED|COLLECTION_MUST_BE_DISABLED)/.test(m))return json({ok:false,error:'Refresh disabled',code:'disabled'},503);
  if(/MI09C_DISPATCH_NOT_FOUND/.test(m))return json({ok:false,error:'Dispatch not found',code:'not_found'},404);
  if(m==='MI09_DISPATCH_NOT_FOUND')return json({ok:false,error:'Dispatch not found',code:'not_found'},404);
  return json({ok:false,error:'Workspace unavailable',code:'unavailable'},503);
 }
}
