import assert from 'node:assert/strict';
import { makeLiveHarness3916, build3916Snapshot, joined3916, fakeDurableNamespace3916 } from './live-harness-3.9.16.mjs';
import { createQueryPlan } from '../src/intelligence/queryPlan.js';
import { compileStatusIntent } from '../src/core/statusIntentCompiler.js';
import { commitConversationAnswerPointer } from '../src/memory/conversation.js';
import {
  buildDmConflictSummaryWithEscalations,
  handleMeetingStatusInteraction,
  loadMeetingStatusEscalation,
  MEETING_STATUS_ACTION_REQUEST_ATL_UPDATE
} from '../src/features/meetingStatusCheck.js';
import { advertisedHelpExamples } from '../src/core/capabilityRegistry.js';

const checks=[];
async function check(name,fn){try{await fn();checks.push({name,pass:true});console.log(`PASS ${name}`);}catch(error){checks.push({name,pass:false,error:error?.stack||String(error)});console.error(`FAIL ${name}\n${error?.stack||error}`);}}

function steveSnapshot(){
  const s=build3916Snapshot();
  s.organization.roleMembers.APM=[...new Set([...(s.organization.roleMembers.APM||[]),'Steve'])];
  s.organization.roleAliases.APM={...(s.organization.roleAliases.APM||{}),Steve:'Steve'};
  s.organization.actors=[...(s.organization.actors||[]),{memberId:'USTEVE',name:'Steve',roles:['APM'],roleNames:{APM:['Steve']},ownedAccounts:['Zero Account']}];
  s.organization.accountOwnership['zero account']={...(s.organization.accountOwnership['zero account']||{}),apm:{account:'Zero Account',owner:'Steve',memberId:'USTEVE'}};
  return s;
}

await check('immutable typed QueryPlan',async()=>{
  const plan=createQueryPlan({question:'test',datasets:['meeting'],scope:{filters:[{field:'outcome',operator:'eq',value:'Cancelled'}]},metrics:[{name:'count',operation:'count'}]});
  assert.equal(Object.isFrozen(plan),true);
  assert.equal(Object.isFrozen(plan.scope),true);
  assert.equal(Object.isFrozen(plan.scope.filters),true);
  assert.throws(()=>{plan.scope.filters.push({field:'x'});},TypeError);
});

await check('3.9.16 status route is intentionally superseded by 3.9.25 canonical No Show rule',async()=>{
  const c=compileStatusIntent('Show only cancelled meetings this week');
  assert.deepEqual(c.filters.map(x=>[x.field,x.value]),[['outcome','No Show'],['raw_verdict_family','CANCELLED']]);
});

await check('Why and Audit stay bound to displayed AnswerEnvelope',async()=>{
  const h=makeLiveHarness3916(); const ch='D3916-PROV';
  const answer=await h.send('This month QBOs',{channel:ch,messageTs:'9160.100'});
  const why=await h.send('Why?',{channel:ch,messageTs:'9160.101'});
  const audit=await h.send('audit this answer',{channel:ch,messageTs:'9160.102'});
  assert.ok(answer.posts.length===1);
  const whyText=joined3916(why); const auditText=joined3916(audit);
  const answerId=whyText.match(/Answer ID:\s*(ans_[a-z0-9]+)/i)?.[1];
  assert.ok(answerId,whyText);
  assert.match(whyText,/Intent:\s*Qbo Summary/i);
  assert.match(whyText,/Evidence:\s*[1-9]\d* retained Response IDs/i);
  assert.match(auditText,new RegExp(`Answer ID: ${answerId}`,'i'));
  assert.match(auditText,/Intent:\s*qbo_summary/i);
  assert.match(auditText,/Invariant:\s*PASS/i);
  assert.doesNotMatch(auditText,/eligibleRecordCount:\s*0\b/i);
});

