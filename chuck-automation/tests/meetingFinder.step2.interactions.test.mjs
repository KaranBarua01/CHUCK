import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFinderView, FINDER_CLIENT, FINDER_PROSPECT, FINDER_RECORD, FINDER_SUBMIT, FINDER_DATE_CHANGE, FINDER_DATE_PICK } from '../src/features/shared/meetingFinderView.js';
import {
  FINDER_ACTION, FINDER_PICK, FINDER_DETAILS,
  isMeetingFinderInteraction, validMeetingFinderSession, finderDetailBlocks, finderMessageBlocks,
  createMeetingFinderResultActions, createMeetingFinderChoiceActions,
  handleMeetingFinderImmediateInteraction, modalSubmissionResponse, openFindMeetingSlashCommand
} from '../src/features/shared/meetingFinderInteractions.js';
import {
  isMeetingFinderClarificationReply, isNovelMeetingLocator,
  saveMeetingFinderPending, loadMeetingFinderPending, clearMeetingFinderPending,
  resolveMeetingFinderPendingReply, interpretMeetingFinderFallback
} from '../src/features/shared/meetingFinderDialogue.js';
import { isMeetingLookupShape } from '../src/features/shared/meetingFinderCore.js';
import responseIdLookup from '../src/features/shared/responseId.js';
import { todayKeyInZone, addDays } from '../src/core/dateTime.js';

const date='2026-11-06';
const rows=[
  {id:'889',account:'Focal Point',company_name:'Kelvin Manufacturing',prospect_name:'Alex',actual_date:date,meeting_datetime_ct:date+'T09:00:00'},
  {id:'890',account:'Focal Point',company_name:'Kelvin Manufacturing',prospect_name:'Sam',actual_date:date,meeting_datetime_ct:date+'T10:00:00'},
  {id:'891',account:'Corey',company_name:'Other',prospect_name:'Dee',actual_date:date}
];

function makeEnv() {
  const values=new Map(), claims=new Set();
  const namespace={
    idFromName:s=>s,
    get(id) { return { async fetch(url, init={}) {
      if (url.endsWith('/infra/value') && init.method==='PUT') {
        values.set(id,JSON.parse(init.body).value);
        return new Response('{}',{status:200});
      }
      if (url.endsWith('/infra/value') && init.method==='GET') {
        return values.has(id)
          ? new Response(JSON.stringify({value:values.get(id)}),{status:200})
          : new Response('',{status:404});
      }
      if (url.endsWith('/infra/value') && init.method==='DELETE') {
        values.delete(id);
        return new Response('',{status:200});
      }
      if (url.endsWith('/infra/claim') && init.method==='POST') {
        const old=claims.has(id);
        claims.add(id);
        return new Response(JSON.stringify({duplicate:old}),{status:200});
      }
      throw new Error('Unexpected durable state fetch '+url);
    }}; }
  };
  return { CONVERSATION_STATE:namespace, SLACK_BOT_TOKEN:'test-token', AI:{run:async()=>({})}, CHUCK_AI_ENABLED:'true' };
}

function makeContext(env, changes={}) {
  return {env,userId:'U_REQUESTER',channelId:'D_DM',teamId:'T_TEAM',threadTs:'',...changes};
}
function buttonPayload(actionId,value,user='U_REQUESTER') {
  return {
    type:'block_actions',user:{id:user},team:{id:'T_TEAM'},channel:{id:'D_DM'},
    trigger_id:'test-trigger',actions:[{action_id:actionId,value,action_ts:'100.1'}]
  };
}
function stateFor(client,prospect,id) {
  return Object.fromEntries([
    [FINDER_CLIENT,client],[FINDER_PROSPECT,prospect],[FINDER_RECORD,id]
  ].map(([k,v])=>[k,{[k]:{selected_option:v?{value:v}:null}}]));
}

