import assert from 'node:assert/strict';
import test from 'node:test';
import {
  QBO_APPROVE_ACTION,QBO_REJECT_ACTION,QBO_RATE_ACTION,
  QBO_DECISION_CALLBACK,QBO_RATE_CALLBACK,QBO_DECISION_PENDING_ACTION,
  buildQboCard,buildQboReviewModal,parseQboReviewModal,validateApprovalSdrFollowup
} from '../src/features/qbo-intake/approvalViews.js';
import {
  reviewPermission,resolveAtlChannel,handleQboReviewInteraction,
  routeQboIntake,distributeApprovedOpsRecording,finalizeQboDecisionNotifications,postQboKudos,sdrDisplayName,notifyQboPendingClientInvitation
} from '../src/features/qbo-intake/approvalWorkflow.js';
import {decideQboMeeting,getQboRating,rateQboMeeting} from '../src/features/qbo-intake/approvalStore.js';
import {qboRecordingFilename} from '../src/features/qbo-intake/recordingNaming.js';
import {qboNotificationTarget} from '../src/features/qbo-intake/notificationRouting.js';
import {qboOpsInvocationAllowed,qboMeetingFinderInvocationAllowed} from '../src/features/qbo-intake/commandAccess.js';
import {postLegacyOutcomeNotification} from '../src/features/qbo-intake/opsMeetingUpdate.js';
import {handleRequestPipelineMessage} from '../src/infrastructure/requestPipeline.js';

const row=()=>({
  submission_id:'11111111-1111-4111-8111-111111111111',response_id:'CHQ-11111111-1111-4111-8111-111111111111',
  source_channel_id:'C0CGFMA9E4E',sdr_member_id:'U_SDR_TEST',
  atl_member_id:'U_ATL_TEST',tl_member_id:'U_TL_ASSIGNED',
  qbo_type:'Meeting',account:'Bremer',company_name:'Example Mfg',prospect_name:'Alex',
  prospect_email:'alex@example.invalid',source:'Email',booked_date:'2026-11-12',
  actual_date:'2026-11-19',meeting_time:'10:00',time_zone:'America/Chicago',
  call_summary:'An initial discussion about production parts',
  call_recording_url:'https://recordings.example.invalid/123',
  call_recording_file_id:null,sdr_rating:4,approval_status:'PENDING'
});
function fakeEnv({triggerMirrorChanges=false}={}){
  let submission=row();
  const people={
    U_TL_OTHER:{member_id:'U_TL_OTHER',name:'Another TL',team:'SDR',role:'TL',active:1},
    U_TL_ASSIGNED:{member_id:'U_TL_ASSIGNED',name:'Assigned TL',team:'SDR',role:'TL',active:1},
    U_ATL_TEST:{member_id:'U_ATL_TEST',name:'Assigned ATL',team:'SDR',role:'ATL',active:1},
    U_ATL_OTHER:{member_id:'U_ATL_OTHER',name:'Other ATL',team:'SDR',role:'ATL',active:1},
    U_COE_TL:{member_id:'U_COE_TL',name:'COE TL',team:'COE',role:'COE_TL',active:1}
  };
  const events=new Map();
  const tasks=[];
  const runSql=async(sql,args)=>{
    if(sql.startsWith('INSERT OR IGNORE INTO chuck_meeting_ops_followups')){
      tasks.push({sql,args});return {meta:{changes:1}};
    }
    if(sql.startsWith('INSERT OR IGNORE INTO qbo_intake_events')){
      const fromSelect=sql.includes('SELECT ?');
      const [id]=args;
      if(events.has(id))return {meta:{changes:0}};
      if(fromSelect&&submission.approval_status!=='PENDING')return {meta:{changes:0}};
      if(fromSelect){
        if(sql.includes("'RATED'")){
          events.set(id,{event_id:id,submission_id:submission.submission_id,event_type:'RATED',
            actor_member_id:args[1],happened_at:args[2],details_json:args[3]});
        }else{
          events.set(id,{event_id:id,submission_id:submission.submission_id,
            event_type:args[1],actor_member_id:args[2],happened_at:args[3],details_json:args[4]});
        }
      }else{
        events.set(id,{event_id:id,submission_id:args[1],event_type:args[2],
          actor_member_id:'CHUCK_SYSTEM',happened_at:args[3],details_json:args[4]});
      }
      return {meta:{changes:triggerMirrorChanges?2:1}};
    }
    if(sql.startsWith('UPDATE qbo_intake_events')){
      const e=events.get(args[2]);if(!e)return {meta:{changes:0}};
      if(sql.includes('AND details_json=?')&&e.details_json!==args[3])return {meta:{changes:0}};
      e.details_json=args[0];e.happened_at=args[1];
      return {meta:{changes:triggerMirrorChanges?2:1}};
    }
    if(sql.startsWith('UPDATE qbo_intake_submissions')){
      if(submission.approval_status!=='PENDING')return {meta:{changes:0}};
      submission.approval_status=args[0];return {meta:{changes:1}};
    }
    throw Error('Unhandled mock SQL run: '+sql);
  };
  const db={
    prepare(sql){let args=[];return{
      bind(...a){args=a;return this},
      async first(){
        if(sql.includes('FROM org_people'))return people[args[0]]||null;
        if(sql.includes('FROM qbo_intake_submissions'))return submission;
        if(sql.includes('FROM qbo_intake_events')){
          if(sql.includes("event_type='RATED'")){
            const rated=[...events.values()].filter(e=>e.event_type==='RATED').at(-1);
            return rated||null;
          }
          return events.get(args[0])||null;
        }
        throw Error('Unhandled mock SQL first: '+sql);
      },
      async run(){return runSql(sql,args)}
    }},
    async batch(stmts){const r=[];for(const stmt of stmts)r.push(await stmt.run());return r}
  };
  const env={
    CHUCK_DATA_DB:db,SLACK_BOT_TOKEN:'test',
    CHUCK_QBO_REVIEW_ENABLED:'true',CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C0CGFMA9E4E',
    CHUCK_QBO_ATL_CHANNELS_JSON:JSON.stringify({U_ATL_TEST:'C0BLP1GCSE6'}),
    CHUCK_QBO_APPROVAL_CHANNEL_ID:'C0BLHNCKE78',
    CHUCK_QBO_OPS_CHANNEL_ID:'C0BHCU4DH4L',
    CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID:'C0C99QFK6TY',
    CHUCK_QBO_PEDRO_MEMBER_ID:'U0B07Q1JREX',CHUCK_QBO_VIKTOR_MEMBER_ID:'U0C0FJBDRGC'
  };
  return {env,get row(){return submission},events,people,tasks};
}
test('Independent bridge switches redirect only outbound notifications, not command authorizations',()=>{
 const {env}=fakeEnv();
 env.CHUCK_QBO_NOTIFICATION_BRIDGE_CHANNEL_ID='C0BH0D13GQK';
 env.CHUCK_QBO_COMPANY_ROLLOUT_ENABLED='true';
 assert.equal(qboNotificationTarget(env,'ops'),'C0BHCU4DH4L');
 assert.equal(qboNotificationTarget(env,'confirmations'),'C0C99QFK6TY');
 env.CHUCK_QBO_OPS_TO_BRIDGE_ENABLED='true';
 assert.equal(qboNotificationTarget(env,'ops'),'C0BH0D13GQK');
 assert.equal(qboNotificationTarget(env,'confirmations'),'C0C99QFK6TY');
 env.CHUCK_QBO_CONFIRMATIONS_TO_BRIDGE_ENABLED='true';
 assert.equal(qboNotificationTarget(env,'confirmations'),'C0BH0D13GQK');
 assert.equal(qboOpsInvocationAllowed(env,'C0BHCU4DH4L'),true);
 assert.equal(qboMeetingFinderInvocationAllowed(env,'C0C99QFK6TY'),true);
 assert.equal(qboOpsInvocationAllowed(env,'C0BH0D13GQK'),false);
 assert.equal(qboMeetingFinderInvocationAllowed(env,'C0BH0D13GQK'),false);
 env.CHUCK_QBO_NOTIFICATION_BRIDGE_CHANNEL_ID='invalid';
 assert.equal(qboNotificationTarget(env,'ops'),'C0BHCU4DH4L');
 assert.equal(qboNotificationTarget(env,'confirmations'),'C0C99QFK6TY');
 assert.throws(()=>qboNotificationTarget(env,'unknown'),/Unknown QBO notification/);
});

