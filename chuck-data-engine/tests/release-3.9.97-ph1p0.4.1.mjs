import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}

function runtimeEnv(){
  const store=new Map();
  const writes=[];
  const namespace={getByName(name){return{async fetch(url,init={}){
    const method=String(init.method||'GET').toUpperCase();
    const path=new URL(url).pathname;
    if(path==='/infra/claim'&&method==='POST'){
      const body=JSON.parse(String(init.body||'{}'));
      const key=`claim:${name}:${body.key||''}`;
      const duplicate=store.has(key); if(!duplicate)store.set(key,true);
      return Response.json({claimed:!duplicate,duplicate});
    }
    if(path==='/infra/value'){
      if(method==='GET'){
        if(!store.has(name))return Response.json({error:'missing'},{status:404});
        return Response.json({value:store.get(name)});
      }
      if(method==='PUT'){
        const body=JSON.parse(String(init.body||'{}'));store.set(name,body.value);writes.push({name,value:body.value});return Response.json({ok:true});
      }
      if(method==='DELETE'){store.delete(name);return Response.json({ok:true});}
    }
    if(path==='/state'){
      if(method==='GET'){
        if(!store.has(name))return Response.json({error:'missing'},{status:404});
        return Response.json(store.get(name));
      }
      if(method==='PUT'){
        const body=JSON.parse(String(init.body||'{}'));const current=store.get(name);const version=Number(current?.version||0)+1;const memory={...(body.memory||{}),version};store.set(name,memory);return Response.json({ok:true,version,memory});
      }
    }
    if(path==='/infra/timeline'){if(method==='POST')return Response.json({ok:true});return Response.json({entry:null},{status:404});}
    if(path==='/infra/learning'&&method==='GET')return Response.json({registry:null});
    if(path==='/infra/learning'&&method==='POST')return Response.json({ok:true,entry:{id:'x'}});
    return Response.json({error:'unsupported',path,method},{status:404});
  }}}};
  return {SLACK_BOT_TOKEN:'xoxb-test',CONVERSATION_STATE:namespace,__store:store,__writes:writes};
}

await test('Jarvis marks queued business work as intentionally deferred',async()=>{
  const jarvis=(await import('../src/features/jarvis.js')).default;
  const sent=[];
  const env=runtimeEnv();
  env.CHUCK_REQUEST_PIPELINE={async send(body){sent.push(body);}};
  const context={
    text:'How many QBOs were achieved in August 2026?',rawText:'How many QBOs were achieved in August 2026?',
    requestId:'REQ-P041-JARVIS',eventId:'EV-P041-JARVIS',messageTs:'901.1',channelId:'D1',channelType:'im',userId:'U1',actorId:'U1',teamId:'T1',env
  };
  const out=await jarvis.run(context);
  assert.equal(out?.deferred,true);
  assert.equal(context.__responseDeferred,true,'queued feature must tell Slack router that reply ownership moved to pipeline');
  assert.equal(sent.length,1);
  assert.equal(sent[0].type,'BUSINESS_PLAN');
});

await test('Slack router does not emit route-no-reply failure for an intentionally deferred route',async()=>{
  const {handleSlackEvent}=await import('../src/integrations/slack/router.js');
  const env=runtimeEnv();
  const posts=[];
  let captured=null;
  const payload={team_id:'T1',event_id:'EV-P041-ROUTER',event:{type:'message',channel:'D-P041',channel_type:'im',user:'U1',ts:'902.1',client_msg_id:'p041-router',text:'How many QBOs were achieved in August 2026?'}};
  await handleSlackEvent(payload,env,{
    enforceCompletion:true,
    routeIntent:async context=>{captured=context;context.selectedRoute='jarvis-business-analyst';context.__responseDeferred=true;return true;},
    postSlackMessage:async(_token,_channel,text)=>{posts.push(String(text));return{ok:true,ts:'902.2'};}
  });
  assert.equal(posts.length,0,'deferred route must not consume the final Slack reply slot with a fallback');
  assert.equal(captured?.__responseDeferred,true);
  const lifecycleWrites=env.__writes.map(x=>x.value).filter(x=>x&&typeof x==='object'&&x.request_id==='slack-event:EV-P041-ROUTER');
  assert.ok(lifecycleWrites.some(x=>x.delivery_state==='DEFERRED_TO_REQUEST_PIPELINE'),'lifecycle must record queue handoff');
  assert.ok(!lifecycleWrites.some(x=>x.terminal_state==='IGNORED_BY_POLICY'||x.delivery_state==='ROUTE_COMPLETED_WITHOUT_REPLY'),'deferred work must not be terminalized as ignored/no-reply');
});

await test('ordinary matched non-deferred route with no reply still fails visibly',async()=>{
  const {handleSlackEvent}=await import('../src/integrations/slack/router.js');
  const env=runtimeEnv();
  const posts=[];
  const payload={team_id:'T1',event_id:'EV-P041-CONTROL',event:{type:'message',channel:'D-P041-C',channel_type:'im',user:'U1',ts:'903.1',client_msg_id:'p041-control',text:'some matched command'}};
  await handleSlackEvent(payload,env,{
    enforceCompletion:true,
    routeIntent:async context=>{context.selectedRoute='test-route';return true;},
    postSlackMessage:async(_token,_channel,text)=>{posts.push(String(text));return{ok:true,ts:'903.2'};}
  });
  assert.equal(posts.length,1);
  assert.match(posts[0],/selected Chuck route finished without a response/i);
});

