import test from 'node:test';
import {createHmac} from 'node:crypto';
import {handleRequest} from '../src/app.js';
import assert from 'node:assert/strict';
import {captureJobFromSlack,enqueueCapture,fetchCompleteThread,processCapture,beginBackfill,processBackfillPage,checkCirclebackSlackAccess,checkCirclebackStorageBridge,acknowledgeCircleback,runSingleBremerPilot} from '../src/features/intelligence/circlebackCollector.js';
const channel='C0BMTE5G97D',sender='U0B4Q20EP71',root='1792077475.664159';
const config={CHUCK_INTEL_ENABLED:'true',CHUCK_INTEL_CHANNEL_ID:channel,CHUCK_INTEL_BOT_USER_ID:sender,CHUCK_INTEL_WORKSPACE_ID:'T1',CHUCK_INTEL_BRIDGE_TOKEN:'x'.repeat(40),CHUCK_INTEL_SLACK_READ_TOKEN:'test'};
const payload={event_id:'Ev1',team_id:'T1',event:{type:'message',channel,user:sender,ts:root,text:'SECRET <https://circleback.ai/meetings/aBc|*Bremer <> Fives - Introduction*>'}};
function queueEnvironment() {
  const queued=[];
  return {queued,env:{...config,CHUCK_REQUEST_PIPELINE:{send:async(body,options)=>queued.push({body,options})}}};
}
function fakeEngine(env,records=[]) {
  return {...env,DATA_ENGINE:{fetch:async request=>{
    const body=await request.json();
    records.push({path:new URL(request.url).pathname,body});
    const result=new URL(request.url).pathname.endsWith('backfill-state')?{ok:true,oldest:'',cursor:'',done:false}:{ok:true,status:'created'};
    return Response.json(result);
  }}};
}
test('feature flag and narrow event identity checks',()=>{
  assert.equal(captureJobFromSlack(payload,{...config,CHUCK_INTEL_ENABLED:'false'}),null);
  assert.equal(captureJobFromSlack({...payload,event:{...payload.event,channel:'Cbad'}},config),null);
  assert.equal(captureJobFromSlack({...payload,event:{...payload.event,user:'Uother'}},config),null);
  const job=captureJobFromSlack(payload,config);
  assert.equal(job.type,'CIRCLEBACK_CAPTURE');
  assert.equal(job.job.rootTs,root);
  assert(!JSON.stringify(job).includes('SECRET'));
});
test('deletes and edits identify the correct root thread',()=>{
  const edit=captureJobFromSlack({event_id:'e2',team_id:'T1',event:{type:'message',subtype:'message_changed',channel,
    message:{user:sender,ts:'1792077475.790929',thread_ts:root,text:'update'}}},config);
  assert.equal(edit.job.rootTs,root);
  const del=captureJobFromSlack({event_id:'e3',team_id:'T1',event:{type:'message',subtype:'message_deleted',channel,deleted_ts:root,previous_message:{user:sender,ts:root}}},config);
  assert.equal(del.job.deletedRoot,true);
});
test('queue persists only safe identifiers and scheduled delay',async()=>{
  const {queued,env}=queueEnvironment();
  assert.equal(await enqueueCapture(payload,env),true);
  assert.equal(queued[0].options.delaySeconds,90);
  assert(!JSON.stringify(queued[0].body).includes('SECRET'));
});
test('paginates complete replies without silently dropping messages',async()=>{
  const seen=[];
  const fetchImpl=async url=>{
    const cursor=new URL(url).searchParams.get('cursor');
    seen.push(cursor);
    return Response.json(cursor?{ok:true,messages:[{user:sender,ts:'1792077475.820000',text:'second reply'}],has_more:false,response_metadata:{next_cursor:''}}
      :{ok:true,messages:[{user:sender,ts:root,text:'parent'},{user:sender,ts:'1792077475.790929',text:'first reply'}],has_more:true,response_metadata:{next_cursor:'next'}});
  };
  const msgs=await fetchCompleteThread(config,channel,root,{fetchImpl});
  assert.equal(msgs.length,3);
  assert.deepEqual(seen,[null,'next']);
});
test('Slack 429 requests use Retry-After',async()=>{
  const fetchImpl=async()=>new Response('',{status:429,headers:{'retry-after':'120'}});
  await assert.rejects(()=>fetchCompleteThread(config,channel,root,{fetchImpl}),err=>err.retryAfterSeconds===120);
});
test('processCapture forwards complete reply data over private binding',async()=>{
  const calls=[],env=fakeEngine(config,calls);
  const fetchImpl=async()=>Response.json({ok:true,messages:[
    {user:sender,ts:root,text:'<https://circleback.ai/meetings/abcd|*Bremer <> Fives Group - Introduction*>'},
    {user:sender,ts:'1792077475.790929',text:'*Overview*\n• Fives needs cylindrical grinding'}],
    has_more:false,response_metadata:{next_cursor:''}});
  const result=await processCapture({workspaceId:'T1',channelId:channel,rootTs:root},env,{fetchImpl});
  assert.equal(result.status,'created');
  assert.equal(calls[0].body.messages.length,2);
  assert.equal(calls[0].path,'/v1/intelligence/circleback/ingest');
});
test('backfill starts at rolling 30-day boundary and can be resumed',async()=>{
  const {queued,env}=queueEnvironment();
  const withEngine=fakeEngine(env,[]);
  const r=await beginBackfill(withEngine);
  assert.equal(r.status,'queued');
  assert.equal(queued[0].body.type,'CIRCLEBACK_BACKFILL_PAGE');
  assert.equal(queued[0].body.job.workspaceId,'T1');
  assert(Number(queued[0].body.job.oldest)>0);
});
test('historical page schedules Bremer only, checkpointing cursor',async()=>{
  const {queued,env}=queueEnvironment(),sent=[];
  const withEngine=fakeEngine(env,sent);
  const fetchImpl=async()=>Response.json({ok:true,messages:[
    {user:sender,ts:root,text:'<https://circleback.ai/meetings/ab|*Bremer <> Fives*>'},
    {user:sender,ts:'1792077475.100000',text:'<https://circleback.ai/meetings/cd|*Corey - Review*>'}
  ],has_more:false,response_metadata:{next_cursor:''}});
  const result=await processBackfillPage({runId:'circleback-bremer-2026-10-20',workspaceId:'T1',oldest:'1790000000',latest:'1792500000',cursor:''},withEngine,{fetchImpl});
  assert.equal(result.queuedMeetings,1);
  assert.equal(queued.length,1);
  assert.equal(queued[0].body.job.rootTs,root);
  assert.equal(sent[0].path,'/v1/intelligence/circleback/checkpoint');
  assert.equal(sent[0].body.done,true);
});

