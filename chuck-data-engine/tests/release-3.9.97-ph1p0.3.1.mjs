import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{ await fn(); results.push({name,ok:true}); console.log(`PASS ${name}`); }
  catch(error){ results.push({name,ok:false,error}); console.error(`FAIL ${name}: ${error?.message||error}`); }
}

await test('distinct Slack messages remain distinct even when an integration reuses client_msg_id', async()=>{
  const {buildMessageFingerprint}=await import('../src/integrations/slack/router.js');
  const common={channel:'DTEST',channel_type:'im',user:'U0AVDCE4CNB',client_msg_id:'reused-client-id',text:'show rate by slot August 2026'};
  const first=buildMessageFingerprint({...common,ts:'100.000001'});
  const second=buildMessageFingerprint({...common,ts:'101.000001'});
  assert.notEqual(first,second,'separate Slack timestamps must never collapse to one de-dup identity');
});

await test('full Slack ingress does not silently drop a second show-rate command when client_msg_id is reused', async()=>{
  const {handleSlackEvent}=await import('../src/integrations/slack/router.js');
  let routed=0;
  const env={SLACK_BOT_TOKEN:'xoxb-test'};
  const routeIntent=async context=>{ routed+=1; context.selectedRoute='test-business-route'; context.__outwardDeliveryCount=1; return true; };
  const common={type:'message',channel:'DTEST031',channel_type:'im',user:'U0AVDCE4CNB',client_msg_id:'same-client-id',text:'show rate by slot August 2026'};
  await handleSlackEvent({team_id:'TTEST',event_id:'E031-A',event:{...common,ts:'200.000001'}},env,{routeIntent});
  await handleSlackEvent({team_id:'TTEST',event_id:'E031-B',event:{...common,ts:'201.000001'}},env,{routeIntent});
  assert.equal(routed,2,'both distinct human messages must reach routing');
});

await test('paired deliveries of the same Slack message are still deduplicated', async()=>{
  const {handleSlackEvent}=await import('../src/integrations/slack/router.js');
  let routed=0;
  const env={SLACK_BOT_TOKEN:'xoxb-test'};
  const routeIntent=async context=>{ routed+=1; context.selectedRoute='test-business-route'; context.__outwardDeliveryCount=1; return true; };
  const common={type:'message',channel:'DTEST031-DUP',channel_type:'im',user:'U0AVDCE4CNB',client_msg_id:'one-underlying-message',ts:'300.000001',text:'show rate by slot August 2026'};
  await handleSlackEvent({team_id:'TTEST',event_id:'E031-DUP-A',event:{...common}},env,{routeIntent});
  await handleSlackEvent({team_id:'TTEST',event_id:'E031-DUP-B',event:{...common}},env,{routeIntent});
  assert.equal(routed,1,'duplicate deliveries of one Slack message must still execute once');
});


await test('3.9.97-ph1p0.3.1 behavior remains valid in approved p0.4 successor', async()=>{
  const {CHUCK_VERSION}=await import('../src/config.js');
  const pkg=JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../package.json',import.meta.url),'utf8'));
  const lock=JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
  assert.ok(['3.9.97-ph1p0.3.1','3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0.3.1','3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
  assert.ok(['3.9.97-ph1p0.3.1','3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.version));
  assert.ok(['3.9.97-ph1p0.3.1','3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.packages?.['']?.version));
  assert.equal(pkg.scripts.test,`npm run test:${pkg.version}`);
  assert.equal(pkg.scripts.check,`npm run check:${pkg.version}`);
  assert.equal(pkg.scripts['test:3.9.97-ph1p0.3.1'],'npm run test:3.9.97-ph1p0.3 && node tests/release-3.9.97-ph1p0.3.1.mjs');
  assert.match(pkg.description,/Slack ingress|de-dup|dedup/i);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0.3.1 focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
