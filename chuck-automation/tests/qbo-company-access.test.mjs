import test from 'node:test';
import assert from 'node:assert/strict';
import {
 qboCompanyRolloutEnabled,qboSdrTeamChannelIds,qboIsTestOrigin,
 qboProductionSourceAllowed,qboIntakeOriginAllowed,qboOpsInvocationAllowed,
 qboMeetingFinderInvocationAllowed,isAuthorizedSdrPerson,
 isAuthorizedOpsPerson,isAuthorizedFinderPerson,isSlackDirectMessage
} from '../src/features/qbo-intake/commandAccess.js';
import {qboIntakeChannelAllowed} from '../src/features/qbo-intake/interactions.js';
import {reschedulePilotAllowed,rescheduleRecordOriginAllowed} from '../src/features/qbo-intake/reschedule.js';
import {opsMeetingPilotAllowed} from '../src/features/qbo-intake/opsMeetingUpdate.js';
import {buildQboProductionUpsertSql,qboProductionUpsertStatement} from '../src/features/qbo-intake/qboProductionWriter.js';
const config={
 CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'true',CHUCK_QBO_INTAKE_ENABLED:'true',
 CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C0CGFMA9E4E',
 CHUCK_QBO_RESCHEDULE_ENABLED:'true',
 CHUCK_QBO_RESCHEDULE_PILOT_TESTER_ID:'U0AVDCE4CNB',
 CHUCK_QBO_RESCHEDULE_PILOT_CHANNEL_ID:'C0CGFMA9E4E',
 CHUCK_OPS_MEETING_UPDATE_ENABLED:'true',
 CHUCK_OPS_MEETING_UPDATE_PILOT_TESTER_ID:'U0AVDCE4CNB',
 CHUCK_OPS_MEETING_UPDATE_PILOT_CHANNEL_ID:'C0CGFMA9E4E',
 CHUCK_QBO_OPS_CHANNEL_ID:'C0BHCU4DH4L',
 CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID:'C0C99QFK6TY',
 CHUCK_QBO_ATL_CHANNELS_JSON:JSON.stringify({
  U0B0T2WAKDF:'C0BLP1GCSE6',U0B0APC1KRB:'C0BLP2D129Y'
 }),
 CHUCK_QBO_SDR_TEAM_CHANNELS_JSON:'[]',
 CHUCK_QBO_PRODUCTION_WRITE_ENABLED:'true',
 CHUCK_QBO_PRODUCTION_PILOT_CHANNEL_ID:'C0CGFMA9E4E'
};
test('command policy: SDR team channels and CHUCK DM, never general channels',()=>{
 assert.equal(qboCompanyRolloutEnabled(config),true);
 assert.equal(isSlackDirectMessage('D12345678'),true);
 assert.equal(qboSdrTeamChannelIds(config).length,2);
 for(const channel of ['D12345678','C0BLP1GCSE6','C0BLP2D129Y']){
  assert.equal(qboProductionSourceAllowed(config,channel),true);
  assert.equal(qboIntakeChannelAllowed(config,channel),true);
  assert.equal(reschedulePilotAllowed(config,'U_SDR',channel),true);
 }
 for(const channel of ['C0BHCU4DH4L','C0C99QFK6TY','C_RANDOM','G12345678']){
  assert.equal(qboProductionSourceAllowed(config,channel),false);
  assert.equal(qboIntakeChannelAllowed(config,channel),false);
  assert.equal(reschedulePilotAllowed(config,'U_SDR',channel),false);
 }
 assert.equal(qboProductionSourceAllowed(config,'C0CGFMA9E4E'),false);
 assert.equal(qboIsTestOrigin(config,'C0CGFMA9E4E'),true);
 assert.equal(qboIntakeChannelAllowed(config,'C0CGFMA9E4E'),true);
 assert.equal(reschedulePilotAllowed(config,'U0AVDCE4CNB','C0CGFMA9E4E'),true);
 assert.equal(reschedulePilotAllowed(config,'U_SDR','C0CGFMA9E4E'),false);
 assert.equal(qboIntakeOriginAllowed({...config,CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'false'},'D12345678'),false);
 assert.equal(qboSdrTeamChannelIds({...config,CHUCK_QBO_SDR_TEAM_CHANNELS_JSON:'["C0BLP1GCSE6","C0BLP2D129Y"]'}).length,2);
});
test('find-meeting only in operations and confirmation channels',()=>{
 for(const channel of ['C0BHCU4DH4L','C0C99QFK6TY'])
  assert.equal(qboMeetingFinderInvocationAllowed(config,channel),true);
 for(const channel of ['D12345678','C0BLP1GCSE6','C0CGFMA9E4E'])
  assert.equal(qboMeetingFinderInvocationAllowed(config,channel),false);
});
test('ops meeting updater only in CHUCK DM and Ops channel',()=>{
 assert.equal(qboOpsInvocationAllowed(config,'D12345678'),true);
 assert.equal(qboOpsInvocationAllowed(config,'C0BHCU4DH4L'),true);
 assert.equal(qboOpsInvocationAllowed(config,'C0BLP1GCSE6'),false);
 assert.equal(opsMeetingPilotAllowed(config,'U_PM','D12345678'),true);
 assert.equal(opsMeetingPilotAllowed(config,'U_PM','C0BHCU4DH4L'),true);
 assert.equal(opsMeetingPilotAllowed(config,'U_PM','C0BLP1GCSE6'),false);
 assert.equal(opsMeetingPilotAllowed(config,'U0AVDCE4CNB','C0CGFMA9E4E'),true);
});
test('authorization is role+active, independent of command channel',()=>{
 const person=(role,team,active=1)=>({role,team,active});
 assert.equal(isAuthorizedSdrPerson(person('SDR','SDR')),true);
 assert.equal(isAuthorizedSdrPerson(person('SDR','SDR',0)),false);
 assert.equal(isAuthorizedSdrPerson(person('ATL','SDR')),false);
 assert.equal(isAuthorizedOpsPerson(person('PM','APM')),true);
 assert.equal(isAuthorizedOpsPerson(person('APM','APM')),true);
 assert.equal(isAuthorizedOpsPerson(person('ATL','SDR')),false);
 for(const role of ['SDR','ATL','TL'])
  assert.equal(isAuthorizedFinderPerson(person(role,'SDR')),true);
 for(const role of ['APM','PM'])
  assert.equal(isAuthorizedFinderPerson(person(role,'APM')),true);
 assert.equal(isAuthorizedFinderPerson(person('COE','COE')),false);
 assert.equal(isAuthorizedFinderPerson(person('TL','SDR',0)),false);
});
test('rescheduling cannot cross from test to production meetings or vice versa',()=>{
 assert.equal(rescheduleRecordOriginAllowed(config,{source_channel_id:'C0CGFMA9E4E'},'C0CGFMA9E4E'),true);
 assert.equal(rescheduleRecordOriginAllowed(config,{source_channel_id:'D12345678'},'C0CGFMA9E4E'),false);
 assert.equal(rescheduleRecordOriginAllowed(config,{source_channel_id:'D12345678'},'D12345678'),true);
 assert.equal(rescheduleRecordOriginAllowed(config,{source_channel_id:'C0CGFMA9E4E'},'D12345678'),false);
});
test('official D1 writer excludes test source and requires mapped active SDR',()=>{
 const sql=buildQboProductionUpsertSql({sourceMode:'production',teamChannelCount:2});
 assert.match(sql,/i\.source_channel_id<>\?/);
 assert.match(sql,/m\.active=1/);
 assert.match(sql,/source_channel_id IN \(\?,\?\)/);
 assert.match(sql,/ON CONFLICT\(id\) DO UPDATE/);
 assert.match(sql,/qbo_records\.refresh_run_id='CHUCK_SLACK'/);
 assert.equal((sql.match(/\?/g)||[]).length,4);
 const db={prepare(source){return{bind(...args){return{source,args}}}}};
 const row=qboProductionUpsertStatement(config,db,'SUB_A9');
 assert.deepEqual(row.args,['C0CGFMA9E4E','C0BLP1GCSE6','C0BLP2D129Y','SUB_A9']);
 assert.match(row.source,/m\.active=1/);
 const pilotEnv={...config,CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'false'};
 assert.deepEqual(qboProductionUpsertStatement(pilotEnv,db,'SUB_A9').args,
  ['C0CGFMA9E4E','SUB_A9']);
 assert.throws(()=>buildQboProductionUpsertSql({sourceMode:'production',teamChannelCount:-1}));
});
