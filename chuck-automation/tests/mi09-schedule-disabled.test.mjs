import test from 'node:test';
import assert from 'node:assert/strict';
import {scheduleWorkspaceRefresh} from '../src/features/intelligence/workspaceScheduler.js';

test('absent schedule flag returns a safe preview and performs no side effects',async()=>{
  let queueCalls=0,serviceCalls=0;
  const result=await scheduleWorkspaceRefresh({
    env:{
      CHUCK_REQUEST_PIPELINE:{send:async()=>{queueCalls++;}},
      DATA_ENGINE:{fetch:async()=>{serviceCalls++;}}
    },
    now:new Date('2026-10-26T04:00:00.000Z')
  });
  assert.deepEqual(result,{
    schema:'CHUCK_MI09_SCHEDULE_PREVIEW/v1',
    enabled:false,
    reason:'scheduled-dispatch-disabled',
    evaluatedAt:'2026-10-26T04:00:00.000Z'
  });
  assert.equal(queueCalls,0);
  assert.equal(serviceCalls,0);
});

test('Step 9A remains preview-only even if the schedule flag is accidentally true',async()=>{
  let queueCalls=0,serviceCalls=0;
  const result=await scheduleWorkspaceRefresh({
    env:{
      MI_SCHEDULED_DISPATCH_ENABLED:'true',
      CHUCK_REQUEST_PIPELINE:{send:async()=>{queueCalls++;}},
      DATA_ENGINE:{fetch:async()=>{serviceCalls++;}}
    },
    now:new Date('2026-10-26T04:00:00.000Z')
  });
  assert.equal(result.enabled,false);
  assert.equal(result.reason,'mi09a-preview-only');
  assert.equal(queueCalls,0);
  assert.equal(serviceCalls,0);
});