test('one valid detail dropdown offers summary, full card and recording',async()=>{
  const env=makeEnv();
  const actions=await createMeetingFinderResultActions(makeContext(env),{date,runId:'LIVE'},rows[0]);
  assert.equal(actions.length,1);
  assert.equal(actions[0].elements.length,1);
  const select=actions[0].elements[0];
  assert.equal(select.type,'static_select');
  assert.equal(select.action_id,FINDER_DETAILS);
  assert.equal(select.placeholder.text,'Choose detail');
  assert.deepEqual(select.options.map(o=>o.text.text),['Call summary','Full meeting card','Recording']);
  assert.deepEqual(select.options.map(o=>o.value.split('|').slice(1)),[
    ['889','summary'],['889','full'],['889','recording']]);
  const card='*Response ID: 889*\nCompany Name: Focal Point\nProspect Company: Kelvin Manufacturing';
  const blocks=finderMessageBlocks(card,actions);
  assert.equal(blocks[0].type,'section');
  assert.equal(blocks[0].text.text,card);
  assert.equal(blocks[1].type,'actions');
  assert.deepEqual(finderMessageBlocks(card,[]),[]);
});

test('two matching meetings use one selector with explicit IDs',async()=>{
  const env=makeEnv();
  const blocks=await createMeetingFinderChoiceActions(makeContext(env),{date,runId:'LIVE'},rows.slice(0,2));
  assert.equal(blocks[0].elements.length,1);
  const select=blocks[0].elements[0];
  assert.equal(select.type,'static_select');
  assert.equal(select.action_id,FINDER_PICK);
  assert.equal(select.placeholder.text,'Choose meeting');
  assert.equal(select.options.length,2);
  assert.match(select.options[0].value,/\|889\|card$/);
  assert.match(select.options[1].value,/\|890\|card$/);
  assert.match(select.options[1].text.text,/Sam/);
});

test('Slack option labels obey 75-character limit with long contacts',()=>{
  const long=[{...rows[0],prospect_name:'A'.repeat(170)}];
  const view=buildFinderView(long,'test-token','Focal Point','Kelvin Manufacturing');
  const record=view.blocks.find(x=>x.block_id===FINDER_RECORD);
  assert.ok(record);
  assert.ok(record.element.options.every(x=>Array.from(x.text.text).length<=75));
  assert.equal(record.element.options[0].value,'889');
});

test('modal blocks are required and missing-company records are not invalid selections',()=>{
  const view=buildFinderView(rows,'token','Focal Point');
  assert.equal(view.blocks.find(b=>b.block_id===FINDER_CLIENT).optional,false);
  assert.equal(view.blocks.find(b=>b.block_id===FINDER_PROSPECT).optional,false);
  const missing=buildFinderView([{...rows[0],company_name:''}],'token','Focal Point');
  assert.equal(missing.submit,undefined);
  assert.ok(missing.blocks.every(Boolean));
});

test('modal client/prospect/id never accepts a forged or stale selection',()=>{
  const session={rows:rows.slice(0,2)};
  const good={view:{state:{values:stateFor('Focal Point','Kelvin Manufacturing','889')}}};
  assert.equal(modalSubmissionResponse(good,session,'token').selectedId,'889');
  const wrong={view:{state:{values:stateFor('Corey','Kelvin Manufacturing','889')}}};
  assert.equal(modalSubmissionResponse(wrong,session,'token').response_action,'errors');
  const forged={view:{state:{values:stateFor('Focal Point','Kelvin Manufacturing','891')}}};
  assert.equal(modalSubmissionResponse(forged,session,'token').response_action,'update');
});

test('modal sessions are bound to user, channel, workspace and 15 minutes',()=>{
  const data={requesterId:'U_REQUESTER',channelId:'D_DM',teamId:'T_TEAM',createdAt:1000};
  const payload=buttonPayload(FINDER_ACTION,'token');
  assert.equal(validMeetingFinderSession(data,payload,1010),true);
  assert.equal(validMeetingFinderSession(data,buttonPayload(FINDER_ACTION,'token','U_OTHER'),1010),false);
  assert.equal(validMeetingFinderSession(data,{...payload,channel:{id:'C_OTHER'}},1010),false);
  assert.equal(validMeetingFinderSession(data,{...payload,team:{id:'T_OTHER'}},1010),false);
  assert.equal(validMeetingFinderSession(data,payload,1000+901000),false);
});