await test('full queued Slack business turn defers ingress and later posts exactly one real QBO answer',async()=>{
  const {handleSlackEvent}=await import('../src/integrations/slack/router.js');
  const {handleRequestPipelineMessage}=await import('../src/infrastructure/requestPipeline.js');
  const env=runtimeEnv();
  const queued=[];
  env.CHUCK_REQUEST_PIPELINE={async send(body){queued.push(structuredClone(body));}};
  const records=[{
    id:'1',responseId:'1',qboEligible:true,qboType:'Meeting',kind:'Meeting',approved:'Yes',
    qboAchievementDate:'2026-08-05',qboExecutionDate:'2026-08-06',bookedDate:'2026-08-05',actualDate:'2026-08-06',
    account:'Equimin',sdrName:'Sunil Gupta',company:'Company 1',verdict:'Show',
    ownership:{coe:{owner:'Abhishek Shah'},apm:{owner:'Steve'},sdr:{name:'Sunil Gupta'}}
  }];
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={
    version:'test',truthVersion:7,cacheSchema:'test',loadedAt:Date.now(),checkedAt:Date.now(),eTag:'test',
    accounts:['Equimin'],accountAliases:{equimin:'Equimin'},people:[{sdrName:'Sunil Gupta'}],personAliases:{sunil:'Sunil Gupta'},
    qbos:records,meetings:records,nonMeetingQbos:[],allRecords:records,
    organization:{actors:[],byMemberId:{},accountOwnership:{equimin:{coe:{owner:'Abhishek Shah'},apm:{owner:'Steve'}}}},
    counts:{meetingRows:1,approvedMeetingQbos:1,ndaQbos:0,rfqQbos:0,totalEligibleQbos:1,callSummaries:0}
  };
  const ingressPosts=[];
  const payload={team_id:'T1',event_id:'EV-P041-E2E',event:{type:'message',channel:'D-P041-E2E',channel_type:'im',user:'U1',ts:'904.1',client_msg_id:'p041-e2e',text:'How many QBOs did Equimin achieve in August 2026?'}};
  await handleSlackEvent(payload,env,{postSlackMessage:async(_token,_channel,text)=>{ingressPosts.push(String(text));return{ok:true,ts:'904.2'};}});
  assert.equal(ingressPosts.length,0,'Slack ingress must not emit a fallback while queued work owns the answer');
  assert.equal(queued.length,1);
  assert.equal(queued[0].type,'BUSINESS_PLAN');

  const slackPosts=[];
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async(url,init={})=>{
    if(String(url).includes('slack.com/api/chat.postMessage')){
      const body=JSON.parse(String(init.body||'{}'));
      slackPosts.push(body);
      return Response.json({ok:true,ts:`904.${10+slackPosts.length}`});
    }
    return originalFetch(url,init);
  };
  try{
    let index=0;
    while(index<queued.length){
      const body=queued[index++];
      await handleRequestPipelineMessage(body,env,{});
      assert.ok(index<10,'pipeline unexpectedly looped');
    }
  }finally{
    globalThis.fetch=originalFetch;
  }
  assert.equal(slackPosts.length,1,'queued business pipeline should post exactly one final Slack answer');
  assert.match(String(slackPosts[0].text||''),/1 QBO/i);
  assert.match(String(slackPosts[0].text||''),/August 2026/i);
  assert.doesNotMatch(String(slackPosts[0].text||''),/selected Chuck route finished without a response/i);
});

await test('all exact p0.4 live-failure business phrases defer to queue without false no-reply fallback',async()=>{
  const {handleSlackEvent}=await import('../src/integrations/slack/router.js');
  const cases=[
    'show rate by slot August 2026',
    'show rate by slot in August 2026',
    'How many QBOs were achieved in August 2026?',
    "How were Sunil Gupta's call ratings in August 2026?",
    'Show No Show meetings this week',
    'Ojas buying signals this month',
    'Give me available slots for Orion and EnerG Linkage on Sep 18 2026 CT'
  ];
  for(let i=0;i<cases.length;i+=1){
    const env=runtimeEnv();
    const queued=[]; const posts=[];
    env.CHUCK_REQUEST_PIPELINE={async send(body){queued.push(structuredClone(body));}};
    const text=cases[i];
    const payload={team_id:'T1',event_id:`EV-P041-LIVE-${i}`,event:{type:'message',channel:`D-P041-LIVE-${i}`,channel_type:'im',user:'U1',ts:`905.${i+1}`,client_msg_id:`p041-live-${i}`,text}};
    await handleSlackEvent(payload,env,{postSlackMessage:async(_token,_channel,message)=>{posts.push(String(message));return{ok:true,ts:`905.${20+i}`};}});
    assert.equal(posts.length,0,`${text} must not emit route-no-reply fallback while deferred`);
    assert.equal(queued.length,1,`${text} should enqueue exactly one BUSINESS_PLAN`);
    assert.equal(queued[0].type,'BUSINESS_PLAN');
  }
});

await test('3.9.97-ph1p0.4.1 behavior and queue config remain valid in approved p0.4.2 successor',async()=>{
  const {CHUCK_VERSION}=await import('../src/config.js');
  const fs=await import('node:fs');
  const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  const lock=JSON.parse(fs.readFileSync(new URL('../package-lock.json',import.meta.url),'utf8'));
  const wrangler=fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  assert.ok(['3.9.97-ph1p0.4.1','3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0.4.1','3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
  assert.ok(['3.9.97-ph1p0.4.1','3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.version));
  assert.equal(pkg.scripts.test,`npm run test:${pkg.version}`);
  assert.equal(pkg.scripts.check,`npm run check:${pkg.version}`);
  assert.match(wrangler,/"binding"\s*:\s*"CHUCK_REQUEST_PIPELINE"/);
  assert.match(wrangler,/"queue"\s*:\s*"chuck-request-pipeline"/);
  assert.doesNotMatch(wrangler,/"cpu_ms"\s*:/);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0.4.1 focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length)process.exitCode=1;