await check('public human thread reply is accepted without a new @mention',async()=>{
  const h=makeLiveHarness3916(); const ch='C3916-THREAD';
  await h.send('<@UCHUCK> This month QBOs',{channel:ch,channelType:'channel',type:'app_mention',messageTs:'9160.200'});
  const child=await h.send('last month',{channel:ch,channelType:'channel',type:'message',threadTs:'9160.200',messageTs:'9160.201'});
  assert.equal(child.plans[0]?.intent,'qbo_summary');
  assert.equal(child.plans[0]?.period?.startDate,'2026-08-01');
  assert.ok(child.posts.length===1);
});

await check('thread state forks from exact parent and does not overwrite root',async()=>{
  const h=makeLiveHarness3916(); const ch='D3916-FORK';
  const root=await h.send('Ojas QBOs last month',{channel:ch,messageTs:'9160.300'});
  const thread=await h.send('this month',{channel:ch,threadTs:'9160.300',messageTs:'9160.301'});
  const again=await h.send('Again',{channel:ch,messageTs:'9160.302'});
  assert.equal(root.plans[0]?.period?.startDate,'2026-08-01');
  assert.equal(thread.plans[0]?.period?.startDate,'2026-09-01');
  assert.equal(joined3916(again),joined3916(root));
});

await check('out-of-order older completion cannot replace newer lastAnswerId',async()=>{
  const namespace=fakeDurableNamespace3916();
  const context={env:{CONVERSATION_STATE:namespace},teamId:'T3916',channelId:'D3916-ORDER',userId:'U1',actorId:'U1',threadTs:'',messageTs:'200',conversationKey:'D3916-ORDER:root:U1'};
  await commitConversationAnswerPointer(context,{answerId:'ans_new',planId:'plan_new',requestMessageTs:'200',intent:'qbo_summary'});
  await commitConversationAnswerPointer({...context,messageTs:'100'},{answerId:'ans_old',planId:'plan_old',requestMessageTs:'100',intent:'account_list'});
  const memories=[...namespace.inspect().values()].map(v=>v.memory).filter(Boolean);
  const current=memories.find(m=>m.conversationKey==='D3916-ORDER:root:U1');
  assert.equal(current?.lastAnswerId,'ans_new');
  assert.equal(current?.activePlanId,'plan_new');
});

await check("Help-advertised Steve zero-QBO query uses ownership population",async()=>{
  const r=await makeLiveHarness3916(steveSnapshot()).send("show Steve's accounts with zero QBOs this month",{channel:'D3916-ZERO'});
  assert.equal(r.plans[0]?.intent,'universal_analysis');
  assert.deepEqual(r.plans[0]?.analysis?.ownerFilters?.apm,['Steve']);
  assert.equal(r.plans[0]?.analysis?.includeZero,true);
  assert.match(joined3916(r),/Zero Account/i);
  assert.match(joined3916(r),/0 QBOs/i);
});

await check('single fuzzy candidate wording never says multiple',async()=>{
  const r=await makeLiveHarness3916().send('Ojxz QBOs this month',{channel:'D3916-FUZZY'});
  const text=joined3916(r);
  assert.match(text,/possible match:\s*Ojas Singh/i);
  assert.doesNotMatch(text,/multiple/i);
});

