import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MI09_FLAG_NAMES,
  loadWorkspacePolicy,
  readWorkspaceActivation,
  validateWorkspacePolicy
} from '../src/features/intelligence/workspaceAdmission.js';

const actor='U_0123456789abcdef0123456789abcdef';
const activation=Object.fromEntries([
  'sourceCapture','extraction','connected','caseAssessment','externalRefresh','scheduledDispatch'
].map(key=>[key,false]));
const policy=(overrides={})=>({
  schema:'CHUCK_MI_WORKLOAD_POLICY/v1',
  enabled:true,
  scope:'client_private:bremer',
  policyVersion:'mi09-pilot-001',
  permissionPolicyRevision:'rights-2026-10-26-01',
  maxActiveJobs:1,
  changedMeetingRevisionsPerCheckpoint:4,
  approvedMeetingRevisionsPerUtcDay:25,
  externalFetchesPerUtcDay:10,
  externalMinIntervalSeconds:86400,
  maxRetriesAfterFirstFailure:3,
  fetchDecompressedBytesMax:1048576,
  fetchTimeoutMilliseconds:10000,
  fetchRedirectsMax:3,
  warnAtFraction:0.8,
  pauseAtFraction:1,
  activation,
  approvedBy:actor,
  approvedAt:'2026-10-26T00:00:00.000Z',
  ...overrides
});

test('all six activation gates require the exact string true and default off',()=>{
  assert.deepEqual(MI09_FLAG_NAMES,[
    'MI_SOURCE_CAPTURE_ENABLED','MI_EXTRACTION_ENABLED','MI_CONNECTED_ENABLED',
    'MI_CASE_ASSESSMENT_ENABLED','MI_EXTERNAL_REFRESH_ENABLED','MI_SCHEDULED_DISPATCH_ENABLED'
  ]);
  assert.deepEqual(readWorkspaceActivation({}),activation);
  assert.deepEqual(readWorkspaceActivation({
    MI_SOURCE_CAPTURE_ENABLED:'true', MI_EXTRACTION_ENABLED:true,
    MI_CONNECTED_ENABLED:'TRUE', MI_CASE_ASSESSMENT_ENABLED:' true ',
    MI_EXTERNAL_REFRESH_ENABLED:'false', MI_SCHEDULED_DISPATCH_ENABLED:'true'
  }),{...activation,sourceCapture:true,scheduledDispatch:true});
});

test('enabled pilot policy is strict, bounded, and server-approved',()=>{
  assert.deepEqual(validateWorkspacePolicy(policy()),policy());
  assert.throws(()=>validateWorkspacePolicy(policy({approvedBy:'browser-user'})),/INVALID_MI09_POLICY/);
  assert.throws(()=>validateWorkspacePolicy(policy({maxActiveJobs:2})),/INVALID_MI09_POLICY/);
  assert.throws(()=>validateWorkspacePolicy({...policy(),clientTitle:'Private Client'}),/INVALID_MI09_POLICY/);
  assert.throws(()=>validateWorkspacePolicy(policy({activation:{...activation,externalRefresh:true}})),/INVALID_MI09_POLICY/);
});

test('disabled policy can be inspected but cannot claim an approval',()=>{
  const disabled=policy({enabled:false,approvedBy:null,approvedAt:null});
  assert.deepEqual(validateWorkspacePolicy(disabled),disabled);
  assert.throws(()=>validateWorkspacePolicy(policy({enabled:false,approvedBy:actor})),/INVALID_MI09_POLICY/);
});

test('policy is loaded only from the server environment and rejects malformed JSON',()=>{
  assert.equal(loadWorkspacePolicy({}),null);
  assert.deepEqual(loadWorkspacePolicy({CHUCK_MI_WORKLOAD_POLICY_JSON:JSON.stringify(policy())}),policy());
  assert.throws(()=>loadWorkspacePolicy({CHUCK_MI_WORKLOAD_POLICY_JSON:'{"enabled":true}'}),/INVALID_MI09_POLICY/);
});

