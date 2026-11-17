import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {secondBusinessDayUtc,businessDayDate,archiveClientVerification,
  attachVerificationToThread,recordVerificationSent}
  from '../src/features/coe/clientVerification.js';

test('two business days preserve Central wall clock across weekend',()=>{
  assert.equal(secondBusinessDayUtc('2026-11-20T21:00:00.000Z'),'2026-11-24T21:00:00.000Z');
  assert.equal(secondBusinessDayUtc('2026-11-23T21:00:00.000Z'),'2026-11-25T21:00:00.000Z');
  assert.equal(secondBusinessDayUtc('2026-11-19T21:00:00.000Z'),'2026-11-23T21:00:00.000Z');
});
test('two business days preserve wall-clock time across DST changes',()=>{
  assert.equal(secondBusinessDayUtc('2026-10-30T20:00:00.000Z'),'2026-11-03T21:00:00.000Z');
  assert.equal(secondBusinessDayUtc('2026-03-06T21:00:00.000Z'),'2026-03-10T20:00:00.000Z');
  assert.equal(businessDayDate('2026-11-17T23:30:00.000Z'),'2026-11-17');
});
test('disabled client verification never touches the database or R2',async()=>{
  const env={CHUCK_COE_CV_ENABLED:'false'};
  await assert.rejects(archiveClientVerification(env,{}),/not enabled/i);
  await assert.rejects(recordVerificationSent(env,{}),/not enabled/i);
  await assert.rejects(attachVerificationToThread(env,{}),/not enabled/i);
});
test('Only COE management roles may mark a workbook sent',async()=>{
  let inspected=false;
  const env={
    CHUCK_COE_CV_ENABLED:'true',
    COE_CLEANER_DB:{prepare(){throw Error('Should not inspect D1 tracking for an unauthorized manager');}},
    CHUCK_COE_CV_R2:{put(){}},
    CHUCK_DATA_DB:{prepare(sql){assert.match(sql,/role IN \('COE_TL','COE_ATL'\)/);
      return {bind(){return {first:async()=>{inspected=true;return null;}}}};}}
  };
  await assert.rejects(recordVerificationSent(env,{
    workbookId:'CV_F123456789',actor:'U123456789',channel:'C0BH0CPCF6F',messageTs:'1770000000.000001'
  }),/Only an active COE ATL or COE TL/);
  assert.equal(inspected,true);
});
test('SQL tracking changes are limited to the requested tables',()=>{
  const code=readFileSync(new URL('../src/features/coe/clientVerification.js',import.meta.url),'utf8');
  assert.match(code,/INSERT INTO ops_client_verification_files/);
  assert.match(code,/INSERT INTO ops_sheet_tracking/);
  assert.match(code,/client_verification_status='AWAITING_REPLY'/);
  assert.doesNotMatch(code,/\bINSERT INTO coe_workbooks\b/);
  assert.match(code,/30\*86400000/);
  assert.match(code,/notification_ts/);
});

test('client verification archive uses existing COE bucket folder',()=>{
  const code=readFileSync(new URL('../src/features/coe/clientVerification.js',import.meta.url),'utf8');
  assert.match(code,/Client Verification Workbooks\//);
  const config=readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  assert.match(config, /"binding": "CHUCK_COE_CV_R2", "bucket_name": "coe"/);
  assert.doesNotMatch(config,/chuck-coe-client-verification/);
});
