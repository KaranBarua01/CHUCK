import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {handleCqiReviewThread} from '../src/integrations/slack/cqiReviewRouter.js';
import {verifySlackRequest} from '../src/integrations/slack/security.js';

// Entirely synthetic Slack and VAULT. No real tokens, network, writes or user IDs.
function setup(status='QUESTION_APPROVED'){
  const calls=[];
  const env={
    CQI_REVIEW_ENABLED:'true',
    CQI_REVIEW_CHANNEL_ID:'C_SYNTHETIC_REVIEW',
    CQI_REVIEW_CLIENT_ID:'DPI',
    CQI_ATL_USER_ID:'U_SYNTHETIC_ATL',
    CQI_VIKTOR_USER_ID:'U_SYNTHETIC_VIKTOR',
    CQI_VIKTOR_BOT_ID:'B_SYNTHETIC_VIKTOR',
    CQI_CHUCK_BOT_USER_ID:'U_SYNTHETIC_CHUCK',
    CQI_SLACK_ATL_TOKEN:'synthetic-atl-token',
    CQI_SLACK_VIKTOR_TOKEN:'synthetic-viktor-token',
    CQI_VAULT:{async fetch(request){
      calls.push(request);
      return Response.json({status});
    }}
  };
  const payload=(text,actor='U_SYNTHETIC_ATL',channel='C_SYNTHETIC_REVIEW')=>({
    team_id:'T_SYNTHETIC',
    event_id:'Ev_SYNTHETIC_1',
    event:{
      type:actor==='U_SYNTHETIC_VIKTOR'?'message':'app_mention',
      user:actor,channel,
      thread_ts:'1900000.100',ts:'1900000.200',text,
      ...(actor==='U_SYNTHETIC_VIKTOR'?{bot_id:'B_SYNTHETIC_VIKTOR',subtype:'bot_message'}:{})
    }
  });
  const attest=()=>{
    env.CQI_REVIEW_OWNER_AUTHORIZED='true';
    env.CQI_REVIEW_CONFIRMED_ATL_USER_ID=env.CQI_ATL_USER_ID;
    env.CQI_REVIEW_CONFIRMED_CHANNEL_ID=env.CQI_REVIEW_CHANNEL_ID;
  };
  return {env,calls,payload,attest};
}
const commands=[
  ['Question Approved','U_SYNTHETIC_ATL'],
  ['Question Rejected: synthetic reason','U_SYNTHETIC_ATL'],
  ['Answer Approved','U_SYNTHETIC_ATL'],
  ['Answer Rejected: synthetic reason','U_SYNTHETIC_ATL'],
  ['Answer: synthetic client statement','U_SYNTHETIC_VIKTOR']
];

test('M10: existing test channel and reviewer config never imply operator authorization',async()=>{
  const {env,calls,payload}=setup();
  for(const [cmd,user] of commands){
    const result=await handleCqiReviewThread(payload('<@U_SYNTHETIC_CHUCK> '+cmd,user),env);
    assert.equal(result.handled,true);
    assert.match(result.message,/not operator-confirmed/);
    assert.doesNotMatch(result.message,/Approved recorded|now reusable|DRAFT_RECORDED/);
  }
  assert.equal(calls.length,0);
});

test('M10: owner assertion must be exact, nonempty and match both current bindings',async()=>{
  const {env,calls,payload,attest}=setup();
  attest();
  const cases=[
    {CQI_REVIEW_OWNER_AUTHORIZED:undefined},
    {CQI_REVIEW_OWNER_AUTHORIZED:'false'},
    {CQI_REVIEW_OWNER_AUTHORIZED:'True'},
    {CQI_REVIEW_OWNER_AUTHORIZED:'1'},
    {CQI_REVIEW_CONFIRMED_ATL_USER_ID:undefined},
    {CQI_REVIEW_CONFIRMED_ATL_USER_ID:''},
    {CQI_REVIEW_CONFIRMED_ATL_USER_ID:'U_OTHER'},
    {CQI_REVIEW_CONFIRMED_CHANNEL_ID:undefined},
    {CQI_REVIEW_CONFIRMED_CHANNEL_ID:''},
    {CQI_REVIEW_CONFIRMED_CHANNEL_ID:'C_OTHER'},
    {CQI_ATL_USER_ID:'U_NEW_ATL'},
    {CQI_REVIEW_CHANNEL_ID:'C_OTHER'}
  ];
  for(const delta of cases){
    const unconfirmed={...env,...delta};
    const result=await handleCqiReviewThread(
      payload('<@U_SYNTHETIC_CHUCK> Answer Approved','U_SYNTHETIC_ATL',unconfirmed.CQI_REVIEW_CHANNEL_ID),
      unconfirmed);
    assert.equal(result.handled,true,JSON.stringify(delta));
    assert.match(result.message,/not operator-confirmed/,JSON.stringify(delta));
  }
  assert.equal(calls.length,0);
});