test('Optional bridge sends OPS handoff and PM invitation to bridge, preserving original approval channel',async()=>{
 const db=fakeEnv(),posts=[],old=global.fetch;
 db.row.response_id='A3';
 db.env.CHUCK_QBO_NOTIFICATION_BRIDGE_CHANNEL_ID='C0BH0D13GQK';
 db.env.CHUCK_QBO_OPS_TO_BRIDGE_ENABLED='true';
 db.env.CHUCK_QBO_CONFIRMATIONS_TO_BRIDGE_ENABLED='true';
 db.env.CHUCK_REQUEST_PIPELINE={async send(){return true}};
 global.fetch=async(url,init)=>{
  const u=String(url);if(!u.endsWith('chat.postMessage'))throw Error('Unexpected API '+u);
  const data=JSON.parse(init.body);posts.push(data);
  return new Response(JSON.stringify({ok:true,ts:'1795443000.'+String(posts.length).padStart(6,'0')}),{status:200});
 };
 try{
  const result=await decideQboMeeting(db.env,{row:db.row,actorId:'U_TL_OTHER',actorRole:'TL',
   decision:'APPROVED',rating:4,clientInvited:'PM_WILL_DECIDE'});
  assert.equal(result.applied,true);
  await finalizeQboDecisionNotifications(db.env,db.row.response_id);
  await finalizeQboDecisionNotifications(db.env,db.row.response_id);
  const handoffs=posts.filter(x=>x.text?.includes('Approved Meeting — Ops Handoff'));
  const invites=posts.filter(x=>x.text?.includes('Client Calendar Invitation'));
  assert.equal(handoffs.length,1);
  assert.equal(invites.length,1);
  assert.equal(handoffs[0].channel,'C0BH0D13GQK');
  assert.equal(invites[0].channel,'C0BH0D13GQK');
  assert.equal(posts.filter(x=>['C0BHCU4DH4L','C0C99QFK6TY'].includes(x.channel)).length,0);
  const status=[...db.events.values()].filter(x=>
   ['DELIVERY_OPS_HANDOFF','DELIVERY_PM_CLIENT_INVITATION_CONFIRMATION'].includes(x.event_type));
  assert.equal(status.length,2);
  assert.ok(status.every(x=>JSON.parse(x.details_json).channel_id==='C0BH0D13GQK'));
 }finally{global.fetch=old}
});

test('Bridge switch also routes numeric QFR OPS outcome notification without changing QFR row',async()=>{
 const db=fakeEnv(),posts=[],old=global.fetch;
 db.env.CHUCK_QBO_NOTIFICATION_BRIDGE_CHANNEL_ID='C0BH0D13GQK';
 db.env.CHUCK_QBO_OPS_TO_BRIDGE_ENABLED='true';
 global.fetch=async(url,init)=>{
  posts.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ok:true,ts:'1795443000.000100'}),{status:200});
 };
 try{
  const id='1000',obj={...db.row,response_id:id};
  const r=await postLegacyOutcomeNotification(db.env,obj,{
   ok:true,already:false,eventId:'event-qa-1000',verdict:'Show',
   audit:{prospect_showed:1,client_showed:1,ops_rating:4,notes:'Test complete'}});
  assert.equal(r.sent,true);
  assert.equal(r.channel,'C0BH0D13GQK');
  assert.equal(posts.length,1);
  assert.equal(posts[0].channel,'C0BH0D13GQK');
 }finally{global.fetch=old}
});

