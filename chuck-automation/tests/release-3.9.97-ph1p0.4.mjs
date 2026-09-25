import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{ await fn(); results.push({name,ok:true}); console.log(`PASS ${name}`); }
  catch(error){ results.push({name,ok:false,error}); console.error(`FAIL ${name}: ${error?.message||error}`); }
}

function createRuntimeEnv(){
  const store=new Map();
  const writes=[];
  const namespace={
    getByName(name){
      return {async fetch(url,init={}){
        const method=String(init.method||'GET').toUpperCase();
        const pathname=new URL(url).pathname;
        if(pathname==='/infra/value'){
          if(method==='GET'){
            if(!store.has(name)) return Response.json({error:'missing'},{status:404});
            return Response.json({value:store.get(name)});
          }
          if(method==='PUT'){
            const body=JSON.parse(String(init.body||'{}'));
            store.set(name,body.value); writes.push({name,value:body.value});
            return Response.json({ok:true});
          }
          if(method==='DELETE'){ store.delete(name); return Response.json({ok:true}); }
        }
        if(pathname==='/state'){
          if(method==='GET'){
            if(!store.has(name)) return Response.json({error:'missing'},{status:404});
            return Response.json(store.get(name));
          }
          if(method==='PUT'){
            const body=JSON.parse(String(init.body||'{}'));
            const current=store.get(name);
            const version=Number(current?.version||0)+1;
            const memory={...(body.memory||{}),version};
            store.set(name,memory); writes.push({name,value:memory});
            return Response.json({ok:true,version,memory});
          }
        }
        if(pathname==='/infra/claim' && method==='POST') return Response.json({duplicate:false,claimedAt:Date.now()});
        if(pathname==='/infra/timeline') return method==='POST' ? Response.json({ok:true}) : Response.json({error:'missing'},{status:404});
        if(pathname==='/infra/learning') return method==='GET' ? Response.json({registry:null}) : Response.json({ok:true});
        return Response.json({error:'unsupported',pathname,method},{status:405});
      }};
    }
  };
  const kvStore=new Map();
  const kv={
    async put(key,value,options){ kvStore.set(key,{value:String(value),options}); },
    async get(key,options){
      const item=kvStore.get(key); if(!item) return null;
      if(options?.type==='json') return JSON.parse(item.value);
      return item.value;
    },
    async delete(key){ kvStore.delete(key); }
  };
  return {CONVERSATION_STATE:namespace,CHUCK_CACHE:kv,SLACK_BOT_TOKEN:'xoxb-test',__store:store,__writes:writes,__kvStore:kvStore};
}

function queueMock(){
  const sent=[];
  return {sent,async send(body){sent.push(structuredClone(body));}};
}

async function signedSlackRequest(path,body,secret='secret'){
  const ts=String(Math.floor(Date.now()/1000));
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=await crypto.subtle.sign('HMAC',key,enc.encode(`v0:${ts}:${body}`));
  const hex=Array.from(new Uint8Array(sig)).map(x=>x.toString(16).padStart(2,'0')).join('');
  return new Request(`https://chuck.test${path}`,{method:'POST',headers:{'content-type':'application/json','x-slack-request-timestamp':ts,'x-slack-signature':`v0=${hex}`},body});
}

await test('Slack event enqueue creates a compact request-pipeline envelope', async()=>{
  const {enqueueSlackEvent}=await import('../src/infrastructure/requestPipeline.js');
  const q=queueMock();
  const env={CHUCK_REQUEST_PIPELINE:q};
  const payload={team_id:'T1',event_id:'E1',event:{type:'message',channel:'D1',channel_type:'im',user:'U1',ts:'1.1',text:'show rate by slot August 2026'}};
  const out=await enqueueSlackEvent(payload,env);
  assert.equal(out.queued,true);
  assert.equal(q.sent.length,1);
  assert.equal(q.sent[0].type,'SLACK_EVENT_ROUTE');
  assert.equal(q.sent[0].requestId,'E1');
  assert.deepEqual(q.sent[0].payload,payload);
});

