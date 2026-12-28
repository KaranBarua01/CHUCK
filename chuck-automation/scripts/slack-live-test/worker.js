// TEMPORARY. Runs the released reminder code against a separate test Slack app and a throwaway
// database, so the real Slack flow can be proven without touching CHUCK, the Ops channel or a
// real meeting. Never deploy this over chuck-automation; delete it after the test.
import chuck from '../../src/worker.js';
import {runOutcomeReminderSweep,preEodDate,listCutoff,previousBusinessDate} from '../../src/features/qbo-intake/outcomeReminders.js';
import {isWeekendCtDate} from '../../src/scheduling/parallelReports.js';
import schema from '../../tests/fixtures/meeting-outcome-reminders-live-schema.sql';
export {ConversationStateDO} from '../../src/worker.js';

const KARAN='U0AVDCE4CNB',SOURCE='C0SLACKTEST1',MIN=60000;
const reply=(body,status=200)=>Response.json(body,{status});
const state=async(env,k,v)=>{
  await env.CHUCK_DATA_DB.prepare('CREATE TABLE IF NOT EXISTS slack_test_state(k TEXT PRIMARY KEY,v TEXT)').run();
  if(v===undefined)return (await env.CHUCK_DATA_DB.prepare('SELECT v FROM slack_test_state WHERE k=?').bind(k).first())?.v||'';
  await env.CHUCK_DATA_DB.prepare('INSERT OR REPLACE INTO slack_test_state VALUES(?,?)').bind(k,v).run();return v;
};