test('Meeting has approval actions only in QBO Approval channel and rating action only at ATL',()=>{
  const meeting={...row(),sdr_member_id:'U123456789'};
  const approval=buildQboCard(meeting,{approval:true});
  assert.match(approval.text,/\*Booked Date:\* 2026-11-12/);
  assert.match(approval.blocks[0].text.text,/\*Booked Date:\* 2026-11-12\n\*Meeting date:\*/);
  assert.equal((approval.text.match(/\*Booked Date:\*/g)||[]).length,1);
  assert.deepEqual(approval.blocks[1].elements.map(e=>e.action_id),
    [QBO_APPROVE_ACTION,QBO_REJECT_ACTION,QBO_DECISION_PENDING_ACTION]);
  const atl=buildQboCard(meeting,{approval:false});
  assert.deepEqual(atl.blocks[1].elements.map(e=>e.action_id),[QBO_RATE_ACTION]);
  assert.doesNotMatch(atl.text,/Recording attachment|No recording was supplied/);
  assert.match(approval.text,/Recording attachment or link is in the thread/);
  assert.equal(buildQboCard(meeting,{approval:true,decision:'APPROVED'}).blocks.length,1);
  assert.equal(buildQboCard({...meeting,qbo_type:'RFQ',approval_status:'APPROVED'}).blocks.length,1);
  assert.match(buildQboCard({...meeting,company_name:'A<Bad>&'}).text,/A&lt;Bad&gt;&amp;/);
  assert.match(atl.text,/\*SDR:\* <@U123456789>/);
  const privateCard=buildQboCard(meeting,{approval:true,sdrDisplayName:'SDR Test'});
  assert.match(privateCard.text,/\*SDR:\* SDR Test/);
  assert.doesNotMatch(privateCard.text,/<@U123456789>/);
  const opsCard=buildQboCard(meeting,{decision:'APPROVED',mentionSdr:false,sdrDisplayName:'SDR Test'});
  assert.doesNotMatch(opsCard.text,/<@U123456789>/);
  const aCard=buildQboCard({...meeting,response_id:'A1'},{approval:true,sdrDisplayName:'SDR Test'});
  assert.match(aCard.text,/\*Response ID:\* A1/);
  assert.doesNotMatch(aCard.text,/CHUCK ID/);
  assert.match(approval.text,/\*CHUCK ID:\* CHQ-/); // historical unchanged
});
test('Approval modal requires rating; rejection requires reason; rating modal works for ATL',()=>{
  const m=row();
  const approve=buildQboReviewModal(m,'APPROVED',4);
  assert.equal(approve.callback_id,QBO_DECISION_CALLBACK);
  const ratingField=approve.blocks.find(block=>block.block_id==='rating');
  const inviteField=approve.blocks.find(block=>block.block_id==='client_invited');
  assert.equal(ratingField.element.initial_option.value,'4');
  assert.ok(inviteField);
  assert.equal(approve.blocks.some(b=>b.block_id==='sdr_followup_date'),false);
  assert.equal(approve.blocks.some(b=>b.block_id==='sdr_followup_time'),false);
  assert.ok(approve.blocks.find(b=>b.type==='context')?.elements?.[0]?.text.includes('automatically'));
  assert.equal(approve.blocks.filter(b=>b.type==='input').length,2);
  assert.deepEqual(inviteField.element.options.map(option=>[option.text.text,option.value]),[
    ['Yes','YES'],['No','NO'],['PM Will Decide','PM_WILL_DECIDE']]);
  const reject=buildQboReviewModal(m,'REJECTED');
  assert.equal(reject.blocks.at(-1).block_id,'reason');
  assert.equal(reject.blocks.at(-1).element.multiline,true);
  const rate=buildQboReviewModal(m,'RATED');
  assert.equal(rate.callback_id,QBO_RATE_CALLBACK);
  assert.equal(rate.blocks.some(block=>block.block_id==='client_invited'),false);
  assert.equal(reject.blocks.some(block=>block.block_id==='client_invited'),false);
  const parsed=parseQboReviewModal({
    view:{private_metadata:JSON.stringify({response_id:m.response_id,action:'APPROVED'}),
      state:{values:{rating:{rating:{selected_option:{value:'5'}}},
        client_invited:{client_invited:{selected_option:{value:'PM_WILL_DECIDE'}}}}}}
  });
  assert.deepEqual(parsed,{response_id:m.response_id,action:'APPROVED',rating:5,reason:'',clientInvited:'PM_WILL_DECIDE',sdrFollowupDate:'',sdrFollowupTime:''});
});
test('Every active SDR ATL/TL can rate, approve and reject regardless of hierarchy',async()=>{
  const {env,people}=fakeEnv(),m=row();
  assert.equal(await reviewPermission(env,'U_TL_OTHER',m,'APPROVED'),true);
  assert.equal(await reviewPermission(env,'U_TL_OTHER',m,'REJECTED'),true);
  assert.equal(await reviewPermission(env,'U_ATL_TEST',m,'RATED'),true);
  assert.equal(await reviewPermission(env,'U_ATL_TEST',m,'APPROVED'),true);
  assert.equal(await reviewPermission(env,'U_ATL_OTHER',m,'RATED'),true);
  assert.equal(await reviewPermission(env,'U_ATL_OTHER',m,'APPROVED'),true);
  assert.equal(await reviewPermission(env,'U_ATL_OTHER',m,'REJECTED'),true);
  assert.equal(await reviewPermission(env,'U_COE_TL',m,'APPROVED'),false);
  people.U_TL_OTHER.active=0;
  assert.equal(await reviewPermission(env,'U_TL_OTHER',m,'APPROVED'),false);
  people.U_ATL_OTHER.active=0;
  assert.equal(await reviewPermission(env,'U_ATL_OTHER',m,'APPROVED'),false);
  assert.equal(resolveAtlChannel(env,'U_ATL_TEST'),'C0BLP1GCSE6');
  assert.equal(resolveAtlChannel(env,'U_UNKNOWN'),'');
});
test('Rating audit and atomic first-TL decision preserve the real reviewer',async()=>{
  const db=fakeEnv();
  const rated=await rateQboMeeting(db.env,{row:db.row,actorId:'U_ATL_TEST',
    actorRole:'ATL',rating:4,viewId:'V_RATING'});
  assert.equal(rated.applied,true);
  assert.equal((await getQboRating(db.env,db.row.submission_id)).actor_member_id,'U_ATL_TEST');
  const decided=await decideQboMeeting(db.env,{row:db.row,actorId:'U_TL_OTHER',actorRole:'TL',
    decision:'APPROVED',rating:4,reason:'',ratedBy:'U_ATL_TEST',clientInvited:'YES'});
  assert.equal(decided.applied,true);
  assert.equal(db.row.approval_status,'APPROVED');
  assert.equal(decided.audit.rated_by_member_id,'U_ATL_TEST');
  assert.equal(decided.audit.reviewer_role,'TL');
  assert.equal(decided.audit.client_invited,'YES');
  const second=await decideQboMeeting(db.env,{row:db.row,actorId:'U_TL_ASSIGNED',actorRole:'TL',
    decision:'REJECTED',reason:'I disagree'});
  assert.equal(second.applied,false);
  assert.equal(db.row.approval_status,'APPROVED');
  const decisions=[...db.events.values()].filter(e=>e.event_type==='APPROVED'||e.event_type==='REJECTED');
  assert.equal(decisions.length,1);
});
test('Signed interaction opens approval for any active TL or ATL; rejects other teams',async()=>{
  const {env}=fakeEnv(),m=row(),requests=[],previous=global.fetch;
  global.fetch=async(url,init)=>{
    requests.push({url,body:JSON.parse(init.body)});
    return new Response(JSON.stringify({ok:true}),{status:200});
  };
  try{
    const action=await handleQboReviewInteraction({type:'block_actions',user:{id:'U_TL_OTHER'},
      trigger_id:'123.trigger',actions:[{action_id:QBO_APPROVE_ACTION,value:m.response_id}]},env);
    assert.equal(action.handled,true);
    assert.ok(requests[0].url.endsWith('/views.open'));
    assert.equal(requests[0].body.view.callback_id,QBO_DECISION_CALLBACK);
    assert.ok(requests[0].body.view.blocks.some(b=>b.block_id==='client_invited'));
    assert.equal(requests[0].body.view.blocks.some(b=>b.block_id==='sdr_followup_date'),false);
    assert.equal(requests[0].body.view.blocks.some(b=>b.block_id==='sdr_followup_time'),false);
    assert.equal(requests[0].body.view.blocks.at(-1).type,'context');
    requests.length=0;
    const atl=await handleQboReviewInteraction({type:'block_actions',user:{id:'U_ATL_TEST'},
      trigger_id:'123.trigger',actions:[{action_id:QBO_APPROVE_ACTION,value:m.response_id}]},env);
    assert.equal(atl.handled,true);
    assert.equal(requests.filter(e=>e.url.endsWith('/views.open')).length,1);
    requests.length=0;
    const unpermitted=await handleQboReviewInteraction({type:'block_actions',user:{id:'U_COE_TL'},
      trigger_id:'123.trigger',actions:[{action_id:QBO_APPROVE_ACTION,value:m.response_id}]},env);
    assert.equal(unpermitted.handled,true);
    assert.equal(requests.filter(e=>e.url.endsWith('/views.open')).length,0);
  }finally{global.fetch=previous}
});
test('Cards, recording links and decision fan-out use exact channels and skip absent Kudos',async()=>{
  const db=fakeEnv(),posts=[],updates=[],previous=global.fetch;
  db.row.sdr_member_id='U123456789';
  db.people.U123456789={member_id:'U123456789',name:'Test SDR',team:'SDR',role:'SDR',active:1};
  global.fetch=async(url,init)=>{
    const body=JSON.parse(init.body);
    if(url.endsWith('chat.postMessage'))posts.push(body);
    else if(url.endsWith('chat.update'))updates.push(body);
    else throw Error('unexpected mock Slack request '+url);
    return new Response(JSON.stringify({ok:true,ts:String(1700000000+posts.length)+'.000001'}),{status:200});
  };
  try{
    const result=await routeQboIntake(db.env,db.row.response_id);
    assert.equal(result.ok,true);
    assert.deepEqual(posts.filter(p=>!p.thread_ts).map(p=>p.channel).sort(),
      ['C0BLP1GCSE6','C0BLHNCKE78'].sort());
    const atlCard=posts.find(p=>p.channel==='C0BLP1GCSE6'&&!p.thread_ts);
    const approvalCard=posts.find(p=>p.channel==='C0BLHNCKE78'&&!p.thread_ts);
    assert.match(atlCard.text,/\*SDR:\* <@U123456789>/);
    assert.doesNotMatch(approvalCard.text,/<@U123456789>/);
    assert.match(approvalCard.text,/\*SDR:\* Test SDR/);
    assert.equal(posts.filter(p=>p.thread_ts).length,1);
    assert.equal(posts.filter(p=>p.thread_ts&&p.channel==='C0BLP1GCSE6').length,0);
    assert.ok(posts.filter(p=>p.thread_ts).every(p=>p.text.includes('Provided recording URL')));
    assert.equal(db.events.size,3); // two cards and one approval recording reply
    await routeQboIntake(db.env,db.row.response_id);
    assert.equal(posts.length,3); // no duplicate
    await decideQboMeeting(db.env,{row:db.row,actorId:'U_TL_OTHER',actorRole:'TL',
      decision:'APPROVED',rating:5,reason:'',clientInvited:'NO'});
    await finalizeQboDecisionNotifications(db.env,db.row.response_id);
    assert.equal(updates.length,2);
    assert.match(updates.find(p=>p.channel==='C0BLP1GCSE6').text,/<@U123456789>/);
    assert.doesNotMatch(updates.find(p=>p.channel==='C0BLHNCKE78').text,/<@U123456789>/);
    assert.equal(posts.filter(p=>p.channel==='C0BHCU4DH4L').length,2); // Ops handoff + recording-reference thread
    const opsHandoff=posts.find(p=>p.channel==='C0BHCU4DH4L'&&!p.thread_ts);
    assert.ok(opsHandoff);
    assert.doesNotMatch(opsHandoff.text,/<@U123456789>/);
    assert.doesNotMatch(opsHandoff.text,/Approval record:/i);
    assert.doesNotMatch(opsHandoff.text,/https:\/\/app\.slack\.com\/archives\/C0BLHNCKE78/);
    assert.match(opsHandoff.text,/OS and official QFR ID/);
    assert.match(opsHandoff.text,/TL Rating:/);
    const reviewReplies=posts.filter(p=>p.text.includes('Meeting Approved')&&p.thread_ts);
    assert.match(reviewReplies.find(p=>p.channel==='C0BLP1GCSE6').text,/<@U123456789>/);
    assert.doesNotMatch(reviewReplies.find(p=>p.channel==='C0BLHNCKE78').text,/<@U123456789>/);
    assert.ok(posts.some(p=>p.channel==='C0BHCU4DH4L'&&p.thread_ts&&p.text.includes('Recording reference')));
    assert.equal(posts.filter(p=>p.thread_ts&&p.text.includes('Meeting Approved')).length,2);
    assert.equal(posts.filter(p=>p.blocks?.some(b=>b.elements?.some(e=>e.action_id===QBO_APPROVE_ACTION))).length,1);
    assert.deepEqual(await postQboKudos(db.env,db.row),
      {ok:false,reason:'kudos-channel-not-configured'});
  }finally{global.fetch=previous}
});