test('verified button opens modal before any QFR/D1 lookup and unauthorized user is ignored',async()=>{
  const env=makeEnv();
  const choices=await createMeetingFinderChoiceActions(makeContext(env),{date,runId:'LIVE'},[...rows,...rows.map((r,i)=>({...r,id:'9'+i}))]);
  assert.equal(choices[0].elements[0].action_id,FINDER_ACTION);
  const token=choices[0].elements[0].value;
  const calls=[];
  const original=globalThis.fetch;
  globalThis.fetch=async(url,options={})=>{
    calls.push({url:String(url),body:JSON.parse(options.body||'{}')});
    return new Response(JSON.stringify({ok:true}),{status:200,headers:{'content-type':'application/json'}});
  };
  try {
    const denied=await handleMeetingFinderImmediateInteraction(buttonPayload(FINDER_ACTION,token,'U_OTHER'),env,{});
    assert.equal(denied.handled,true);
    assert.equal(calls.length,0);
    const expired={type:'view_submission',user:{id:'U_REQUESTER'},team:{id:'T_TEAM'},view:{
      callback_id:FINDER_SUBMIT,private_metadata:'invalid-token',state:{values:{}}}};
    const expiredResponse=await handleMeetingFinderImmediateInteraction(expired,env,{});
    assert.equal(expiredResponse.responseBody.response_action,'update');
    assert.equal(expiredResponse.responseBody.view.submit,undefined);
    const ok=await handleMeetingFinderImmediateInteraction(buttonPayload(FINDER_ACTION,token),env,{});
    assert.equal(ok.handled,true);
    assert.equal(calls.length,1);
    assert.ok(calls[0].url.endsWith('views.open'));
    assert.equal(calls[0].body.trigger_id,'test-trigger');
  } finally {globalThis.fetch=original;}
});

test('client select gets immediate ack and updates modal asynchronously',async()=>{
  const env=makeEnv(),pending=[],calls=[];
  const choices=await createMeetingFinderChoiceActions(makeContext(env),{date,runId:'LIVE'},[...rows,...rows.map((r,i)=>({...r,id:'9'+i}))]);
  const token=choices[0].elements[0].value;
  const old=globalThis.fetch;
  globalThis.fetch=async(url,opts={})=>{
    calls.push({url:String(url),body:JSON.parse(opts.body||'{}')});
    return new Response(JSON.stringify({ok:true}),{status:200});
  };
  try {
    const payload=buttonPayload(FINDER_CLIENT,'');
    payload.view={id:'V1',hash:'H1',private_metadata:token,state:{values:{}}};
    payload.actions=[{action_id:FINDER_CLIENT,selected_option:{value:'Focal Point'}}];
    const ack=await handleMeetingFinderImmediateInteraction(payload,env,{waitUntil:p=>pending.push(p)});
    assert.equal(ack.handled,true);
    assert.equal(ack.responseBody.ok,true);
    assert.equal(pending.length,1);
    await Promise.all(pending);
    assert.equal(calls.length,1);
    assert.ok(calls[0].url.endsWith('views.update'));
    assert.ok(calls[0].body.view.blocks.some(x=>x.block_id===FINDER_PROSPECT));
  } finally {globalThis.fetch=old;}
});

test('only direct meeting wording activates AI; ordinary social chat is untouched',()=>{
  assert.equal(isMeetingLookupShape('I love you'),false);
  assert.equal(isMeetingLookupShape('Focal Point Kelvin'),true);
  assert.equal(isMeetingLookupShape('Focal Point Kelvin yesterday'),true);
  assert.equal(isMeetingLookupShape('Focal Point Kelvin last Friday'),true);
  assert.equal(isNovelMeetingLocator('Could you locate the appointment with Kelvin from Focal Point?'),true);
  assert.equal(isNovelMeetingLocator('Pull up the quarterly revenue report'),false);
  assert.equal(isMeetingFinderClarificationReply('the second one'),true);
});

test('scoped clarification memory supports numbered followups and cancellation',async()=>{
  const env=makeEnv();
  const context=makeContext(env);
  const basis={date,runId:'LIVE'};
  await saveMeetingFinderPending(context,basis,rows.slice(0,2));
  const stored=await loadMeetingFinderPending(context);
  assert.equal(resolveMeetingFinderPendingReply('second one',stored).row.id,'890');
  assert.equal(resolveMeetingFinderPendingReply('Sam',stored).row.id,'890');
  assert.equal(resolveMeetingFinderPendingReply('cancel',stored).status,'cancelled');
  assert.equal(await loadMeetingFinderPending(makeContext(env,{userId:'U_OTHER'})),null);
  assert.equal(await loadMeetingFinderPending(makeContext(env,{threadTs:'123.456'})),null);
  await clearMeetingFinderPending(context);
  assert.equal(await loadMeetingFinderPending(context),null);
});