await test('Slack HTTP event path acknowledges after enqueue instead of running business work inline', async()=>{
  const {handleRequest}=await import('../src/app.js');
  const q=queueMock();
  const env={SLACK_SIGNING_SECRET:'secret',CHUCK_REQUEST_PIPELINE:q};
  const payload={type:'event_callback',team_id:'T1',event_id:'EHTTP',event:{type:'message',channel:'D1',channel_type:'im',user:'U1',ts:'2.1',text:'show rate by slot August 2026'}};
  const body=JSON.stringify(payload);
  const req=await signedSlackRequest('/slack/events',body);
  const ctx={waitUntil(){throw new Error('queue path must not use waitUntil business execution');}};
  const response=await handleRequest(req,env,ctx);
  assert.equal(response.status,200);
  assert.equal(q.sent.length,1);
  assert.equal(q.sent[0].type,'SLACK_EVENT_ROUTE');
});

await test('Slack interaction path is also queue-first', async()=>{
  const {handleRequest}=await import('../src/app.js');
  const q=queueMock();
  const env={SLACK_SIGNING_SECRET:'secret',CHUCK_REQUEST_PIPELINE:q};
  const payload={type:'block_actions',team:{id:'T1'},user:{id:'U1'},channel:{id:'D1'},actions:[{action_id:'chuck_response_action_explain_1',value:'abc'}]};
  const form=new URLSearchParams({payload:JSON.stringify(payload)}).toString();
  const ts=String(Math.floor(Date.now()/1000));
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode('secret'),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=await crypto.subtle.sign('HMAC',key,enc.encode(`v0:${ts}:${form}`));
  const hex=Array.from(new Uint8Array(sig)).map(x=>x.toString(16).padStart(2,'0')).join('');
  const req=new Request('https://chuck.test/slack/interactions',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded','x-slack-request-timestamp':ts,'x-slack-signature':`v0=${hex}`},body:form});
  const ctx={waitUntil(){throw new Error('interaction queue path must not execute inline');}};
  const response=await handleRequest(req,env,ctx);
  assert.equal(response.status,200);
  assert.equal(q.sent.length,1);
  assert.equal(q.sent[0].type,'SLACK_INTERACTION_ROUTE');
});

await test('Jarvis defers heavy business work to BUSINESS_PLAN when request pipeline is configured', async()=>{
  const {default:jarvis}=await import('../src/features/jarvis.js');
  const q=queueMock();
  const env=createRuntimeEnv(); env.CHUCK_REQUEST_PIPELINE=q;
  const posts=[];
  const context={text:'show rate by slot August 2026',rawText:'show rate by slot August 2026',canonicalHumanText:'show rate by slot August 2026',activeInstruction:'show rate by slot August 2026',requestId:'REQ-J',eventId:'EV-J',messageTs:'3.1',channelId:'D1',channelType:'im',userId:'U1',actorId:'U1',teamId:'T1',env,__testPostSlackMessage:async(...args)=>{posts.push(args);return {ok:true,ts:'x'};}};
  const out=await jarvis.run(context);
  assert.equal(q.sent.length,1);
  assert.equal(q.sent[0].type,'BUSINESS_PLAN');
  assert.equal(q.sent[0].requestId,'REQ-J');
  assert.equal(posts.length,0);
  assert.equal(out?.deferred,true);
});

await test('request pipeline advances PLAN -> ANALYZE -> PRESENT with one request id', async()=>{
  const {handleRequestPipelineMessage}=await import('../src/infrastructure/requestPipeline.js');
  const q=queueMock();
  const env=createRuntimeEnv(); env.CHUCK_REQUEST_PIPELINE=q;
  const meta={requestId:'REQ-STAGES',eventId:'EV-STAGES',teamId:'T1',channelId:'D1',channelType:'im',userId:'U1',actorId:'U1',messageTs:'4.1',text:'show rate by slot August 2026'};
  const calls=[];
  const hooks={
    async runJarvisPipelineStage(stage,context,payload){
      calls.push({stage,requestId:context.requestId,payload});
      if(stage==='PLAN') return {status:'planned',plan:{intent:'universal_analysis',analysis:{metrics:['show_rate'],groupBy:'slot'}}};
      if(stage==='ANALYZE') return {status:'analyzed',plan:payload.plan,result:{kind:'universal-analysis',recordIds:['1'],rows:[{group:'9:00 AM CT',metrics:{show_rate:{value:1,sample:1,eligiblePopulation:1}}}],metadata:{groupBy:'slot',metrics:['show_rate']}}};
      if(stage==='PRESENT') return {status:'completed'};
      throw new Error(`unexpected ${stage}`);
    }
  };
  await handleRequestPipelineMessage({type:'BUSINESS_PLAN',requestId:'REQ-STAGES',meta},env,{},hooks);
  assert.equal(q.sent.at(-1).type,'BUSINESS_ANALYZE');
  await handleRequestPipelineMessage(q.sent.at(-1),env,{},hooks);
  assert.equal(q.sent.at(-1).type,'BUSINESS_PRESENT');
  await handleRequestPipelineMessage(q.sent.at(-1),env,{},hooks);
  assert.deepEqual(calls.map(x=>x.stage),['PLAN','ANALYZE','PRESENT']);
  assert.ok(calls.every(x=>x.requestId==='REQ-STAGES'));
});

await test('oversized Truth snapshot skips Durable Object value write and persists to KV', async()=>{
  const {writeTruthToDurableCache}=await import('../src/brains/truth/cache.js');
  const env=createRuntimeEnv();
  const huge='x'.repeat(900_000);
  const snapshot={cacheSchema:'phase1-truth-v8-workbook-native',meetings:[{id:'1',responseId:'1',huge}],qbos:[],nonMeetingQbos:[],allRecords:[{id:'1',responseId:'1',huge}],people:[],organization:{actors:[],byMemberId:{},accountOwnership:{}},mappings:{},counts:{approvedMeetingQbos:0,ndaQbos:0,rfqQbos:0,totalEligibleQbos:0}};
  const ok=await writeTruthToDurableCache(env,snapshot,3600);
  assert.equal(ok,true);
  assert.ok(env.__kvStore.size>=1,'KV should receive oversized truth');
  const truthDoWrites=env.__writes.filter(x=>String(x.name).includes('truth-snapshot'));
  assert.equal(truthDoWrites.length,0,'oversized truth must not hit DO SQLite');
});

await test('evidence-style button uses AnswerEnvelope directly without routeIntent/planner rerun', async()=>{
  const {prepareAnswerEnvelope,storeAnswerEnvelope}=await import('../src/memory/answerEnvelope.js');
  const {createResponseActionToken,handleResponseActionInteraction}=await import('../src/integrations/slack/responseActions.js');
  const env=createRuntimeEnv();
  const records=Array.from({length:25},(_,i)=>({id:String(i+1),responseId:String(i+1),qboType:'Meeting',kind:'Meeting',account:`A${i+1}`,company:`Company ${i+1}`,sdrName:'Sunil Gupta',qboAchievementDate:'2026-08-01',actualDate:'2026-08-02'}));
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={allRecords:records,meetings:records,qbos:records,nonMeetingQbos:[],accounts:[],people:[],organization:{actors:[],byMemberId:{},accountOwnership:{}},counts:{approvedMeetingQbos:25,ndaQbos:0,rfqQbos:0,totalEligibleQbos:25}};
  const base={env,teamId:'T1',channelId:'D1',userId:'U1',actorId:'U1',requestId:'REQ-EV',messageTs:'5.1'};
  const envelope=prepareAnswerEnvelope(base,{plan:{intent:'qbo_summary',period:{label:'August 2026'}},result:{kind:'qbo-summary',title:'QBO summary',recordIds:records.map(r=>r.id),rows:[],metadata:{total:25,meeting:25,nda:0,rfq:0}},response:'25 QBOs',validation:{ok:true,status:'PASS'}});
  await storeAnswerEnvelope(base,envelope);
  const token=await createResponseActionToken(base,envelope,{kind:'exact_records',label:'Exact records',instruction:'which exact records?',readOnly:true});
  const posts=[];
  await handleResponseActionInteraction({team:{id:'T1'},user:{id:'U1'},channel:{id:'D1'},container:{channel_id:'D1',message_ts:'5.2'},action_ts:'5.3',actions:[{action_id:'chuck_response_action_exact_records_1',value:token.actionToken}]},env,{postSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:'5.4'};},postEphemeral:async()=>({ok:true}),runIntent:async()=>{throw new Error('planner rerun forbidden for bound evidence action');}});
  assert.equal(posts.length,1);
  assert.match(posts[0].text,/showing 1–20/i);
  assert.match(posts[0].text,/Response ID 1\b/);
});


