import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {formatCompactMeetingReport,classifyMeetingDay,loadCompactMeetingRows} from '../src/scheduling/compactMeetingReports.js';
import {runScheduledPilotReport} from '../src/scheduling/parallelReports.js';

const day='2026-11-25',cutoff=Date.parse(day+'T23:00:00Z');
const slot=(d,t='10:00')=>({date:d,time:t,timezone:'America/Chicago',ct:d+'T'+t+':00'});
const at=t=>day+'T'+t+'Z';
const wrap=data=>({origin:'CHUCK_RUNTIME',data});
const move=(id,old,next,t='18:00:00')=>wrap({event_id:id,event_type:'RESCHEDULED',happened_at_utc:at(t),old,new:next});
const outcome=(id,attempt,meeting,ps,cs,t='17:00:00',rating=8)=>wrap({event_id:id,event_type:'OPS_MEETING_OUTCOME',happened_at_utc:at(t),attempt_key:attempt,meeting,prospect_showed:ps,client_showed:cs,rating});
const row=(id,dt=day,events=[],fields={})=>({id,account:'Client '+id,company_name:'Prospect '+id,actual_date:dt,meeting_datetime_ct:dt+'T10:00:00',approved:'Yes',is_approved:1,approval_status:'APPROVED',sod_id:id,journey_events_json:JSON.stringify(events),...fields});
const report=(data,mode='outcomes')=>formatCompactMeetingReport(data,day,mode,cutoff,{sodPosted:true});
const rowBlock=(msg,id)=>{
 const lines=msg.split('\n'),i=lines.findIndex(l=>l.startsWith('\x60'+id+'\x60 '));
 assert.ok(i>=0,'missing report row '+id);
 return lines[i]+(lines[i+1]?.trimStart().startsWith('↳ ')?' '+lines[i+1].trimStart():'');
};

