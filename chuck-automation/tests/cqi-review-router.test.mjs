import test from 'node:test';
import assert from 'node:assert/strict';
import {handleCqiReviewThread,parseCqiReviewAction} from '../src/integrations/slack/cqiReviewRouter.js';
import {evaluateBotEvent} from '../src/integrations/slack/trustedBots.js';
import {classifySlackEventRelevance} from '../src/integrations/slack/relevance.js';

function fixture(status='QUESTION_APPROVED'){
  const requests=[];
  const env={CQI_REVIEW_ENABLED:'true',CQI_REVIEW_CHANNEL_ID:'C_QA',
    CQI_REVIEW_CLIENT_ID:'DPI',CQI_ATL_USER_ID:'U_ATL',CQI_VIKTOR_USER_ID:'U_VIKTOR',
    CQI_VIKTOR_BOT_ID:'B_VIKTOR',
    // Synthetic operator-confirmed pairing for tests only.
    // No real reviewer/channel validation or production secret is implied.
    CQI_REVIEW_OWNER_AUTHORIZED:'true',
    CQI_REVIEW_CONFIRMED_ATL_USER_ID:'U_ATL',
    CQI_REVIEW_CONFIRMED_CHANNEL_ID:'C_QA',
    CQI_CHUCK_BOT_USER_ID:'U_CHUCK',CHUCK_SLACK_BOT_USER_ID:'U_CHUCK',
    CHUCK_TRUSTED_BOT_IDS:'B_VIKTOR,U_VIKTOR',
    CHUCK_TRUSTED_BOT_MESSAGE_EVENT_IDS:'B_VIKTOR,U_VIKTOR',
    CQI_SLACK_ATL_TOKEN:'atl-secret',
    CQI_SLACK_VIKTOR_TOKEN:'viktor-secret',
    CQI_VAULT:{async fetch(req){requests.push(req);
      return new Response(JSON.stringify({status}),{status:200,headers:{'content-type':'application/json'}});}}};
  const payload=(text,user='U_ATL',channel='C_QA')=>({
    event_id:'Ev1',team_id:'T_QA',
    event:{type:user==='U_VIKTOR'?'message':'app_mention',text,user,channel,ts:'17000000.2',
      thread_ts:'17000000.1',
      ...(user==='U_VIKTOR'?{bot_id:'B_VIKTOR',subtype:'bot_message'}:{})}
  });
  return {env,payload,requests};
}
test('parses only exact Chuck mentions and allowed review commands',()=>{
  assert.equal(parseCqiReviewAction('<@U_CHUCK> Question Approved','U_CHUCK').kind,'question');
  assert.equal(parseCqiReviewAction('<@U_CHUCK> Answer: yes','U_CHUCK').kind,'viktor');
  assert.equal(parseCqiReviewAction('<@U_CHUCK> Answer Approved','U_CHUCK').kind,'answer');
  assert.equal(parseCqiReviewAction('<@U_CHUCK|Chuck> Answer: yes','U_CHUCK').kind,'viktor');
  assert.equal(parseCqiReviewAction('<@U_CHUCK|Chuck> Answer Approved','U_CHUCK').kind,'answer');
  assert.equal(parseCqiReviewAction('<@U_CHUCK|Chuck> Question Approved','U_CHUCK').kind,'question');
  assert.equal(parseCqiReviewAction('Hi <@U_CHUCK> Answer Approved','U_CHUCK'),null);
  assert.equal(parseCqiReviewAction('<@U_CHUCK2|Chuck> Answer Approved','U_CHUCK'),null);
  assert.equal(parseCqiReviewAction('Answer Approved','U_CHUCK'),null);
  assert.equal(parseCqiReviewAction('<@U_OTHER> Answer Approved','U_CHUCK'),null);
  assert.equal(parseCqiReviewAction('<@U_CHUCK> unrelated question','U_CHUCK'),null);
});
test('forwards question approval only from verified ATL user in configured channel/root',async()=>{
  const {env,payload,requests}=fixture();
  const res=await handleCqiReviewThread(payload('<@U_CHUCK> Question Approved'),env);
  assert.equal(res.handled,true);
  assert.match(res.message,/Question Approved recorded/);
  assert.equal(requests.length,1);
  assert.equal(new URL(requests[0].url).pathname,'/v1/reviews/question-decision');
  assert.equal(requests[0].headers.get('X-CQI-Token'),'atl-secret');
  const body=await requests[0].json();
  assert.deepEqual(body,{client_id:'DPI',channel_id:'C_QA',thread_ts:'17000000.1',
    user_id:'U_ATL',event_key:'slack:C_QA:17000000.2',text:'Question Approved'});
});
test('Viktor answer has separate privilege and cannot impersonate ATL',async()=>{
  const {env,payload,requests}=fixture('DRAFT_RECORDED');
  const v=await handleCqiReviewThread(payload('<@U_CHUCK> Answer: client confirmed', 'U_VIKTOR'),env);
  assert.equal(v.handled,true);
  assert.equal(requests.length,1);
  assert.equal(new URL(requests[0].url).pathname,'/v1/handoffs/slack-viktor-reply');
  assert.equal(requests[0].headers.get('X-CQI-Token'),'viktor-secret');
  const denied=await handleCqiReviewThread(payload('<@U_CHUCK> Answer Approved','U_VIKTOR'),env);
  assert.equal(denied.handled,true);
  assert.equal(requests.length,1,'Viktor cannot publish even with the same Slack thread');
  const fromWrongUser=await handleCqiReviewThread(payload('<@U_CHUCK> Answer: client confirmed','U_OTHER'),env);
  assert.equal(fromWrongUser.handled,true);
  assert.equal(requests.length,1);
});
test('ATL answer approval remains distinct from question approval',async()=>{
  const {env,payload,requests}=fixture('APPROVED');
  const result=await handleCqiReviewThread(payload('<@U_CHUCK> Answer Approved'),env);
  assert.equal(result.handled,true);
  assert.equal(new URL(requests[0].url).pathname,'/v1/reviews/thread-answer-decision');
  assert.equal(requests[0].headers.get('X-CQI-Token'),'atl-secret');
});
test('fails closed without enable flag, exact channel, root thread or token',async()=>{
  const {env,payload,requests}=fixture();
  assert.equal((await handleCqiReviewThread(payload('<@U_CHUCK> Question Approved'),{...env,
    CQI_REVIEW_ENABLED:'false'})).handled,false);
  assert.equal((await handleCqiReviewThread(payload('<@U_CHUCK> Question Approved','U_ATL','C_WRONG'),env)).handled,false);
  const root=payload('<@U_CHUCK> Question Approved');
  delete root.event.thread_ts;
  assert.equal((await handleCqiReviewThread(root,env)).handled,false);
  assert.equal((await handleCqiReviewThread(payload('<@U_CHUCK> Question Approved'),{
    ...env,CQI_SLACK_ATL_TOKEN:undefined})).handled,true);
  assert.equal(requests.length,0);
});


