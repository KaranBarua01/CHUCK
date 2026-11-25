import assert from 'node:assert/strict';
import test from 'node:test';
import {
  QBO_INTAKE_CALLBACK,QBO_PICK_CALLBACK,QBO_BACK_ACTION,QBO_MORE_ACTION,
  buildQboIntakeView,buildQboIntakeDetailView,buildQboIntakeLoadingView,
  parseQboSelection,validateQboSelection,parseQboIntakeValues,validateQboIntakeValues
} from '../src/features/qbo-intake/modalView.js';
import {
  qboIntakeEnabled,qboIntakeChannelAllowed,
  loadAuthorizedQboFormData,handleQboIntakeImmediateInteraction
} from '../src/features/qbo-intake/interactions.js';
import {readRuntimeValue,writeRuntimeValue} from '../src/infrastructure/durableRuntimeState.js';
import {savePendingQboIntake} from '../src/features/qbo-intake/store.js';

const s=value=>({value});
const v=value=>({selected_option:{value}});
const day=value=>({selected_date:value});
const tm=value=>({selected_time:value});
const state=(fields={})=>Object.fromEntries(
  Object.entries(fields).map(([key,value])=>[key,{[key]:value}])
);
const selection=state({account:v('Bremer'),qbo_type:v('Meeting')});
const sample=state({
  company_name:s('Example Mfg'),prospect_name:s('Sam'),
  prospect_email:s('sam@example.com'),job_title:s('Buyer'),
  source:v('Call'),
  booked_date:day('2026-11-11'),actual_date:day('2026-11-12'),meeting_time:tm('09:00'),
  time_zone:v('America/Chicago'),call_summary:s('Needs machined components'),
  call_recording_url:s('https://recordings.example.invalid/abc'),
  call_recording:{files:[{id:'F12345678',name:'QBO_987.wav',size:1_900_000}]},sdr_rating:v('5')
});
const merged={...parseQboIntakeValues(sample),account:'Bremer',qbo_type:'Meeting'};
const getField=(view,name)=>view.blocks.find(block=>block.block_id===name);
const makeShort=(qbo_type)=>({
  ...parseQboIntakeValues(state({
    company_name:s('Example Mfg'),prospect_name:s('Sam'),
    prospect_email:s('sam@example.com'),
    booked_date:day('2026-11-11'),source:v('Email')
  })),
  account:'Bremer',qbo_type
});