// Hard fence: whatever the code under test tries, Slack traffic can only reach the private test
// channel or Karan's own direct message, and nothing else on the internet is reachable.
const realFetch=globalThis.fetch.bind(globalThis);
const allowed=new Set(),SETUP=new Set(['auth.test','conversations.create','conversations.invite','conversations.archive']);
const VIEWS=new Set(['views.open','views.push','views.update']);
const POSTS=new Set(['chat.postMessage','chat.update','chat.postEphemeral','conversations.history']);
globalThis.fetch=async(input,init={})=>{
  const url=new URL(typeof input==='string'?input:input.url),method=url.pathname.replace('/api/','');
  if(url.hostname!=='slack.com')throw Error('Test fence: outside address blocked');
  const body=init.body?JSON.parse(init.body):Object.fromEntries(url.searchParams);
  const ok=SETUP.has(method)||VIEWS.has(method)||method==='conversations.open'&&body.users===KARAN||
    POSTS.has(method)&&allowed.has(body.channel)&&(method!=='chat.postEphemeral'||body.user===KARAN);
  if(!ok)throw Error('Test fence: '+method+' blocked');
  const r=await realFetch(input,init);
  if(method==='conversations.open'){const j=await r.clone().json();if(j.channel?.id)allowed.add(j.channel.id);}
  return r;
};
async function slack(env,method,body={}){
  const r=await fetch('https://slack.com/api/'+method,{method:'POST',headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const j=await r.json();if(!j.ok)throw Error(method+': '+j.error);return j;
}
async function testEnv(env){
  const channel=await state(env,'channel');
  if(channel)allowed.add(channel);
  return {...env,CHUCK_QBO_OPS_CHANNEL_ID:channel};
}

async function setup(env){
  const db=env.CHUCK_DATA_DB,me=await slack(env,'auth.test');
  if(!await db.prepare("SELECT 1 x FROM sqlite_master WHERE name='qbo_records'").first()){
    for(const s of schema.split('--;;'))if(s.trim()&&!/trg_qbo_client_identity_/.test(s))await db.prepare(s.trim().replace(/;$/,'')).run();
    for(const s of ["CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,email TEXT,team TEXT,role TEXT,manager_member_id TEXT,active INTEGER,created_at TEXT,updated_at TEXT,updated_by_member_id TEXT)",
      "CREATE TABLE user_reporting_lines(user_id INTEGER,manager_user_id INTEGER,relation_scope TEXT,effective_to_utc TEXT)",
      "CREATE VIEW v_canonical_org_people_current AS SELECT user_id,slack_member_id member_id,display_name name,employee_email email,operational_team team,primary_role_code role,NULL manager_member_id,operational_active active,created_at_utc created_at,source_updated_at updated_at,NULL updated_by_member_id FROM user_registry",
      "CREATE TABLE client_team_assignments(client_id INTEGER PRIMARY KEY,apm_id INTEGER,pm_id INTEGER,current_assignment TEXT NOT NULL DEFAULT '{}')",
      // Karan is the only person in this database, so nobody else can be tagged or messaged.
      `INSERT INTO org_people(member_id,name,team,role,active) VALUES('${KARAN}','Karan','APM','PM',1)`,
      `INSERT INTO user_registry(slack_member_id,registration_source,display_name,operational_team,operational_active,primary_role_code) VALUES('${KARAN}','org_people','Karan','APM',1,'PM')`,
      "INSERT INTO client_registry(client_id,account_key,registration_source,display_name,operational_active) VALUES(9001,'Example Client','verified_onboarding','Example Client',1)"])await db.prepare(s).run();
  }
  if(!await state(env,'channel')){
    const c=(await slack(env,'conversations.create',{name:'chuck-reminder-test-'+Date.now().toString(36),is_private:true})).channel.id;
    await slack(env,'conversations.invite',{channel:c,users:KARAN});await state(env,'channel',c);
  }
  return {team:me.team,bot:me.user,channel:await state(env,'channel')};
}
const ctParts=ms=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit',hour:'numeric',minute:'2-digit',hour12:true}).formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
  return {date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute} ${p.dayPeriod}`,iso:new Date(ms).toLocaleString('sv-SE',{timeZone:'America/Chicago'}).replace(' ','T')};};
async function meeting(env,id,company,startMs,am){
  const t=ctParts(startMs),at=new Date().toISOString();
  await env.CHUCK_DATA_DB.prepare(`INSERT INTO qbo_records(id,record_type,qbo,account,company_name,prospect_name,prospect_email,email,booked_date,actual_date,meeting_time,time_zone,
    meeting_datetime_ct,approved,is_approved,canonical_status,is_show,is_no_show,is_cancelled,is_rescheduled,is_confirmed,refresh_run_id,updated_at,workflow_submission_id,
    workflow_source_channel_id,workflow_sdr_member_id,client_id,client_identity_account_key,client_identity_evidence)
    VALUES(?,'Meeting','Meeting','Example Client',?,'Test Prospect','test@example.invalid','sdr@example.invalid','2026-12-01',?,?,'America/Chicago',?,'Yes',1,'Approved',0,0,0,0,0,'CHUCK_SLACK',?,?,?,NULL,9001,'example client','CAPTURE_CURRENT_ACCOUNT_KEY_ONLY')`)
    .bind(id,company,t.date,t.time,t.iso,at,crypto.randomUUID(),SOURCE).run();
  if(am)await env.CHUCK_DATA_DB.prepare('UPDATE qbo_activity SET assigned_pm_member_id=? WHERE response_id=?').bind(am,id).run();
}
/** The latest list time already behind us; its list is produced on request instead of at 4:30 PM CT. */
function lastListDate(now){
  let d=ctParts(now).date;
  while(isWeekendCtDate(d)||listCutoff(d)>now)d=previousBusinessDate(d);
  return d;
}
const steps={
  setup,
  // Two meetings that ended 31 minutes ago: one with an AM, one without. The real clock is used.
  async reminders(env){
    const now=Date.now(),start=Math.floor((now-61*MIN)/MIN)*MIN;
    await meeting(env,999901001,'Test One (has AM)',start,KARAN);await meeting(env,999901002,'Test Two (no AM)',start,'');
    return runOutcomeReminderSweep({cron:'*/5 * * * *',scheduledTime:now},await testEnv(env));
  },
  // Two more inside the latest list period, then the list run as if it were 4:30 PM CT.
  async list(env){
    const date=lastListDate(Date.now()),cutoff=listCutoff(date);
    if(preEodDate(cutoff)!==date)throw Error('List time does not match');
    await meeting(env,999901003,'Test Three (has AM)',cutoff-180*MIN,KARAN);await meeting(env,999901004,'Test Four (no AM)',cutoff-120*MIN,'');
    return {date,...await runOutcomeReminderSweep({cron:'*/5 * * * *',scheduledTime:cutoff},await testEnv(env))};
  },
  async state(env){
    const q=async s=>(await env.CHUCK_DATA_DB.prepare(s).all()).results;
    return {meetings:(await q('SELECT q.id,q.company_name,q.verdict,q.canonical_status,a.assigned_pm_member_id am,a.pm_prospect_showed showed,q.workflow_delivery_json d,a.journey_events_json j FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id'))
        .map(({d,j,...m})=>({...m,events:JSON.parse(j).map(e=>e.data.event_type),receipts:Object.entries(JSON.parse(d||'{}')).map(([k,v])=>[k.slice(0,18),v.status,v.state||v.reason||''])})),
      dms:await q('SELECT status,assigned_pm_member_id,attempts,last_error FROM pm_assignment_dm_outbox'),lists:await q('SELECT report_key,status,slack_ts,error_message FROM chuck_report_pilot_runs')};
  },
  async cleanup(env){await slack(env,'conversations.archive',{channel:await state(env,'channel')});return {archived:true};}
};
export default {
  async fetch(request,env,ctx){
    const {pathname}=new URL(request.url);
    if(request.method!=='POST')return reply({ok:false},404);
    if(pathname==='/slack/interactions'){
      const user=JSON.parse(new URLSearchParams(await request.clone().text()).get('payload')||'{}').user?.id;
      if(user!==KARAN)return reply({});
      return chuck.fetch(request,await testEnv(env),ctx);
    }
    const step=steps[pathname.replace('/test/','')];
    if(!step||!env.TEST_KEY||request.headers.get('x-test-key')!==env.TEST_KEY)return reply({ok:false},404);
    try{return reply({ok:true,result:await step(env)});}catch(e){return reply({ok:false,error:String(e?.message||e).slice(0,300)},500);}
  },
  async queue(batch,env,ctx){return chuck.queue(batch,await testEnv(env),ctx);}
};
