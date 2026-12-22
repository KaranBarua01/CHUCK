import assert from 'node:assert/strict';
import test from 'node:test';
import {
  OPS_PICK_CALLBACK,OPS_OUTCOME_CALLBACK,buildOpsMeetingPicker,
  buildOpsMeetingOutcomeView,parseOpsMeetingPick,parseOpsMeetingOutcome,
  validateOpsMeetingOutcome
} from '../src/features/qbo-intake/opsMeetingUpdateViews.js';
import {
  loadOpsMeeting,listOpsMeetingsByDate,ctMeetingDate,
  readOpsOutcomeAttempt,saveOpsMeetingOutcome,opsOutcomeVerdict
} from '../src/features/qbo-intake/opsMeetingOutcomeStore.js';
import {
  OPS_MEETING_UPDATE_COMMAND,isOpsMeetingUpdateCommand,
  opsMeetingPilotAllowed,handleOpsMeetingUpdateInteraction,formatOpsOutcomeReply,
  postLegacyOutcomeNotification,openOpsMeetingUpdateCommand
} from '../src/features/qbo-intake/opsMeetingUpdate.js';

const row=()=>({
  submission_id:'uuid-a124',response_id:'A124',account:'Bremer',
  source_channel_id:'C_TEST',
  company_name:'ABC Manufacturing',prospect_name:'John Smith',
  prospect_email:'john@example.com',qbo_type:'Meeting',approval_status:'APPROVED',
  actual_date:'2026-11-20',meeting_time:'2:30 PM',time_zone:'America/New_York',
  meeting_datetime_ct:'2026-11-20T13:30:00',
  meeting_datetime_ist:'2026-11-21T01:00:00',
  canonical_status:'Approved',is_show:0,is_no_show:0,is_cancelled:0,
  updated_at:'2026-11-19T10:00:00.000Z',
  tracker_updated_at:'2026-11-19T10:00:00.000Z'
});
const selection=(id,value)=>({[id]:{[id]:{selected_option:{value}}}});
test('Ops picker defaults to CT date; changing date only filters meetings',()=>{
  const pick=buildOpsMeetingPicker('TOKEN','2026-11-20',[row()]);
  assert.equal(pick.callback_id,OPS_PICK_CALLBACK);
  assert.equal(pick.blocks.find(x=>x.block_id==='lookup_date').element.initial_date,'2026-11-20');
  assert.equal(pick.blocks.find(x=>x.block_id==='selected_meeting').element.options[0].value,'A124');
  assert.ok(pick.blocks[0].text.text.includes('does not reschedule'));
  assert.equal(ctMeetingDate({...row(),meeting_datetime_ct:'2026-11-19T23:30:00'}),'2026-11-19');
  const parsed=parseOpsMeetingPick({view:{state:{values:{
    lookup_date:{lookup_date:{selected_date:'2026-11-21'}},
    selected_meeting:{selected_meeting:{selected_option:{value:'A124'}}}
  }}}});
  assert.deepEqual(parsed,{date:'2026-11-21',responseId:'A124',manualId:''});
  const noMeetings=buildOpsMeetingPicker('TOKEN','2026-11-20',[]);
  assert.equal(noMeetings.blocks.some(x=>x.block_id==='selected_meeting'),false);
});
test('form auto-populates client/Response ID/OEM/date and keeps Ops rating separate',()=>{
  const form=buildOpsMeetingOutcomeView('token',row());
  assert.equal(form.callback_id,OPS_OUTCOME_CALLBACK);
  const heading=form.blocks[0].text.text;
  for(const part of ['Bremer','A124','ABC Manufacturing','John Smith','2026-11-20'])
    assert.ok(heading.includes(part));
  assert.equal(form.blocks.find(x=>x.block_id==='prospect_showed').optional,true);
  assert.equal(form.blocks.find(x=>x.block_id==='client_showed').optional,true);
  assert.ok(form.blocks.find(x=>x.block_id==='meeting_disposition').element.options.some(x=>x.value==='CANCELLED'));
  assert.equal(parseOpsMeetingOutcome({view:{state:{values:selection('meeting_disposition','CANCELLED')}}}).cancelled,true);
  assert.equal(form.blocks.find(x=>x.block_id==='rating').optional,true);
  assert.deepEqual(form.blocks.find(x=>x.block_id==='rating').element.options.map(o=>o.value),
    Array.from({length:10},(_,i)=>String(i+1)));
  const updated=buildOpsMeetingOutcomeView('token',row(),{
    event_id:'EVENT',prospect_showed:true,client_showed:false,rating:8,notes:'Call went well'});
  assert.equal(updated.blocks.find(x=>x.block_id==='rating').element.initial_option.value,'8');
  assert.equal(updated.blocks.find(x=>x.block_id==='notes').element.initial_value,'Call went well');
});
test('SDR Show means the prospect attended; an absent client is a client no-show, not a No Show',()=>{
  assert.equal(opsOutcomeVerdict(true,true),'Show');
  assert.equal(opsOutcomeVerdict(true,false),'Show');
  assert.equal(opsOutcomeVerdict(false,true),'No Show');
  assert.equal(opsOutcomeVerdict(false,false),'No Show');
});
test('rating is mandatory exactly when prospect showed; attendance flags independent',()=>{
  assert.ok(validateOpsMeetingOutcome({prospectShowed:'YES',clientShowed:'NO',rating:''}).rating);
  assert.deepEqual(validateOpsMeetingOutcome({
    prospectShowed:'YES',clientShowed:'NO',rating:'10',notes:''}),{});
  assert.deepEqual(validateOpsMeetingOutcome({
    prospectShowed:'NO',clientShowed:'YES',rating:'',notes:''}),{});
  assert.ok(validateOpsMeetingOutcome({prospectShowed:'NO',clientShowed:'NO',rating:'11'}).rating);
  assert.ok(validateOpsMeetingOutcome({prospectShowed:'NO',clientShowed:'',rating:''}).client_showed);
  const parsed=parseOpsMeetingOutcome({view:{state:{values:{
    ...selection('prospect_showed','YES'),...selection('client_showed','NO'),
    ...selection('rating','9'),
    notes:{notes:{value:'  Prospect attended; client absent.  '}}
  }}}});
  assert.deepEqual(parsed,{prospectShowed:'YES',clientShowed:'NO',rating:'9',
    notes:'Prospect attended; client absent.'});
});
test('pilot rejects unrelated Slack users/channels before any database use',async()=>{
  const env={CHUCK_OPS_MEETING_UPDATE_ENABLED:'true',
    CHUCK_OPS_MEETING_UPDATE_PILOT_TESTER_ID:'U_TEST',
    CHUCK_OPS_MEETING_UPDATE_PILOT_CHANNEL_ID:'C_TEST'};
  assert.equal(OPS_MEETING_UPDATE_COMMAND,'/ops-meeting-update');
  assert.equal(isOpsMeetingUpdateCommand('/ops-meeting-update'),true);
  assert.equal(isOpsMeetingUpdateCommand('/qbo-reschedule'),false);
  assert.equal(opsMeetingPilotAllowed(env,'U_TEST','C_TEST'),true);
  assert.equal(opsMeetingPilotAllowed(env,'U_WRONG','C_TEST'),false);
  assert.equal(opsMeetingPilotAllowed(env,'U_TEST','C_WRONG'),false);
  assert.equal(opsMeetingPilotAllowed({...env,CHUCK_OPS_MEETING_UPDATE_PILOT_TESTER_ID:''},
    'U_TEST','C_TEST'),false);
  assert.equal((await openOpsMeetingUpdateCommand(new URLSearchParams({
    command:'/ops-meeting-update',user_id:'U_TEST',
    channel_id:'C_WRONG',trigger_id:'t'}),env,{})).ok,false);
  assert.deepEqual(await handleOpsMeetingUpdateInteraction({type:'block_actions'},env),{handled:false});
});
test('formatted Ops reply keeps client and prospect attendance independent',()=>{
  const t=formatOpsOutcomeReply(row(),{
    prospect_showed:true,client_showed:false,rating:8,notes:'Important note',
    recorded_by:'U_TEST',previous:null
  },'Show');
  assert.match(t,/\*Prospect showed\?\* Yes/);
  assert.match(t,/\*Client showed\?\* No/);
  assert.match(t,/8\/10/);assert.match(t,/Original QBO achievement:\* Unchanged/);
});
function fixture(){
  const source=row(),events=new Map(),sqls=[],operations=[];
  return {source,events,sqls,operations,
    env:{CHUCK_OPS_MEETING_UPDATE_PILOT_CHANNEL_ID:'C_TEST',CHUCK_DATA_DB:{
      prepare(sql){let args=[];
        const stmt={
          bind(...values){args=values;return this;},
          async first(){
            sqls.push({sql,args,kind:'first'});
            if(sql.includes('FROM qbo_intake_submissions i JOIN qbo_tracker_test t'))
              return source.response_id===args[0]&&source.source_channel_id===args[1]?source:null;
            if(sql.includes("event_type='RESCHEDULED'"))
              return [...events.values()].filter(e=>e.event_type==='RESCHEDULED')
                .sort((a,b)=>b.happened_at.localeCompare(a.happened_at))[0]||null;
            if(sql.includes("event_type='OPS_MEETING_OUTCOME'")&&sql.includes('json_extract')){
              return [...events.values()].filter(e=>e.event_type==='OPS_MEETING_OUTCOME'&&
                JSON.parse(e.details_json).attempt_key===args[1])
                .sort((a,b)=>b.happened_at.localeCompare(a.happened_at))[0]||null;
            }
            if(sql.includes('WHERE event_id=?')&&sql.includes("event_type='OPS_MEETING_OUTCOME'"))
              return events.get(args[0])||null;
            throw Error('unexpected first SQL '+sql);
          },
          async all(){
            sqls.push({sql,args,kind:'all'});
            if(sql.includes('ORDER BY t.meeting_datetime_ct'))
              return {results:source.response_id==='A124'&&source.source_channel_id===args[0]&&
                  source.meeting_datetime_ct.slice(0,10)===args[1]
                ?[source]:[]};
            throw Error('unexpected all SQL '+sql);
          },
          async run(){
            sqls.push({sql,args,kind:'run'});
            if(sql.startsWith('INSERT OR IGNORE INTO qbo_intake_events')){
              const [eventId,actor,happenedAt,detailsJson,submissionId,rid,
                channel,intakeVersion,trackerVersion,date,time,zone]=args;
              if(events.has(eventId)||source.submission_id!==submissionId||
                 source.response_id!==rid||source.source_channel_id!==channel||
                 source.updated_at!==intakeVersion||
                 source.tracker_updated_at!==trackerVersion||
                 source.actual_date!==date||source.meeting_time!==time||
                 source.time_zone!==zone)return {meta:{changes:0}};
              events.set(eventId,{event_id:eventId,event_type:'OPS_MEETING_OUTCOME',
                actor_member_id:actor,happened_at:happenedAt,details_json:detailsJson});
              operations.push('event');return {meta:{changes:1}};
            }
            if(sql.startsWith('UPDATE qbo_tracker_test')){
              const [verdict,status,show,noShow,updated,id,previous,eventId]=args;
              if(!events.has(eventId)||source.response_id!==id||
                  source.tracker_updated_at!==previous)return {meta:{changes:0}};
              Object.assign(source,{verdict,canonical_status:status,is_show:show,
                is_no_show:noShow,is_cancelled:0,tracker_updated_at:updated});
              operations.push('tracker');return {meta:{changes:1}};
            }
            throw Error('unexpected run SQL '+sql);
          }
        };
        return stmt;
      },
      async batch(stmts){const answer=[];for(const stmt of stmts)answer.push(await stmt.run());
        return answer;}
    }}
  };
}
test('D1 outcome stores event first and updates test tracker, without touching qbo_records',async()=>{
  const f=fixture(),meeting=await loadOpsMeeting(f.env,'A124');
  assert.equal(meeting.response_id,'A124');
  assert.equal((await listOpsMeetingsByDate(f.env,'2026-11-20')).length,1);
  const first=await saveOpsMeetingOutcome(f.env,{row:meeting,
    actor:'U_TEST',viewId:'V_FIRST',attemptKey:'original',
    form:{prospectShowed:'NO',clientShowed:'YES',rating:'',notes:'Prospect missing'}});
  assert.equal(first.ok,true);
  assert.equal(first.verdict,'No Show');
  assert.deepEqual(f.operations,['event','tracker']);
  assert.equal(f.source.is_no_show,1);
  assert.equal(f.source.is_show,0);
  const e=JSON.parse(f.events.get(first.eventId).details_json);
  assert.equal(e.client_showed,true);
  assert.equal(e.prospect_showed,false);
  assert.equal(e.rating,null);
  assert.equal(e.meeting.date,'2026-11-20');
  assert.equal(f.sqls.some(x=>/UPDATE qbo_records|INSERT INTO qbo_records/.test(x.sql)),false);
  const duplicate=await saveOpsMeetingOutcome(f.env,{row:meeting,
    actor:'U_TEST',viewId:'V_FIRST',attemptKey:'original',
    form:{prospectShowed:'NO',clientShowed:'YES',rating:'',notes:'Prospect missing'}});
  assert.equal(duplicate.already,true);
  const current=await readOpsOutcomeAttempt(f.env,meeting);
  assert.equal(current.prior.prospect_showed,false);
  const newer={...f.source};
  const corrected=await saveOpsMeetingOutcome(f.env,{row:newer,
    actor:'U_TEST',viewId:'V_SECOND',attemptKey:'original',
    form:{prospectShowed:'YES',clientShowed:'NO',rating:'7',notes:'Correction'}});
  assert.equal(corrected.ok,true);
  assert.equal(corrected.verdict,'Show');
  assert.equal(f.source.is_show,1);
  assert.equal(f.source.is_no_show,0);
  const audit=JSON.parse(f.events.get(corrected.eventId).details_json);
  assert.equal(audit.previous.prospect_showed,false);
  assert.equal(audit.rating,7);
  assert.equal(f.source.response_id,'A124');
  const newest={...f.source};
  const completeMeeting=await saveOpsMeetingOutcome(f.env,{row:newest,
    actor:'U_TEST',viewId:'V_THIRD',attemptKey:'original',
    form:{prospectShowed:'YES',clientShowed:'YES',rating:'9',notes:'Both attended'}});
  assert.equal(completeMeeting.ok,true);
  assert.equal(completeMeeting.verdict,'Show');
  assert.equal(f.source.is_show,1);
  assert.equal(f.source.is_no_show,0);
});
test('after rescheduling, new attempt has no previous outcome and keeps earlier audit',async()=>{
  const f=fixture(),original=await loadOpsMeeting(f.env,'A124');
  const x=await saveOpsMeetingOutcome(f.env,{row:original,actor:'U_TEST',
    viewId:'FIRST',attemptKey:'original',
    form:{prospectShowed:'NO',clientShowed:'NO',rating:'',notes:''}});
  assert.equal(x.ok,true);
  f.events.set('rs-schedule:new',{event_id:'rs-schedule:new',event_type:'RESCHEDULED',
    happened_at:'2026-11-22T02:00:00.000Z'});
  const newAttempt=await readOpsOutcomeAttempt(f.env,original);
  assert.equal(newAttempt.attemptKey,'rs-schedule:new');
  assert.equal(newAttempt.prior,null);
  assert.ok(f.events.has(x.eventId));
});