test('signed Slack webhook enters passive queue without legacy conversation routing',async()=>{
  const {env,queued}=queueEnvironment();
  env.SLACK_SIGNING_SECRET='test-slack-signing-secret';
  const body=JSON.stringify(payload),ts=String(Math.floor(Date.now()/1000));
  const signature='v0='+createHmac('sha256',env.SLACK_SIGNING_SECRET).update('v0:'+ts+':'+body).digest('hex');
  const request=new Request('https://chuck.example/slack/events',{method:'POST',
    headers:{'content-type':'application/json','x-slack-request-timestamp':ts,'x-slack-signature':signature},body});
  const result=await handleRequest(request,env,{waitUntil(){}});
  assert.equal(result.status,200);
  assert.equal(queued.length,1);
  assert.equal(queued[0].body.type,'CIRCLEBACK_CAPTURE');
  assert(!JSON.stringify(queued[0].body).includes('SECRET'));
});
test('unsigned Slack event is refused before collector',async()=>{
  const {env,queued}=queueEnvironment();
  env.SLACK_SIGNING_SECRET='test-slack-signing-secret';
  const response=await handleRequest(new Request('https://chuck.example/slack/events',{method:'POST',body:JSON.stringify(payload)}),env,{waitUntil(){}});
  assert.equal(response.status,401);
  assert.equal(queued.length,0);
});
test('backfill operator endpoint is inaccessible without the admin secret',async()=>{
  const {env}=queueEnvironment();
  const response=await handleRequest(new Request('https://chuck.example/internal/intelligence/backfill',{method:'POST'}),env,{waitUntil(){}});
  assert.equal(response.status,403);
});

