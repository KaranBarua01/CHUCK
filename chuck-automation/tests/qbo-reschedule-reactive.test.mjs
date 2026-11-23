import assert from 'node:assert/strict';
import test from 'node:test';
import {todayKeyInZone} from '../src/core/dateTime.js';
import {
  openRescheduleSlashCommand,handleRescheduleInteraction
} from '../src/features/qbo-intake/reschedule.js';
import {buildReschedulePicker,parseReschedulePicker,RS_PICK}
  from '../src/features/qbo-intake/rescheduleViews.js';

const dateAfter=(date,days)=>{
  const d=new Date(date+'T12:00:00.000Z');
  d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
};
function fake(){
  const state=new Map(),views=[],jobs=[],sqls=[];
  const env={
    CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'true',
    CHUCK_QBO_RESCHEDULE_ENABLED:'true',
    CHUCK_QBO_CANONICAL_MEETING_UPDATES_ENABLED:'true',
    CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C_TEST',
    SLACK_BOT_TOKEN:'xoxb-testing',
    CONVERSATION_STATE:{
      getByName(name){
        return {async fetch(url,options={}){
          if(options.method==='PUT'){
            state.set(name,JSON.parse(options.body).value);
            return new Response(JSON.stringify({ok:true}),{status:200});
          }
          if(options.method==='GET'){
            if(!state.has(name))return new Response('',{status:404});
            return new Response(JSON.stringify({value:state.get(name)}),{status:200});
          }
          throw Error('Unexpected Durable Object method');
        }};
      }
    },
    CHUCK_DATA_DB:{
      prepare(sql){
        const stmt={sql,params:[],
          bind(...args){this.params=args;return this;},
          async first(){
            sqls.push(this);
            if(sql.includes('FROM org_people'))
              return {member_id:'U_SDR',team:'SDR',role:'SDR',active:1,
                email:'sdr@example.com',name:'SDR Test'};
            if(sql.includes('FROM sdr_reporting_mapping'))
              return {sdr_member_id:'U_SDR',active:1,
                atl_member_id:'U_ATL',tl_member_id:'U_TL'};
            throw Error('Unexpected first '+sql);
          },
          async all(){
            sqls.push(this);
            if(sql.includes('FROM account_team_mapping'))
              throw Error('Reschedule client selector must not read global client mappings');
            if(sql.includes('FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id')){
              assert.match(sql,/a\.qbo_type='Meeting'/);
              assert.match(sql,/a\.approval_status='APPROVED'/);
              const date=this.params[1],withClient=sql.includes('LOWER(TRIM(q.account))=LOWER(TRIM(?))');
              const client=withClient?this.params.at(-2):'';
              const today=todayKeyInZone('America/Chicago');
              const meetings=date===today?
                [{response_id:'A1',origin:'CHUCK',account:'Acro',company_name:'Acro Manufacturer',
                  prospect_name:'Prospect One',actual_date:date,meeting_datetime_ct:date+'T09:00:00'}]:
                date===dateAfter(today,7)?
                [{response_id:'997',origin:'QFR',account:'Bremer',company_name:'Bremer Vendor',
                  prospect_name:'Prospect Two',actual_date:date,meeting_datetime_ct:date+'T10:00:00'}]:[];
              return {results:withClient?meetings.filter(m=>m.account===client):meetings};
            }
            throw Error('Unexpected all '+sql);
          }
        };
        return stmt;
      }
    }
  };
  const prev=global.fetch;
  global.fetch=async(url,options={})=>{
    const u=String(url);
    if(u.endsWith('views.open'))
      return new Response(JSON.stringify({ok:true,view:{id:'V_TEST'}}),{status:200});
    if(u.endsWith('views.update')){
      views.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ok:true}),{status:200});
    }
    throw Error('Unexpected Slack call '+u);
  };
  return {env,state,views,jobs,sqls,restore:()=>{global.fetch=prev;},
    ctx:{waitUntil(p){jobs.push(p);}},
    async flush(){const work=jobs.splice(0);await Promise.all(work);}
  };
}
function actionPayload({token,date,client='',id='',action='client_account',hash='HASH1'}){
  const values={
    search_date:{search_date:{selected_date:date}},
    client_account:{client_account:{selected_option:client?{value:client}:null}}
  };
  if(id)values.selected_meeting={selected_meeting_ABC:{selected_option:{value:id}}};
  return {
    type:'block_actions',user:{id:'U_SDR'},team:{id:'T_WORK'},
    view:{id:'V_TEST',hash,callback_id:RS_PICK,private_metadata:token,
      state:{values}},
    actions:[action==='search_date'?
      {action_id:'search_date',selected_date:date}:
      {action_id:'client_account',selected_option:client?{value:client}:null}]
  };
}
test('datepicker and client changes refresh the same modal without requiring Continue',async()=>{
  const x=fake();
  try{
    const started=await openRescheduleSlashCommand(new URLSearchParams({
      command:'/qbo-reschedule',user_id:'U_SDR',channel_id:'D1234567890',
      team_id:'T_WORK',trigger_id:'trig.123'
    }),x.env,x.ctx);
    assert.equal(started.ok,true);
    await x.flush();
    assert.equal(x.views.length,1);
    const first=x.views.at(-1).view;
    const date=first.blocks.find(b=>b.block_id==='search_date').element.initial_date;
    assert.equal(date,todayKeyInZone('America/Chicago'));
    assert.equal(first.blocks.find(b=>b.block_id==='search_date').dispatch_action,true);
    const clients=first.blocks.find(b=>b.block_id==='client_account');
    assert.equal(clients.dispatch_action,true);
    assert.deepEqual(clients.element.options.map(o=>o.value),['Acro']);
    assert.equal(x.sqls.some(q=>q.sql.includes('FROM account_team_mapping')),false);
    assert.equal(first.blocks.some(b=>b.block_id==='selected_meeting'),false);
    const token=first.private_metadata;
    const chosen=actionPayload({token,date,client:'Acro'});
    const ack=await handleRescheduleInteraction(chosen,x.env,x.ctx);
    assert.deepEqual(ack,{handled:true,responseBody:{}});
    await x.flush();
    assert.equal(x.views.length,2);
    const second=x.views.at(-1).view;
    assert.equal(x.views.at(-1).hash,'HASH1');
    assert.equal(second.blocks.find(b=>b.block_id==='client_account')
      .element.initial_option.value,'Acro');
    const meeting=second.blocks.find(b=>b.block_id==='selected_meeting');
    assert.deepEqual(meeting.element.options.map(o=>o.value),['A1']);
    const newDate=dateAfter(date,7);
    const next=actionPayload({token,date:newDate,client:'Acro',
      action:'search_date',hash:'HASH2'});
    const nextAck=await handleRescheduleInteraction(next,x.env,x.ctx);
    assert.deepEqual(nextAck,{handled:true,responseBody:{}});
    await x.flush();
    const third=x.views.at(-1).view;
    assert.equal(third.blocks.find(b=>b.block_id==='search_date').element.initial_date,newDate);
    assert.deepEqual(third.blocks.find(b=>b.block_id==='client_account')
      .element.options.map(o=>o.value),['Bremer']);
    assert.equal(third.blocks.find(b=>b.block_id==='client_account').element.initial_option,undefined,
      'client from prior date must not remain selected');
    assert.equal(third.blocks.some(b=>b.block_id==='selected_meeting'),false,
      'changing date clears stale meeting until the user chooses eligible client');
    const switchClient=actionPayload({token,date:newDate,client:'Bremer',
      action:'client_account',hash:'HASH3'});
    await handleRescheduleInteraction(switchClient,x.env,x.ctx);
    await x.flush();
    const fourth=x.views.at(-1).view;
    assert.equal(fourth.blocks.find(b=>b.block_id==='selected_meeting').element.options[0].value,'997');
    assert.notEqual(fourth.blocks.find(b=>b.block_id==='selected_meeting').element.action_id,
      meeting.element.action_id);
    const key=fourth.blocks.find(b=>b.block_id==='selected_meeting').element.action_id;
    const values={selected_meeting:{[key]:{selected_option:{value:'997'}}},
      client_account:{client_account:{selected_option:{value:'Bremer'}}},
      search_date:{search_date:{selected_date:newDate}}};
    assert.deepEqual(parseReschedulePicker({view:{state:{values}}}),{
      date:newDate,client:'Bremer',responseId:'997',manualId:'',manualEmail:''
    });
    assert.ok(x.sqls.some(s=>s.sql.includes('LOWER(TRIM(q.account))=LOWER(TRIM(?))')));
    assert.ok(x.sqls.some(s=>s.sql.includes('me.member_id=?')&&s.params.includes('U_SDR')));
  }finally{x.restore()}
});
test('forged client change is ignored and cannot display another company',async()=>{
  const x=fake();
  try{
    const token='t';
    x.state.set('chuck:v3.3:runtime:value:qbo-reschedule:v1:'+token,{
      userId:'U_SDR',channelId:'D1234567890',teamId:'T_WORK',
      createdAt:Date.now(),stage:'pick',date:todayKeyInZone('America/Chicago'),
      accounts:['Acro','Bremer'],client:'Acro'
    });
    const payload=actionPayload({token,date:todayKeyInZone('America/Chicago'),
      client:'Hidden Client'});
    const ack=await handleRescheduleInteraction(payload,x.env,x.ctx);
    assert.deepEqual(ack,{handled:true,responseBody:{}});
    await x.flush();
    assert.equal(x.views.length,1);
    const view=x.views[0].view;
    assert.deepEqual(view.blocks.find(b=>b.block_id==='client_account').element.options
      .map(o=>o.value),['Acro']);
    assert.equal(view.blocks.find(b=>b.block_id==='client_account').element.initial_option,undefined);
    assert.equal(view.blocks.some(b=>b.block_id==='selected_meeting'),false);
  }finally{x.restore()}
});
test('client filtering and meeting action IDs are stable and reset when changed',()=>{
  const rows=[{response_id:'A2',company_name:'Test',prospect_name:'Someone',origin:'CHUCK'}];
  const initial=buildReschedulePicker('token','2026-11-13',rows,'',['Acro','Bremer'],'');
  assert.equal(initial.blocks.some(b=>b.block_id==='selected_meeting'),false);
  const a=buildReschedulePicker('token','2026-11-13',rows,'',['Acro','Bremer'],'Acro');
  const b=buildReschedulePicker('token','2026-11-14',rows,'',['Acro','Bremer'],'Acro');
  const c=buildReschedulePicker('token','2026-11-14',rows,'',['Acro','Bremer'],'Bremer');
  const get=v=>v.blocks.find(item=>item.block_id==='selected_meeting').element.action_id;
  assert.notEqual(get(a),get(b));
  assert.notEqual(get(b),get(c));
  assert.equal(get(a),get(buildReschedulePicker('token','2026-11-13',rows,'',['Acro','Bremer'],'Acro')));
});