test('stage one displays only client and QBO type, stage two contains conditional Meeting fields',()=>{
  const start=buildQboIntakeView('test',['Bremer','CMDT']);
  assert.equal(start.submit.text,'Next');
  assert.equal(start.callback_id,QBO_PICK_CALLBACK);
  assert.equal(start.blocks.filter(x=>x.type==='input').length,2);
  assert.deepEqual(getField(start,'account').element.options.map(x=>x.value),['Bremer','CMDT']);
  assert.equal(getField(start,'company_name'),undefined);
  const details=buildQboIntakeDetailView('test',{account:'Bremer',qbo_type:'Meeting'});
  assert.equal(details.callback_id,QBO_INTAKE_CALLBACK);
  assert.ok(details.blocks.some(block=>block.text?.text?.includes('await ATL/TL approval')));
  assert.equal(details.submit.text,'Save QBO');
  for(const required of ['company_name','prospect_name','prospect_email',
    'booked_date','source','actual_date','meeting_time','time_zone','call_summary'])
    assert.equal(getField(details,required).optional,false,required);
  assert.equal(getField(details,'job_title').optional,true);
  assert.equal(getField(details,'os_update'),undefined);
  assert.equal(getField(details,'call_recording').optional,true);
  assert.equal(getField(details,'call_recording_url').optional,true);
  // Rating must be visible immediately after upload, before technical details.
  assert.equal(getField(details,'sdr_rating').optional,true);
  assert.deepEqual(getField(details,'sdr_rating').element.options.map(x=>x.value),['1','2','3','4','5']);
  const uploadIndex=details.blocks.findIndex(x=>x.block_id==='call_recording');
  const ratingIndex=details.blocks.findIndex(x=>x.block_id==='sdr_rating');
  const optionalButtonIndex=details.blocks.findIndex(x=>x.block_id==='qbo_optional_navigation');
  assert.equal(ratingIndex,uploadIndex+1);
  assert.ok(ratingIndex<optionalButtonIndex);
  assert.equal(getField(details,'specific_part'),undefined);
  assert.ok(details.blocks.some(b=>b.elements?.some(e=>e.action_id===QBO_MORE_ACTION)));
  const expanded=buildQboIntakeDetailView('test',{account:'Bremer',qbo_type:'Meeting'},{},{showOptional:true});
  assert.equal(getField(expanded,'specific_part').optional,true);
  assert.equal(expanded.blocks.filter(x=>x.block_id==='sdr_rating').length,1);
  assert.ok(expanded.blocks.findIndex(x=>x.block_id==='sdr_rating') <
    expanded.blocks.findIndex(x=>x.block_id==='qbo_optional_navigation'));
  const timezones=getField(details,'time_zone').element.options;
  assert.ok(timezones.some(x=>x.text.text==='Central Time (CT)'&&x.value==='America/Chicago'));
  assert.ok(timezones.some(x=>x.text.text==='Eastern Time (ET)'&&x.value==='America/New_York'));
  assert.deepEqual(getField(expanded,'sdr_rating').element.options.map(x=>x.value),['1','2','3','4','5']);
  assert.equal(getField(details,'call_recording').element.type,'file_input');
  assert.deepEqual(getField(details,'call_recording').element.filetypes,['mp3','wav','m4a','mp4','ogg']);
  assert.equal(getField(details,'call_recording').element.max_files,1);
  assert.equal(getField(details,'call_recording_url').optional,true);
  assert.equal(buildQboIntakeLoadingView('test').submit,undefined);
  assert.equal(buildQboIntakeView('test',[]).submit,undefined);
  assert.equal(buildQboIntakeView('test',Array.from({length:101},(_,i)=>String(i))).submit,undefined);
});

test('NDA and RFQ share short form: no meeting schedule, technical grid or recording',()=>{
  for(const qbo_type of ['NDA','RFQ']){
    const view=buildQboIntakeDetailView('test',{account:'Bremer',qbo_type});
    assert.equal(view.submit.text,'Save QBO');
    assert.equal(getField(view,'call_summary').optional,true);
    assert.equal(getField(view,'os_update'),undefined);
    for(const field of ['actual_date','meeting_time','time_zone','material','volume',
      'commodity_offered','specific_part','call_recording','call_recording_url','sdr_rating'])
      assert.equal(getField(view,field),undefined,qbo_type+' unexpectedly contains '+field);
    assert.equal(getField(view,'prospect_name').optional,false);
    assert.equal(getField(view,'job_title').optional,true);
    assert.deepEqual(validateQboIntakeValues(makeShort(qbo_type),['Bremer']),{});
  }
});

test('conditional validation preserves required historical fields and allows unknown technical info',()=>{
  assert.deepEqual(parseQboSelection(selection),{account:'Bremer',qbo_type:'Meeting'});
  assert.deepEqual(validateQboSelection({account:'Bremer',qbo_type:'RFQ'},['Bremer']),{});
  assert.equal(merged.call_recording_file_id,'F12345678');
  assert.equal(merged.call_recording_url,'https://recordings.example.invalid/abc');
  assert.equal(merged.sdr_rating,5);
  assert.deepEqual(validateQboIntakeValues(merged,['Bremer']),{});
  assert.ok(validateQboIntakeValues({...merged,account:'Inactive'},['Bremer']).account);
  assert.ok(validateQboIntakeValues({...merged,actual_date:''},['Bremer']).actual_date);
  assert.ok(validateQboIntakeValues({...merged,time_zone:'Other'},['Bremer']).time_zone);
  assert.ok(validateQboIntakeValues({...merged,source:''},['Bremer']).source);
  assert.ok(validateQboIntakeValues({...merged,call_summary:''},['Bremer']).call_summary);
  assert.ok(validateQboIntakeValues({...merged,call_recording_url:'javascript:bad'},['Bremer']).call_recording_url);
  assert.ok(validateQboIntakeValues({...merged,sdr_rating:7},['Bremer']).sdr_rating);
  assert.deepEqual(validateQboIntakeValues({...makeShort('NDA'),job_title:'',call_summary:''},['Bremer']),{});
});

