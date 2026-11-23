// Generates SQL from the actual production-path functions. No network/real DB.
import {applyReschedule,decideIdentity,loadRescheduleMeeting} from
  '../src/features/qbo-intake/reschedule.js';
import {loadOpsMeeting,listOpsMeetingsByDate,saveOpsMeetingOutcome} from
  '../src/features/qbo-intake/opsMeetingOutcomeStore.js';
import {calculateQboMeetingTime} from '../src/features/qbo-intake/meetingTime.js';
import {CANONICAL_MEETING_FIELDS} from '../src/features/qbo-intake/canonicalMeeting.js';

const make=()=>{
  const started='2026-11-19T10:00:00.000Z';
  const intake={
    submission_id:'SUBA15',submission_key:'VIEW_A15',response_id:'A15',
    sdr_member_id:'U_SDR',atl_member_id:'U_ATL',tl_member_id:'U_TL',
    source_channel_id:'D12345678',account:'Bremer',qbo_type:'Meeting',
    company_name:'OEM Products',prospect_name:'Alex Smith',
    prospect_email:'alex@example.com',job_title:'VP',booked_date:'2026-11-13',
    actual_date:'2026-11-20',meeting_time:'2:30 PM',
    time_zone:'America/New_York',call_summary:'Initial discussion',
    approval_status:'APPROVED',updated_at:started,created_at:started
  };
  const official={
    id:'A15',record_type:'Meeting',qbo:'Meeting',is_approved:1,
    account:'Bremer',company_name:'OEM Products',prospect_name:'Alex Smith',
    prospect_email:'alex@example.com',actual_date:'2026-11-20',
    meeting_time:'2:30 PM',time_zone:'America/New_York',
    meeting_datetime_ct:'2026-11-20T13:30:00',
    meeting_datetime_ist:'2026-11-21T01:00:00',
    slot_ct:'1:30 PM',canonical_status:'Approved',verdict:null,
    is_show:0,is_no_show:0,is_rescheduled:0,is_cancelled:0,
    updated_at:started,refresh_run_id:'CHUCK_SLACK'
  };
  const requests=new Map(),batches=[],queries=[];
  const canonRow=()=>{
    const result={...intake,canonical_updated_at:official.updated_at};
    for(const field of CANONICAL_MEETING_FIELDS)result['official_'+field]=official[field];
    return result;
  };
  const db={
    prepare(sql){const stmt={
      sql,args:[],
      bind(...args){this.args=args;return this;},
      async first(){
        queries.push(sql);
        if(sql.includes('FROM org_people'))return{
          member_id:'U_ATL',role:'ATL',team:'SDR',active:1,name:'ATL Test',
          email:'atl@example.com',manager_member_id:'U_TL',created_at:started,
          updated_at:started
        };
        if(sql.includes('FROM sdr_reporting_mapping'))return null;
        if(sql.includes('SELECT * FROM qbo_intake_submissions WHERE response_id='))
          return this.args[0]===intake.response_id?{...intake}:null;
        if(sql.includes('FROM qbo_records q JOIN qbo_intake_submissions i') ||
           sql.includes('FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id')){
          if(sql.includes('FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id') &&
            (!sql.includes("a.qbo_type='Meeting'")||!sql.includes("a.approval_status='APPROVED'")))
            throw Error('Ops lookup bypassed approved Meeting activity gate');
          return this.args[0]===official.id?canonRow():null;
        }
        if(sql.includes('SELECT is_show,verdict,canonical_status FROM qbo_records'))
          return {...official};
        if(sql.includes("event_type='RESCHEDULED'"))return null;
        if(sql.includes("event_type='OPS_MEETING_OUTCOME'"))return null;
        // Exact identity-review lookup must take precedence over the generic
        // pending-request scan; this fixture has an actual pending request.
        if(sql.includes('FROM qbo_intake_events')&&sql.includes('event_id=?'))
          return requests.get(this.args[0])||null;
        if(sql.includes("event_type='RESCHEDULE_IDENTITY_REQUEST'"))
          return sql.includes('SELECT actor_member_id,details_json')
            ?requests.get(this.args[0])||null:null;
        throw Error('Unexpected first SQL '+sql);
      },
      async all(){
        queries.push(sql);
        if(sql.includes('FROM qbo_records q JOIN qbo_intake_submissions i') ||
          sql.includes('FROM qbo_records q LEFT JOIN qbo_intake_submissions i') ||
          (sql.includes('FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id') &&
           sql.includes("a.qbo_type='Meeting'") && sql.includes("a.approval_status='APPROVED'")))
          return {results:[{response_id:official.id,origin:'CHUCK',account:official.account,
            company_name:official.company_name,prospect_name:official.prospect_name,
            actual_date:official.actual_date,
            meeting_datetime_ct:official.meeting_datetime_ct}]};
        throw Error('Unexpected all SQL '+sql);
      }
    };return stmt;},
    async batch(statements){
      const batch=statements.map(item=>({sql:item.sql,args:item.args}));
      batches.push(batch);
      for(const item of batch){
        const {sql,args}=item;
        if(sql.startsWith('UPDATE qbo_intake_submissions')){
          if(sql.includes('SET actual_date=')){
            Object.assign(intake,{actual_date:args[0],meeting_time:args[1],
              time_zone:args[2],updated_at:args[3]});
          }else if(sql.includes('SET prospect_name=')){
            Object.assign(intake,{prospect_name:args[0],prospect_email:args[1],
              updated_at:args[2]});
          }
        }else if(sql.startsWith('UPDATE qbo_records AS q')){
          if(sql.includes('SET actual_date=')){
            Object.assign(official,{actual_date:args[0],meeting_time:args[1],
              time_zone:args[2],meeting_datetime_ct:args[3],
              meeting_datetime_ist:args[4],slot_ct:args[5],updated_at:args[6],
              canonical_status:'Rescheduled',is_rescheduled:1,is_show:0,
              is_no_show:0,is_cancelled:0,verdict:null});
          }else if(sql.includes('SET prospect_name=')){
            Object.assign(official,{prospect_name:args[0],prospect_email:args[1],
              updated_at:args[2]});
          }else if(sql.includes('SET verdict=')){
            Object.assign(official,{verdict:args[0],canonical_status:args[1],
              is_show:args[2],is_no_show:args[3],is_cancelled:0,updated_at:args[4]});
          }
        }
      }
      return batch.map(()=>({meta:{changes:1}}));
    }
  };
  const env={CHUCK_DATA_DB:db,
    CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'true',
    CHUCK_QBO_CANONICAL_MEETING_UPDATES_ENABLED:'true',
    CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C0CGFMA9E4E',
    CHUCK_QBO_PRODUCTION_WRITE_ENABLED:'true',
    CHUCK_QBO_PRODUCTION_PILOT_CHANNEL_ID:'C0CGFMA9E4E'};
  return {env,intake,official,requests,batches,queries};
};
const scenarios={};
{
  const f=make(),row=await loadOpsMeeting(f.env,'A15','C0BHCU4DH4L');
  if(row?.account!=='Bremer'||row?.canonical_updated_at!==f.official.updated_at)
    throw Error('Ops must load official meeting');
  const list=await listOpsMeetingsByDate(f.env,'2026-11-20','C0BHCU4DH4L');
  if(list?.[0]?.response_id!=='A15')throw Error('Ops picker must use official meeting');
  const result=await saveOpsMeetingOutcome(f.env,{row,actor:'U_PM',
    viewId:'VIEWOPS15',attemptKey:'original',originChannel:'C0BHCU4DH4L',
    form:{prospectShowed:'YES',clientShowed:'YES',rating:'8',notes:'Both attended'}});
  if(!result.ok||result.verdict!=='Show')throw Error('Ops canonical outcome save failed');
  scenarios.ops={batch:f.batches.at(-1),queries:f.queries};
}
{
  const f=make(),row=await loadRescheduleMeeting(f.env,'A15');
  if(!row||row.canonical_updated_at!==f.official.updated_at)
    throw Error('Reschedule must load canonical row');
  const next=calculateQboMeetingTime('2026-11-23','3:30 PM','America/New_York');
  const saved=await applyReschedule(f.env,row,'U_SDR',{
    prospectName:'Alex Smith',prospectEmail:'alex@example.com',converted:next
  },'VIEWRESCHEDULE15');
  if(!saved.ok||!saved.schedule||f.official.actual_date!=='2026-11-23')
    throw Error('Canonical reschedule did not update the official row');
  scenarios.reschedule={batch:f.batches.at(-1),queries:f.queries};
}
{
  const f=make(),requestId='550e8400-e29b-41d4-a716-446655440000';
  const detail={request_id:requestId,old_name:'Alex Smith',old_email:'alex@example.com',
    new_name:'Alexandra Smith',new_email:'alexandra@example.com'};
  f.requests.set('rs-request:'+requestId,{actor_member_id:'U_SDR',
    details_json:JSON.stringify(detail)});
  const res=await decideIdentity(f.env,'A15',requestId,'U_ATL',true);
  if(!res.ok||f.official.prospect_name!=='Alexandra Smith')
    throw Error('Canonical identity review failed: '+String(res.message));
  scenarios.identity={batch:f.batches.at(-1),queries:f.queries,requestId,detail};
}
for(const [name,scenario] of Object.entries(scenarios)){
  if(scenario.queries.some(sql=>sql.includes('qbo_tracker_test'))||
    scenario.batch.some(stmt=>stmt.sql.includes('qbo_tracker_test')))
    throw Error(name+' still relies on test tracker');
  if(scenario.batch.some(stmt=>stmt.sql.includes('INSERT INTO qbo_records')))
    throw Error(name+' is using staging UPSERT instead of direct UPDATE');
  if(!scenario.batch.some(stmt=>stmt.sql.startsWith('UPDATE qbo_records AS q')))
    throw Error(name+' lacks canonical UPDATE');
}
process.stdout.write(JSON.stringify(scenarios));
