import assert from 'node:assert/strict';
import { buildCoeDataApprovalBlocks } from '../src/features/coe/data/interactions.js';
import { buildQueueReceiptText, formatDuration } from '../src/features/coe/data/jobPresentation.js';

const blocks = buildCoeDataApprovalBlocks('pending-1',{
  previewText:'*Bridge preview*\nStatus: *PREVIEW — NOT APPLIED*'
});
assert.equal(blocks.length,2);
assert.equal(blocks[0].type,'section');
assert.equal(blocks[1].type,'actions');

const queued = buildQueueReceiptText({
  jobId:'job-2',
  status:'QUEUED',
  jobsAhead:2,
  queuePosition:2,
  estimatedStartSeconds:80,
  estimatedCompletionSeconds:140
},{command:'BRIDGE_TO_COE_MASTER',rows:1000});
assert.match(queued,/Status: \*QUEUED\*/);
assert.match(queued,/Queue position: \*#3\*/);
assert.match(queued,/2 jobs ahead/);
assert.match(queued,/Estimated completion/);

const instant = buildQueueReceiptText({
  jobId:'job-3',
  status:'PROCESSING',
  queuePosition:0,
  estimatedCompletionSeconds:20
},{command:'OUTREACH_UPDATE',rows:2});
assert.match(instant,/starting now/);
assert.equal(formatDuration(80),'~1m 20s');

console.log('coe data queue UI PASS');