test('file_input accepts Slack file object IDs without false upload errors',()=>{
  // Real Slack view.state.values file_input includes objects, not only file IDs.
  const objectFile=parseQboIntakeValues(state({
    call_recording:{type:'file_input',files:[{
      id:'F0848GKNTB2',name:'QBO_987.wav',size:25_000_000
    }]}
  }));
  assert.equal(objectFile.call_recording_file_id,'F0848GKNTB2');
  assert.equal(validateQboIntakeValues({...merged,
    call_recording_file_id:objectFile.call_recording_file_id},['Bremer']).call_recording,
    undefined);
  // Old string-only test/form payloads must keep working.
  const oldFormat=parseQboIntakeValues(state({
    call_recording:{files:['F12345678']}
  }));
  assert.equal(oldFormat.call_recording_file_id,'F12345678');
  const empty=parseQboIntakeValues(state({call_recording:{files:[]}}));
  assert.equal(empty.call_recording_file_id,'');
  // Malformed objects and multiple uploads fail closed, not silently accepted.
  for(const files of [[{name:'QBO_987.wav'}],[{id:'F12345678'}, {id:'F99999999'}]]){
    const result=parseQboIntakeValues(state({call_recording:{files}}));
    assert.ok(validateQboIntakeValues({...merged,
      call_recording_file_id:result.call_recording_file_id},['Bremer']).call_recording);
  }
});