test('AI interpreter uses existing conversation engine only for safe user-supplied entity text',async()=>{
  const env=makeEnv();
  const context=makeContext(env,{text:'Could you locate the appointment for Kelvin from Focal Point?'});
  let invoked=0;
  const classifier=async()=>{invoked++;return {confidence:0.91,partial:{intent:'meeting_search',followUpEntityText:'Focal Point Kelvin'}};};
  const interpreted=await interpretMeetingFinderFallback(context,['Focal Point'],classifier);
  assert.equal(interpreted.query,'focal point kelvin');
  assert.equal(invoked,1);
  const invented=await interpretMeetingFinderFallback(context,['Focal Point'],
    async()=>({confidence:0.95,partial:{intent:'meeting_search',followUpEntityText:'Magic Metals Kelvin'}}));
  assert.equal(invented,null);
  const irrelevant=await interpretMeetingFinderFallback(context,['Focal Point'],
    async()=>({confidence:0.99,partial:{intent:'qbo_compare',followUpEntityText:'Focal Point Kelvin'}}));
  assert.equal(irrelevant,null);
  assert.equal(await interpretMeetingFinderFallback({...context,env:{CHUCK_AI_ENABLED:'false'}},[],classifier),null);
});

test('recognized Slack finder payload includes direct choice and modal submit',()=>{
  assert.equal(isMeetingFinderInteraction(buttonPayload(FINDER_PICK,'abc|889|card')),true);
  assert.equal(isMeetingFinderInteraction({type:'view_submission',view:{callback_id:FINDER_SUBMIT}}),true);
  assert.equal(isMeetingFinderInteraction(buttonPayload('unrelated','abc')),false);
  const blocks=finderDetailBlocks('token','889');
  assert.equal(blocks[0].elements[0].options[0].value,'token|889|summary');
});

test('pending choices allow pasted account/company/contact and exact Response IDs',async()=>{
  const env=makeEnv(),context=makeContext(env);
  const choices=[
    {id:'971',account:'Synergeering',company_name:'Amphenol Aerospace',prospect_name:'Tami Selfridge'},
    {id:'893',account:'Synergeering',company_name:'Vector',prospect_name:'Joel Carlin'}
  ];
  await saveMeetingFinderPending(context,{date,runId:'LIVE'},choices);
  const pending=await loadMeetingFinderPending(context);
  const expected=['893','893','893','893','893'];
  const inputs=['second one','893','Response ID 893','Synergeering <> Vector · Joel Carlin','[893] Synergeering <> Vector · Joel Carlin · 12:00 PM CT · Pending'];
  for(let i=0;i<inputs.length;i++){
    assert.equal(isMeetingFinderClarificationReply(inputs[i]),true,inputs[i]);
    assert.equal(resolveMeetingFinderPendingReply(inputs[i],pending).row?.id,expected[i],inputs[i]);
  }
  assert.equal(resolveMeetingFinderPendingReply('Response ID 777',pending).status,'invalid');
  assert.equal(resolveMeetingFinderPendingReply('[893] Corey Associates <> Vector · Joel Carlin',pending).status,'invalid');
  assert.equal(resolveMeetingFinderPendingReply('Synergeering <> Unknown · Joel Carlin',pending).status,'invalid');
  assert.equal(await responseIdLookup.match({...context,text:'Response ID 893'}),false);
  assert.equal(await responseIdLookup.match({...context,text:'Response ID 777'}),true);
  assert.equal(await responseIdLookup.match({...makeContext(env,{userId:'U_OTHER'}),text:'Response ID 893'}),true);
});

test('bare numeric collision with an ordinal does not guess a response ID',()=>{
  const choices={rows:[
    {id:'2',account:'A',company_name:'Alpha',prospect_name:'Jay'},
    {id:'8',account:'A',company_name:'Beta',prospect_name:'Dee'}
  ]};
  assert.equal(resolveMeetingFinderPendingReply('2',choices).status,'ambiguous');
  assert.equal(resolveMeetingFinderPendingReply('Response ID 2',choices).row.id,'2');
});