test('diagnostic proves existing bot token can read Circleback history and thread',async()=>{
  const requested=[];
  const env={...config,CHUCK_INTEL_ENABLED:'false',CHUCK_INTEL_SLACK_READ_TOKEN:undefined,SLACK_BOT_TOKEN:'xoxb-fake-for-test'};
  const fetchImpl=async (url,options)=>{
    const path=new URL(url).pathname;
    requested.push({path,auth:options.headers.Authorization});
    if(path.endsWith('auth.test'))return Response.json({ok:true,team_id:'T1',user_id:'U0BQ8FXEX0E'});
    if(path.endsWith('conversations.history'))return Response.json({ok:true,messages:[
      {user:sender,ts:root,text:'<https://circleback.ai/meetings/aBc|*Bremer <> Fives - Introduction*>'}
    ]});
    if(path.endsWith('conversations.replies'))return Response.json({ok:true,messages:[{ts:root}]});
    throw new Error('unexpected Slack API URL');
  };
  const result=await checkCirclebackSlackAccess(env,{fetchImpl});
  assert.equal(result.ok,true);
  assert.equal(result.tokenSource,'existing_bot_token');
  assert.equal(result.identity.workspaceId,'T1');
  assert.deepEqual(requested.map(r=>r.path),['/api/auth.test','/api/conversations.history','/api/conversations.replies']);
  assert(requested.every(r=>r.auth==='Bearer xoxb-fake-for-test'));
  assert(!JSON.stringify(result).includes('xoxb-fake-for-test'));
});
test('diagnostic reports missing thread permission without leaking body',async()=>{
  const env={...config,CHUCK_INTEL_SLACK_READ_TOKEN:undefined,SLACK_BOT_TOKEN:'xoxb-test'};
  const fetchImpl=async url=>{
    const path=new URL(url).pathname;
    if(path.endsWith('auth.test'))return Response.json({ok:true,team_id:'T1',user_id:'U0BQ8FXEX0E'});
    if(path.endsWith('conversations.history'))return Response.json({ok:true,messages:[{user:sender,ts:root,text:'<https://circleback.ai/meetings/aBc|*Bremer <> Fives - Introduction*>'}]});
    return Response.json({ok:false,error:'missing_scope'});
  };
  const result=await checkCirclebackSlackAccess(env,{fetchImpl});
  assert.equal(result.ok,false);
  assert.equal(result.history.ok,true);
  assert.equal(result.replies.ok,false);
  assert.equal(result.replies.error,'CIRCLEBACK_SLACK_missing_scope');
});
test('diagnostic endpoint refuses calls without separate admin secret',async()=>{
  const env={...config,CHUCK_INTEL_ADMIN_TOKEN:'z'.repeat(40)};
  const response=await handleRequest(new Request('https://chuck.example/internal/intelligence/check-slack',{method:'POST'}),env,{waitUntil(){}});
  assert.equal(response.status,403);
  const data=await response.json();
  assert.equal(data.error,'Unauthorized.');
});


test('check-storage is operator-protected and checks the disabled Data Engine safely',async()=>{
  const secret='b'.repeat(48),admin='a'.repeat(48);
  let invocations=0;
  const env={...config,CHUCK_INTEL_ENABLED:'false',CHUCK_INTEL_ADMIN_TOKEN:admin,
    CHUCK_INTEL_BRIDGE_TOKEN:secret,DATA_ENGINE:{
      fetch:async request=>{
        invocations++;
        assert.equal(new URL(request.url).pathname,'/v1/intelligence/circleback/check-storage');
        assert.equal(request.headers.get('x-chuck-intel-secret'),secret);
        return Response.json({ok:true,databaseBound:true,schemaReady:true,retentionConfigured:true,
          missingTables:[],ingestionEnabled:false});
      }
    }};
  const url='https://chuck.example/internal/intelligence/check-storage';
  assert.equal((await handleRequest(new Request(url,{method:'POST'}),env,{waitUntil(){}})).status,403);
  assert.equal(invocations,0);
  const result=await handleRequest(new Request(url,{method:'POST',headers:{
    authorization:'Bearer '+admin
  }}),env,{waitUntil(){}});
  assert.equal(result.status,200);
  const body=await result.json();
  assert.equal(body.ok,true);
  assert.equal(body.ingestionEnabled,false);
  assert.equal(body.schemaReady,true);
  assert.equal(invocations,1);
  assert(!JSON.stringify(body).includes(secret));
  assert(!JSON.stringify(body).includes(admin));
});
test('check-storage reports mismatched bridge secrets without enabling ingestion',async()=>{
  const env={...config,CHUCK_INTEL_ENABLED:'false',CHUCK_INTEL_BRIDGE_TOKEN:'c'.repeat(48),
    DATA_ENGINE:{fetch:async()=>new Response('Forbidden',{status:403})}};
  const result=await checkCirclebackStorageBridge(env);
  assert.equal(result.ok,false);
  assert.equal(result.error,'BRIDGE_SECRET_REJECTED');
  assert.equal(result.bridgeConfigured,true);
});