test('feature flag fails closed and unrelated Slack interactions remain unhandled',async()=>{
  assert.equal(qboIntakeEnabled({}),false);
  assert.equal(qboIntakeEnabled({CHUCK_QBO_INTAKE_ENABLED:'true'}),true);
  const allowed={CHUCK_QBO_INTAKE_ENABLED:'true',CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C_TEST'};
  assert.equal(qboIntakeChannelAllowed(allowed,'C_TEST'),true);
  assert.equal(qboIntakeChannelAllowed(allowed,'C_OTHER'),false);
  assert.equal(qboIntakeChannelAllowed({...allowed,CHUCK_QBO_INTAKE_ENABLED:'false'},'C_TEST'),false);
  assert.equal(qboIntakeChannelAllowed({CHUCK_QBO_INTAKE_ENABLED:'true'},'C_TEST'),false);
  assert.deepEqual(await handleQboIntakeImmediateInteraction({type:'block_actions'},{}),{handled:false});
  const blocked=await handleQboIntakeImmediateInteraction({
    type:'view_submission',view:{callback_id:QBO_PICK_CALLBACK}
  },{});
  assert.equal(blocked.responseBody.response_action,'errors');
});

test('SDR mapping and client dropdown come from D1, not form-entered managers',async()=>{
  const row={sdr_member_id:'U_SDR',atl_member_id:'U_ATL',tl_member_id:'U_TL',active:1};
  const accounts=[{account:'Bremer',active:1},{account:'Inactive',active:0}];
  const env={CHUCK_DATA_DB:{prepare(sql){
    const isSdr=sql.includes('FROM sdr_reporting_mapping');
    return {bind(){return this},async first(){return isSdr?row:null},
      async all(){return {results:isSdr?[]:accounts}}};
  }}};
  const resolved=await loadAuthorizedQboFormData(env,'U_SDR');
  assert.deepEqual(resolved.accounts,['Bremer']);
  assert.equal(resolved.sdr.atl_member_id,'U_ATL');
  assert.equal(resolved.sdr.tl_member_id,'U_TL');
});

test('pending NDA and RFQ preserve source while leaving OS status unconfirmed and optional text blank',async()=>{
  const sqls=[];
  const db={prepare(sql){
    return {sql,bind(...args){this.args=args;return this},async first(){
      return sql.includes('WHERE submission_id=?')?{response_id:'261111-2'}:null;
    }};
  },async batch(statements){sqls.push(...statements)}};
  const result=await savePendingQboIntake({CHUCK_DATA_DB:db},{
    userId:'U_SDR',teamId:'T',channelId:'C',viewId:'V1',
    mapping:{atl_member_id:'U_ATL',tl_member_id:'U_TL'},
    values:makeShort('RFQ')
  });
  assert.equal(result.response_id,'261111-2');
  assert.equal(sqls.length,5); // date lock + intake + submitted + auto-accept + audit
  assert.match(sqls[0].sql,/UPDATE qbo_rid_sequence/);
  assert.ok(sqls[1].sql.includes('source,os_update,call_recording_url'));
  assert.ok(sqls[1].sql.includes('261111-'));
  assert.ok(!sqls[0].sql.includes('next_number=next_number+1'));
  assert.ok(sqls[3].sql.includes("approval_status='APPROVED'"));
  assert.ok(sqls[4].args.includes('AUTO_ACCEPTED'));
  assert.ok(sqls[4].args.includes('CHUCK_SYSTEM'));
  assert.ok(sqls[1].args.includes('Email'));
  // The SDR cannot claim OS was updated; only confirmed Vik feedback may set it.
  const fields=sqls[1].sql.match(/\(([^)]+)\) VALUES/)[1].split(',')
    .filter(name=>name!=='response_id');
  assert.equal(sqls[1].args[fields.indexOf('os_update')],null);
  assert.ok(sqls[1].args.includes(''));
  assert.ok(sqls[2].args.includes('SUBMITTED'));
  const meetingSqls=[];
  const meetingDb={prepare(sql){return{sql,bind(...args){this.args=args;return this},async first(){
    return sql.includes('WHERE submission_id=?')?{response_id:'261111-1'}:null;
  }}},
    async batch(statements){meetingSqls.push(...statements)}};
  await savePendingQboIntake({CHUCK_DATA_DB:meetingDb},{
    userId:'U_SDR',teamId:'T',channelId:'C',viewId:'V-MEETING',
    mapping:{atl_member_id:'U_ATL',tl_member_id:'U_TL'},
    values:{...merged,os_update:'Yes'}
  });
  assert.ok(meetingSqls[0].sql.includes('qbo_rid_sequence'));
  assert.ok(meetingSqls[1].sql.includes('261111-'));
  const meetingFields=meetingSqls[1].sql.match(/\(([^)]+)\) VALUES/)[1].split(',')
    .filter(name=>name!=='response_id');
  assert.equal(meetingSqls[1].args[meetingFields.indexOf('os_update')],null);
  assert.equal(meetingSqls[1].args[meetingFields.indexOf('call_recording_url')],
    'https://recordings.example.invalid/abc');
  assert.equal(meetingSqls[1].args[meetingFields.indexOf('call_recording_file_id')],
    'F12345678');
  // The allocator READS existing production IDs but this INSERT still writes only intake.
  assert.match(sqls[1].sql,/^INSERT INTO qbo_intake_submissions/);
});

