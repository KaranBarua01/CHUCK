// Real SQLite with the live qbo/assignment/report schema and triggers, a Slack stand-in that
// keeps messages, modals and Block Kit limits, and the real queue and interaction handlers.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {handleRequestPipelineMessage} from '../../src/infrastructure/requestPipeline.js';
import {handleOutcomeReminderInteraction} from '../../src/features/qbo-intake/outcomeReminderInteractions.js';
import {handleOpsMeetingUpdateInteraction} from '../../src/features/qbo-intake/opsMeetingUpdate.js';
import {handleRescheduleInteraction} from '../../src/features/qbo-intake/reschedule.js';
import {runOutcomeReminderSweep} from '../../src/features/qbo-intake/outcomeReminders.js';
import {calculateQboMeetingTime} from '../../src/features/qbo-intake/meetingTime.js';

export const OPS='C0BHCU4DH4L',TEAM='T0INSIDEJOB';
export const PEOPLE={BARUCH:'U0BFWF3T0H5',PEDRO:'U0B07Q1JREX',SERGIO:'U0C3ZASSW81',ARION:'U0BGMEMK10X',KARAN:'U0AVDCE4CNB',
  BENSON:'U0BH0RG8DHU',GONE:'U0GONE00001',SDR:'U0SDR000001',ATL:'U0ATL000001'};
