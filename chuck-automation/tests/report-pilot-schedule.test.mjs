import test from 'node:test';
import assert from 'node:assert/strict';
import { pilotReportSlot, runScheduledPilotReport } from '../src/scheduling/parallelReports.js';

test('report cron slots do not intercept existing QFR refreshes', () => {
  assert.equal(pilotReportSlot('30 20 * * *'),'qbo');
  assert.equal(pilotReportSlot('30 22 * * *'),'outcomes');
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