function mockEnv(){
  const values=new Map();
  const namespace={idFromName:x=>x,get(id){return{async fetch(url,opts={}){
    if(url.endsWith('/infra/value')&&opts.method==='PUT'){
      values.set(id,JSON.parse(opts.body).value);
      return new Response('{}',{status:200});
    }
    if(url.endsWith('/infra/value')&&opts.method==='GET')
      return values.has(id)
        ?new Response(JSON.stringify({value:values.get(id)}),{status:200})
        :new Response('',{status:404});
    throw new Error('Unexpected runtime request: '+url);
  }}}};
  return {
    CONVERSATION_STATE:namespace,CHUCK_QBO_INTAKE_ENABLED:'true',
    CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C_TEST',SLACK_BOT_TOKEN:'token',
    CHUCK_DATA_DB:{prepare(sql){
      return {sql,bind(...args){this.args=args;return this},async first(){
        if(sql.includes('FROM sdr_reporting_mapping'))
          return {sdr_member_id:'U_SDR',atl_member_id:'U_ATL',tl_member_id:'U_TL',active:1};
        if(sql.includes('FROM account_team_mapping'))
          return {account:'Bremer',active:1};
        return null;
      },async all(){return {results:sql.includes('FROM account_team_mapping')
        ?[{account:'Bremer',active:1}]:[]}}};
    },async batch(){}}
  };
}
const payload=(type,callback,fields,actions=[])=>({
  type,user:{id:'U_SDR'},team:{id:'T'},
  view:{id:'V123',callback_id:callback,private_metadata:'session-token',
    state:{values:fields}},actions
});
test('Slack view submission advances from picker and allows Back without losing shared fields',async()=>{
  const env=mockEnv();
  await writeRuntimeValue(env,'qbo-intake:v1:session-token',{
    userId:'U_SDR',teamId:'T',channelId:'C_TEST',createdAt:Date.now(),
    ready:true,stage:'select',accounts:['Bremer']},7200);
  const first=await handleQboIntakeImmediateInteraction(
    payload('view_submission',QBO_PICK_CALLBACK,selection),env);
  assert.equal(first.handled,true);
  assert.equal(first.responseBody.response_action,'update');
  assert.ok(getField(first.responseBody.view,'actual_date'));
  const saved=await readRuntimeValue(env,'qbo-intake:v1:session-token');
  assert.equal(saved.stage,'detail');
  assert.equal(saved.choice.qbo_type,'Meeting');
  const requests=[];
  const previousFetch=global.fetch;
  global.fetch=async(url,init)=>{
    requests.push({url,body:JSON.parse(init.body)});
    return new Response(JSON.stringify({ok:true}),{status:200});
  };
  try{
    const back=await handleQboIntakeImmediateInteraction(
      payload('block_actions',QBO_INTAKE_CALLBACK,sample,
        [{action_id:QBO_BACK_ACTION,value:'back'}]),env);
    assert.equal(back.handled,true);
    assert.equal(requests.length,1);
    assert.ok(requests[0].url.endsWith('/views.update'));
    assert.equal(requests[0].body.view.submit.text,'Next');
    assert.equal(getField(requests[0].body.view,'account').element.initial_option.value,'Bremer');
    const switched=await handleQboIntakeImmediateInteraction(
      payload('view_submission',QBO_PICK_CALLBACK,
        state({account:v('Bremer'),qbo_type:v('RFQ')})),env);
    assert.equal(switched.responseBody.response_action,'update');
    assert.equal(getField(switched.responseBody.view,'actual_date'),undefined);
    assert.equal(getField(switched.responseBody.view,'company_name').element.initial_value,'Example Mfg');
    assert.equal(getField(switched.responseBody.view,'source').element.initial_option.value,'Call');
  }finally{
    global.fetch=previousFetch;
  }
});