test('accepts verified Circleback bot-id-only events, rejects other app bots',()=>{
  const botOnly={...payload,event:{...payload.event,user:undefined,bot_id:'B0B5ZPWUCBS',subtype:'bot_message'}};
  const accepted=captureJobFromSlack(botOnly,config);
  assert.equal(accepted.job.rootTs,root);
  assert.equal(captureJobFromSlack({...botOnly,event:{...botOnly.event,bot_id:'Bother'}},config),null);
});
test('full thread normalizes bot-id-only Circleback replies for downstream classification',async()=>{
  const fetchImpl=async()=>Response.json({ok:true,messages:[
    {ts:root,bot_id:'B0B5ZPWUCBS',text:'<https://circleback.ai/meetings/a|*Bremer <> Fives - Introduction*>'},
    {ts:'1792077475.790929',bot_id:'B0B5ZPWUCBS',text:'*Overview*\n• Fives needs cylindrical grinding'}
  ],has_more:false,response_metadata:{next_cursor:''}});
  const result=await fetchCompleteThread(config,channel,root,{fetchImpl});
  assert.deepEqual(result.map(r=>r.user),[sender,sender]);
});
test('historical Bremer page accepts verified bot-id-only parents but excludes other apps',async()=>{
  const {queued,env}=queueEnvironment();
  const withEngine=fakeEngine(env);
  const fetchImpl=async()=>Response.json({ok:true,messages:[
    {bot_id:'B0B5ZPWUCBS',ts:root,text:'<https://circleback.ai/meetings/a|*Bremer <> Fives - Introduction*>'},
    {bot_id:'BOTHER',ts:'1792077475.664160',text:'<https://circleback.ai/meetings/b|*Bremer <> Fake - Introduction*>'}
  ],has_more:false,response_metadata:{next_cursor:''}});
  const output=await processBackfillPage({runId:'circleback-bremer-2026-10-20',workspaceId:'T1',oldest:'1790000000',latest:'1792500000',cursor:''},withEngine,{fetchImpl});
  assert.equal(output.queuedMeetings,1);
  assert.equal(queued.length,1);
});

test('historical backfill discovers workspace ID from existing Slack credentials',async()=>{
  const {queued,env}=queueEnvironment();
  const withEngine=fakeEngine({...env,CHUCK_INTEL_WORKSPACE_ID:undefined});
  const fetchImpl=async url=>{
    assert.equal(new URL(url).pathname,'/api/auth.test');
    return Response.json({ok:true,team_id:'T0AGTJJ2562'});
  };
  const result=await beginBackfill(withEngine,{fetchImpl});
  assert.equal(result.status,'queued');
  assert.equal(queued[0].body.job.workspaceId,'T0AGTJJ2562');
});

test('unrelated Circleback parent does not trigger backfill or live queue work',()=>{
  const unrelated={...payload,event:{...payload.event,text:'<https://circleback.ai/meetings/nope|*Corey - Account review*>'}};
  assert.equal(captureJobFromSlack(unrelated,config),null);
  const ordinary={...payload,event:{...payload.event,text:'Unrelated bot announcement'}};
  assert.equal(captureJobFromSlack(ordinary,config),null);
});
test('reclassified parent edit still enqueues revocation of old Bremer intelligence',()=>{
  const changed={event_id:'Ev-edit',team_id:'T1',event:{
    type:'message',subtype:'message_changed',channel,
    message:{user:sender,ts:root,text:'<https://circleback.ai/meetings/aBc|*Corey - Account review*>'},
    previous_message:{user:sender,ts:root,text:'<https://circleback.ai/meetings/aBc|*Bremer - Account review*>'}
  }};
  const result=captureJobFromSlack(changed,config);
  assert.equal(result.type,'CIRCLEBACK_CAPTURE');
  assert.equal(result.job.rootTs,root);
});
test('Circleback replies remain eligible without parent title while other bots do not',()=>{
  const reply={event_id:'Ev-reply',team_id:'T1',event:{
    type:'message',channel,ts:'1792077475.790929',thread_ts:root,user:sender,text:'• Buyer needs precision machining'
  }};
  assert.equal(captureJobFromSlack(reply,config).job.rootTs,root);
  assert.equal(captureJobFromSlack({...reply,event:{...reply.event,user:'Uother'}},config),null);
});