test('D1 shadow-trigger changes=2 still claims both cards, sends once, and records ATL rating',async()=>{
 const db=fakeEnv({triggerMirrorChanges:true});
 const posts=[],previous=global.fetch;
 db.row.call_recording_url='';
 global.fetch=async(url,init)=>{
  if(!url.endsWith('chat.postMessage'))throw Error('unexpected Slack request');
  posts.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ok:true,ts:'1795443000.'+String(posts.length).padStart(6,'0')}),{status:200});
 };
 try{
  const first=await routeQboIntake(db.env,db.row.response_id);
  assert.equal(first.ok,true);
  assert.deepEqual(posts.map(x=>x.channel).sort(),['C0BLP1GCSE6','C0BLHNCKE78'].sort());
  const claimed=[...db.events.values()].filter(x=>x.event_type.startsWith('DELIVERY_'));
  assert.equal(claimed.length,2);
  assert(claimed.every(x=>JSON.parse(x.details_json).status==='SENT'));
  await routeQboIntake(db.env,db.row.response_id);
  assert.equal(posts.length,2,'idempotent delivery must not duplicate Slack cards');
  const rated=await rateQboMeeting(db.env,{row:db.row,actorId:'U_ATL_TEST',
   actorRole:'ATL',rating:4,viewId:'V_MULTI_TRIGGER'});
  assert.equal(rated.applied,true,'rating remains applied with Journey shadow trigger');
  const replay=await rateQboMeeting(db.env,{row:db.row,actorId:'U_ATL_TEST',
   actorRole:'ATL',rating:4,viewId:'V_MULTI_TRIGGER'});
  assert.equal(replay.applied,false,'duplicate rating event must not be double-counted');
 }finally{global.fetch=previous}
});