test('private QBO pilot tester resolves manager chain without changing COE organization mappings',async()=>{
  const USER='U0AVDCE4CNB',ATL='U0B0T2WAKDF',TL='U0AVCMQ7UK1',CHANNEL='C0CGFMA9E4E';
  const people={
    [USER]:{member_id:USER,name:'Karan',email:null,team:'COE',role:'COE_ATL',manager_member_id:'U_COE_TL',active:1},
    [ATL]:{member_id:ATL,name:'Karan P',email:'atl@example.invalid',team:'SDR',role:'ATL',manager_member_id:TL,active:1},
    [TL]:{member_id:TL,name:'Pranil P',email:'tl@example.invalid',team:'SDR',role:'TL',manager_member_id:null,active:1}
  };
  let writes=0;
  const env={CHUCK_QBO_INTAKE_ENABLED:'true',
    CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:CHANNEL,
    CHUCK_QBO_PILOT_TESTER_ID:USER,
    CHUCK_QBO_PILOT_ATL_ID:ATL,
    CHUCK_QBO_PILOT_TL_ID:TL,
    CHUCK_DATA_DB:{
      prepare(sql){let args=[];return{
        bind(...v){args=v;return this},
        async first(){
          if(sql.includes('FROM sdr_reporting_mapping'))return null;
          if(sql.includes('FROM org_people'))return people[args[0]]||null;
          return null;
        },
        async all(){return{results:[{account:'Bremer',active:1}]}}
      }},
      batch(){writes++;throw Error('No writes should occur')}}
  };
  const value=await loadAuthorizedQboFormData(env,USER,CHANNEL);
  assert.equal(value.sdr.atl_member_id,ATL);
  assert.equal(value.sdr.tl_member_id,TL);
  assert.equal(value.sdr.active,1);
  assert.equal(writes,0);
  await assert.rejects(loadAuthorizedQboFormData(env,USER,'C_OTHER'),/Active SDR/);
  await assert.rejects(loadAuthorizedQboFormData(env,'U_OTHER',CHANNEL),/Active SDR/);
  people[ATL].manager_member_id='U_OTHER_TL';
  await assert.rejects(loadAuthorizedQboFormData(env,USER,CHANNEL),/no longer active or valid/);
});

test('optional Meeting expansion keeps typed values when toggled',async()=>{
  const env=mockEnv();
  await writeRuntimeValue(env,'qbo-intake:v1:session-token',{
    userId:'U_SDR',teamId:'T',channelId:'C_TEST',createdAt:Date.now(),
    ready:true,stage:'detail',choice:{account:'Bremer',qbo_type:'Meeting'},
    accounts:['Bremer'],showOptional:false,draft:{}},7200);
  const requests=[], oldFetch=global.fetch;
  global.fetch=async(url,init)=>{
    requests.push({url,body:JSON.parse(init.body)});
    return new Response(JSON.stringify({ok:true}),{status:200});
  };
  try{
    const show=await handleQboIntakeImmediateInteraction(
      payload('block_actions',QBO_INTAKE_CALLBACK,sample,
        [{action_id:QBO_MORE_ACTION,value:'show'}]),env);
    assert.equal(show.handled,true);
    assert.equal(requests.length,1);
    assert.ok(getField(requests[0].body.view,'specific_part'));
    assert.equal(getField(requests[0].body.view,'company_name').element.initial_value,'Example Mfg');
    const cached=await readRuntimeValue(env,'qbo-intake:v1:session-token');
    assert.equal(cached.showOptional,true);
    assert.equal(cached.draft.call_recording_file_id,'F12345678'); // retain Slack object ID across view update
    const hide=await handleQboIntakeImmediateInteraction(
      payload('block_actions',QBO_INTAKE_CALLBACK,
        state({...sample,specific_part:s('Steel Bracket')}),
        [{action_id:QBO_MORE_ACTION,value:'hide'}]),env);
    assert.equal(hide.handled,true);
    const final=await readRuntimeValue(env,'qbo-intake:v1:session-token');
    assert.equal(final.draft.specific_part,'Steel Bracket');
    assert.equal(final.showOptional,false);
  }finally{
    global.fetch=oldFetch;
  }
});
