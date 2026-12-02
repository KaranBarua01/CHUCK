import test from 'node:test';
import assert from 'node:assert/strict';
import { pilotReportSlot, runScheduledPilotReport, isOpsEodTime } from '../src/scheduling/parallelReports.js';

test('report cron slots do not intercept existing QFR refreshes', () => {
  assert.equal(pilotReportSlot('30 20 * * *'),'qbo');
  assert.equal(pilotReportSlot('0 22,23 * * *'),'outcomes');
  assert.equal(pilotReportSlot('30 22 * * *'),'');
  assert.equal(pilotReportSlot('30 10 * * *'),'meetings');
  assert.equal(pilotReportSlot('30 9,13,17,21 * * *'),'');
});
test('fails closed unless pilot explicitly enabled', async () => {
  const disabled=await runScheduledPilotReport({cron:'30 20 * * *'}, {});
  assert.deepEqual(disabled, {status:'disabled',type:'qbo'});
});
test('fails closed on incorrect destination', async () => {
  await assert.rejects(runScheduledPilotReport({cron:'30 10 * * *'}, {
    CHUCK_REPORT_PILOT_ENABLED:'true',CHUCK_REPORT_PILOT_CHANNEL_ID:'C_WRONG'
  }),/destination/);
});
test('non-report cron returns without dependencies', async () => {
  assert.equal((await runScheduledPilotReport({cron:'30 13 * * *'},{})).status,'outside-report-window');
});

test('5 PM Chicago gate selects exactly one UTC candidate in winter, summer and DST change days',()=>{
 for(const [day,utcHour,skipHour] of [['2026-01-15',23,22],['2026-07-15',22,23],['2026-03-08',22,23],['2026-11-01',23,22]]){
  assert.equal(isOpsEodTime(Date.parse(day+'T'+utcHour+':00:00Z')),true,day);
  assert.equal(isOpsEodTime(Date.parse(day+'T'+skipHour+':00:00Z')),false,day);
 }
 assert.equal(isOpsEodTime(Date.parse('2026-12-02T23:30:00Z')),false);
 assert.equal(isOpsEodTime(undefined),false);
});
test('wrong UTC candidate exits before database claim or Slack send',async()=>{
 const result=await runScheduledPilotReport({cron:'0 22,23 * * *',scheduledTime:Date.parse('2026-12-02T22:00:00Z')},{});
 assert.equal(result.status,'outside-report-window');
});
