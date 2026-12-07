import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleDeveloperMessaging,tokenHash,DEV_MESSAGING_PREFIX} from '../src/developer-services/router.js';

const TOKEN='ab'.repeat(32);
const BOT='mock-bot-token-for-tests';
const PUBLIC_A='C1234567890';
const PUBLIC_B='C2234567890';
const PRIVATE='G1234567890';
const OWNER='U1234567890';
const RECIPIENT='U2234567890';
const DM='D1234567890';
const ts='1796454000.123456';
const json=x=>Response.json({ok:true,...x});
async function fixture(overrides={}, {membership=true,rate=true,privateChannel=PRIVATE}={}){
  const grants=[{project:'chuck-rfq-dev',slack_member_id:OWNER,token_sha256:await tokenHash(TOKEN),enabled:true,send:true,read:true,...overrides}];
  const env={CHUCK_DEVELOPER_MESSAGING_GRANTS:JSON.stringify({version:1,grants}),SLACK_BOT_TOKEN:BOT,CHUCK_DEVELOPER_MSG_RATE_LIMIT:{limit:async()=>({success:rate})}};
  const calls=[];
  const fetcher=async(url,init)=>{
    const u=new URL(url),method=u.pathname.split('/').pop(),params=Object.fromEntries(u.searchParams),body=init.body?JSON.parse(init.body):null;
    calls.push({method,params,body});
    assert.equal(u.origin,'https://slack.com');assert.equal(init.headers.Authorization,'Bearer '+BOT);
    switch(method){
      case 'conversations.info':return json({channel:{id:params.channel,is_channel:true,is_private:params.channel===privateChannel,is_group:params.channel===privateChannel}});
      case 'conversations.members':return json({members:membership?[OWNER]:[RECIPIENT]});
      case 'conversations.list':return json({channels:[{id:PUBLIC_A,name:'alpha',is_channel:true,is_private:false,is_member:true},{id:PRIVATE,name:'secret',is_channel:true,is_private:true},{id:PUBLIC_B,name:'external',is_channel:true,is_private:false,is_ext_shared:true}]});
      case 'conversations.history':return json({messages:[{ts,text:'source message',user:OWNER,files:[{url_private:'never expose'}]},{ts,text:'[CHUCK DEV: chuck-rfq-dev] own message'}],response_metadata:{next_cursor:'next='}});
      case 'users.info':return json({user:{id:params.user}});
      case 'conversations.open':return json({channel:{id:DM}});
      case 'chat.postMessage':return json({ts});
      default:throw Error('Unexpected method '+method);
    }
  };
  const call=async(route='messages',method='GET',body,token=TOKEN)=>{
    const request=new Request('https://worker.example'+DEV_MESSAGING_PREFIX+route,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const response=await handleDeveloperMessaging(request,env,{fetcher,now:()=>1796454000000});
    return {status:response.status,data:await response.json()};
  };
  return {call,calls,env,fetcher};
}
test('no credentials or wrong credentials fail closed without calling Slack',async()=>{
  const f=await fixture();
  const r=await f.call('messages','POST',{channel:PUBLIC_A,text:'hello'},'cd'.repeat(32));
  assert.equal(r.status,404);assert.equal(f.calls.length,0);
  f.env.CHUCK_DEVELOPER_MESSAGING_GRANTS='invalid';
  assert.equal((await f.call('channels')).status,404);
});
test('developer chooses the destination and can send to more than one channel',async()=>{
  const f=await fixture();
  for(const channel of [PUBLIC_A,PUBLIC_B]){
    const r=await f.call('messages','POST',{channel,text:'hello <@U1234567890>',thread_ts:ts,mrkdwn:true});
    assert.equal(r.status,200);
    const post=f.calls.at(-1);
    assert.equal(post.method,'chat.postMessage');assert.equal(post.body.channel,channel);
    assert.equal(post.body.thread_ts,ts);assert.equal(post.body.text,'[CHUCK DEV: chuck-rfq-dev] hello &lt;@U1234567890&gt;');
    assert.equal(post.body.unfurl_links,false);
  }
});
test('private channels require the identified developer membership',async()=>{
  const denied=await fixture({}, {membership:false});
  assert.equal((await denied.call('messages','POST',{channel:PRIVATE,text:'hello'})).status,403);
  assert.equal((await denied.call('messages?channel='+PRIVATE)).status,403);
  assert.equal(denied.calls.some(c=>c.method==='chat.postMessage'||c.method==='conversations.history'),false);
  const allowed=await fixture();
  assert.equal((await allowed.call('messages','POST',{channel:PRIVATE,text:'hello'})).status,200);
  assert.equal((await allowed.call('messages?channel='+PRIVATE)).status,200);
});
test('send direct message to chosen user, but do not read private bot DMs',async()=>{
  const f=await fixture();
  assert.equal((await f.call('messages','POST',{recipient:RECIPIENT,text:'notice'})).status,200);
  assert.deepEqual(f.calls.map(c=>c.method),['users.info','conversations.open','chat.postMessage']);
  assert.equal(f.calls.at(-1).body.channel,DM);
  assert.equal((await f.call('messages?channel='+DM)).status,400);
});
test('bounded history exposes only message fields and excludes own output',async()=>{
  const f=await fixture();
  const r=await f.call('messages?channel='+PUBLIC_A+'&cursor=page%3D');
  assert.equal(r.status,200);assert.deepEqual(r.data.messages,[{ts,text:'source message',user:OWNER}]);
  const history=f.calls.at(-1);assert.equal(history.params.limit,'15');assert.equal(history.params.cursor,'page=');assert.equal(history.params.oldest,String(1796454000-7*86400));
});
test('channel listing returns internal public channels only',async()=>{
  const f=await fixture();const r=await f.call('channels');
  assert.equal(r.status,200);assert.deepEqual(r.data.channels,[{id:PUBLIC_A,name:'alpha',is_member:true}]);
});
test('private grants, unknown routes, arbitrary inputs and rate limit fail closed',async()=>{
  const readOnly=await fixture({send:false});
  assert.equal((await readOnly.call('messages','POST',{channel:PUBLIC_A,text:'hello'})).status,403);
  assert.equal((await readOnly.call('admin')).status,404);
  const f=await fixture();
  assert.equal((await f.call('messages','POST',{channel:PUBLIC_A,text:'hello',method:'users.list'})).status,400);
  assert.equal((await f.call('messages','POST',{channel:PUBLIC_A,recipient:RECIPIENT,text:'hello'})).status,400);
  const limited=await fixture({}, {rate:false});
  assert.equal((await limited.call('messages','POST',{channel:PUBLIC_A,text:'hello'})).status,429);
  assert.equal(limited.calls.length,0);
});

test('display-only block formatting is chosen by developer, with source attribution',async()=>{
  const f=await fixture();
  const blocks=[{type:'header',text:{type:'plain_text',text:'RFQ review'}},{type:'section',fields:[{type:'mrkdwn',text:'*Grade:* A'},{type:'mrkdwn',text:'<@U1234567890>'}]},{type:'divider'}];
  assert.equal((await f.call('messages','POST',{channel:PUBLIC_A,text:'review',blocks})).status,200);
  const sent=f.calls.at(-1).body.blocks;
  assert.equal(sent[0].elements[0].text,'[CHUCK DEV: chuck-rfq-dev]');
  assert.equal(sent[1].text.text,'RFQ review');
  assert.equal(sent[2].fields[0].text,'*Grade:* A');
  assert.equal(sent[2].fields[1].text,'&lt;@U1234567890&gt;');
});
test('rejects unsafe interactive or unexpected block fields before Slack calls',async()=>{
  const f=await fixture();
  for(const block of [{type:'actions',elements:[]},{type:'section',text:{type:'mrkdwn',text:'hello'},accessory:{type:'button'}},{type:'section',fields:[]}]){
    assert.equal((await f.call('messages','POST',{channel:PUBLIC_A,text:'review',blocks:[block]})).status,400);
  }
  assert.equal(f.calls.length,0);
});
test('revoked project grant is denied',async()=>{
  const f=await fixture({enabled:false});
  assert.equal((await f.call('messages','POST',{channel:PUBLIC_A,text:'hello'})).status,404);
  assert.equal(f.calls.length,0);
});

test('Slack diagnostic logging reports only allowlisted metadata and keeps denial fail closed',async(t)=>{
  const {slackCall}=await import('../src/developer-services/messaging/slack.js');
  const logged=t.mock.method(console,'warn',()=>{});
  const secretResponse={ok:false,error:'missing_scope',needed:'groups:read,private-marker',provided:'secret-marker',message:'secret-content'};
  await assert.rejects(()=>slackCall(async()=>Response.json(secretResponse),BOT,'conversations.info',{channel:PRIVATE}),e=>e.status===403&&e.safeError==='slack_destination_unavailable');
  assert.equal(logged.mock.callCount(),1);
  assert.deepEqual(logged.mock.calls[0].arguments[1],{method:'conversations.info',error:'missing_scope',needed:'groups:read'});
  await assert.rejects(()=>slackCall(async()=>Response.json({ok:false,error:'secret-content'}),BOT,'conversations.members'),e=>e.status===502);
  assert.deepEqual(logged.mock.calls[1].arguments[1],{method:'conversations.members',error:'other_error'});
  const safe=JSON.stringify(logged.mock.calls.map(c=>c.arguments));
  for(const value of [BOT,PRIVATE,'private-marker','secret-marker','secret-content'])assert.equal(safe.includes(value),false);
});