test('numeric QFR outcome announces in OPS channel without an A-series handoff',async()=>{
  const originalFetch=globalThis.fetch,posts=[];
  globalThis.fetch=async(url,init)=>{
    assert.equal(url,'https://slack.com/api/chat.postMessage');
    posts.push(JSON.parse(init.body));
    return {ok:true,json:async()=>({ok:true,ts:'1700000000.000001'})};
  };
  try{
    const qfrRow={...row(),response_id:'1057',account:'Demo Client'};
    const result={ok:true,already:false,eventId:'ops-qfr-outcome:v1:1057:VIEW123',
      verdict:'Show',audit:{prospect_showed:true,client_showed:true,rating:9,
        notes:'Both attended',recorded_by:'U_PM',previous:null}};
    const env={SLACK_BOT_TOKEN:'mock',CHUCK_QBO_OPS_CHANNEL_ID:'C_OPS'};
    const sent=await postLegacyOutcomeNotification(env,qfrRow,result);
    assert.deepEqual(sent,{sent:true,channel:'C_OPS',ts:'1700000000.000001'});
    assert.equal(posts.length,1);
    assert.equal(posts[0].channel,'C_OPS');
    assert.equal(posts[0].thread_ts,undefined);
    assert.ok(posts[0].text.includes('*Response ID:* 1057'));
    assert.ok(posts[0].text.includes('*Outcome:* Show'));
    assert.match(posts[0].client_msg_id,/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
    assert.deepEqual(await postLegacyOutcomeNotification(env,qfrRow,{...result,already:true}),
      {sent:false,reason:'not-a-new-qfr-outcome'});
    assert.deepEqual(await postLegacyOutcomeNotification(env,row(),result),
      {sent:false,reason:'not-a-new-qfr-outcome'});
    assert.equal(posts.length,1);
    // If Slack retries the same event, its stable message ID is reused.
    await postLegacyOutcomeNotification(env,qfrRow,result);
    assert.equal(posts[0].client_msg_id,posts[1].client_msg_id);
    await assert.rejects(postLegacyOutcomeNotification(
      {...env,CHUCK_QBO_OPS_CHANNEL_ID:''},qfrRow,result),/Missing configured/);
  }finally{globalThis.fetch=originalFetch;}
});
test('Ops meeting update offers Reschedule and hands off to the existing reschedule editor before any outcome validation',async()=>{
  const view=buildOpsMeetingOutcomeView('token',row());
  const disposition=view.blocks.find(b=>b.block_id==='meeting_disposition');
  assert.deepEqual(disposition.element.options.map(o=>o.value),['ATTENDANCE','CANCELLED','RESCHEDULE']);
  assert.match(JSON.stringify(view),/Reschedule meeting/);
  assert.equal(parseOpsMeetingOutcome({view:{state:{values:selection('meeting_disposition','RESCHEDULE')}}}).reschedule,true);
  assert.equal(parseOpsMeetingOutcome({view:{state:{values:selection('meeting_disposition','ATTENDANCE')}}}).reschedule,undefined);
  const {readFileSync}=await import('node:fs');
  const src=readFileSync(new URL('../src/features/qbo-intake/opsMeetingUpdate.js',import.meta.url),'utf8');
  const i=src.indexOf('if(form.reschedule){'),v=src.indexOf('validateOpsMeetingOutcome(form)');
  assert.ok(i>0&&i<v,'reschedule must hand off before outcome validation');
  assert.match(src.slice(i,v),/prepareSdrFollowupReschedule\(env,\{actor,channel:state\.channelId,/);
});