await check('DM status escalation uses compact server-side Block Kit value',async()=>{
  const h=makeLiveHarness3916();
  const conflict={
    row:{responseId:'339',account:'Orion',company:'Cook Compression',actualDate:'2026-09-11',verdict:'Reschedule Pending',event:'Rescheduled'},
    status:{dataQualityReason:'RESCHEDULE_PENDING_WITH_STALE_ACTUAL_DATE',needsVerdictUpdate:true},
    atl:{name:'ATL One',slackId:'UATL1'}
  };
  const context={env:h.env,userId:'U0AVDCE4CNB',actorId:'U0AVDCE4CNB'};
  const message=await buildDmConflictSummaryWithEscalations([conflict],context);
  const button=message.blocks.flatMap(b=>b.elements||[]).find(e=>e.action_id===MEETING_STATUS_ACTION_REQUEST_ATL_UPDATE);
  assert.ok(button);
  assert.match(button.value,/^esc_[a-z0-9_]+$/i);
  assert.doesNotMatch(button.value,/\{|responseId|Orion/i);
  const stored=await loadMeetingStatusEscalation(h.env,button.value);
  assert.equal(stored.responseId,'339');
  assert.equal(stored.requesterSlackId,'U0AVDCE4CNB');
  let dm=null; let ack='';
  const handled=await handleMeetingStatusInteraction({actions:[{action_id:MEETING_STATUS_ACTION_REQUEST_ATL_UPDATE,value:button.value}],user:{id:'U0AVDCE4CNB'},channel:{id:'D3916-STATUS'}},h.env,{
    sendDirectMessage:async(_env,user,text)=>{dm={user,text};return{ok:true};},
    postSlackEphemeral:async(_token,_channel,_user,text)=>{ack=text;return{ok:true};}
  });
  assert.equal(handled,true);
  assert.equal(dm?.user,'UATL1');
  assert.match(dm?.text,/Response ID:\s*339/i);
  assert.match(ack,/Sent the meeting-status update request/i);
});

await check('Universal metric transformation preserves SDR group and August period',async()=>{
  const h=makeLiveHarness3916(); const ch='D3916-TRANSFORM';
  await h.send('Show me all SDRs and their average TL Rating for August 2026, lowest to highest.',{channel:ch});
  const r=await h.send('Now rank them by QBOs.',{channel:ch});
  assert.equal(r.plans[0]?.intent,'universal_analysis');
  assert.equal(r.plans[0]?.analysis?.groupBy,'sdr');
  assert.equal(r.plans[0]?.period?.startDate,'2026-08-01');
  assert.ok(r.plans[0]?.analysis?.metrics?.includes('qbo_total'));
  assert.equal(r.plans[0]?.clarification,null);
});

await check('Help capability registry exposes all 10 gated categories',async()=>{
  const examples=advertisedHelpExamples();
  assert.ok(examples.some(x=>x.command==="show Steve's accounts with zero QBOs this month"));
  const h=makeLiveHarness3916();
  for(let i=1;i<=10;i++){
    const r=await h.send(`Help${i}`,{channel:`D3916-HELP-${i}`});
    assert.ok(r.posts.length===1,`Help${i} missing response`);
    assert.match(joined3916(r),/CHUCK HELP/i);
  }
});

await check('controlled 10-request burst has no silent drops',async()=>{
  const h=makeLiveHarness3916();
  const texts=[
    'Give me the total QBO achievement count for September 2026.',
    'Give me the total QBO achievement count for September 2026.',
    'Give me the total QBO achievement count for September 2026.',
    'Show me all SDRs with average TL Rating at least 3 in August 2026.',
    'Show me all SDRs with average TL Rating at least 3 in August 2026.',
    'accounts list','Who owns Lethbridge?','Show Response ID 417','Cleaner status','Ojas buying signals this month'
  ];
  const runs=await Promise.all(texts.map((text,i)=>h.send(text,{channel:`D3916-BURST-${i}`,eventId:`E3916-BURST-${i}`,messageTs:`9161.${100+i}`,clientMsgId:`M3916-${i}`})));
  assert.equal(runs.length,10);
  assert.equal(runs.filter(r=>r.posts.length>0).length,10);
});

await check('learning still records correction evidence without changing business rules',async()=>{
  const h=makeLiveHarness3916(); const ch='D3916-LEARN';
  await h.send('Ojas QBOs this month',{channel:ch});
  await h.send('not QBOs, meetings',{channel:ch});
  const learning=[...h.namespace.inspect().entries()].find(([k])=>k.includes('learning:global'))?.[1]?.learning;
  assert.ok((learning?.observations||[]).length>0);
  assert.ok((learning?.feedbackEvents||[]).length>0);
});

const passed=checks.filter(x=>x.pass).length;
const failed=checks.length-passed;
const output={baseline:'3.9.16',suite:'3.9.25web-backward-compatibility',passed,failed,total:checks.length,score:Number((passed/checks.length*100).toFixed(1)),checks};
console.log(JSON.stringify(output,null,2));
if(failed) process.exitCode=1;