test('confirmed intelligence posts once and edits existing confirmation',async()=>{
  const calls=[],posted=[];
  let confirmation='';
  const env={...config,CHUCK_SLACK_BOT_USER_ID:'U0BQ8FXEX0E',SLACK_BOT_TOKEN:'test-bot',DATA_ENGINE:{fetch:async request=>{
    const path=new URL(request.url).pathname;
    calls.push(path);
    if(path.endsWith('/confirmation-state'))return Response.json({ok:true,messageTs:confirmation});
    if(path.endsWith('/confirmation-record')){confirmation=(await request.json()).messageTs;return Response.json({ok:true,messageTs:confirmation});}
    throw Error('Unexpected route');
  }}};
  const job={rootTs:root,channelId:channel},result={meetingId:'cb_'+'a'.repeat(40),clientId:'bremer',sourceMessages:3,status:'created'};
  const post=async (token,ch,text,options)=>{posted.push({token,ch,text,options});return {ok:true,ts:'1792077475.999999'};};
  const update=async(token,ch,ts,text)=>posted.push({updated:true,ts,text});
  const fetchImpl=async()=>Response.json({ok:true,messages:[],has_more:false,response_metadata:{next_cursor:''}});
  const first=await acknowledgeCircleback(env,job,result,{post,update,fetchImpl});
  assert.equal(first.status,'created');
  assert.equal(posted[0].options.threadTs,root);
  assert.equal(confirmation,'1792077475.999999');
  const same=await acknowledgeCircleback(env,job,{...result,status:'unchanged'},{post,update,fetchImpl});
  assert.equal(same.status,'unchanged');
  assert.equal(posted.length,1);
  const edited=await acknowledgeCircleback(env,job,{...result,status:'updated'},{post,update,fetchImpl});
  assert.equal(edited.status,'updated');
  assert.equal(posted.length,2);
  assert.equal(posted[1].updated,true);
});

test('single-thread pilot bridge forwards only channel/root and derives workspace from deployed Slack bot',async()=>{
  const admin='z'.repeat(48),bridge='b'.repeat(48),calls=[];
  const env={...config,CHUCK_INTEL_ENABLED:'false',CHUCK_CB_EVIDENCE_ENABLED:'false',
    CHUCK_INTEL_ADMIN_TOKEN:admin,CHUCK_INTEL_BRIDGE_TOKEN:bridge,
    CHUCK_INTEL_SLACK_READ_TOKEN:undefined,SLACK_BOT_TOKEN:'xoxb-test',
    DATA_ENGINE:{fetch:async request=>{
      const body=await request.json();
      calls.push({path:new URL(request.url).pathname,body,
        secret:request.headers.get('x-chuck-intel-secret')});
      return Response.json({ok:true,status:calls.length===1?'eligible':'created',sourceMessages:2,
        sourceHash:'a'.repeat(64)});
    }}
  };
  const fetchImpl=async (url,opts)=>{
    assert.equal(new URL(url).pathname,'/api/auth.test');
    assert.equal(opts.headers.Authorization,'Bearer xoxb-test');
    return Response.json({ok:true,team_id:'T0AGTJJ2562'});
  };
  const preview=await runSingleBremerPilot(env,{rootTs:root,mode:'preview'},{fetchImpl});
  assert.equal(preview.httpStatus,200);
  assert.equal(preview.body.status,'eligible');
  const saved=await runSingleBremerPilot(env,{rootTs:root,expectedHash:'a'.repeat(64),mode:'collect'},{fetchImpl});
  assert.equal(saved.body.status,'created');
  assert.deepEqual(calls.map(v=>v.path),[
    '/v1/intelligence/circleback/pilot-preview',
    '/v1/intelligence/circleback/pilot-collect'
  ]);
  assert.deepEqual(calls[0].body,{workspaceId:'T0AGTJJ2562',channelId:channel,rootTs:root});
  assert.deepEqual(calls[1].body,{workspaceId:'T0AGTJJ2562',channelId:channel,rootTs:root,expectedHash:'a'.repeat(64)});
  assert(calls.every(v=>v.secret===bridge));
  assert(!JSON.stringify(calls).includes(admin));
});


