import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isASeriesRid,isQboIntakeRid,qboIdLabel,QBO_RID_COUNTER_SQL,qboRidExpression
} from '../src/features/qbo-intake/rid.js';
import {getQboIntake} from '../src/features/qbo-intake/approvalStore.js';
import {qboRecordingFilename} from '../src/features/qbo-intake/recordingNaming.js';

test('QBO A-series IDs are strictly validated and never confused with legacy CHQ',()=>{
  for(const value of ['A1','A2','A15','A1000000'])
    assert.equal(isASeriesRid(value),true,value);
  for(const value of ['A0','A01','a1','A-1','A1abc','A1/../','A9999999999999999','CHQ-old','889'])
    assert.equal(isASeriesRid(value),false,value);
  assert.equal(isQboIntakeRid('A1'),true);
  assert.equal(isQboIntakeRid('CHQ-11111111-1111-4111-8111-111111111111'),true);
  assert.equal(isQboIntakeRid('CHQ-123'),false);
  assert.equal(isQboIntakeRid('889'),false);
  assert.equal(qboIdLabel('A1'),'Response ID');
  assert.equal(qboIdLabel('CHQ-11111111-1111-4111-8111-111111111111'),'CHUCK ID');
  assert.equal(qboRecordingFilename('A1','call.WAV'),'QBO_A1.wav');
  assert.match(QBO_RID_COUNTER_SQL,/next_number=next_number\+1/);
  assert.match(qboRidExpression(),/next_number-1/);
});
test('QBO lookups accept A-series and legacy records, reject malformed IDs',async()=>{
  const queries=[];
  const env={CHUCK_DATA_DB:{prepare(sql){
    return {bind(id){this.id=id;return this},async first(){
      queries.push(this.id);
      return {response_id:this.id,submission_id:'some-uuid'};
    }};
  }}};
  const chq='CHQ-11111111-1111-4111-8111-111111111111';
  assert.equal((await getQboIntake(env,'A1')).response_id,'A1');
  assert.equal((await getQboIntake(env,chq)).response_id,chq);
  for(const invalid of ['A0','A01','889','CHQ-unsafe','A1 OR 1=1'])
    assert.equal(await getQboIntake(env,invalid),null);
  assert.deepEqual(queries,['A1',chq]);
});
