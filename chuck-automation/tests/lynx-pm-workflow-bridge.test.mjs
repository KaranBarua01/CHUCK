import test from 'node:test';
import assert from 'node:assert/strict';
import {validPmBridgeInput,handleLynxPmWorkflow} from '../src/features/qbo-intake/lynxPmWorkflowBridge.js';

const common={id:'261125-2',actor:'U0C0FJBDRGC',
 requestId:'12345678-1234-4123-8123-123456789abc',
 expectedVersion:4,expectedUpdatedAt:'2026-11-26T10:00:00Z'};
const outcome={...common,prospectShowed:false,clientShowed:true,rating:null,notes:'Prospect absent'};
const schedule={...common,newDate:'2026-12-02',newClock:'2:30',
 newAmpm:'PM',newZone:'America/New_York',
 prospectName:'Existing prospect',prospectEmail:'prospect@example.org'};
const auth='x'.repeat(64);
const request=(path,body,token=auth,method='POST')=>new Request('https://chuck-automation.internal'+path,{
 method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},
 ...(method==='POST'?{body:JSON.stringify(body)}:{})
});
test('accept only exact original Ops outcome and reschedule form shapes',()=>{
 assert.equal(validPmBridgeInput(outcome,'outcome'),true);
 assert.equal(validPmBridgeInput(schedule,'reschedule'),true);
 assert.equal(validPmBridgeInput({...outcome,admin:true},'outcome'),false);
 assert.equal(validPmBridgeInput({...schedule,id:'1171'},'reschedule'),true);
 assert.equal(validPmBridgeInput({...schedule,id:'A7'},'reschedule'),true);
 assert.equal(validPmBridgeInput({...outcome,requestId:'not-uuid'},'outcome'),false);
 assert.equal(validPmBridgeInput({...outcome,actor:'U1'},'outcome'),false);
 assert.equal(validPmBridgeInput({...schedule,newDate:7},'reschedule'),true,
  'Field-shape validation is followed by semantic validation.');
});
test('PM bridge denies untrusted inputs before touching D1 or Slack',async()=>{
 const env={CHUCK_LYNX_PM_WORKFLOWS_ENABLED:'true',LYNX_ADMIN_BRIDGE_TOKEN:auth};
 const blocked=await handleLynxPmWorkflow(request('/internal/lynx-pm/outcome',outcome,'incorrect'),env);
 assert.equal(blocked.status,403);
 assert.equal((await blocked.json()).ok,false);
 const missing=await handleLynxPmWorkflow(request('/internal/lynx-pm/outcome',{...outcome,id:'RFQ'},auth),env);
 assert.equal(missing.status,400);
 const extra=await handleLynxPmWorkflow(request('/internal/lynx-pm/outcome',{...outcome,unexpected:'value'},auth),env);
 assert.equal(extra.status,400);
 const closed=await handleLynxPmWorkflow(request('/internal/lynx-pm/outcome',outcome),{
  ...env,CHUCK_LYNX_PM_WORKFLOWS_ENABLED:'false'});
 assert.equal(closed.status,404);
 const other=await handleLynxPmWorkflow(request('/internal/lynx-pm/admin',outcome),env);
 assert.equal(other.status,404);
});
test('PM adapter exports originally used CHUCK workflow functions',async()=>{
 const outcomeStore=await import('../src/features/qbo-intake/opsMeetingOutcomeStore.js');
 const slackOutcome=await import('../src/features/qbo-intake/opsMeetingUpdate.js');
 const nativeReschedule=await import('../src/features/qbo-intake/twoTableReschedule.js');
 const slackReschedule=await import('../src/features/qbo-intake/reschedule.js');
 assert.equal(typeof outcomeStore.saveOpsMeetingOutcome,'function');
 assert.equal(typeof slackOutcome.postOpsOutcomeReply,'function');
 assert.equal(typeof slackOutcome.postLegacyOutcomeNotification,'function');
 assert.equal(typeof nativeReschedule.applyTwoTableReschedule,'function');
 assert.equal(typeof slackReschedule.notifyChanges,'function');
 assert.equal(typeof slackReschedule.requestIdentityApproval,'function');
});

test('Story SDR route has a separate exact action shape and fails closed before storage writes',async()=>{
 assert.equal(validPmBridgeInput(schedule,'sdr-reschedule'),true);
 const env={CHUCK_LYNX_PM_WORKFLOWS_ENABLED:'true',LYNX_ADMIN_BRIDGE_TOKEN:auth};
 const path='/internal/lynx-pm/sdr-reschedule';
 assert.equal((await handleLynxPmWorkflow(request(path,schedule,'wrong'),env)).status,403);
 assert.equal((await handleLynxPmWorkflow(request(path,{...schedule,role:'PM'}),env)).status,400);
 assert.equal((await handleLynxPmWorkflow(request(path,outcome),env)).status,400);
 assert.equal((await handleLynxPmWorkflow(request(path,schedule),env)).status,403);
 // The new endpoint must not grant SDR access to the original PM endpoints.
 assert.equal((await handleLynxPmWorkflow(request('/internal/lynx-pm/reschedule',schedule),env)).status,403);
});