test('QBO recovery queue retries partial cards and accepts only existing formatted IDs',async()=>{
 const env={};
 const type='QBO_INTAKE_REDELIVER',schema='chuck-request-pipeline-v1';
 const calls=[];
 const hooks={routeQboIntake:async(e,id)=>{calls.push(id);return {
  ok:true,results:[{status:'fulfilled',value:{ok:true}},{status:'fulfilled',value:{ok:true}}]};}};
 const done=await handleRequestPipelineMessage({type,schema,responseId:'261123-1',
  requestId:'qbo-recovery:261123-1'},env,null,hooks);
 assert.deepEqual(done,{ok:true,responseId:'261123-1',deliveredCards:2});
 assert.deepEqual(calls,['261123-1']);
 await assert.rejects(()=>handleRequestPipelineMessage({type,schema,responseId:'bad',
  requestId:'qbo-recovery-invalid'},env,null,hooks),/Invalid existing QBO/);
 await assert.rejects(()=>handleRequestPipelineMessage({type,schema,responseId:'261123-1',
  requestId:'qbo-recovery-partial'},env,null,{routeQboIntake:async()=>({ok:true,
   results:[{status:'fulfilled',value:{ok:true}},{status:'fulfilled',value:{ok:false}}]})}),
  /QBO redelivery incomplete/);
});

test('Reject requires a reason and blocks Ops/Kudos while recording D1 audit',async()=>{
  const db=fakeEnv(),posts=[],previous=global.fetch;
  global.fetch=async(url,init)=>{
    if(url.endsWith('chat.postMessage'))posts.push(JSON.parse(init.body));
    if(url.endsWith('conversations.open'))
      return new Response(JSON.stringify({ok:true,channel:{id:'D_SDR_TEST'}}),{status:200});
    return new Response(JSON.stringify({ok:true,ts:'1700000099.000001'}),{status:200});
  };
  try{
    const invalid=await handleQboReviewInteraction({
      type:'view_submission',user:{id:'U_TL_OTHER'},
      view:{id:'V_REJECT',callback_id:QBO_DECISION_CALLBACK,
        private_metadata:JSON.stringify({response_id:db.row.response_id,action:'REJECTED'}),
        state:{values:{reason:{reason:{value:'   '}}}}}
    },db.env);
    assert.equal(invalid.handled,true);
    assert.equal(invalid.responseBody.response_action,'errors');
    assert.equal(db.row.approval_status,'PENDING');
    await routeQboIntake(db.env,db.row.response_id);
    const valid=await handleQboReviewInteraction({
      type:'view_submission',user:{id:'U_TL_OTHER'},
      view:{id:'V_REJECT',callback_id:QBO_DECISION_CALLBACK,
        private_metadata:JSON.stringify({response_id:db.row.response_id,action:'REJECTED'}),
        state:{values:{reason:{reason:{value:'Prospect did not confirm a date'}}}}}
    },db.env);
    assert.equal(valid.responseBody.response_action,'clear');
    assert.equal(db.row.approval_status,'REJECTED');
    const audit=[...db.events.values()].find(e=>e.event_type==='REJECTED');
    assert.equal(JSON.parse(audit.details_json).reason,'Prospect did not confirm a date');
    await finalizeQboDecisionNotifications(db.env,db.row.response_id);
    assert.equal(posts.filter(p=>p.channel==='C0BHCU4DH4L').length,0);
    assert.equal(posts.filter(p=>p.channel==='D_SDR_TEST').length,1);
    assert.equal(posts.filter(p=>p.text.includes('Meeting Rejected')&&p.thread_ts).length,2);
  }finally{global.fetch=previous}
});

test('Actual ATL approval writes ATL reviewer role and retains first decision',async()=>{
  const db=fakeEnv();
  const modal=await handleQboReviewInteraction({
    type:'view_submission',user:{id:'U_ATL_OTHER'},
    view:{id:'V_MANAGER_APPROVE',callback_id:QBO_DECISION_CALLBACK,
      private_metadata:JSON.stringify({response_id:db.row.response_id,action:'APPROVED'}),
      state:{values:{rating:{rating:{selected_option:{value:'5'}}},
        client_invited:{client_invited:{selected_option:{value:'PM_WILL_DECIDE'}}}}}}
  },db.env);
  assert.equal(modal.handled,true);
  assert.equal(modal.responseBody.response_action,'clear');
  assert.equal(db.row.approval_status,'APPROVED');
  const audit=[...db.events.values()].find(e=>e.event_type==='APPROVED');
  assert.equal(audit.actor_member_id,'U_ATL_OTHER');
  assert.equal(JSON.parse(audit.details_json).reviewer_role,'ATL');
  assert.equal(JSON.parse(audit.details_json).client_invited,'PM_WILL_DECIDE');
  const next=await decideQboMeeting(db.env,{
    row:db.row,actorId:'U_TL_ASSIGNED',actorRole:'TL',
    decision:'REJECTED',reason:'Already handled'});
  assert.equal(next.applied,false);
});

test('Recording names preserve original extension and identify the QBO uniquely',()=>{
  assert.equal(qboRecordingFilename('A12','call.MP3'),'QBO_A12.mp3');
  assert.equal(qboRecordingFilename('B999','C:\\calls\\source.m4a'),'QBO_B999.m4a');
  assert.equal(qboRecordingFilename('CHQ-123','call.wav'),'QBO_CHQ-123.wav');
  assert.equal(qboRecordingFilename('A1','no-extension'),'QBO_A1');
  assert.throws(()=>qboRecordingFilename('', 'call.mp3'));
});