test('SOD is compact and distinguishes confirmed reschedule evidence from missing prior date',()=>{
 const r=[row('A1'),row('A2',day,[move('r1',slot('2026-11-24'),slot(day),'10:00:00')]),row('A3',day,[],{is_rescheduled:1})];
 const msg=report(r,'meetings');
 assert.match(msg,/Total: 3 \| Regular: 1 \| Rescheduled: 2/);
 assert.match(msg,/A2.*Rescheduled from 24 Nov 2026/);
 assert.match(msg,/A3.*previous date unavailable/);
 assert.match(msg,/Static SOD snapshot/);
 assert.equal(msg.split('\n').filter(x=>/^\d+\./.test(x)).length,3);
});
test('No Show survives rescheduling to a later date, even when master verdict reset',()=>{
 const r=row('A1','2026-11-30',[outcome('o1','original',slot(day),0,1),move('r1',slot(day),slot('2026-11-30'))],{verdict:null,is_rescheduled:1});
 const result=classifyMeetingDay(r,day,cutoff);
 assert.equal(result.status,'No Show');
 assert.match(report([r]),/No Show: 1.*Rescheduled: 0/);
 assert.match(report([r]),/NO SHOW \(1\)/);
 assert.match(rowBlock(report([r]),'A1'),/Next meeting: Rescheduled for 30 Nov 2026/);
});
test('newly added then moved out is retained from same-day journey, repeated moves count once',()=>{
 const r=row('A2','2026-11-30',[move('r1',slot('2026-11-26'),slot(day),'16:00:00'),move('r2',slot(day),slot('2026-11-27'),'17:00:00'),move('r3',slot('2026-11-27'),slot('2026-11-30'),'18:00:00')],{sod_id:null});
 assert.match(report([r]),/SOD: 0 \| Added: 1 \| Total: 1/);
 assert.match(rowBlock(report([r]),'A2'),/New: 30 Nov 2026.*Added Today/);
});
test('same-attempt correction wins, prior-day update not counted today, later attempt never erases earlier one',()=>{
 const a=row('A1',day,[outcome('o1','original',slot(day),0,1,'16:00:00'),outcome('o2','original',slot(day),1,1,'17:00:00',9)]);
 const b=row('A2','2026-11-24',[outcome('o3','original',slot('2026-11-24'),1,1)],{sod_id:null});
 const c=row('A3',day,[outcome('o4','original',slot(day),0,1,'16:00:00'),move('r1',slot(day),slot(day,'15:00'),'17:00:00'),outcome('o5','r1',slot(day,'15:00'),1,1,'21:00:00')],{meeting_datetime_ct:slot(day,'15:00').ct});
 const msg=report([a,b,c]);
 assert.match(msg,/SOD: 2 \| Added: 0 \| Total: 2/);
 assert.match(msg,/Show: 2 \|.*No Show: 0/);
 assert.match(rowBlock(msg,'A1'),/9\/10/);
 assert.match(msg,/A3.*Earlier attempt.*No Show/);
 assert.match(msg,/Prior-day outcome updates.*1/);
});
test('QFR PM outcome wins against conflicting master verdict and wrong-day evidence is excluded',()=>{
 const qfr={origin:'CHUCK_RUNTIME',data:{event_id:'q1',event_type:'OPS_QFR_OUTCOME',attempt_key:'qfr|'+day+'|10:00|America/Chicago',recorded_at_utc:at('17:00:00'),meeting_date_snapshot:day,meeting_time_snapshot:'10:00',time_zone_snapshot:'America/Chicago',prospect_showed:1,client_showed:1,ops_rating:9}};
 const a=row('100',day,[qfr],{verdict:'No Show',is_no_show:1});
 const b=row('101',day,[outcome('old','original',slot('2026-11-24'),1,1)],{is_rescheduled:1});
 const c=row('102',day,[],{meeting_datetime_ct:day+'T19:00:00'});
 assert.equal(classifyMeetingDay(a,day,cutoff).status,'Show');
 assert.equal(classifyMeetingDay(b,day,cutoff).status,'Pending');
 assert.equal(classifyMeetingDay(c,day,cutoff).status,'Upcoming');
});
test('observed QFR schedule change is appended atomically only when changed; repeat refresh is not an event',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE qbo_records (id TEXT PRIMARY KEY,qbo TEXT,refresh_run_id TEXT,updated_at TEXT,actual_date TEXT,meeting_time TEXT,time_zone TEXT,meeting_datetime_ct TEXT,meeting_datetime_ist TEXT,verdict TEXT,event TEXT,canonical_status TEXT,is_show INTEGER,is_no_show INTEGER,is_cancelled INTEGER); CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,qbo_type TEXT,journey_events_json TEXT,updated_at_utc TEXT,version INTEGER);");
 db.exec(readFileSync(new URL('../scripts/qfr-schedule-observations.sql',import.meta.url),'utf8'));
 db.prepare("INSERT INTO qbo_records VALUES ('100','Meeting','QFR','2026-11-24T12:00:00Z','2026-11-25','10:00','America/Chicago','2026-11-25T10:00:00','2026-11-25T21:30:00','No Show',NULL,NULL,0,1,0)").run();
 db.exec("INSERT INTO qbo_activity VALUES ('100','Meeting','[]','2026-11-24T12:00:00Z',1)");
 db.exec("UPDATE qbo_records SET actual_date='2026-11-27',meeting_datetime_ct='2026-11-27T10:00:00',meeting_datetime_ist='2026-11-27T21:30:00',updated_at='2026-11-25T18:00:00Z',verdict=NULL,is_no_show=0 WHERE id='100'");
 db.exec("UPDATE qbo_records SET actual_date='2026-11-27',meeting_datetime_ct='2026-11-27T10:00:00',updated_at='2026-11-25T19:00:00Z' WHERE id='100'");
 const saved=db.prepare("SELECT * FROM qbo_activity").get(),ev=JSON.parse(saved.journey_events_json);
 assert.equal(saved.version,2);
 assert.equal(ev.length,1);
 assert.equal(ev[0].data.old.date,day);
 assert.equal(ev[0].data.new.date,'2026-11-27');
 const r=row('100','2026-11-27',ev,{sod_id:null});
 assert.equal(classifyMeetingDay(r,day,cutoff).status,'No Show');
 db.close();
});
test('scheduled morning lineup is silent; EOD posts directly to Ops without parent roots',async()=>{
 const sent=[],requested=[],snapshots=[];
 const channel='C0BHCU4DH4L';
 const env={CHUCK_REPORT_PILOT_ENABLED:'true',CHUCK_REPORT_PILOT_CHANNEL_ID:'C0BH0D13GQK',
  CHUCK_QBO_OPS_CHANNEL_ID:channel,CHUCK_OPS_DAILY_THREADS_ENABLED:'false',
  CHUCK_OPS_DAILY_THREADS_START_CT:day,SLACK_BOT_TOKEN:'fake',
  CHUCK_DATA_DB:{prepare(sql){return {bind(...args){return {
   async run(){return {meta:{changes:1}}},
   async all(){return {results:sql.startsWith('SELECT report_key')?[{report_key:'meetings:'+day}]:[]}}
  }}}},async batch(x){snapshots.push(...x);}},
  CONVERSATION_STATE:{getByName(name){requested.push(name);throw Error('Daily roots must not be accessed')}}
 };
 const deps={post:async(token,ch,message,opts)=>{sent.push({ch,message,opts});return {ts:'2.000001'}}};
 const morning=await runScheduledPilotReport({cron:'30 10 * * *',scheduledTime:Date.parse(at('10:30:00'))},env,deps);
 assert.equal(morning.status,'captured');
 assert.equal(sent.length,0,'morning snapshot must not publish SOD to any channel');
 const evening=await runScheduledPilotReport({cron:'0 22,23 * * *',scheduledTime:Date.parse(at('23:00:00'))},env,deps);
 assert.equal(evening.status,'posted');
 assert.equal(sent.length,1);
 assert.equal(sent[0].ch,channel);
 assert.ok(!sent[0].opts?.threadTs,'EOD must be a channel-level message');
 assert.match(sent[0].message,/EOD MEETING REPORT/);
 assert.equal(requested.length,0,'daily parent roots must not be created');
});