test('M10: exact SYNTHETIC operator pairing allows human question action only at validated stage',async()=>{
  const {env,calls,payload,attest}=setup();
  attest();
  const res=await handleCqiReviewThread(payload('<@U_SYNTHETIC_CHUCK> Question Approved'),env);
  assert.match(res.message,/Question Approved recorded/);
  assert.equal(calls.length,1);
  assert.equal(new URL(calls[0].url).pathname,'/v1/reviews/question-decision');
  assert.equal(calls[0].headers.get('X-CQI-Token'),'synthetic-atl-token');
});

test('M10: exact SYNTHETIC pair permits Viktor draft but never grants Viktor approval',async()=>{
  const {env,calls,payload,attest}=setup('DRAFT_RECORDED');
  attest();
  const draft=await handleCqiReviewThread(
    payload('<@U_SYNTHETIC_CHUCK> Answer: synthetic draft','U_SYNTHETIC_VIKTOR'),env);
  assert.match(draft.message,/unapproved draft/);
  assert.equal(calls.length,1);
  assert.equal(new URL(calls[0].url).pathname,'/v1/handoffs/slack-viktor-reply');
  assert.equal(calls[0].headers.get('X-CQI-Token'),'synthetic-viktor-token');
  const forbidden=await handleCqiReviewThread(
    payload('<@U_SYNTHETIC_CHUCK> Answer Approved','U_SYNTHETIC_VIKTOR'),env);
  assert.match(forbidden.message,/designated reviewer/);
  assert.equal(calls.length,1);
});

test('M10: no owner binding can override feature OFF or wrong channel or missing root',async()=>{
  const {env,calls,payload,attest}=setup();
  attest();
  const disabled=await handleCqiReviewThread(payload('<@U_SYNTHETIC_CHUCK> Question Approved'),
    {...env,CQI_REVIEW_ENABLED:'false'});
  assert.equal(disabled.handled,false);
  const otherChannel=await handleCqiReviewThread(
    payload('<@U_SYNTHETIC_CHUCK> Question Approved','U_SYNTHETIC_ATL','C_OTHER'),env);
  assert.equal(otherChannel.handled,false);
  const root=payload('<@U_SYNTHETIC_CHUCK> Question Approved');
  delete root.event.thread_ts;
  assert.equal((await handleCqiReviewThread(root,env)).handled,false);
  assert.equal(calls.length,0);
});

test('M10: current committed Wrangler config leaves both CQI feature and operator grant OFF',()=>{
  const config=readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  assert.match(config,/"CQI_REVIEW_ENABLED":\s*"false"/);
  assert.doesNotMatch(config,/"CQI_REVIEW_OWNER_AUTHORIZED"\s*:/);
  assert.doesNotMatch(config,/"CQI_REVIEW_CONFIRMED_ATL_USER_ID"\s*:/);
  assert.doesNotMatch(config,/"CQI_REVIEW_CONFIRMED_CHANNEL_ID"\s*:/);
});

test('M10: Slack signing verifier accepts only exact HMAC over untampered raw synthetic bytes',async()=>{
  const timestamp=String(Math.floor(Date.now()/1000));
  const secret='synthetic-signer-do-not-use-in-production';
  const rawBody=JSON.stringify({type:'event_callback',event:{user:'U_SYNTHETIC_ATL',
    text:'<@U_SYNTHETIC_CHUCK> Answer Approved'}});
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),
    {name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signed=await crypto.subtle.sign('HMAC',key,
    new TextEncoder().encode('v0:'+timestamp+':'+rawBody));
  const sig='v0='+Array.from(new Uint8Array(signed),v=>v.toString(16).padStart(2,'0')).join('');
  const request=(time=timestamp,signature=sig)=>new Request('https://synthetic.invalid/slack/events',{
    method:'POST',headers:{'x-slack-request-timestamp':time,'x-slack-signature':signature},
    body:rawBody
  });
  assert.equal(await verifySlackRequest(request(),secret,rawBody),true);
  assert.equal(await verifySlackRequest(request(),secret,rawBody+' '),false);
  assert.equal(await verifySlackRequest(request(),'wrong-signer',rawBody),false);
  assert.equal(await verifySlackRequest(request(timestamp,'v0=00'+sig.slice(5)),secret,rawBody),false);
  assert.equal(await verifySlackRequest(request(String(Number(timestamp)-301)),secret,rawBody),false);
  assert.equal(await verifySlackRequest(request(String(Number(timestamp)+301)),secret,rawBody),false);
  assert.equal(await verifySlackRequest(request(timestamp,''),secret,rawBody),false);
  assert.equal(await verifySlackRequest(request(),undefined,rawBody),false);
});

test('M10: the existing Slack events ingress verifies raw signature before enqueueing events',()=>{
  const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
  const start=app.indexOf('url.pathname === "/slack/events"');
  assert.ok(start>0,'existing signed Slack ingress expected');
  const block=app.slice(start,start+1900);
  const checked=block.indexOf('await verifySlackRequest(');
  const enqueued=block.indexOf('await enqueueSlackEvent(');
  assert.ok(checked>0&&enqueued>checked,'signature check must run before event enqueue');
});