test('a date without the SDR\'s meetings shows no client options and retains manual lookup',async()=>{
  const x=fake();
  try{
    const result=await openRescheduleSlashCommand(new URLSearchParams({
      command:'/qbo-reschedule',user_id:'U_SDR',channel_id:'D1234567890',
      team_id:'T_WORK',trigger_id:'trig.124'
    }),x.env,x.ctx);
    assert.equal(result.ok,true);
    await x.flush();
    const first=x.views.at(-1).view;
    const date=dateAfter(todayKeyInZone('America/Chicago'),1);
    const token=first.private_metadata;
    const changed=await handleRescheduleInteraction(actionPayload({
      token,date,client:'',action:'search_date',hash:'HASH-EMPTY'
    }),x.env,x.ctx);
    assert.deepEqual(changed,{handled:true,responseBody:{}});
    await x.flush();
    const empty=x.views.at(-1).view;
    assert.equal(empty.blocks.find(b=>b.block_id==='search_date').element.initial_date,date);
    assert.equal(empty.blocks.some(b=>b.block_id==='client_account'),false);
    assert.equal(empty.blocks.some(b=>b.block_id==='selected_meeting'),false);
    assert.ok(empty.blocks.some(b=>b.text?.text?.includes('no eligible meetings')));
    assert.ok(empty.blocks.some(b=>b.block_id==='manual_response_id'));
  }finally{x.restore()}
});