test('Viktor bot_message with an explicit CHUCK mention passes upstream trust and relevance filters',async()=>{
  const {env,payload,requests}=fixture('DRAFT_RECORDED');
  const event=payload('<@U_CHUCK|Chuck> Answer: Synthetic reply','U_VIKTOR').event;
  assert.equal(evaluateBotEvent(event,env).process,true);
  assert.equal(classifySlackEventRelevance(event,env).process,true);
  const accepted=await handleCqiReviewThread({event},env);
  assert.equal(accepted.handled,true);
  assert.match(accepted.message,/unapproved draft/);
  assert.equal(requests.length,1);
  assert.equal((await requests[0].json()).user_id,'U_VIKTOR');
  assert.equal(requests[0].headers.get('X-CQI-Token'),'viktor-secret');
});

test('requires BOTH configured Viktor bot ID and user ID for answer submissions',async()=>{
  const {env,payload,requests}=fixture('DRAFT_RECORDED');
  const vik=payload('<@U_CHUCK> Answer: Synthetic','U_VIKTOR');
  const invalid=[
    {...vik.event,bot_id:'B_OTHER'},
    {...vik.event,user:'U_OTHER'},
    {...vik.event,bot_id:undefined},
    {...vik.event,subtype:'message_changed'},
    {...vik.event,subtype:'message_deleted'},
    {...vik.event,subtype:'file_share'},
    {...vik.event,thread_ts:undefined},
  ];
  for(const event of invalid){
    const response=await handleCqiReviewThread({event},env);
    assert.ok(!response.handled||/requires the designated reviewer/.test(response.message),
      'unexpected processing of an unverified bot identity');
  }
  const wrongConfig=await handleCqiReviewThread(vik,{...env,CQI_VIKTOR_BOT_ID:undefined});
  assert.equal(wrongConfig.handled,true);
  assert.match(wrongConfig.message,/requires the designated reviewer/);
  assert.equal(requests.length,0);
});

test('Viktor and all other bots can never issue ATL question or answer approvals',async()=>{
  const {env,payload,requests}=fixture('APPROVED');
  for(const command of ['Question Approved','Answer Approved','Question Rejected: test',
    'Answer Rejected: test']){
    const vk=await handleCqiReviewThread(payload('<@U_CHUCK> '+command,'U_VIKTOR'),env);
    assert.equal(vk.handled,true);
    assert.match(vk.message,/designated reviewer/);
  }
  // Even a bot event with an ATL user field is never an ATL approval.
  const claimedATL=payload('<@U_CHUCK> Answer Approved','U_ATL');
  claimedATL.event.bot_id='B_SOME_BOT';
  claimedATL.event.subtype='bot_message';
  claimedATL.event.type='message';
  const spoofed=await handleCqiReviewThread(claimedATL,env);
  assert.equal(spoofed.handled,true);
  assert.match(spoofed.message,/designated reviewer/);
  const edited=payload('<@U_CHUCK> Answer Approved','U_ATL');
  edited.event.subtype='message_changed';
  const editing=await handleCqiReviewThread(edited,env);
  assert.equal(editing.handled,true);
  assert.match(editing.message,/designated reviewer/);
  assert.equal(requests.length,0);
});