test('EOD groups pending first, includes current PM names and preserves outcome facts',()=>{
 const a=row('A1',day,[outcome('o1','original',slot(day),1,1)],{assigned_pm_member_id:'U1234567890',assigned_pm_name:'Pedro & Co'});
 const b=row('A2',day,[],{assigned_pm_member_id:'U1234567891',assigned_pm_name:'Sergio'});
 const c=row('A3',day,[],{approved:' YeS '});
 const pending=row('PENDING-APPROVAL',day,[],{approved:'',is_approved:0,approval_status:'PENDING'});
 const conflict=row('REJECTED-CONFLICT',day,[outcome('bad','original',slot(day),1,1)],{approved:'yes',is_approved:0,approval_status:'REJECTED'});
 const no=row('NO-FLAG',day,[],{approved:'No'});
 const d=row('A4',day,[],{assigned_pm_member_id:'U1234567892'});
 const msg=report([a,b,c,d,pending,conflict,no]);
 assert.match(msg,/📋 \*EOD MEETING REPORT/);
 assert.match(msg,/#261125 · 5:00 PM CT/);
 assert.match(msg,/✅ Show: 1.*❌ No Show: 0.*📅 Rescheduled: 0.*🚫 Cancelled: 0.*⏳ Pending: 3/);
 assert.match(rowBlock(msg,'A2'),/PM: Sergio/);
 assert.match(rowBlock(msg,'A1'),/8\/10.*PM: Pedro &amp; Co/);
 assert.match(rowBlock(msg,'A3'),/PM: Unassigned/);
 assert.doesNotMatch(msg,/PENDING-APPROVAL|REJECTED-CONFLICT|NO-FLAG|Not approved/);
 assert.match(rowBlock(msg,'A4'),/PM: Name unavailable/);
 assert.ok(msg.indexOf('A2')<msg.indexOf('A1'));
 assert.match(msg,/3 outcomes pending/);
 assert.match(msg,/1 meeting without assigned PM/);
 assert.match(msg,/1 assigned PM name unavailable/);
 assert.ok(msg.indexOf('Action required:')<msg.indexOf('PENDING (3)'));
 assert.match(msg,/\*⏳ PENDING \(3\)\*/);
 assert.match(msg,/\*✅ SHOW \(1\)\*/);
 assert.doesNotMatch(msg,/Pending PM Update|MEETING OUTCOMES/);
 assert.ok(msg.endsWith('<https://lynx.injindiaops.workers.dev/|View full meeting details in LYNX>'));
 assert.equal(msg.split('\n').filter(x=>/\x60A[1-4]\x60/.test(x)).length,4);
});

test('compact report SQL reads current assignment from journey and name from org directory',async()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE qbo_records(id TEXT PRIMARY KEY,account TEXT,company_name TEXT,actual_date TEXT,meeting_datetime_ct TEXT,meeting_datetime_ist TEXT,meeting_time TEXT,time_zone TEXT,verdict TEXT,event TEXT,canonical_status TEXT,approved TEXT,is_approved INTEGER,is_show INTEGER,is_no_show INTEGER,is_cancelled INTEGER,is_rescheduled INTEGER,refresh_run_id TEXT,updated_at TEXT,qbo TEXT,workflow_source_channel_id TEXT);
 CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,journey_events_json TEXT,assigned_pm_member_id TEXT,approval_status TEXT);
 CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT);
 CREATE TABLE chuck_report_sod_meetings(meeting_id TEXT,business_date TEXT,sdr_name TEXT);
 INSERT INTO qbo_records(id,account,company_name,actual_date,qbo,approved,is_approved) VALUES ('A1','Client','Prospect','2026-11-25','Meeting','Yes',1),('A2','Client','Prospect 2','2026-11-25','Meeting',' yeS ',1),('A3','Client','Pending prospect','2026-11-25','Meeting','',0),('A4','Client','Rejected conflict','2026-11-25','Meeting','yes',1),('A5','Client','No flag conflict','2026-11-25','Meeting','no',1);
 INSERT INTO qbo_activity VALUES ('A1','[]','U1234567890','APPROVED'),('A2','[]',NULL,'APPROVED'),('A3','[]',NULL,'PENDING'),('A4','[]',NULL,'REJECTED'),('A5','[]',NULL,'APPROVED');
 INSERT INTO org_people VALUES ('U1234567890','Pedro');`);
 const d1={prepare(sql){return {bind(...args){return {async all(){return {results:db.prepare(sql).all(...args)}}}}}}};
 try{
  const rows=await loadCompactMeetingRows(d1,day,'outcomes');
  assert.deepEqual(rows.map(r=>r.id),['A1','A2']);
  assert.equal((await loadCompactMeetingRows(d1,day,'meetings')).length,5,'Silent SOD snapshot preserves full lineup history');
  assert.equal(rows.find(r=>r.id==='A1').assigned_pm_name,'Pedro');
  assert.equal(rows.find(r=>r.id==='A2').assigned_pm_member_id,null);
 }finally{db.close();}
});


test('Viktor evidence annotates reports without manufacturing outcomes or reschedules',()=>{
 const key='2026-11-25T16:00:00.000Z';
 const v=(id,category,status,party='PROSPECT',extra={})=>wrap({event_id:'viktor:'+id,external_event_id:id,event_type:'VIKTOR_MEETING_UPDATE',source_system:'VIKTOR',actor_member_id:'U0C0FJBDRGC',category,status,party,schedule_key:key,happened_at_utc:at('15:00:00'),...extra});
 const s=wrap({event_type:'SDR_FOLLOWUP_UPDATE',event_id:'sdr1',status:'CONFIRMED',schedule_key:key,happened_at_utc:at('14:00:00')});
 const fields={meeting_time:'10:00 AM',time_zone:'America/Chicago'};
 const a=row('A1',day,[v('request','MEETING','RESCHEDULE_REQUESTED')],fields);
 const b=row('A2',day,[s,v('decline','INVITATION','DECLINED')],fields);
 const c=row('A3',day,[v('old','INVITATION','DECLINED','PROSPECT',{schedule_key:'2026-11-24T16:00:00.000Z'})],fields);
 const d=row('A4',day,[v('decline','INVITATION','DECLINED'),outcome('done','original',slot(day),1,1)],fields);
 const e=row('A5',day,[v('late','MEETING','CANCELLED','PROSPECT',{happened_at_utc:at('23:30:00')})],fields);
 const msg=report([a,b,c,d,e]);
 assert.match(msg,/Show: 1.*Rescheduled: 0.*Cancelled: 0.*Pending: 4/);
 assert.match(rowBlock(msg,'A1'),/Rebooking requested \(not rescheduled\)/);
 assert.match(rowBlock(msg,'A2'),/Viktor\/SDR discrepancy/);
 for(const id of ['A3','A4','A5'])assert.doesNotMatch(rowBlock(msg,id),/↳|RSVP|verification needed|verify master/);
 assert.match(report([a],'meetings'),/A1.*rebooking requested/);
 const f=row('A6',day,[s,v('decline','INVITATION','DECLINED'),v('fix','VERIFICATION','CORRECTED','PROSPECT',{correction_event_id:'decline',happened_at_utc:at('16:00:00')})],fields);
 assert.doesNotMatch(report([f]),/discrepancy — verify/);
});


test('EOD shows actual follow-up progress, separately from attendance and replacement bookings',()=>{
 const key='2026-11-25T16:00:00.000Z',fields={meeting_time:'10:00 AM',time_zone:'America/Chicago'};
 const v=(id,category,status,t,party='PROSPECT',extra={})=>wrap({event_id:'viktor:'+id,external_event_id:id,event_type:'VIKTOR_MEETING_UPDATE',source_system:'VIKTOR',actor_member_id:'U0C0FJBDRGC',category,status,party,schedule_key:key,happened_at_utc:at(t),...extra});
 const a=row('A1',day,[v('d','INVITATION','DECLINED','14:00:00'),v('s','COMMUNICATION','SENT','15:00:00')],fields);
 const b=row('A2',day,[v('d2','INVITATION','DECLINED','14:00:00'),v('s2','COMMUNICATION','SENT','15:00:00'),v('r2','COMMUNICATION','REPLY_RECEIVED','16:00:00')],fields);
 const c=row('A3',day,[v('s3','COMMUNICATION','SENT','15:00:00'),v('a3','INVITATION','ACCEPTED','16:00:00'),v('old','COMMUNICATION','REPLY_RECEIVED','16:00:00','CLIENT',{schedule_key:'2026-11-24T16:00:00.000Z'})],fields);
 const d=row('A4',day,[v('s4','COMMUNICATION','SENT','15:00:00'),outcome('done','original',slot(day),1,1)],fields);
 const e=row('A5',day,[v('s5','COMMUNICATION','SENT','15:00:00','CLIENT'),v('a5','INVITATION','DECLINED','14:00:00','CLIENT')],{...fields,verdict:'Cancelled',is_cancelled:1});
 const f=row('A6','2026-11-30',[move('m6',slot(day),slot('2026-11-30','13:30'))],{...fields,meeting_datetime_ct:'2026-11-30T13:30:00'});
 const g=row('A7',day,[v('late','COMMUNICATION','SENT','23:30:00')],fields);
 const msg=report([a,b,c,d,e,f,g]);
 assert.match(msg,/Show: 1.*Rescheduled: 1.*Cancelled: 1.*Pending: 4/);
 assert.match(rowBlock(msg,'A1'),/↳ Prospect RSVP declined · Follow-up sent — awaiting reply/);
 assert.match(rowBlock(msg,'A2'),/Reply received — replacement not verified/);
 assert.match(rowBlock(msg,'A3'),/Prospect RSVP accepted · Follow-up sent/);
 assert.doesNotMatch(rowBlock(msg,'A3'),/awaiting reply|reply received/);
 assert.doesNotMatch(rowBlock(msg,'A4'),/↳|Follow-up|RSVP/);
 assert.match(rowBlock(msg,'A5'),/Client follow-up sent/);
 assert.doesNotMatch(rowBlock(msg,'A5'),/awaiting reply/);
 assert.match(rowBlock(msg,'A6'),/New: 30 Nov 2026 1:30 PM CT/);
 assert.doesNotMatch(rowBlock(msg,'A7'),/↳|Follow-up|RSVP/);
 assert.equal(msg.split('\n').filter(l=>l.trimStart().startsWith('↳')).length,4);
 assert.doesNotMatch(msg,/Viktor: /);
});


test('EOD keeps a single compact row per meeting, only adds context when present, and preserves every outcome total',()=>{
 const r=[
  row('A1',day,[],{account:'Mamco',company_name:'Norwood Industries',assigned_pm_member_id:'U1',assigned_pm_name:'Baruch Beltran'}),
  row('A2',day,[],{is_cancelled:1,verdict:'Cancelled'}),
  row('A3',day,[outcome('show','original',slot(day),1,1)],{assigned_pm_member_id:'U2',assigned_pm_name:'David Uría Ulloa'}),
  row('A4',day,[outcome('no','original',slot(day),0,1)]),
  row('A5','2026-11-30',[move('m5',slot(day),slot('2026-11-30','13:30'))],{meeting_datetime_ct:'2026-11-30T13:30:00'}),
  row('A6',day,[],{meeting_datetime_ct:day+'T19:00:00'})
 ];
 const msg=report(r);
 assert.match(msg,/Show: 1.*No Show: 1.*Rescheduled: 1.*Cancelled: 1.*Pending: 1.*Upcoming: 1/);
 assert.equal(msg.split('\n').filter(l=>/^\x60A[1-6]\x60 /.test(l)).length,6);
 assert.equal(msg.split('\n').filter(l=>l.trimStart().startsWith('↳')).length,0);
 assert.equal(rowBlock(msg,'A1'),'\x60A1\x60 Mamco × Norwood Industries · PM: Baruch Beltran');
 for(const id of ['A1','A2','A3','A4','A5','A6'])assert.doesNotMatch(rowBlock(msg,id),/^[✅❌⏳🚫📅🕒]/u);
 assert.match(rowBlock(msg,'A5'),/New: 30 Nov 2026 1:30 PM CT/);
 assert.match(rowBlock(msg,'A3'),/8\/10 · PM: David Uría Ulloa/);
 assert.match(msg,/Action required:.*1 outcome pending.*3 meetings without assigned PM/);
 assert.doesNotMatch(msg,/Pending PM Update|Viktor: /);
 const missing=formatCompactMeetingReport([],day,'outcomes',cutoff,{sodPosted:false});
 assert.match(missing,/No Meeting records for this CT date/);
 assert.match(missing,/Morning lineup snapshot unavailable/);
 assert.match(missing,/View full meeting details in LYNX/);
});

test('Declined and Cancelled are separate EOD dispositions, not missing PM outcomes or No Show',()=>{
 const d=row('301',day,[],{verdict:'Declined',canonical_status:'Declined',is_cancelled:0});
 const c=row('302',day,[],{verdict:'Cancelled',canonical_status:'Cancelled',is_cancelled:1});
 assert.equal(classifyMeetingDay(d,day,cutoff).status,'Declined');
 assert.equal(classifyMeetingDay(c,day,cutoff).status,'Cancelled');
 const msg=report([d,c]);
 assert.match(msg,/Declined: 1/);assert.match(msg,/Cancelled: 1/);
 assert.match(msg,/Pending: 0/);assert.match(msg,/No Show: 0/);
 assert.doesNotMatch(msg,/Action required/);
});
test('prospect present with the client absent reports as a Show labelled needs rescheduling',()=>{
 const r=row('A9',day,[outcome('cns','original',slot(day),1,0)]);
 const c=classifyMeetingDay(r,day,cutoff);
 assert.equal(c.status,'Show');assert.equal(c.details[0],'Show (needs rescheduling)');
 assert.match(report([r]),/Show: 1 \|/);
 assert.match(rowBlock(report([r]),'A9'),/Show \(needs rescheduling\)/);
 const both=classifyMeetingDay(row('A8',day,[outcome('both','original',slot(day),1,1)]),day,cutoff);
 assert.equal(both.details.includes('Show (needs rescheduling)'),false);
});
