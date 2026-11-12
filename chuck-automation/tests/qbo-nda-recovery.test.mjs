import assert from 'node:assert/strict';
import test from 'node:test';
import {recoverFailedPilotNda,NDA_RECOVERY_RESPONSE_ID} from '../src/features/qbo-intake/recoverNda.js';

const row={
  submission_id:'9b020b90-a0eb-43fe-a846-316440f2de91',
  response_id:NDA_RECOVERY_RESPONSE_ID,qbo_type:'NDA',approval_status:'APPROVED',
  sdr_member_id:'U0AVDCE4CNB',atl_member_id:'U0B0T2WAKDF',
  source_channel_id:'C0CGFMA9E4E'
};
function fixture(status='FAILED',error='Slack chat.postMessage failed: channel_not_found'){
  const metadata={status,error};
  const env={
    CHUCK_QBO_REVIEW_ENABLED:'true',CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C0CGFMA9E4E',
    CHUCK_DATA_DB:{prepare(sql){
      let args;
      return {bind(...a){args=a;return this},async first(){
        if(sql.includes('FROM qbo_intake_submissions'))return args[0]===NDA_RECOVERY_RESPONSE_ID?row:null;
        if(sql.includes('FROM qbo_intake_events'))return {
          details_json:JSON.stringify(metadata)};
        throw Error('Unexpected DB read');}
      };
    }}
  };
  return {env,metadata};
}
test('Failed stored NDA is replayed once when channel access has been fixed',async()=>{
  const {env,metadata}=fixture();
  let calls=0;
  const route=async(receivedEnv,id)=>{calls++;assert.equal(receivedEnv,env);assert.equal(id,NDA_RECOVERY_RESPONSE_ID);
    metadata.status='SENT';return {ok:true};};
  assert.equal((await recoverFailedPilotNda(env,{route})).status,'retry-sent');
  assert.equal((await recoverFailedPilotNda(env,{route})).status,'already-sent');
  assert.equal(calls,1);
});
test('No replay of unfailed, unexpected or unauthorized NDA',async()=>{
  for(const [status,error] of [
    ['SENT',''],['CLAIMED',''],['FAILED','Slack token invalid']
  ]){
    const {env}=fixture(status,error);let calls=0;
    const result=await recoverFailedPilotNda(env,{route:async()=>{calls++;return{ok:true}}});
    assert.notEqual(result.status,'retry-sent');assert.equal(calls,0);
  }
  const {env}=fixture();env.CHUCK_QBO_REVIEW_ENABLED='false';
  assert.equal((await recoverFailedPilotNda(env)).status,'disabled');
  env.CHUCK_QBO_REVIEW_ENABLED='true';env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID='C_OTHER';
  assert.equal((await recoverFailedPilotNda(env)).status,'not-eligible');
});
