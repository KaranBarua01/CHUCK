import test from 'node:test';
import assert from 'node:assert/strict';
import {matchIntelClient} from '../src/features/intelligence/clientScope.js';
import {captureJobFromSlack,processCapture,acknowledgeCircleback} from '../src/features/intelligence/circlebackCollector.js';

const channel='C0BMTE5G97D', root='1792077475.664159';
const mid='cb_'+'a'.repeat(40);
const allowlist=JSON.stringify({bremer:['Bremer','Bremer Manufacturing','Brimer'],reliant:['Reliant Manufacturing'],global:['Global Automation']});
const envBase={
  CHUCK_INTEL_ENABLED:'true',CHUCK_CB_EVIDENCE_ENABLED:'true',CHUCK_INTEL_CONFIRM_ENABLED:'true',
  CHUCK_INTEL_CHANNEL_ID:channel,CHUCK_INTEL_CLIENTS_JSON:allowlist,
  CHUCK_SLACK_BOT_USER_ID:'U0BQ8FXEX0E',CHUCK_INTEL_BRIDGE_TOKEN:'x'.repeat(40),
  SLACK_BOT_TOKEN:'test-token'
};
const eventOf=title=>({event_id:'Ev1',team_id:'T1',event:{
  type:'message',channel,user:'U0B4Q20EP71',ts:root,
  text:'<https://circleback.ai/meetings/example|*'+title+'*>'
}});