await test('fresh persisted Truth is reused before SharePoint metadata work', async()=>{
  const {clearTruthMemoryForTests}=await import('../src/brains/truth/cache.js');
  const {getTruthSnapshot}=await import('../src/brains/truth/reader.js');
  clearTruthMemoryForTests();
  const env=createRuntimeEnv();
  const now=Date.now();
  const snapshot={
    version:'test',truthVersion:7,cacheSchema:'phase1-truth-v8-workbook-native',eTag:'etag-fast',checkedAt:now,loadedAt:now,
    meetings:[],qbos:[],nonMeetingQbos:[],allRecords:[],accounts:[],people:[],mappings:{},
    organization:{actors:[],byMemberId:{},accountOwnership:{}},
    counts:{meetingRows:0,approvedMeetingQbos:0,ndaQbos:0,rfqQbos:0,totalEligibleQbos:0,callSummaries:0}
  };
  await env.CHUCK_CACHE.put('chuck:v3.1:truth:snapshot:phase1-truth-v8-workbook-native',JSON.stringify(snapshot),{expirationTtl:3600});
  // No Microsoft credentials are provided. If the reader touches SharePoint metadata,
  // this test fails instead of returning the fresh persisted Truth.
  const restored=await getTruthSnapshot(env);
  assert.equal(restored.cacheSource,'kv-fast');
  assert.equal(restored.eTag,'etag-fast');
});

