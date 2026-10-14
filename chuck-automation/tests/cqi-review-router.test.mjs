import test from 'node:test';
import assert from 'node:assert/strict';
import {handleCqiReviewThread,parseCqiReviewAction} from '../src/integrations/slack/cqiReviewRouter.js';

function fixture(status='QUESTION_APPROVED'){
  const requests=[];
  const env={CQI_REVIEW_ENABLED:'true',CQI_REVIEW_CHANNEL_ID:'C_QA',
    CQI_REVIEW_CLIENT_ID:'DPI',CQI_ATL_USER_ID:'U_ATL',CQI_VIKTOR_USER_ID:'U_VIKTOR',
    CQI_CHUCK_BOT_USER_ID:'U_CHUCK',CQI_SLACK_ATL_TOKEN:'atl-secret',
    CQI_SLACK_VIKTOR_TOKEN:'viktor-secret',
    CQI_VAULT:{async fetch(req){requests.push(req);
      return new Response(JSON.stringify({status}),{status:200,headers:{'content-type':'application/json'}});}}};
  const payload=(text,user='U_ATL',channel='C_QA')=>({
    event_id:'Ev1',team_id:'T_QA',
    event:{type:'app_mention',text,user,channel,ts:'17000000.2',
      thread_ts:'17000000.1'}
  });
  return {env,payload,requests};
}
test('parses only exact Chuck mentions and allowed review commands',()=>{
  assert.equal(parseCqiReviewAction('<@U_CHUCK> Question Approved','U_CHUCK').kind,'question');
  assert.equal(parseCqiReviewAction('<@U_CHUCK> Answer: yes','U_CHUCK').kind,'viktor');
  assert.equal(parseCqiReviewAction('<@U_CHUCK> Answer Approved','U_CHUCK').kind,'answer');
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
