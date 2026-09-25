import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);
const { COE_FEATURES } = await import('../src/features/coe/index.js');
const { FEATURE_ORDER } = await import('../src/features/featureOrder.js');
const { handleSlackInteractionPayload } = await import('../src/integrations/slack/interactionRouter.js');
const { handleCleanerDatabaseQueueMessage } = await import('../src/data/db/cleaner/d1Pipeline.js');
const { isPermanentCoeDataError } = await import('../src/data/db/cleaner/coeDataQueue.js');
const ids=COE_FEATURES.map(x=>x.id);
for(const id of ['coe-cleaner','db-upsert','coe-reuse','outreach-update','bridge-to-coe-master']){
  assert.ok(ids.includes(id),`${id} must be registered`);
  assert.ok(FEATURE_ORDER.includes(id),`${id} must be in FEATURE_ORDER`);
}
let reuse=0,outreach=0;
await handleSlackInteractionPayload({actions:[{action_id:'x'}]}, {}, {
  handleMeetingStatusInteraction:async()=>false,
  handleCleanerInteraction:async()=>false,
  handleCoeReuseInteraction:async()=>{reuse++;return false;},
  handleOutreachInteraction:async()=>{outreach++;return true;},
  handleResponseActionInteraction:async()=>{throw new Error('response fallback should not run');}
});
assert.equal(reuse,1);assert.equal(outreach,1);
const p=new Error('budget stop');p.permanent=true;assert.equal(isPermanentCoeDataError(p),true);
await assert.rejects(()=>handleCleanerDatabaseQueueMessage({type:'UNKNOWN_3995'},{}),/Unknown Cleaner D1 queue message type/);
console.log('3.9.99.5 integration PASS');