test('read-only diagnostic bridge sends only fixed thread identifiers and requires global flags OFF',async()=>{
  const bridge='b'.repeat(48),calls=[];
  const env={...config,CHUCK_INTEL_ENABLED:'false',CHUCK_CB_EVIDENCE_ENABLED:'false',
    CHUCK_INTEL_BRIDGE_TOKEN:bridge,
    SLACK_BOT_TOKEN:'test-bot',
    CHUCK_INTEL_SLACK_READ_TOKEN:undefined,
    DATA_ENGINE:{fetch:async request=>{
      calls.push({url:new URL(request.url).pathname,body:await request.json(),
        auth:request.headers.get('x-chuck-intel-secret')});
      return Response.json({ok:true,status:'diagnostic',rawHashesMatch:false,bodyTextMatches:true,
        changedFieldPaths:['messages[1].bot_profile.updated'],sourceMessages:2});
    }}
  };
  const fetchImpl=async(url)=> {
    assert.equal(new URL(url).pathname,'/api/auth.test');
    return Response.json({ok:true,team_id:'T0AGTJJ2562'});
  };
  const r=await runSingleBremerPilot(env,{rootTs:root,mode:'diagnose'},{fetchImpl});
  assert.equal(r.httpStatus,200);
  assert.equal(r.body.status,'diagnostic');
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'/v1/intelligence/circleback/pilot-diagnose');
  assert.deepEqual(calls[0].body,{workspaceId:'T0AGTJJ2562',channelId:channel,rootTs:root});
  assert.equal(calls[0].auth,bridge);
  await assert.rejects(()=>runSingleBremerPilot({...env,CHUCK_INTEL_ENABLED:'true'},
    {rootTs:root,mode:'diagnose'},{fetchImpl}),/GLOBAL_INGESTION_OFF/);
});

test('manual pilot operator endpoints require admin authentication and validated inputs',async()=>{
  const admin='a'.repeat(48),env={...config,CHUCK_INTEL_ENABLED:'false',
    CHUCK_CB_EVIDENCE_ENABLED:'false',CHUCK_INTEL_ADMIN_TOKEN:admin};
  for (const endpoint of ['pilot-preview','pilot-diagnose','pilot-collect']) {
    const uri='https://chuck.example/internal/intelligence/'+endpoint;
    const unsigned=await handleRequest(new Request(uri,{method:'POST',
      body:JSON.stringify({rootTs:root})}),env,{waitUntil(){}});
    assert.equal(unsigned.status,403);
    const invalid=await handleRequest(new Request(uri,{method:'POST',
      headers:{authorization:'Bearer '+admin},body:'{}'}),env,{waitUntil(){}});
    assert.equal(invalid.status,400);
  }
  const denied=await handleRequest(new Request('https://chuck.example/internal/intelligence/pilot-preview',{
    method:'POST',headers:{authorization:'Bearer '+admin},body:JSON.stringify({rootTs:root})
  }),{...env,CHUCK_INTEL_ENABLED:'true'},{waitUntil(){}});
  assert.equal(denied.status,409);
});

test('manual pilot rejects missing snapshot hash and never falls through to automatic collection',async()=>{
  const env={...config,CHUCK_INTEL_ENABLED:'false',CHUCK_CB_EVIDENCE_ENABLED:'false'};
  await assert.rejects(()=>runSingleBremerPilot(env,{rootTs:root,mode:'collect'}),
    /CIRCLEBACK_PILOT_SOURCE_HASH_REQUIRED/);
  await assert.rejects(()=>runSingleBremerPilot({...env,CHUCK_INTEL_ENABLED:'true'},
    {rootTs:root,mode:'preview'}),/CIRCLEBACK_PILOT_REQUIRES_GLOBAL_INGESTION_OFF/);
});