test('Viktor cannot send a review answer unless review flag is enabled in exact channel',async()=>{
  const {env,payload,requests}=fixture('DRAFT_RECORDED');
  const question=payload('<@U_CHUCK> Answer: synthetic','U_VIKTOR');
  const featureOff=await handleCqiReviewThread(question,{...env,CQI_REVIEW_ENABLED:'false'});
  assert.equal(featureOff.handled,false);
  const anotherChannel=await handleCqiReviewThread(
    payload('<@U_CHUCK> Answer: synthetic','U_VIKTOR','C_WRONG'),env);
  assert.equal(anotherChannel.handled,false);
  assert.equal(requests.length,0);
});


test('VAULT acknowledgements must belong to the requested review step',async()=>{
  const mismatches=[
    {text:'<@U_CHUCK> Question Approved',user:'U_ATL',status:'APPROVED',
      path:'/v1/reviews/question-decision'},
    {text:'<@U_CHUCK> Question Approved',user:'U_ATL',status:'DRAFT_RECORDED',
      path:'/v1/reviews/question-decision'},
    {text:'<@U_CHUCK> Answer: synthetic client statement',user:'U_VIKTOR',
      status:'APPROVED',path:'/v1/handoffs/slack-viktor-reply'},
    {text:'<@U_CHUCK> Answer Approved',user:'U_ATL',
      status:'QUESTION_APPROVED',path:'/v1/reviews/thread-answer-decision'},
    {text:'<@U_CHUCK> Answer Rejected: not verified',user:'U_ATL',
      status:'DRAFT_RECORDED',path:'/v1/reviews/thread-answer-decision'}
  ];
  for(const mismatch of mismatches){
    const {env,payload,requests}=fixture(mismatch.status);
    const result=await handleCqiReviewThread(
      payload(mismatch.text,mismatch.user),env);
    assert.equal(result.handled,true);
    assert.match(result.message,/publication was not confirmed/i);
    assert.doesNotMatch(result.message,/Approved recorded|now reusable|saved as an unapproved draft/i);
    assert.equal(requests.length,1);
    assert.equal(new URL(requests[0].url).pathname,mismatch.path);
  }
});

test('both rejection responses remain scoped to their genuine review stage',async()=>{
  for(const item of [
    {command:'Question Rejected: irrelevant',
      status:'QUESTION_REJECTED',message:/Question rejected by ATL/},
    {command:'Answer Rejected: source missing',
      status:'REJECTED',message:/ATL rejected the draft/}
  ]){
    const {env,payload,requests}=fixture(item.status);
    const result=await handleCqiReviewThread(payload('<@U_CHUCK> '+item.command),env);
    assert.equal(result.handled,true);
    assert.match(result.message,item.message);
    assert.equal(requests.length,1);
    assert.equal(requests[0].headers.get('X-CQI-Token'),'atl-secret');
  }
});

test('Slack retried event IDs keep the same downstream idempotency event key',async()=>{
  const {env,payload,requests}=fixture('QUESTION_APPROVED');
  const first=payload('<@U_CHUCK> Question Approved');
  first.event_id='EvDeliveryAttempt1';
  const second=payload('<@U_CHUCK> Question Approved');
  second.event_id='EvDeliveryAttempt2';
  const a=await handleCqiReviewThread(first,env);
  const b=await handleCqiReviewThread(second,env);
  assert.equal(a.handled,true);
  assert.equal(b.handled,true);
  assert.equal(requests.length,2);
  const firstBody=await requests[0].json();
  const secondBody=await requests[1].json();
  assert.equal(firstBody.event_key,'slack:C_QA:17000000.2');
  assert.equal(secondBody.event_key,firstBody.event_key);
  assert.equal(firstBody.thread_ts,secondBody.thread_ts);
  // This isolated relay test does NOT imply two actual Slack events reach
  // VAULT; the ordinary CHUCK ingress de-duplication runs upstream.
});

test('missing/malformed and failed VAULT responses are never affirmative',async()=>{
  const {env,payload,requests}=fixture();
  const bodies=[
    {http:200,payload:{status:null}},
    {http:200,payload:{status:'UNKNOWN_SUCCESS'}},
    {http:503,payload:{status:'QUESTION_APPROVED'}}
  ];
  for(const item of bodies){
    env.CQI_VAULT={async fetch(req){
      requests.push(req);
      return new Response(JSON.stringify(item.payload),{
        status:item.http,headers:{'content-type':'application/json'}});
    }};
    const result=await handleCqiReviewThread(
      payload('<@U_CHUCK> Question Approved'),env);
    assert.equal(result.handled,true);
    assert.doesNotMatch(result.message,/Question Approved recorded|knowledge is now reusable/i);
  }
  assert.equal(requests.length,bodies.length);
});