test('Recording upload stays in Approval thread and later Ops; never in ATL',async()=>{
  const db=fakeEnv(),posts=[],completions=[],uploads=[],previous=global.fetch;
  db.row.response_id='A1';
  db.row.call_recording_file_id='F_SOURCE_123';
  const fileName='QBO_'+db.row.response_id+'.m4a';
  global.fetch=async(url,init={})=>{
    const endpoint=String(url);
    if(endpoint.includes('/files.info?file=')){
      const id=new URL(endpoint).searchParams.get('file');
      assert.equal(id,'F_SOURCE_123');
      return new Response(JSON.stringify({
        ok:true,file:{id,size:32_000_000,name:'client_call.m4a',
          mimetype:'audio/mp4',permalink:'https://slack.com/files/source',
          url_private_download:'https://files.slack.com/private/source'}
      }),{status:200});
    }
    if(endpoint==='https://files.slack.com/private/source')
      return new Response(new Uint8Array([1,2,3,4]),{status:200});
    if(endpoint.endsWith('/files.getUploadURLExternal')){
      const id='F_UPLOADED_'+(uploads.length+1);
      uploads.push(new URLSearchParams(init.body).get('filename'));
      return new Response(JSON.stringify({ok:true,
        upload_url:'https://files.slack.com/upload/'+id,file_id:id}),{status:200});
    }
    if(endpoint.startsWith('https://files.slack.com/upload/')){
      assert.equal(init.duplex,'half');
      assert.ok(init.body);
      return new Response('ok',{status:200});
    }
    if(endpoint.endsWith('/files.completeUploadExternal')){
      const body=JSON.parse(init.body);
      completions.push(body);
      return new Response(JSON.stringify({ok:true,files:[{id:body.files[0].id}]}),{status:200});
    }
    if(endpoint.endsWith('/chat.postMessage')){
      const body=JSON.parse(init.body);
      posts.push(body);
      return new Response(JSON.stringify({ok:true,ts:'1777777777.'+
        String(posts.length).padStart(6,'0')}),{status:200});
    }
    if(endpoint.endsWith('/chat.update'))
      return new Response(JSON.stringify({ok:true}),{status:200});
    throw Error('Unexpected external fetch '+endpoint);
  };
  try{
    const result=await routeQboIntake(db.env,db.row.response_id);
    assert.equal(result.ok,true);
    assert.equal(uploads.length,1);
    assert.deepEqual(uploads,[fileName]);
    assert.equal(completions.length,1);
    const targetCards=posts.filter(p=>!p.thread_ts);
    assert.equal(targetCards.length,2);
    const expected=new Map(targetCards.map((card,index)=>[
      card.channel,'1777777777.'+String(index+1).padStart(6,'0')
    ]));
    assert.deepEqual(completions.map(item=>item.channel_id),['C0BLHNCKE78']);
    assert.doesNotMatch(posts.find(p=>p.channel==='C0BLP1GCSE6').text,/Recording attachment/);
    for(const body of completions){
      assert.equal(body.thread_ts,expected.get(body.channel_id));
      assert.equal(body.channels,undefined);
      assert.equal(body.files[0].title,fileName);
      assert.match(body.initial_comment,/Recording reference:/);
      assert.match(body.initial_comment,/Provided recording URL:/);
    }
    // File share itself is the thread reply; no redundant reference post.
    assert.equal(posts.filter(p=>p.thread_ts).length,0);
    assert.equal(posts.length,2);
    const deliveries=[...db.events.values()]
      .filter(e=>['DELIVERY_ATL_RECORDING_FILE','DELIVERY_APPROVAL_RECORDING_FILE'].includes(e.event_type));
    assert.equal(deliveries.length,1);
    assert.equal(deliveries[0].event_type,'DELIVERY_APPROVAL_RECORDING_FILE');
    assert.ok(deliveries.every(e=>JSON.parse(e.details_json).status==='SENT'));
    await routeQboIntake(db.env,db.row.response_id);
    assert.equal(uploads.length,1);
    assert.equal(posts.length,2);
    await decideQboMeeting(db.env,{row:db.row,actorId:'U_TL_OTHER',actorRole:'TL',
      decision:'APPROVED',rating:5,reason:'',clientInvited:'PM_WILL_DECIDE'});
    await finalizeQboDecisionNotifications(db.env,db.row.response_id);
    assert.equal(uploads.length,2);
    const opsUpload=completions.find(item=>item.channel_id==='C0BHCU4DH4L');
    assert.ok(opsUpload);
    const opsCards=posts.filter(p=>p.channel==='C0BHCU4DH4L'&&!p.thread_ts);
    assert.equal(opsCards.length,1);
    assert.equal(opsUpload.thread_ts,'1777777777.'+
      String(posts.indexOf(opsCards[0])+1).padStart(6,'0'));
    assert.equal(opsUpload.channels,undefined);
    assert.match(opsUpload.initial_comment,/QBO Status:\* Approved/);
    assert.match(opsUpload.initial_comment,/Client Invited:\* No — awaiting PM decision/);
    assert.match(opsUpload.initial_comment,/<@U0B07Q1JREX>/);
    assert.match(opsUpload.initial_comment,/<@U0C0FJBDRGC>/);
    assert.doesNotMatch(completions.find(item=>item.channel_id==='C0BLHNCKE78').initial_comment,/<@U0B07Q1JREX>/);
    assert.equal(posts.filter(p=>p.channel==='C0BHCU4DH4L'&&p.thread_ts).length,0);
    await finalizeQboDecisionNotifications(db.env,db.row.response_id);
    assert.equal(uploads.length,2);
  }finally{global.fetch=previous}
});
test('Enabled private R2 archive stores a single QBO_RID file and an audited object key',async()=>{
  const db=fakeEnv(),posts=[],completions=[],objects=new Map(),r2Writes=[],previous=global.fetch;
  db.row.response_id='A1';
  db.row.call_recording_file_id='F_SOURCE_123';
  db.env.CHUCK_QBO_R2_ARCHIVE_ENABLED='true';
  db.env.CHUCK_QBO_R2_PREFIX='Recordings/';
  db.env.CHUCK_QBO_RECORDINGS={
    async head(key){return objects.get(key)||null},
    async put(key,body,options){
      const bytes=new Uint8Array(await new Response(body).arrayBuffer());
      assert.deepEqual([...bytes],[1,2,3,4]);
      assert.deepEqual(options.onlyIf,{etagDoesNotMatch:'*'});
      assert.equal(options.httpMetadata.contentType,'audio/wav');
      assert.equal(options.customMetadata.source_slack_file_id,'F_SOURCE_123');
      assert.equal(options.customMetadata.submission_id,db.row.submission_id);
      assert.equal(options.customMetadata.response_id,db.row.response_id);
      const object={key,size:4,etag:'etag-test',customMetadata:options.customMetadata};
      objects.set(key,object);r2Writes.push(key);return object;
    }
  };
  global.fetch=async(url,init={})=>{
    const endpoint=String(url);
    if(endpoint.includes('/files.info?file=')){
      return new Response(JSON.stringify({ok:true,file:{
        id:'F_SOURCE_123',name:'call.wav',size:4,mimetype:'audio/wav',
        url_private_download:'https://files.slack.com/private/source'
      }}),{status:200});
    }
    if(endpoint==='https://files.slack.com/private/source')
      return new Response(new Uint8Array([1,2,3,4]),
        {status:200,headers:{'content-length':'4'}});
    if(endpoint.endsWith('/files.getUploadURLExternal'))
      return new Response(JSON.stringify({ok:true,
        upload_url:'https://files.slack.com/upload/test',file_id:'F_UPLOAD_TEST'}),{status:200});
    if(endpoint==='https://files.slack.com/upload/test')
      return new Response('ok',{status:200});
    if(endpoint.endsWith('/files.completeUploadExternal')){
      completions.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ok:true,files:[{id:'F_UPLOAD_TEST'}]}),{status:200});
    }
    if(endpoint.endsWith('/chat.postMessage')){
      posts.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ok:true,ts:'1777777777.'+
        String(posts.length).padStart(6,'0')}),{status:200});
    }
    throw Error('Unexpected external fetch '+endpoint);
  };
  try{
    const result=await routeQboIntake(db.env,db.row.response_id);
    assert.equal(result.ok,true);
    const filename=qboRecordingFilename(db.row.response_id,'call.wav');
    const key='Recordings/'+filename;
    assert.deepEqual(r2Writes,[key]);
    assert.equal(completions.length,1);
    assert.equal(completions[0].channel_id,'C0BLHNCKE78');
    assert.equal(posts.filter(p=>p.channel==='C0BLP1GCSE6'&&p.thread_ts).length,0);
    const event=[...db.events.values()].find(e=>e.event_type==='DELIVERY_R2_RECORDING');
    assert.ok(event);
    assert.equal(JSON.parse(event.details_json).object_key,key);
    assert.equal(JSON.parse(event.details_json).status,'SENT');
    await routeQboIntake(db.env,db.row.response_id);
    assert.equal(r2Writes.length,1); // idempotent after replay
    assert.equal(completions.length,1);
  }finally{global.fetch=previous}
});
test('R2 refuses to overwrite a recording with conflicting provenance',async()=>{
  const {streamRecordingToR2}=await import('../src/features/qbo-intake/recordingTransport.js');
  let didPut=false;
  const bucket={
    async head(){return {size:4,etag:'old',customMetadata:{
      source_slack_file_id:'F_DIFFERENT',submission_id:'11111111-1111-4111-8111-111111111111',
      response_id:'A1'
    }}},
    async put(){didPut=true;throw Error('must not write conflicting R2 key')}
  };
  await assert.rejects(()=>streamRecordingToR2('token',{
    id:'F_SOURCE_123',size:4,name:'call.wav',mimetype:'audio/wav',
    url_private_download:'https://files.slack.com/private/source'
  },bucket,{responseId:'A1',submissionId:'11111111-1111-4111-8111-111111111111'}),/key collision/);
  assert.equal(didPut,false);
});
test('Meeting cards do not promise a recording thread when none was supplied',()=>{
  const missing={...row(),call_recording_file_id:null,call_recording_url:''};
  assert.match(buildQboCard(missing,{approval:true}).text,/No recording was supplied/);
  assert.match(buildQboCard(row(),{approval:true}).text,/Recording attachment or link is in the thread/);
});

