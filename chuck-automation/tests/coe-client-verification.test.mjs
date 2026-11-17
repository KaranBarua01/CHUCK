import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openCoeClientVerificationCommand,handleCoeClientVerificationInteraction}
  from '../src/features/coe/clientVerification.js';

test('feature is disabled until owner enables launch flag',async()=>{
  const data=await openCoeClientVerificationCommand(new URLSearchParams(),{CHUCK_COE_CV_ENABLED:'false'},{});
  assert.equal(data.ok,false);
  assert.match(data.error,/not enabled/);
});
test('unrelated Slack interactions remain unaffected',async()=>{
  const result=await handleCoeClientVerificationInteraction({type:'block_actions',actions:[{
    action_id:'some_unrelated_action',value:'x'
  }]},{CHUCK_COE_CV_ENABLED:'true'});
  assert.equal(result.handled,false);
});
test('storage-only route preserves explicit approval boundary and active role membership',()=>{
  const source=readFileSync(new URL('../src/features/coe/clientVerification.js',import.meta.url),'utf8');
  assert.match(source,/\/v1\/coe\/client-verify\/upload/);
  assert.match(source,/\/v1\/coe\/client-verify\/sent/);
  assert.match(source,/\/v1\/coe\/client-verify\/attach/);
  assert.match(source,/m\.coe_member_id,m\.sdr_member_id,m\.apm_member_id,m\.pm_member_id,m\.atl_member_id/);
  assert.match(source,/role IN \('COE_ATL','COE_TL'\)/);
  assert.doesNotMatch(source,/role IN \('ATL','TL'\)/);
  assert.match(source,/C0BH0CPCF6F/);
  assert.match(source,/type:'file_input'/);
  assert.match(source,/Sent to Client/);
});

test('slash command uses the requested hyphenated name only',()=>{
  const code=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
  assert.match(code,/\x27\/coe-client-verification\x27/);
  assert.doesNotMatch(code,/\x27\/coe_client_verify\x27/);
});