test('real static_select actions resolve verified D1 details privately',async()=>{
  const env=makeEnv(),queued=[],posted=[];
  const sourceRow={...rows[0]};
  env.CHUCK_DATA_DB={
    prepare(sql){
      return {
        params:[],
        bind(...args){this.params=args;return this;},
        async all(){
          if(sql.includes('FROM qfr_refresh_runs AS r')) return {results:[{
            run_id:'LIVE',completed_at:new Date().toISOString(),rows_inserted:1,rows_updated:0
          }]};
          if(sql.includes("WHERE status = 'Running'")) return {results:[]};
          if(sql.includes('COUNT(*) AS n')) return {results:[{n:1}]};
          if(sql.includes("WHERE record_type = 'Meeting' AND SUBSTR(COALESCE(")) return {results:[sourceRow]};
          throw new Error('Unexpected test SQL: '+sql.slice(0,70));
        }
      };
    }
  };
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={
    allRecords:[{
      id:'889',responseId:'889',kind:'Meeting',qboType:'Meeting',
      actualDate:date,refreshRunId:'LIVE',account:'Focal Point',
      company:'Kelvin Manufacturing',prospectName:'Alex',
      callSummary:'Verified D1 call summary',callRecording:'Verified D1 recording'
    }]
  };
  const oldFetch=globalThis.fetch;
  globalThis.fetch=async(url,opts={})=>{
    const request=String(url),body=JSON.parse(opts.body||'{}');
    if(request.endsWith('/conversations.open')) {
      return new Response(JSON.stringify({ok:true,channel:{id:'D_DM'}}),{status:200});
    }
    if(request.endsWith('/chat.postMessage')){
      posted.push(body);
      return new Response(JSON.stringify({ok:true,ts:String(posted.length)+'.1'}),{status:200});
    }
    throw new Error('Unexpected Slack API: '+request);
  };
  try {
    const current={date,runId:'LIVE'};
    const actions=await createMeetingFinderResultActions(makeContext(env),current,sourceRow);
    const select=actions[0].elements[0];
    for(const [idx,expected] of [[0,'Verified D1 call summary'],[2,'Verified D1 recording']]){
      const payload=buttonPayload(FINDER_DETAILS,'');
      payload.actions=[{type:'static_select',action_id:FINDER_DETAILS,
        action_ts:'200.'+idx,selected_option:select.options[idx]}];
      const result=await handleMeetingFinderImmediateInteraction(payload,env,{waitUntil:p=>queued.push(p)});
      assert.equal(result.handled,true);
      assert.equal(result.responseBody.ok,true);
      assert.equal(queued.length,1);
      await Promise.all(queued.splice(0));
      assert.ok(posted.at(-1).text.includes(expected));
      assert.equal(posted.at(-1).channel,'D_DM');
    }
    const choices=await createMeetingFinderChoiceActions(makeContext(env),current,[sourceRow]);
    const choice=choices[0].elements[0];
    const payload=buttonPayload(FINDER_PICK,'');
    payload.actions=[{type:'static_select',action_id:FINDER_PICK,
      action_ts:'300.1',selected_option:choice.options[0]}];
    const result=await handleMeetingFinderImmediateInteraction(payload,env,{waitUntil:p=>queued.push(p)});
    assert.equal(result.responseBody.ok,true);
    await Promise.all(queued.splice(0));
    assert.match(posted.at(-1).text,/Response ID: 889/);
    assert.equal(posted.at(-1).blocks[0].type,'section');
    assert.equal(posted.at(-1).blocks[0].text.text,posted.at(-1).text);
    assert.equal(posted.at(-1).blocks[1].elements[0].type,'static_select');

    // A modal submitted from a real channel must post the verified identity
    // card to that same channel, not force the requester into a bot DM.
    const originChannel='C_MEETING_CONFIRMATIONS';
    const channelContext=makeContext(env,{channelId:originChannel});
    const inChannel=await createMeetingFinderChoiceActions(channelContext,current,[sourceRow]);
    const originToken=inChannel[0].elements[0].options[0].value.split('|')[0];
    const publicSubmit={
      type:'view_submission',user:{id:'U_REQUESTER'},team:{id:'T_TEAM'},
      channel:{id:originChannel},
      view:{
        id:'V_ORIGIN',hash:'H_ORIGIN',callback_id:FINDER_SUBMIT,
        private_metadata:originToken,
        state:{values:stateFor('Focal Point','Kelvin Manufacturing','889')}
      }
    };
    const before=posted.length;
    const submitted=await handleMeetingFinderImmediateInteraction(publicSubmit,env,
      {waitUntil:p=>queued.push(p)});
    assert.equal(submitted.handled,true);
    assert.deepEqual(submitted.responseBody,{});
    await Promise.all(queued.splice(0));
    assert.equal(posted.length,before+1);
    assert.equal(posted.at(-1).channel,originChannel);
    assert.match(posted.at(-1).text,/Response ID: 889/);
    assert.match(posted.at(-1).text,/Company Name: Focal Point/);
    assert.match(posted.at(-1).text,/Prospect Company: Kelvin Manufacturing/);
    assert.doesNotMatch(posted.at(-1).text,/Verified D1 call summary|Verified D1 recording/);
    assert.equal(posted.at(-1).blocks[1].elements[0].type,'static_select');
    // The earlier full/recording requests still went only to the private DM.
    assert.equal(posted[0].channel,'D_DM');
    assert.equal(posted[1].channel,'D_DM');
  } finally { globalThis.fetch=oldFetch; }
});