test('The recording transport rejects untrusted URLs or files exceeding 100MB',async()=>{
  const {loadSlackRecordingInfo,MAX_QBO_RECORDING_BYTES}=await import(
    '../src/features/qbo-intake/recordingTransport.js');
  assert.equal(MAX_QBO_RECORDING_BYTES,100_000_000);
  const previous=global.fetch;
  global.fetch=async()=>new Response(JSON.stringify({ok:true,
    file:{id:'F_SOURCE_123',size:MAX_QBO_RECORDING_BYTES+1,
      url_private_download:'https://files.slack.com/private/source'}
  }),{status:200});
  try{await assert.rejects(()=>loadSlackRecordingInfo('token','F_SOURCE_123'),/100 MB/)}
  finally{global.fetch=previous}
});

test('QBO SDR display name prefers the organization record',async()=>{
  const db=fakeEnv();
  db.people.U_SDR_TEST={member_id:'U_SDR_TEST',name:'Real SDR',team:'SDR',role:'SDR',active:1};
  assert.equal(await sdrDisplayName(db.env,db.row),'Real SDR');
});
test('QBO SDR display name falls back to the Slack user profile, without exposing IDs',async()=>{
  const db=fakeEnv(),previous=global.fetch,memberId='U0AVDCE4CNB';
  db.row.sdr_member_id=memberId;
  let calls=0;
  global.fetch=async(url)=>{
    assert.match(String(url),/slack\.com\/api\/users\.info/);
    assert.equal(new URL(String(url)).searchParams.get('user'),memberId);
    calls++;
    return new Response(JSON.stringify({ok:true,user:{
      id:memberId,real_name:'Karan',profile:{real_name:'Karan'}
    }}),{status:200});
  };
  try{
    assert.equal(await sdrDisplayName(db.env,db.row),'Karan');
    assert.equal(calls,1);
  }finally{global.fetch=previous}
});
test('QBO SDR display name degrades safely if identity services are unavailable',async()=>{
  const db=fakeEnv(),previous=global.fetch;
  db.row.sdr_member_id='U0AVDCE4CNB';
  global.fetch=async()=>new Response(JSON.stringify({ok:false,error:'user_not_found'}),{status:200});
  try{
    assert.equal(await sdrDisplayName(db.env,db.row),'Unavailable');
    assert.equal(await sdrDisplayName(db.env,{sdr_member_id:null}),'Unavailable');
  }finally{global.fetch=previous}
});


test('Client Invited is mandatory on approval, but not on rating or rejection',async()=>{
  const db=fakeEnv();
  const modal=await handleQboReviewInteraction({
    type:'view_submission',user:{id:'U_TL_OTHER'},
    view:{id:'V_INVITE_REQUIRED',callback_id:QBO_DECISION_CALLBACK,
      private_metadata:JSON.stringify({response_id:db.row.response_id,action:'APPROVED'}),
      state:{values:{rating:{rating:{selected_option:{value:'5'}}}}}}
  },db.env);
  assert.equal(modal.handled,true);
  assert.equal(modal.responseBody.response_action,'errors');
  assert.ok(modal.responseBody.errors.client_invited);
  assert.equal(db.row.approval_status,'PENDING');
  await assert.rejects(()=>decideQboMeeting(db.env,{
    row:db.row,actorId:'U_TL_OTHER',actorRole:'TL',
    decision:'APPROVED',rating:5,clientInvited:'UNVERIFIED'
  }),/Client Invited must be/);
  assert.equal(db.row.approval_status,'PENDING');
});
test('Approved PM Will Decide sends one channel-wide invitation confirmation and preserves a pending status',async()=>{
  const db=fakeEnv(),posts=[],previous=global.fetch;
  db.row.response_id='A3';
  db.env.CHUCK_REQUEST_PIPELINE={async send(){return true}};
  global.fetch=async(url,init={})=>{
    const endpoint=String(url);
    if(endpoint.endsWith('/chat.postMessage')){
      posts.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ok:true,ts:'1777777777.'+
        String(posts.length).padStart(6,'0')}),{status:200});
    }
    if(endpoint.endsWith('/chat.update'))
      return new Response(JSON.stringify({ok:true}),{status:200});
    throw Error('Unexpected external request '+endpoint);
  };
  try{
    const decided=await decideQboMeeting(db.env,{
      row:db.row,actorId:'U_TL_OTHER',actorRole:'TL',
      decision:'APPROVED',rating:5,clientInvited:'PM_WILL_DECIDE'
    });
    assert.equal(decided.applied,true);
    assert.equal(decided.audit.client_invited,'PM_WILL_DECIDE');
    const rowAudit=db.events.get('qbo-decision-v1:'+db.row.submission_id);
    assert.equal(JSON.parse(rowAudit.details_json).client_invited,'PM_WILL_DECIDE');
    assert.equal(db.row.approval_status,'APPROVED');
    await finalizeQboDecisionNotifications(db.env,db.row.response_id);
    await finalizeQboDecisionNotifications(db.env,db.row.response_id);
    const messages=posts.filter(p=>p.channel==='C0C99QFK6TY');
    assert.equal(messages.length,1,'PM confirmation must be idempotent');
    assert.match(messages[0].text,/<!channel>/);
    assert.match(messages[0].text,/A3/);
    assert.match(messages[0].text,/Bremer/);
    assert.match(messages[0].text,/Example Mfg/);
    assert.match(messages[0].text,/Alex/);
    assert.match(messages[0].text,/2026-11-19/);
    assert.match(messages[0].text,/America\/Chicago/);
    assert.match(messages[0].text,/No — awaiting PM decision/);
    assert.match(messages[0].text,/QBO Status:\* Approved/);
    assert.match(messages[0].text,/determine whether the client should be included/);
    assert.match(messages[0].text,/has not sent or modified a calendar invitation/);
    assert.ok(messages[0].client_msg_id,'Slack API receives a deterministic retry ID');
    const delivery=db.events.get('qbo-delivery-v1:'+db.row.submission_id+
      ':PM_CLIENT_INVITATION_CONFIRMATION');
    assert.equal(JSON.parse(delivery.details_json).status,'SENT');
    const ops=posts.find(p=>p.channel==='C0BHCU4DH4L'&&!p.thread_ts);
    assert.ok(ops);
    assert.match(ops.text,/Client Invited:\* No — awaiting PM decision/);
    // Link-only submissions have one Ops thread message containing both
    // the recording URL and the actual Pedro/Viktor PM follow-up.
    const delivered=await distributeApprovedOpsRecording(db.env,db.row.response_id);
    assert.equal(delivered.status,'delivered');
    await distributeApprovedOpsRecording(db.env,db.row.response_id);
    const opsReplies=posts.filter(p=>p.channel==='C0BHCU4DH4L'&&p.thread_ts);
    assert.equal(opsReplies.length,1);
    assert.match(opsReplies[0].text,/Recording reference/);
    assert.match(opsReplies[0].text,/Provided recording URL/);
    assert.match(opsReplies[0].text,/QBO Status:\* Approved/);
    assert.match(opsReplies[0].text,/Client Invited:\* No — awaiting PM decision/);
    assert.match(opsReplies[0].text,/Pedro/);
    assert.match(opsReplies[0].text,/<@U0B07Q1JREX>/);
    assert.match(opsReplies[0].text,/<@U0C0FJBDRGC>/);
    assert.equal(opsReplies[0].thread_ts,'1777777777.'+
      String(posts.indexOf(ops)+1).padStart(6,'0'));
  }finally{global.fetch=previous}
});
test('Yes or No never create a PM confirmation alert',async()=>{
  for(const client_invited of ['YES','NO']){
    const db=fakeEnv();
    db.row.approval_status='APPROVED';
    const result=await notifyQboPendingClientInvitation(db.env,db.row,{client_invited});
    assert.equal(result.ok,false);
    assert.equal(result.reason,'not-pending-pm-decision');
    assert.equal(db.events.size,0);
  }
});


