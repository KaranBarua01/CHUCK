import assert from 'node:assert/strict';
import test from 'node:test';
import {buildQboIntakeView,buildQboIntakeLoadingView,parseQboIntakeValues,validateQboIntakeValues} from '../src/features/qbo-intake/modalView.js';
import {qboIntakeEnabled,qboIntakeChannelAllowed,loadAuthorizedQboFormData,handleQboIntakeImmediateInteraction} from '../src/features/qbo-intake/interactions.js';
import {savePendingQboIntake} from '../src/features/qbo-intake/store.js';

const s = value=>({value});
const v = value=>({selected_option:{value}});
const date = value=>({selected_date:value});
const tm = value=>({selected_time:value});
function state(fields={}) {
  return Object.fromEntries(Object.entries(fields).map(([key,value])=>[key,{[key]:value}]));
}
const sample=state({
  account:v('Bremer'),qbo_type:v('Meeting'),company_name:s('Example Mfg'),
  prospect_name:s('Sam'),prospect_email:s('sam@example.com'),job_title:s('Buyer'),
  booked_date:date('2026-11-11'),actual_date:date('2026-11-12'),meeting_time:tm('09:00'),
  time_zone:v('America/Chicago'),call_summary:s('Needs machined components'),
  call_recording:{files:['F12345678']},sdr_rating:v('7')
});
test('CHUCK QBO form has one client selector and Slack-native file upload',()=>{
  const view=buildQboIntakeView('token',['Bremer','CMDT']);
  assert.equal(view.type,'modal');
  assert.equal(view.submit.text,'Submit');
  assert.deepEqual(view.blocks.find(x=>x.block_id==='account').element.options.map(x=>x.value),['Bremer','CMDT']);
  const file=view.blocks.find(x=>x.block_id==='call_recording');
  assert.equal(file.element.type,'file_input');
  assert.deepEqual(file.element.filetypes,['mp3','wav','m4a','mp4','ogg']);
  assert.equal(file.element.max_files,1);
  assert.equal(buildQboIntakeLoadingView('token').submit,undefined);
  assert.equal(buildQboIntakeView('token',[]).submit,undefined);
  assert.equal(buildQboIntakeView('token',Array.from({length:101},(_,i)=>String(i))).submit,undefined);
});
test('submission parses values, validates meeting dates, rejects inactive account and unsupported timezone',()=>{
  const values=parseQboIntakeValues(sample);
  assert.equal(values.call_recording_file_id,'F12345678');
  assert.equal(values.sdr_rating,7);
  assert.deepEqual(validateQboIntakeValues(values,['Bremer']),{});
  assert.equal(validateQboIntakeValues({...values,account:'Inactive'},['Bremer']).account,'Select an active client.');
  assert.ok(validateQboIntakeValues({...values,actual_date:''},['Bremer']).actual_date);
  assert.ok(validateQboIntakeValues({...values,time_zone:'Other'},['Bremer']).time_zone);
});
test('feature flag fails closed, unrelated interactions remain unhandled',async()=>{
  assert.equal(qboIntakeEnabled({}),false);
  assert.equal(qboIntakeEnabled({CHUCK_QBO_INTAKE_ENABLED:'true'}),true);
  assert.equal(qboIntakeChannelAllowed({CHUCK_QBO_INTAKE_ENABLED:'true',CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C_TEST'},'C_TEST'),true);
  assert.equal(qboIntakeChannelAllowed({CHUCK_QBO_INTAKE_ENABLED:'true',CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C_TEST'},'C_OTHER'),false);
  assert.equal(qboIntakeChannelAllowed({CHUCK_QBO_INTAKE_ENABLED:'false',CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C_TEST'},'C_TEST'),false);
  assert.equal(qboIntakeChannelAllowed({CHUCK_QBO_INTAKE_ENABLED:'true'},'C_TEST'),false);
  assert.deepEqual(await handleQboIntakeImmediateInteraction({type:'block_actions'},{}),{handled:false});
  const blocked=await handleQboIntakeImmediateInteraction({
    type:'view_submission',view:{callback_id:'chuck_qbo_intake_submit_v1'}
  },{});
  assert.equal(blocked.responseBody.response_action,'errors');
});
test('SDR mapping and active clients come from D1, not form-entered manager fields',async()=>{
  const row={sdr_member_id:'U_SDR',atl_member_id:'U_ATL',tl_member_id:'U_TL',active:1};
  const accounts=[{account:'Bremer',active:1},{account:'Inactive',active:0}];
  const env={CHUCK_DATA_DB:{prepare(sql){
    const isSdr=sql.includes('FROM sdr_reporting_mapping');
    return {bind(){return this},async first(){return isSdr?row:null},async all(){return {results:isSdr?[]:accounts}}};
  }}};
  const resolved=await loadAuthorizedQboFormData(env,'U_SDR');
  assert.deepEqual(resolved.accounts,['Bremer']);
  assert.equal(resolved.sdr.atl_member_id,'U_ATL');
  assert.equal(resolved.sdr.tl_member_id,'U_TL');
});
test('pending record saves to independent intake tables with a unique view id',async()=>{
  const sqls=[];
  const db={prepare(sql){
    return {bind(...args){this.args=args;return this},async first(){return null}};
  },async batch(statements){sqls.push(...statements)}};
  const env={CHUCK_DATA_DB:db};
  const result=await savePendingQboIntake(env,{
    userId:'U_SDR',teamId:'T',channelId:'C',viewId:'V1',
    mapping:{atl_member_id:'U_ATL',tl_member_id:'U_TL'},
    values:parseQboIntakeValues(sample)
  });
  assert.match(result.response_id,/^CHQ-/);
  assert.equal(sqls.length,2);
  assert.ok(sqls[0].args.includes('PENDING')===false);
  assert.ok(sqls[0].args.includes('Bremer'));
  assert.ok(sqls[1].args.includes('SUBMITTED'));
  assert.ok(!String(sqls[0]).includes('qbo_records'));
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