test('Find meeting slash opens today in CT and changing date reloads verified dropdowns',async()=>{
  const env=makeEnv(),queued=[],calls=[],readDates=[];
  const today=todayKeyInZone('America/Chicago',Date.now());
  const tomorrow=addDays(today,1);
  const emptyDate=addDays(today,2);
  const source=[
    {id:'950',account:'Corey Associates',company_name:'TISCH Environmental',
      prospect_name:'Ben Lockwood',actual_date:today,meeting_datetime_ct:today+'T10:30:00'},
    {id:'964',account:'EVCO',company_name:'Orthofix',
      prospect_name:'Morgan Parker',actual_date:tomorrow,meeting_datetime_ct:tomorrow+'T10:00:00'}
  ];
  env.CHUCK_DATA_DB={
    prepare(sql){
      return {params:[],bind(...args){this.params=args;return this;},
        async all(){
          if(sql.includes('FROM qfr_refresh_runs AS r')) return {results:[{
            run_id:'LIVE',completed_at:new Date().toISOString(),rows_inserted:2,rows_updated:0
          }]};
          if(sql.includes("WHERE status = 'Running'")) return {results:[]};
          if(sql.includes('COUNT(*) AS n')) return {results:[{n:2}]};
          if(sql.includes("WHERE record_type = 'Meeting' AND SUBSTR(COALESCE(")){
            readDates.push(this.params[0]);
            return {results:source.filter(row=>String(row.meeting_datetime_ct||row.actual_date).slice(0,10)===this.params[0])};
          }
          throw new Error('Unexpected test SQL: '+sql.slice(0,90));
        }
      };
    }
  };
  const oldFetch=globalThis.fetch;
  globalThis.fetch=async(url,opts={})=>{
    const method=String(url).split('/').at(-1);
    const body=JSON.parse(opts.body||'{}');
    calls.push({method,body});
    if(method==='views.open') return new Response(JSON.stringify({
      ok:true,view:{id:'V_FINDER_TEST',hash:'H0'}
    }),{status:200});
    if(method==='views.update') return new Response(JSON.stringify({ok:true}),{status:200});
    throw new Error('Unexpected Slack API '+String(url));
  };
  const context={waitUntil:p=>queued.push(p)};
  try {
    const form=new URLSearchParams({command:'/find-meeting',user_id:'U_REQUESTER',
      channel_id:'D_DM',team_id:'T_TEAM',trigger_id:'trigger-123'});
    const opened=await openFindMeetingSlashCommand(form,env,context);
    assert.equal(opened.ok,true);
    assert.equal(readDates.length,0,'opening modal should not wait on D1');
    const openCall=calls.find(call=>call.method==='views.open');
    assert.ok(openCall);
    const token=openCall.body.view.private_metadata;
    assert.match(token,/^[0-9a-f-]{36}$/i);
    assert.equal(openCall.body.view.blocks[0].accessory.action_id,FINDER_DATE_CHANGE);
    assert.ok(openCall.body.view.blocks[0].text.text.includes(today));
    assert.equal(openCall.body.view.submit,undefined,'loading cannot submit an old record');
    await Promise.all(queued.splice(0));
    assert.deepEqual(readDates,[today]);
    const latest=()=>calls.filter(call=>call.method==='views.update').at(-1).body.view;
    let view=latest();
    assert.equal(view.blocks[0].accessory.action_id,FINDER_DATE_CHANGE);
    assert.ok(view.blocks.some(block=>block.block_id===FINDER_CLIENT));
    assert.deepEqual(view.blocks.find(block=>block.block_id===FINDER_CLIENT).element.options.map(x=>x.value),['Corey Associates']);
    const interact=(actionId,action,values={})=>{
      const payload=buttonPayload(actionId,'');
      payload.actions=[{action_id:actionId,action_ts:'200.1',...action}];
      payload.view={id:'V_FINDER_TEST',hash:'H0',private_metadata:token,state:{values}};
      return payload;
    };
    const show=await handleMeetingFinderImmediateInteraction(interact(FINDER_DATE_CHANGE,{}),env,context);
    assert.equal(show.handled,true);
    await Promise.all(queued.splice(0));
    view=latest();
    assert.equal(view.blocks[0].accessory.type,'datepicker');
    assert.equal(view.blocks[0].accessory.initial_date,today);

    const changed=await handleMeetingFinderImmediateInteraction(
      interact(FINDER_DATE_PICK,{selected_date:tomorrow}),env,context);
    assert.equal(changed.handled,true);
    await Promise.all(queued.splice(0));
    assert.deepEqual(readDates,[today,tomorrow]);
    view=latest();
    assert.ok(view.blocks[0].text.text.includes(tomorrow));
    assert.deepEqual(view.blocks.find(block=>block.block_id===FINDER_CLIENT).element.options.map(x=>x.value),['EVCO']);
    assert.equal(view.blocks.some(block=>JSON.stringify(block).includes('Corey Associates')),false);

    await handleMeetingFinderImmediateInteraction(interact(FINDER_CLIENT,
      {selected_option:{value:'EVCO'}}),env,context);
    await Promise.all(queued.splice(0));
    view=latest();
    assert.deepEqual(view.blocks.find(block=>block.block_id===FINDER_PROSPECT).element.options.map(x=>x.value),['Orthofix']);

    const beforeDenied=calls.length;
    await handleMeetingFinderImmediateInteraction({
      ...interact(FINDER_DATE_PICK,{selected_date:emptyDate}),user:{id:'U_OTHER'}
    },env,context);
    await Promise.all(queued.splice(0));
    assert.equal(calls.length,beforeDenied,'other users cannot change requester modal');
    assert.deepEqual(readDates,[today,tomorrow]);

    await handleMeetingFinderImmediateInteraction(interact(FINDER_DATE_PICK,
      {selected_date:'2026-02-30'}),env,context);
    await Promise.all(queued.splice(0));
    assert.deepEqual(readDates,[today,tomorrow],'invalid calendar date is rejected');
    await handleMeetingFinderImmediateInteraction(interact(FINDER_DATE_PICK,
      {selected_date:emptyDate}),env,context);
    await Promise.all(queued.splice(0));
    view=latest();
    assert.ok(view.blocks[0].text.text.includes(emptyDate));
    assert.equal(view.blocks[0].accessory.action_id,FINDER_DATE_CHANGE);
    assert.equal(view.blocks.some(block=>block.block_id===FINDER_CLIENT),false);
    assert.equal(view.submit,undefined);
    assert.deepEqual(readDates,[today,tomorrow,emptyDate]);
  } finally {globalThis.fetch=oldFetch;}
});