test('PM Will Decide allows optional no-recording QBO and still tags Pedro/Viktor in Ops thread',async()=>{
  const db=fakeEnv(),posts=[],previous=global.fetch;
  db.row.response_id='A4';
  db.row.call_recording_file_id=null;
  db.row.call_recording_url='';
  global.fetch=async(url,init={})=>{
    if(!String(url).endsWith('/chat.postMessage')&&!String(url).endsWith('/chat.update'))
      throw Error('Unexpected file upload or Slack request when recording is optional: '+url);
    if(String(url).endsWith('/chat.postMessage')){
      posts.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ok:true,ts:'1777777777.'+
        String(posts.length).padStart(6,'0')}),{status:200});
    }
    return new Response(JSON.stringify({ok:true}),{status:200});
  };
  try{
    const decided=await decideQboMeeting(db.env,{
      row:db.row,actorId:'U_TL_OTHER',actorRole:'TL',decision:'APPROVED',
      rating:5,clientInvited:'PM_WILL_DECIDE'
    });
    assert.equal(decided.applied,true);
    await finalizeQboDecisionNotifications(db.env,db.row.response_id);
    await finalizeQboDecisionNotifications(db.env,db.row.response_id);
    assert.equal(db.row.approval_status,'APPROVED');
    const opsTopLevel=posts.filter(p=>p.channel==='C0BHCU4DH4L'&&!p.thread_ts);
    const opsReplies=posts.filter(p=>p.channel==='C0BHCU4DH4L'&&p.thread_ts);
    assert.equal(opsTopLevel.length,1,'one Ops meeting card');
    assert.equal(opsReplies.length,1,'one PM follow-up inside the Ops thread');
    assert.equal(opsReplies[0].thread_ts,'1777777777.'+
      String(posts.indexOf(opsTopLevel[0])+1).padStart(6,'0'));
    assert.match(opsReplies[0].text,/No recording was supplied/);
    assert.match(opsReplies[0].text,/QBO Status:\* Approved/);
    assert.match(opsReplies[0].text,/Client Invited:\* No — awaiting PM decision/);
    assert.match(opsReplies[0].text,/Action Required/);
    assert.match(opsReplies[0].text,/<@U0B07Q1JREX>/);
    assert.match(opsReplies[0].text,/<@U0C0FJBDRGC>/);
    assert.doesNotMatch(opsReplies[0].text,/Accessible to authorized Ops channel members/);
    assert.equal(posts.filter(p=>p.channel==='C0C99QFK6TY').length,1,'existing channel alert retained');
    assert.equal(posts.filter(p=>p.channel==='C0BLP1GCSE6'&&p.thread_ts).length,0,
      'no recording or follow-up copy in ATL');
  }finally{global.fetch=previous}
});

test('Approval SDR follow-up is IST-normalized; date and time must be a valid pair',()=>{
  const base=Date.parse('2026-11-23T10:00:00Z');
  assert.deepEqual(validateApprovalSdrFollowup('','',base),{dueAtUtc:null,error:null});
  assert.match(validateApprovalSdrFollowup('2026-11-24','',base).error,/both/);
  assert.match(validateApprovalSdrFollowup('','11:30',base).error,/both/);
  assert.match(validateApprovalSdrFollowup('2026-02-30','11:30',base).error,/Invalid/);
  assert.match(validateApprovalSdrFollowup('2026-11-23','10:00',base).error,/future/);
  assert.deepEqual(validateApprovalSdrFollowup('2026-11-24','12:00',base),
    {dueAtUtc:'2026-11-24T06:30:00.000Z',error:null});
});
test('Legacy direct approval store preserves an explicitly supplied follow-up for backwards compatibility',async()=>{
  const db=fakeEnv(),due='2030-11-24T06:30:00.000Z';
  const result=await decideQboMeeting(db.env,{row:db.row,actorId:'U_ATL_TEST',actorRole:'ATL',
    decision:'APPROVED',rating:4,reason:'',ratedBy:'U_ATL_TEST',clientInvited:'YES',
    sdrFollowupDueAtUtc:due});
  assert.equal(result.applied,true);
  assert.equal(result.audit.sdr_followup_due_at_utc,due);
  assert.equal(result.audit.sdr_followup_timezone,'Asia/Kolkata');
  assert.equal(db.tasks.length,1);
  assert.match(db.tasks[0].sql,/followup_stage,schedule_key/);
  assert.match(db.tasks[0].sql,/ATL_APPROVAL/);
  assert.deepEqual(db.tasks[0].args.slice(0,2),[
    'qbo-atl-followup-v1:'+db.row.submission_id,due]);
});