const directory=[[PEOPLE.BARUCH,'Baruch Beltran','PM','APM',1],[PEOPLE.PEDRO,'Pedro Palacios','PM','APM',1],[PEOPLE.SERGIO,'Sergio Lopez Valero','PM','APM',1],
  [PEOPLE.ARION,'Arión Magadan','PM','APM',1],[PEOPLE.KARAN,'Karan','PM','APM',1],[PEOPLE.BENSON,'Benson','APM','APM',1],
  [PEOPLE.GONE,'Former AM','PM','APM',0],[PEOPLE.SDR,'Synthetic SDR','SDR','SDR',1],[PEOPLE.ATL,'Synthetic ATL','ATL','SDR',1]];
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const productionVars=JSON.parse(read('../../wrangler.jsonc').split('\n').filter(l=>!/^\s*\/\//.test(l)).join('\n').replace(/,(\s*[}\]])/g,'$1')).vars;

/** CT wall clock to epoch, through the product's own conversion. */
export const ct=(date,time)=>calculateQboMeetingTime(date,time,'America/Chicago').epoch_ms;

function checkBlocks(blocks,limit){
  assert.ok(blocks.length<=limit,'Slack block limit: '+blocks.length);
  for(const b of blocks){
    if(b.type==='section'){assert.ok(b.text.text.length>0&&b.text.text.length<=3000);}
    const buttons=[...(b.elements||[]),...(b.accessory?[b.accessory]:[])].filter(e=>e.type==='button');
    for(const e of buttons){assert.ok(e.text.text.length<=75);assert.ok(e.value.length<=2000);assert.ok((e.accessibility_label||'').length<=75);}
    if(b.type==='actions')assert.equal(new Set(b.elements.map(e=>e.action_id)).size,b.elements.length,'action IDs unique in a block');
  }
}
export function harness(t,{now=ct('2026-12-28','9:00 AM'),flags={}}={}){
  const sql=new DatabaseSync(':memory:');
  for(const statement of read('../fixtures/meeting-outcome-reminders-live-schema.sql').split('--;;'))sql.exec(statement.replace(/;\s*$/,''));
  for(const name of ['capture','account_correction','stable'])sql.exec('DROP TRIGGER trg_qbo_client_identity_'+name);
  sql.exec(`CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,email TEXT,team TEXT,role TEXT,manager_member_id TEXT,active INTEGER,created_at TEXT,updated_at TEXT,updated_by_member_id TEXT);
   CREATE TABLE user_reporting_lines(user_id INTEGER,manager_user_id INTEGER,relation_scope TEXT,effective_to_utc TEXT);
   CREATE VIEW v_canonical_org_people_current AS SELECT user_id,slack_member_id member_id,display_name name,employee_email email,operational_team team,primary_role_code role,NULL manager_member_id,operational_active active,created_at_utc created_at,source_updated_at updated_at,NULL updated_by_member_id FROM user_registry;
   CREATE TABLE client_team_assignments(client_id INTEGER PRIMARY KEY,apm_id INTEGER,pm_id INTEGER,current_assignment TEXT NOT NULL DEFAULT '{}');`);
  const person=(id,name,role,team,active)=>{
    sql.prepare('INSERT INTO org_people(member_id,name,email,team,role,active) VALUES(?,?,?,?,?,?)').run(id,name,id+'@example.invalid',team,role,active);
    sql.prepare("INSERT INTO user_registry(slack_member_id,registration_source,display_name,operational_team,operational_active,primary_role_code) VALUES(?,'org_people',?,?,?,?)").run(id,name,team,active,role);
  };
  directory.forEach(p=>person(...p));
  const userId=id=>sql.prepare('SELECT user_id FROM user_registry WHERE slack_member_id=?').get(id).user_id;
  let clientSeq=2000;
  const client=(name,{apm='',pm=''}={})=>{
    const found=sql.prepare('SELECT client_id FROM client_registry WHERE account_key=?').get(name);
    const id=found?.client_id??++clientSeq;
    if(!found)sql.prepare("INSERT INTO client_registry(client_id,account_key,registration_source,display_name,operational_active) VALUES(?,?,'verified_onboarding',?,1)").run(id,name,name);
    if(apm||pm)sql.prepare('INSERT OR REPLACE INTO client_team_assignments(client_id,apm_id,pm_id) VALUES(?,?,?)').run(id,apm?userId(apm):null,pm?userId(pm):null);
    return id;
  };
  const stamp=()=>new Date(Date.now()).toISOString();
  const meeting=(id,{account='Acro',company='Faith Technologies',date='2026-12-28',time='2:00 PM',zone='America/Chicago',ctTime,am='',native=true,
    qbo='Meeting',approved=1,verdict=null,status=approved?'Approved':'Pending',show=0,noShow=0,cancelled=0,rescheduled=0,source='C0BLP1GCSE6'}={})=>{
    let converted='';try{converted=calculateQboMeetingTime(date,time,zone).meeting_datetime_ct;}catch{}
    const clientId=client(account);
    sql.prepare(`INSERT INTO qbo_records(id,record_type,qbo,account,company_name,prospect_name,prospect_email,email,booked_date,actual_date,meeting_time,time_zone,
      meeting_datetime_ct,approved,is_approved,verdict,canonical_status,is_show,is_no_show,is_cancelled,is_rescheduled,is_confirmed,refresh_run_id,updated_at,
      workflow_submission_id,workflow_source_channel_id,workflow_sdr_member_id,client_id,client_identity_account_key,client_identity_evidence)
      VALUES(?,?,?,?,?,'Pat Prospect','pat@prospect.example','sdr@example.invalid','2026-12-01',?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,'CAPTURE_CURRENT_ACCOUNT_KEY_ONLY')`).run(id,qbo==='Meeting'?'Meeting':'NonMeeting',qbo,account,company,
      date,time,zone,ctTime??converted,approved===1?'Yes':approved===0?'No':null,approved===1?1:0,verdict,status,show,noShow,cancelled,rescheduled,
      native?'CHUCK_SLACK':'SCHEDULE_1',stamp(),native?'11111111-1111-4111-8111-'+String(id).padStart(12,'0'):null,native?source:null,native?PEOPLE.SDR:null,clientId,account.toLowerCase());
    if(am)sql.prepare('UPDATE qbo_activity SET assigned_pm_member_id=? WHERE response_id=?').run(am,id);
    return id;
  };
  const statement=(q,args=[])=>({bind:(...a)=>statement(q,a),
    async first(){await h.beforeQuery?.(q);return sql.prepare(q).get(...args)||null;},
    async all(){await h.beforeQuery?.(q);return {results:sql.prepare(q).all(...args).map(r=>({...r}))};},
    async run(){await h.beforeWrite?.(q,args);const before=sql.prepare('SELECT total_changes() n').get().n;sql.prepare(q).run(...args);
      return {meta:{changes:sql.prepare('SELECT total_changes() n').get().n-before}};}});
  const db={prepare:q=>statement(q),async batch(list){sql.exec('BEGIN');try{const out=[];for(const s of list)out.push(await s.run());sql.exec('COMMIT');return out;}catch(e){sql.exec('ROLLBACK');throw e;}}};

  // ---- Slack ----
  const slack={channels:new Map(),views:new Map(),ephemeral:[],calls:[],fail:null,seq:0};
  const messages=c=>slack.channels.get(c)||slack.channels.set(c,[]).get(c);
  const json=(body,init={})=>Response.json(body,init);
  t.mock.method(globalThis,'fetch',async(url,init={})=>{
    const u=new URL(String(url)),method=u.pathname.replace('/api/',''),body=init.body?JSON.parse(init.body):Object.fromEntries(u.searchParams);
    slack.calls.push({method,body,at:Date.now()});
    const injected=await slack.fail?.(method,body);
    if(injected&&!injected.lostReply){
      if(injected.network)throw Error('network connection lost');
      return json({ok:false,error:injected.error},{status:injected.status||200,headers:injected.retryAfter?{'Retry-After':String(injected.retryAfter)}:{}});
    }
    const reply=(()=>{
      if(method==='auth.test')return {user_id:'U0CHUCKBOT1',bot_id:'B0CHUCKBOT1'};
      if(method==='conversations.open')return {channel:{id:'D0'+body.users.slice(1)}};
      if(method==='chat.postMessage'){
        checkBlocks(body.blocks||[],50);for(const a of body.attachments||[])checkBlocks(a.blocks||[],50);
        const ts=Math.floor(Date.now()/1000)+'.'+String(++slack.seq).padStart(6,'0');
        messages(body.channel).push({ts,user:'U0CHUCKBOT1',text:body.text,blocks:body.blocks,attachments:body.attachments,versions:[]});
        return {channel:body.channel,ts};
      }
      if(method==='chat.update'){
        checkBlocks(body.blocks||[],50);
        const m=messages(body.channel).find(x=>x.ts===body.ts);
        if(!m)return {error:'message_not_found'};
        m.versions.push({text:m.text,blocks:m.blocks});m.text=body.text;m.blocks=body.blocks;return {ts:m.ts};
      }
      if(method==='conversations.history')return {messages:messages(body.channel).filter(m=>Number(m.ts)>=Number(body.oldest)&&Number(m.ts)<=Number(body.latest)),has_more:false};
      if(method==='chat.postEphemeral'){slack.ephemeral.push(body);return {};}
      if(['views.open','views.push','views.update'].includes(method)){
        assert.ok(body.view.title.text.length<=24,'modal title limit');checkBlocks(body.view.blocks,100);
        const id=method==='views.update'?body.view_id:'V'+(++slack.seq);
        slack.views.set(id,body.view);slack.lastView=id;return {view:{id,...body.view}};
      }
      throw Error('Unexpected Slack call '+method);
    })();
    if(injected?.lostReply)throw Error('network connection lost');
    return json({ok:!reply.error,...reply});
  });
  // ---- Durable session storage and the request queue ----
  const values=new Map();
  const CONVERSATION_STATE={getByName:name=>({async fetch(_url,{method='GET',body}={}){
    if(method==='PUT'){values.set(name,JSON.parse(body).value);return json({ok:true});}
    return values.has(name)?json({value:values.get(name)}):new Response('',{status:404});}})};
  const queue=[];
  const env={...productionVars,CHUCK_DATA_DB:db,CONVERSATION_STATE,SLACK_BOT_TOKEN:'test-token',SLACK_SIGNING_SECRET:'test-signing-secret',
    CHUCK_INTEGER_RESPONSE_IDS_ENABLED:'true',CHUCK_REQUEST_PIPELINE:{send:async m=>{queue.push(m);}},
    CHUCK_OUTCOME_REMINDERS_ACTIVE_FROM_UTC:'2026-12-20T00:00:00Z',CHUCK_OUTCOME_REMINDERS_INDIVIDUAL_ENABLED:'true',
    CHUCK_OUTCOME_REMINDERS_CONSOLIDATED_ENABLED:'true',CHUCK_OUTCOME_NOTIFY_AM_ENABLED:'true',...flags};
  const background=[],ctx={waitUntil:p=>background.push(p)};
  t.mock.timers.enable({apis:['Date'],now});

  const h={sql,env,slack,queue,ctx,meeting,client,person,userId,beforeWrite:null,beforeQuery:null,
    at(ms){t.mock.timers.setTime(ms);return h;},
    async tick(ms=Date.now()){h.at(ms);const out=await runOutcomeReminderSweep({cron:'*/5 * * * *',scheduledTime:ms},env);await h.settle();return out;},
    /** Run the five-minute cron from `from` through `to`, as production does. */
    async cron(from,to){let last;for(let ms=from;ms<=to;ms+=300000)last=await h.tick(ms);return last;},
    async settle(){
      for(let i=0;i<30&&(background.length||queue.length);i++){
        await Promise.all(background.splice(0));
        for(const job of queue.splice(0))await handleRequestPipelineMessage(job,env,ctx);
      }
      await Promise.all(background.splice(0));
    },
    posts:(channel=OPS)=>messages(channel),
    reminders:()=>messages(OPS).filter(m=>m.blocks?.[0]?.block_id?.startsWith('outcome-reminder:')&&!/Meeting Outcome|All meeting outcomes/.test(m.versions[0]?.text||m.text)),
    lists:()=>messages(OPS).filter(m=>/Meeting Outcomes? Pending|All meeting outcomes/.test(m.versions[0]?.text||m.text)&&m.blocks?.length),
    view:id=>slack.views.get(id||slack.lastView),
    async send(payload){
      for(const handler of [handleOutcomeReminderInteraction,handleOpsMeetingUpdateInteraction,handleRescheduleInteraction]){
        const r=await handler(payload,env,ctx);
        if(r.handled){
          const next=r.responseBody;
          if(next?.response_action==='update'){slack.views.set(payload.view.id,next.view);slack.lastView=payload.view.id;}
          await h.settle();return next||{};
        }
      }
      throw Error('Nobody handled this interaction');
    },
    click(actor,message,action,{channel=OPS,nth=0}={}){
      const found=buttons(message.blocks||message.attachments[0].blocks).filter(b=>b.text.text===action)[nth];
      assert.ok(found,'button '+action+' is present');
      return h.send({type:'block_actions',trigger_id:'trigger',user:{id:actor},team:{id:TEAM},channel:{id:channel},actions:[found]});
    },
    clickIn(actor,viewId,action,nth=0){
      const found=buttons(slack.views.get(viewId).blocks).filter(b=>b.text.text===action)[nth];
      assert.ok(found,'modal button '+action+' is present');
      return h.send({type:'block_actions',trigger_id:'trigger',user:{id:actor},team:{id:TEAM},view:{id:viewId,...slack.views.get(viewId)},actions:[found]});
    },
    submit(actor,viewId,fields){
      const v=slack.views.get(viewId),state={};
      for(const [k,x] of Object.entries(fields))state[k]={[k]:x!==null&&typeof x==='object'?x:k==='notes'||/name|email|meeting_time/.test(k)?{value:x}:{selected_option:x===null?null:{value:x}}};
      return h.send({type:'view_submission',user:{id:actor},team:{id:TEAM},view:{id:viewId,callback_id:v.callback_id,private_metadata:v.private_metadata,state:{values:state}}});
    },
    outcome:(actor,viewId,prospect='YES',clientShowed='YES',rating='8')=>h.submit(actor,viewId,{meeting_disposition:'ATTENDANCE',prospect_showed:prospect,client_showed:clientShowed,rating:prospect==='YES'?rating:null,notes:''}),
    record:id=>({...sql.prepare('SELECT * FROM qbo_records WHERE id=?').get(id)}),
    activity:id=>({...sql.prepare('SELECT * FROM qbo_activity WHERE response_id=?').get(id)}),
    events:id=>JSON.parse(h.activity(id).journey_events_json).map(e=>e.data),
    receipts:id=>Object.entries(JSON.parse(h.record(id).workflow_delivery_json||'{}')).filter(([k])=>k.startsWith('OUTCOME_REMINDER_')).map(([,v])=>v)};
  t.after(()=>sql.close());
  return h;
}
export const buttons=blocks=>(blocks||[]).flatMap(b=>[...(b.elements||[]),...(b.accessory?[b.accessory]:[])]).filter(e=>e.type==='button');
export const labels=m=>buttons(m.blocks).map(b=>b.text.text);
export const textOf=m=>(m.blocks||[]).map(b=>b.text?.text||(b.elements||[]).map(e=>typeof e.text==='string'?e.text:'').join(' ')).filter(Boolean).join('\n');