test('Find meeting date header stays usable with zero meetings and existing options remain',()=>{
  const empty=buildFinderView([],'session','','','',{date:'2026-11-11'});
  assert.equal(empty.blocks[0].accessory.action_id,FINDER_DATE_CHANGE);
  assert.equal(empty.submit,undefined);
  const current=buildFinderView(rows,'session','Focal Point','','',{date:'2026-11-06'});
  assert.equal(current.blocks.find(block=>block.block_id===FINDER_CLIENT).element.initial_option.value,'Focal Point');
  assert.ok(current.blocks.some(block=>block.block_id===FINDER_PROSPECT));
});

test('company rollout lets any requester find meetings in approved channels without an org role',async()=>{
  const env=makeEnv(),calls=[],queued=[],queries=[];
  const allowed=['C0C99QFK6TY','C0BHCU4DH4L'];
  env.CHUCK_QBO_COMPANY_ROLLOUT_ENABLED='true';
  env.CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID=allowed[0];
  env.CHUCK_QBO_OPS_CHANNEL_ID=allowed[1];
  env.CHUCK_DATA_DB={
    prepare(sql){
      queries.push(sql);
      assert.equal(sql.includes('org_people'),false,'Finder must not require org role lookup');
      assert.equal(sql.includes('sdr_reporting_mapping'),false,
        'Finder must not require SDR mapping lookup');
      return {params:[],bind(...args){this.params=args;return this;},
        async all(){
          if(sql.includes('FROM qfr_refresh_runs AS r'))
            return {results:[{run_id:'RUN_APPROVED',completed_at:new Date().toISOString(),
              rows_inserted:1,rows_updated:0}]};
          if(sql.includes("WHERE status = 'Running'"))return {results:[]};
          if(sql.includes('COUNT(*) AS n'))return {results:[{n:1}]};
          if(sql.includes("WHERE record_type = 'Meeting' AND SUBSTR(COALESCE(")){
            return {results:[{id:'997',account:'Acro',company_name:'Test company',
              prospect_name:'Test prospect',
              actual_date:todayKeyInZone('America/Chicago',Date.now()),
              meeting_datetime_ct:todayKeyInZone('America/Chicago',Date.now())+'T10:00:00'}]};
          }
          throw Error('Unexpected Finder SQL '+sql.slice(0,110));
        }
      };
    }
  };
  const original=globalThis.fetch;
  globalThis.fetch=async(url,options={})=>{
    const method=String(url).split('/').at(-1);
    calls.push({method,body:JSON.parse(options.body||'{}')});
    if(method==='views.open')return new Response(JSON.stringify({
      ok:true,view:{id:'V_ROLELESS',hash:'H0'}}),{status:200});
    if(method==='views.update')return new Response(JSON.stringify({ok:true}),{status:200});
    throw Error('Unexpected Slack API '+method);
  };
  const ctx={waitUntil(promise){queued.push(promise)}};
  try{
    for(const channel of allowed){
      const requester='U_NO_ROLE';
      const form=new URLSearchParams({command:'/find-meeting',user_id:requester,
        channel_id:channel,team_id:'T_TEAM',trigger_id:'trigger.123'});
      const before=calls.filter(x=>x.method==='views.open').length;
      assert.deepEqual(await openFindMeetingSlashCommand(form,env,ctx),{ok:true});
      assert.equal(calls.filter(x=>x.method==='views.open').length,before+1);
      await Promise.all(queued.splice(0));
      const opened=calls.filter(x=>x.method==='views.open').at(-1).body.view;
      const token=opened.private_metadata;
      const event={type:'block_actions',user:{id:requester},team:{id:'T_TEAM'},
        channel:{id:channel},view:{id:'V_ROLELESS',hash:'H0',
          callback_id:FINDER_SUBMIT,private_metadata:token,state:{values:{}}},
        actions:[{action_id:FINDER_DATE_CHANGE,action_ts:'101.1'}]};
      const updates=calls.filter(x=>x.method==='views.update').length;
      const ack=await handleMeetingFinderImmediateInteraction(event,env,ctx);
      assert.equal(ack.handled,true);
      await Promise.all(queued.splice(0));
      assert.equal(calls.filter(x=>x.method==='views.update').length,updates+1,
        'Role-free requester must be able to continue using their modal');
      const otherUser={...event,user:{id:'U_OTHER'}};
      const beforeDenied=calls.length;
      await handleMeetingFinderImmediateInteraction(otherUser,env,ctx);
      await Promise.all(queued.splice(0));
      assert.equal(calls.length,beforeDenied,'Other users cannot reuse finder sessions');
      const otherChannel={...event,channel:{id:'C0BH0D13GQK'}};
      await handleMeetingFinderImmediateInteraction(otherChannel,env,ctx);
      await Promise.all(queued.splice(0));
      assert.equal(calls.length,beforeDenied,'Finder action stays bound to approved channel');
    }
    for(const channel of ['C0BH0D13GQK','D1234567890']){
      const before=calls.length;
      const denied=await openFindMeetingSlashCommand(new URLSearchParams({
        command:'/find-meeting',user_id:'U_NO_ROLE',channel_id:channel,
        team_id:'T_TEAM',trigger_id:'trigger.124'
      }),env,ctx);
      assert.equal(denied.ok,false);
      assert.match(denied.error,/meeting-confirmations.*ops-meetings/);
      assert.equal(calls.length,before,'No Slack modal may open outside approved channels');
    }
    assert.ok(queries.length>0,'Authorized lookup still uses verified D1 snapshot');
    assert.ok(queries.every(sql=>/^\s*SELECT\b/i.test(sql)),
      'Read-only meeting finder must not write records');
  }finally{globalThis.fetch=original;}
});