await test('real QBO turn survives PLAN ANALYZE compact PRESENT without recalculation', async()=>{
  const {runJarvisPipelineStage}=await import('../src/features/jarvis.js');
  const {compactPipelineResult}=await import('../src/infrastructure/requestPipeline.js');
  const env=createRuntimeEnv();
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
  const posts=[];
  const context={
    text:'How many QBOs did Equimin achieve in August 2026?',rawText:'How many QBOs did Equimin achieve in August 2026?',
    canonicalHumanText:'How many QBOs did Equimin achieve in August 2026?',activeInstruction:'How many QBOs did Equimin achieve in August 2026?',
    requestId:'REQ-P04-REAL',eventId:'EV-P04-REAL',messageTs:'9.1',channelId:'D-P04',channelType:'im',userId:'U1',actorId:'U1',teamId:'T1',
    env,__requestPipelineExecution:true,logicalResponseId:'reply-p04-real',
    __testPostSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`p04.${posts.length}`};}
  };
  const planned=await runJarvisPipelineStage('PLAN',context,{});
  assert.equal(planned.status,'planned');
  const analyzed=await runJarvisPipelineStage('ANALYZE',context,{plan:planned.plan});
  assert.equal(analyzed.status,'analyzed');
  const compact=compactPipelineResult(analyzed.result);
  assert.equal(compact.metadata?.validation_status,'PASS');
  assert.ok(Array.isArray(compact.recordIds) && compact.recordIds.includes('1'));
  const presented=await runJarvisPipelineStage('PRESENT',context,{plan:planned.plan,result:compact});
  assert.equal(presented.status,'completed');
  assert.equal(posts.length,1);
  assert.match(posts[0].text,/1 QBO/i);
  assert.match(posts[0].text,/August 2026/i);
  assert.ok((posts[0].options?.blocks||[]).some(block=>block.type==='section'));
});

await test('3.9.97-ph1p0.4 behavior and queue config remain valid in approved p0.4.1 successor', async()=>{
  const {CHUCK_VERSION}=await import('../src/config.js');
  const fs=await import('node:fs');
  const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  const lock=JSON.parse(fs.readFileSync(new URL('../package-lock.json',import.meta.url),'utf8'));
  const wrangler=fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  assert.ok(['3.9.97-ph1p0.4','3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0.4','3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
  assert.ok(['3.9.97-ph1p0.4','3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.version));
  assert.equal(pkg.scripts.test,`npm run test:${pkg.version}`);
  assert.equal(pkg.scripts.check,`npm run check:${pkg.version}`);
  assert.match(wrangler,/"binding"\s*:\s*"CHUCK_REQUEST_PIPELINE"/);
  assert.match(wrangler,/"queue"\s*:\s*"chuck-request-pipeline"/);
  assert.doesNotMatch(wrangler,/"cpu_ms"\s*:/);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0.4 RED/GREEN focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