test('approved client must match the first company, never the counterparty or narrative',()=>{
  assert.equal(matchIntelClient('Reliant Manufacturing <> Cotta LLC - Introduction',envBase),'reliant');
  assert.equal(matchIntelClient('Global Automation &lt;&gt; Dover Food Retail',envBase),'global');
  assert.equal(matchIntelClient('Bremer Manufacturing - Account Review',envBase),'bremer');
  assert.equal(matchIntelClient('Brimer <> Buyer - Introduction',envBase),'bremer');
  for(const title of [
    'Unapproved Company <> Bremer - Introduction',
    'Unknown <> Reliant Manufacturing - Introduction',
    'Corey Associates meets Bremer',
    'Bremer Manufacturing Partners <> Cotta LLC',
    'Bremer <>',
    '<> Bremer',
    'Bremer <> Fives <> Another',
    'InsideJob <> Focal Point'
  ])assert.equal(matchIntelClient(title,envBase),null,title);
  assert.equal(captureJobFromSlack(eventOf('Unapproved Company <> Bremer - Introduction'),envBase),null);
  assert(captureJobFromSlack(eventOf('Reliant Manufacturing <> Cotta LLC - Introduction'),envBase));
});
test('ambiguous alias configuration fails closed',()=>{
  const env={...envBase,CHUCK_INTEL_CLIENTS_JSON:JSON.stringify({a:['Bremer'],b:['Bremer']})};
  assert.equal(matchIntelClient('Bremer <> Buyer',env),null);
});
test('evidence first acknowledgement only after successful archive commit; backfill never posts',async()=>{
  const paths=[],acks=[],base={...envBase,DATA_ENGINE:{fetch:async req=>{
    paths.push(new URL(req.url).pathname);
    return Response.json({ok:true,status:'created',meetingId:mid,clientId:'bremer',sourceMessages:2});
  }}};
  const job={workspaceId:'T1',channelId:channel,rootTs:root,jobId:'Ev1',runType:'live'};
  const ack=async(_env,jobArg,result)=>acks.push({jobArg,result});
  const result=await processCapture(job,base,{acknowledge:ack});
  assert.equal(result.status,'created');
  assert.deepEqual(paths,['/v1/intelligence/circleback/evidence-collect']);
  assert.equal(acks.length,1);
  assert.equal(acks[0].result.meetingId,mid);
  await processCapture({...job,runType:'backfill'},base,{acknowledge:ack});
  assert.equal(acks.length,1);
  await processCapture({...job,deletedRoot:true},base,{acknowledge:ack});
  assert.equal(acks.length,1);
  const broken={...base,DATA_ENGINE:{fetch:async()=>new Response('failure',{status:503})}};
  await assert.rejects(()=>processCapture(job,broken,{acknowledge:ack}),/CIRCLEBACK_DATA_ENGINE_HTTP_503/);
  assert.equal(acks.length,1);
  const disabled={...base,CHUCK_INTEL_CONFIRM_ENABLED:'false'};
  await processCapture(job,disabled,{acknowledge:ack});
  assert.equal(acks.length,1);
});
test('post succeeds, confirmation record fails, retry recovers existing receipt instead of posting twice',async()=>{
  let persisted='',posts=0,updates=0,recordCalls=0;
  let postedText='',storedTs='1792077475.999999';
  const bot='U0BQ8FXEX0E';
  const env={...envBase,DATA_ENGINE:{fetch:async req=>{
    const path=new URL(req.url).pathname;
    if(path.endsWith('/confirmation-state'))return Response.json({ok:true,messageTs:persisted});
    if(path.endsWith('/confirmation-record')){
      recordCalls++;
      if(recordCalls===1)return new Response('fail',{status:503});
      persisted=(await req.json()).messageTs;
      return Response.json({ok:true,messageTs:persisted});
    }
    throw Error('Unexpected private route: '+path);
  }}};
  const job={rootTs:root,channelId:channel};
  const result={meetingId:mid,clientId:'bremer',sourceMessages:2,status:'created'};
  const post=async (_token,_channel,text,opts)=>{
    posts++;postedText=text;
    assert.equal(opts.threadTs,root);
    return {ok:true,ts:storedTs};
  };
  const update=async (_token,_channel,ts,text)=>{
    updates++;assert.equal(ts,storedTs);postedText=text;
    return {ok:true,ts};
  };
  const fetchImpl=async()=>{
    const messages=posts?[{user:bot,ts:storedTs,thread_ts:root,text:postedText}]:[];
    return Response.json({ok:true,messages,has_more:false,response_metadata:{next_cursor:''}});
  };
  await assert.rejects(()=>acknowledgeCircleback(env,job,result,{post,update,fetchImpl}),/HTTP_503/);
  assert.equal(posts,1);assert.equal(recordCalls,1);assert.equal(persisted,'');
  const retry=await acknowledgeCircleback(env,job,{...result,status:'unchanged'},{post,update,fetchImpl});
  assert.equal(retry.status,'recovered');
  assert.equal(posts,1);assert.equal(updates,1);assert.equal(persisted,storedTs);
  assert.match(postedText,/received and archived/);
  assert.match(postedText,/Intelligence processing: separate/);
  const stable=await acknowledgeCircleback(env,job,{...result,status:'unchanged'},{post,update,fetchImpl});
  assert.equal(stable.status,'unchanged');assert.equal(posts,1);assert.equal(updates,1);
});
test('reconciliation ignores other bots and unrelated text',async()=>{
  const records=[],bot='U0BQ8FXEX0E',otherTs='1792077475.111111';
  const env={...envBase,DATA_ENGINE:{fetch:async req=>{
    const path=new URL(req.url).pathname;
    if(path.endsWith('/confirmation-state'))return Response.json({ok:true,messageTs:''});
    if(path.endsWith('/confirmation-record')){records.push(await req.json());return Response.json({ok:true});}
    throw Error('Unexpected route');
  }}};
  const texts=[
    {user:'Uother',ts:otherTs,thread_ts:root,text:'CHUCK: Circleback summary received and archived\nMeeting ID: '+mid},
    {user:bot,ts:'1792077475.222222',thread_ts:root,text:'Different message\nMeeting ID: '+mid}
  ];
  let posts=0;
  const fetchImpl=async()=>Response.json({ok:true,messages:texts,has_more:false,response_metadata:{next_cursor:''}});
  const result=await acknowledgeCircleback(env,{rootTs:root,channelId:channel},
    {meetingId:mid,clientId:'bremer',sourceMessages:2,status:'created'},
    {fetchImpl,post:async()=>{posts++;return {ts:'1792077475.333333'};}});
  assert.equal(result.status,'created');assert.equal(posts,1);assert.equal(records[0].messageTs,'1792077475.333333');
});
