import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {resolveChampionshipPrincipal} from '../src/features/championship/identityAccess.js';
import {awardVerifiedChampionshipQbo} from '../src/features/championship/scoringLedger.js';
import {openChampionshipSeason,reopenChampionshipSeason,finalizeChampionshipSeason} from '../src/features/championship/seasonLifecycle.js';
import {sundayWeekStart} from '../src/features/championship/scoringSource.js';
import {
 DEFAULT_SDR_MONTHLY_QBOS,championshipTargetTip,
 setChampionshipTarget,approveChampionshipWorkdays,
 reviewChampionshipWorkdayException
} from '../src/features/championship/targetAllocations.js';
import {readChampionshipTargetProgress,championshipTargetHealth} from '../src/features/championship/targetProgress.js';
import {serveChampionshipTargetHealth} from '../src/features/championship/targetGateway.js';

const SDR='U0SDR000001', SDR2='U0SDR000002',ATL='U0ATL000001',ALT='U0ATL000002';
const TL='U0TL0000001', TL2='U0TL0000002',OWNER='U0AVDCE4CNB',ADMIN='U0ADMIN00001';
const NOV=Date.parse('2026-11-17T14:00:00Z'),DEC=Date.parse('2026-12-01T14:00:00Z');
const EARLY=Date.parse('2026-11-03T14:00:00Z');
const migration=n=>fs.readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8');
const evidence={reason:'Approved reviewed Championship performance objective',
 evidenceRef:'signed-approved-target-policy-2026'};
const days=['2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06'];
function make(){
 const sql=new DatabaseSync(':memory:');
 sql.exec('PRAGMA foreign_keys=ON;');
 sql.exec([
  'CREATE TABLE org_people(member_id TEXT PRIMARY KEY,email TEXT,team TEXT,role TEXT,active INTEGER)',
  'CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT)',
  'CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT,PRIMARY KEY(public_id,permission))',
  'CREATE TABLE lynx_admin_full_grants(public_id TEXT PRIMARY KEY,revoked_at_utc TEXT)',
  'CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,qbo TEXT,email TEXT,booked_date TEXT,achievement_date TEXT,month_key TEXT,week_start TEXT,approved TEXT,is_approved INTEGER,refresh_run_id TEXT)',
  'CREATE TABLE qfr_refresh_runs(status TEXT,started_at TEXT,completed_at TEXT)',
  'CREATE TABLE qbo_intake_submissions(response_id TEXT PRIMARY KEY,qbo_type TEXT,external_qfr_rid TEXT,booked_date TEXT,approval_status TEXT,source_channel_id TEXT)'
 ].join(';')+';');
 const people=[
  [SDR,'sdr@sample.invalid','SDR','SDR',1],[SDR2,'sdr2@sample.invalid','SDR','SDR',1],
  [ATL,'atl@sample.invalid','SDR','ATL',1],[ALT,'alt@sample.invalid','SDR','ATL',1],
  [TL,'tl@sample.invalid','SDR','TL',1],[TL2,'tl2@sample.invalid','SDR','TL',1],
  [OWNER,'owner@sample.invalid','COE','COE_ATL',1],[ADMIN,'admin@sample.invalid','APM','PM',1]
 ];
 const p=sql.prepare('INSERT INTO org_people VALUES(?,?,?,?,?)');
 for(const row of people){
  p.run(...row);
  sql.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?)')
   .run('otp-'+row[0],row[0],1,'2026-11-16T10:00:00Z','verified-slack');
 }
 for(const member of [OWNER,ADMIN]){
  sql.prepare('INSERT INTO lynx_otp_access_grants VALUES(?,?,NULL)')
   .run('otp-'+member,'lynx.admin');
 }
 sql.prepare('INSERT INTO lynx_admin_full_grants VALUES(?,NULL)').run('otp-'+OWNER);
 for(const n of ['championship-002-identity-history.sql','championship-003-scoring-ledger.sql',
  'championship-004-seasons-races.sql','championship-005-targets-allocations.sql'])
  sql.exec(migration(n));
 const roster=(sdr=SDR,atl=ATL,tl=TL,date='2026-11-01',id='roster-'+sdr+'-'+date)=>{
  sql.prepare('INSERT INTO championship_membership_events ('+
   'event_id,sdr_member_id,atl_member_id,tl_member_id,action,effective_on,'+
   'evidence_ref,verified_by_member_id,reason,recorded_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?)')
   .run(id,sdr,atl,tl,'ASSIGN',date,'verified-november-roster',OWNER,
    'Signed approved roster record','2026-11-17T12:00:00Z');
 };
 roster();
 const qbo=(id='4001',sdr=SDR,date='2026-11-02')=>{
  sql.prepare('INSERT INTO qbo_records VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
   id,'Meeting','Meeting',sdr===SDR?'sdr@sample.invalid':'sdr2@sample.invalid',
   date,date,date.slice(0,7),sundayWeekStart(date),'Yes',1,'SCHEDULE_202611171330');
 };
 qbo();
 const refresh=(date='2026-11-17T13:50:00Z',status='Success')=>{
  sql.exec('DELETE FROM qfr_refresh_runs');
  sql.prepare('INSERT INTO qfr_refresh_runs VALUES(?,?,?)').run(status,date,date);
 };
 refresh();
 const db={
  prepare(query){
   const stmt=sql.prepare(query);
   return {bind(...args){return {
    async all(){return {success:true,results:stmt.all(...args)}},
    async first(){return stmt.get(...args)||null},
    async run(){return stmt.run(...args)}
   }}};
  },
  async batch(statements){
   sql.exec('BEGIN IMMEDIATE');
   try{const result=[];for(const stmt of statements)result.push(await stmt.run());
    sql.exec('COMMIT');return result;}
   catch(e){sql.exec('ROLLBACK');throw e;}
  }
 };
 const env={CHUCK_DATA_DB:db,CHUCK_CHAMPIONSHIP_SEASON_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_TARGET_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_WORKDAY_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_SCORING_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_SLACK_RELEASE_ENABLED:'false',
  CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS:''};
 const principal=member=>resolveChampionshipPrincipal(db,{
  publicId:'otp-'+member,slackMemberId:member
 });
 const start=async(now=NOV)=>openChampionshipSeason(env,{
  seasonMonth:'2026-11',principal:await principal(OWNER),...evidence,now});
 const close=async(now=DEC)=>finalizeChampionshipSeason(env,{
  seasonMonth:'2026-11',principal:await principal(OWNER),...evidence,now});
 const reopen=async(now=DEC)=>reopenChampionshipSeason(env,{
  seasonMonth:'2026-11',principal:await principal(OWNER),...evidence,now});
 const target=async(kind,member,num,p=ATL,opts={})=>setChampionshipTarget(env,{
  seasonMonth:opts.month||'2026-11',targetKind:kind,targetMemberId:member,
  action:opts.action||'SET',targetQbos:opts.action==='CLEAR'?null:num,
  principal:await principal(p),...evidence,now:opts.now||NOV});
 const calendar=async(p=OWNER,opts={})=>approveChampionshipWorkdays(env,{
  seasonMonth:opts.month||'2026-11',action:opts.action||'APPROVE',
  workdays:opts.action==='WITHDRAW'?null:(opts.workdays||days),
  principal:await principal(p),...evidence,now:opts.now||NOV});
 const exception=async(kind,member,day='2026-11-03',p=ATL,opts={})=>
  reviewChampionshipWorkdayException(env,{seasonMonth:'2026-11',
   subjectKind:kind,subjectMemberId:member,workDate:day,
   action:opts.action||'NON_WORKING',
   principal:await principal(p),...evidence,now:opts.now||NOV});
 const progress=async(kind= 'SDR',member=SDR,p=SDR,now=NOV)=>
  readChampionshipTargetProgress(env,{
   seasonMonth:'2026-11',targetKind:kind,targetMemberId:member,
   principal:await principal(p),now});
 const count=name=>sql.prepare('SELECT COUNT(*) n FROM '+name).get().n;
 return {sql,db,env,principal,roster,qbo,refresh,start,close,reopen,
  target,calendar,exception,progress,count,closeDb:()=>sql.close()};
}
test('Step 05 migration re-applicable and adds three empty append-only structures',()=>{
 const f=make();
 assert.doesNotThrow(()=>f.sql.exec(migration('championship-005-targets-allocations.sql')));
 for(const n of ['championship_target_events','championship_workday_calendar_events',
  'championship_workday_exception_events'])assert.equal(f.count(n),0);
 assert.equal(f.count('championship_scoring_events'),0);
 f.closeDb();
});
test('standard SDR default eight is a versioned RULE not an invented approved override',async()=>{
 const f=make();
 await f.start();
 const r=await f.progress();
 assert.equal(DEFAULT_SDR_MONTHLY_QBOS,8);assert.equal(r.ok,true);
 assert.equal(r.targetQbos,8);assert.equal(r.targetSource,'STANDARD_8_RULE');
 assert.equal(r.targetVersionId,'CHAMPIONSHIP-TARGET-1.0');
 assert.equal(r.actualVerifiedQbos,0);assert.equal(r.attainmentPercent,0);
 assert.equal(r.forecast,null);
 assert.equal(r.forecastStatus,'APPROVED_WORKDAY_CALENDAR_MISSING');
 f.closeDb();
});
test('ATL edits only a roster-verified SDR target, cannot edit unrelated SDR',async()=>{
 const f=make();
 f.roster(SDR2,ALT,TL2,'2026-11-01');
 assert.equal((await f.target('SDR',SDR,6,ATL)).status,'TARGET_SET');
 assert.equal((await f.target('SDR',SDR2,7,ATL)).status,'FORBIDDEN');
 assert.equal((await f.target('SDR',SDR2,7,ALT)).status,'TARGET_SET');
 assert.equal((await f.target('SDR',SDR,6,ATL)).status,'ALREADY_CURRENT');
 const r=await f.progress('SDR',SDR,SDR);
 assert.equal(r.targetSource,'APPROVED_OVERRIDE');
 assert.equal(r.targetQbos,6);assert.equal(r.actualProductionPoints,0);
 assert.equal(f.count('championship_target_events'),2);
 f.closeDb();
});
test('TL constructor allocation requires reviewed hierarchy; ATL cannot allocate its own',async()=>{
 const f=make();
 assert.equal((await f.target('ATL',ATL,12,ATL)).status,'FORBIDDEN');
 assert.equal((await f.target('ATL',ATL,12,TL2)).status,'FORBIDDEN');
 assert.equal((await f.target('ATL',ATL,12,TL)).status,'TARGET_SET');
 const r=await f.progress('ATL',ATL,ATL);
 assert.equal(r.targetQbos,12);
 assert.equal(r.targetSource,'APPROVED_OVERRIDE');
 assert.equal(r.attainmentPercent,0);
 assert.equal((await f.progress('ATL',ATL,TL2)).reason,'FORBIDDEN');
 f.closeDb();
});
test('missing constructor allocation never assumes a sum of SDR goals',async()=>{
 const f=make();
 const r=await f.progress('ATL',ATL,ATL);
 assert.equal(r.ok,true);assert.equal(r.targetQbos,null);
 assert.equal(r.attainmentPercent,null);
 assert.equal(r.forecast,null);
 assert.equal(r.forecastStatus,'CONSTRUCTOR_TARGET_UNALLOCATED');
 f.closeDb();
});
test('ordinary Admin is read-only; spoofed principals cannot edit or read targets',async()=>{
 const f=make();
 assert.equal((await f.target('SDR',SDR,9,ADMIN)).status,'FORBIDDEN');
 assert.equal((await f.target('ATL',ATL,20,ADMIN)).status,'FORBIDDEN');
 const principal=await f.principal(OWNER);
 const forged={...principal};
 const bad=await setChampionshipTarget(f.env,{
  seasonMonth:'2026-11',targetKind:'SDR',targetMemberId:SDR,
  targetQbos:17,principal:forged,...evidence,now:NOV});
 assert.equal(bad.status,'FORBIDDEN');
 const badRead=await readChampionshipTargetProgress(f.env,{
  seasonMonth:'2026-11',targetKind:'SDR',targetMemberId:SDR,
  principal:forged,now:NOV});
 assert.equal(badRead.reason,'FORBIDDEN');
 assert.equal((await f.progress('SDR',SDR,ADMIN)).ok,true);
 assert.equal(f.count('championship_target_events'),0);
 f.closeDb();
});
test('Super Admin evidence-backed override works but target writes flag controls all changes',async()=>{
 const f=make();
 assert.equal((await f.target('SDR',SDR,10,OWNER)).status,'TARGET_SET');
 f.env.CHUCK_CHAMPIONSHIP_TARGET_WRITES_ENABLED='false';
 assert.equal((await f.target('SDR',SDR,15,OWNER)).status,'FORBIDDEN');
 assert.equal((await f.target('SDR',SDR,10,OWNER)).status,'FORBIDDEN');
 assert.equal((await f.progress()).targetQbos,10);
 f.closeDb();
});
test('CLEAR resets SDR to standard eight and removes ATL allocation, without altering points',async()=>{
 const f=make();
 await f.target('SDR',SDR,6,ATL);
 await f.target('ATL',ATL,12,TL);
 await f.target('SDR',SDR,null,ATL,{action:'CLEAR'});
 await f.target('ATL',ATL,null,TL,{action:'CLEAR'});
 assert.equal((await f.progress()).targetQbos,8);
 assert.equal((await f.progress('ATL',ATL,ATL)).targetQbos,null);
 assert.equal(f.count('championship_target_events'),4);
 assert.equal(f.count('championship_point_entries'),0);
 f.closeDb();
});
test('calendar approval only Super Admin; out-of-month, duplicate dates and empty rejected',async()=>{
 const f=make();
 assert.equal((await f.calendar(ATL)).status,'FORBIDDEN');
 assert.equal((await f.calendar(TL)).status,'FORBIDDEN');
 assert.equal((await f.calendar(OWNER,{workdays:[]})).reason,'INVALID_APPROVED_WORKDAYS');
 assert.equal((await f.calendar(OWNER,{workdays:['2026-11-03','2026-11-03']})).reason,'INVALID_APPROVED_WORKDAYS');
 assert.equal((await f.calendar(OWNER,{workdays:['2026-12-01']})).reason,'INVALID_APPROVED_WORKDAYS');
 assert.equal((await f.calendar()).status,'WORKDAYS_APPROVED');
 assert.equal((await f.calendar()).status,'ALREADY_CURRENT');
 assert.equal(f.count('championship_workday_calendar_events'),1);
 f.closeDb();
});
test('independently approved calendar + fresh source produce a transparent workday forecast',async()=>{
 const f=make();
 await f.calendar();
 f.refresh('2026-11-03T13:55:00Z');
 await f.start(EARLY);
 assert.equal((await awardVerifiedChampionshipQbo(f.env,'4001',{now:EARLY})).status,'AWARDED');
 const r=await f.progress('SDR',SDR,SDR,EARLY);
 assert.equal(r.actualVerifiedQbos,1);assert.equal(r.actualProductionPoints,10);
 assert.equal(r.attainmentPercent,12.5);
 assert.equal(r.forecastStatus,'READY');
 assert.equal(r.forecast.elapsedEffectiveWorkdays,2);
 assert.equal(r.forecast.remainingEffectiveWorkdays,3);
 assert.equal(r.forecast.requiredQbosPerRemainingWorkday,2.33);
 assert.equal(r.forecast.currentQbosPerWorkday,0.5);
 assert.equal(r.forecast.projectedEndMonthQbos,2.5);
 assert.equal(r.forecast.projectedShortfallQbos,5.5);
 assert.equal(f.count('championship_point_entries'),2);
 f.closeDb();
});
test('approved individual nonworking exceptions change pace but not verified achievements',async()=>{
 const f=make();
 await f.calendar();
 assert.equal((await f.exception('SDR',SDR,'2026-11-03',TL)).status,'FORBIDDEN');
 assert.equal((await f.exception('SDR',SDR,'2026-11-03',ATL)).status,'NON_WORKING');
 assert.equal((await f.exception('SDR',SDR,'2026-11-03',ATL)).status,'ALREADY_CURRENT');
 assert.equal((await f.exception('SDR',SDR,'2026-11-03',ATL,{action:'RESTORE'})).status,'RESTORE');
 assert.equal(f.count('championship_workday_exception_events'),2);
 f.refresh('2026-11-03T13:55:00Z');
 await f.start(EARLY);
 await awardVerifiedChampionshipQbo(f.env,'4001',{now:EARLY});
 await f.exception('SDR',SDR,'2026-11-03',ATL);
 const r=await f.progress('SDR',SDR,SDR,EARLY);
 assert.equal(r.forecast.remainingEffectiveWorkdays,3);
 assert.equal(r.forecast.elapsedEffectiveWorkdays,1);
 assert.equal(r.actualVerifiedQbos,1);
 assert.equal(r.targetQbos,8);
 f.closeDb();
});
test('no approved calendar, withdrawal, or stale latest QFR suppresses forecast only',async()=>{
 const f=make();
 await f.calendar();
 await f.start();
 assert.equal((await awardVerifiedChampionshipQbo(f.env,'4001',{now:NOV})).status,'AWARDED');
 const r=await f.progress();
 assert.equal(r.actualVerifiedQbos,1);
 f.refresh('2026-11-13T10:00:00Z');
 const stale=await f.progress();
 assert.equal(stale.attainmentPercent,12.5);
 assert.equal(stale.sourceFreshnessStatus,'QFR_REFRESH_STALE');
 assert.equal(stale.forecast,null);
 assert.equal((await f.calendar(OWNER,{action:'WITHDRAW'})).status,'WORKDAYS_WITHDRAWN');
 assert.equal((await f.progress()).calendarStatus,'APPROVED_WORKDAY_CALENDAR_MISSING');
 f.closeDb();
});
test('mid-month transfer changes edit authority, not earlier historical award or personal goal',async()=>{
 const f=make();
 await f.target('SDR',SDR,6,ATL,{now:EARLY});
 f.roster(SDR,ALT,TL2,'2026-11-15','roster-transfer-verified');
 assert.equal((await f.target('SDR',SDR,7,ATL)).status,'FORBIDDEN');
 assert.equal((await f.target('SDR',SDR,7,ALT)).status,'TARGET_SET');
 assert.equal((await f.progress()).targetQbos,7);
 f.refresh('2026-11-03T13:55:00Z');
 await f.start(EARLY);
 const award=await awardVerifiedChampionshipQbo(f.env,'4001',{now:EARLY});
 assert.equal(award.status,'AWARDED');
 const r=await f.progress();
 assert.equal(r.actualVerifiedQbos,1);
 assert.equal(r.attainmentPercent,14.3);
 const team=f.sql.prepare("SELECT atl_member_id FROM championship_scoring_events WHERE action='AWARD'").get();
 assert.equal(team.atl_member_id,ATL);
 assert.equal((await f.progress('SDR',SDR,ATL)).reason,'FORBIDDEN');
 assert.equal((await f.progress('SDR',SDR,ALT)).ok,true);
 f.closeDb();
});
test('missing roster forbids ordinary ATL allocation; Super Admin may set but no certified attainment',async()=>{
 const f=make();
 f.sql.exec("DELETE FROM qbo_records");
 f.sql.prepare('INSERT INTO org_people VALUES(?,?,?,?,?)')
  .run('U0NEWSDR001','new@sample.invalid','SDR','SDR',1);
 f.sql.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?)')
  .run('otp-U0NEWSDR001','U0NEWSDR001',1,'2026-11-16T10:00:00Z','verified-slack');
 assert.equal((await f.target('SDR','U0NEWSDR001',9,ATL)).status,'FORBIDDEN');
 assert.equal((await f.target('SDR','U0NEWSDR001',9,OWNER)).status,'TARGET_SET');
 const p=await f.progress('SDR','U0NEWSDR001','U0NEWSDR001');
 assert.equal(p.effectiveTargetStatus,'PENDING_HISTORICAL_ROSTER');
 assert.equal(p.attainmentPercent,null);
 assert.equal(p.forecast,null);
 f.closeDb();
});
test('after FINALIZE, D1 blocks all target/calendar/exception writes until audited REOPEN',async()=>{
 const f=make();
 await f.calendar();
 await f.target('SDR',SDR,8,ATL);
 await f.start();
 f.refresh('2026-12-01T13:50:00Z');
 assert.equal((await awardVerifiedChampionshipQbo(f.env,'4001',{now:DEC})).status,'AWARDED');
 const closed=await f.close();
 assert.equal(closed.status,'FINALIZED');
 assert.equal((await f.target('SDR',SDR,12,OWNER,{now:DEC})).reason,'FINALIZED_SEASON_LOCKED');
 assert.equal((await f.calendar()).reason,'FINALIZED_SEASON_LOCKED');
 assert.equal((await f.exception('SDR',SDR)).reason,'FINALIZED_SEASON_LOCKED');
 assert.throws(()=>f.sql.exec("UPDATE championship_target_events SET target_qbos=9"));
 assert.throws(()=>f.sql.exec("DELETE FROM championship_workday_calendar_events"));
 assert.equal((await f.reopen()).status,'REOPENED');
 assert.equal((await f.target('SDR',SDR,12,OWNER,{now:DEC})).status,'TARGET_SET');
 assert.equal(f.count('championship_target_events'),2);
 f.closeDb();
});
test('direct SQL rejects invalid calendar dates and unrelated version-chain correction',async()=>{
 const f=make();
 const owner=OWNER;
 assert.throws(()=>f.sql.prepare('INSERT INTO championship_workday_calendar_events '+
  '(event_id,season_month,action,workdays_json,rules_version,evidence_ref,'+
  'actor_member_id,reason,created_at_utc) VALUES(?,?,?,?,?,?,?,?,?)')
  .run('bad-calendar','2026-11','APPROVE',JSON.stringify(['2026-11-02','2026-12-01']),
   'CHAMPIONSHIP-TARGET-1.0','signed-workdays',owner,
   'Reviewed company working calendar','2026-11-17T14:00:00Z'));
 await f.target('SDR',SDR,5,ATL);
 const last=await championshipTargetTip(f.db,'2026-11','SDR',SDR);
 assert.throws(()=>f.sql.prepare('INSERT INTO championship_target_events '+
  '(event_id,season_month,target_kind,target_member_id,action,target_qbos,'+
  'previous_event_id,rules_version,evidence_ref,actor_member_id,reason,created_at_utc) '+
  'VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(
    'bad-correction','2026-11','SDR',SDR2,'SET',7,
    last.event.event_id,'CHAMPIONSHIP-TARGET-1.0','signed-evidence',OWNER,
    'Unapproved cross-person correction','2026-11-17T14:00:00Z'));
 assert.equal(f.count('championship_target_events'),1);
 f.closeDb();
});
test('aggregate-only private health denies browser role spoofing and never leaks identities',async()=>{
 const f=make(),secret='S'.repeat(48);
 f.env.CHUCK_QBO_INSIGHTS_TOKEN=secret;
 const req=(payload,token=secret,method='POST')=>
  new Request('https://internal.example/v1/private/championship/target-health',{
   method,headers:{'x-chuck-insights-token':token},
   ...(method==='GET'?{}:{body:JSON.stringify(payload)})});
 assert.equal((await serveChampionshipTargetHealth(req({seasonMonth:'2026-11'}),f.env)).status,404);
 f.env.CHUCK_CHAMPIONSHIP_TARGET_HEALTH_ENABLED='true';
 assert.equal((await serveChampionshipTargetHealth(req({seasonMonth:'2026-11'},'wrong'),f.env)).status,404);
 assert.equal((await serveChampionshipTargetHealth(req({seasonMonth:'2026-11',role:'SUPER_ADMIN'}),f.env)).status,400);
 assert.equal((await serveChampionshipTargetHealth(req({seasonMonth:'2026-11'},secret,'GET'),f.env)).status,405);
 await f.target('SDR',SDR,9,ATL);
 await f.target('ATL',ATL,15,TL);
 const response=await serveChampionshipTargetHealth(req({seasonMonth:'2026-11'}),f.env);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('Cache-Control'),'private, no-store');
 const body=await response.json();
 assert.equal(body.ok,true);assert.equal(body.approvedSdrOverrides,1);
 assert.equal(body.approvedConstructorAllocations,1);
 assert.equal(body.workdayCalendarApproved,false);
 assert(!JSON.stringify(body).includes(SDR));
 assert(!JSON.stringify(body).includes('sample.invalid'));
 f.closeDb();
});
test('calendar and targets never change official Driver or Constructor production totals',async()=>{
 const f=make();
 await f.start();
 const award=await awardVerifiedChampionshipQbo(f.env,'4001',{now:NOV});
 assert.equal(award.status,'AWARDED');
 await f.target('SDR',SDR,10,ATL);
 await f.target('ATL',ATL,40,TL);
 await f.calendar();
 const pointTotals=f.sql.prepare('SELECT bucket,SUM(points) total FROM championship_point_entries GROUP BY bucket ORDER BY bucket').all();
 assert.deepEqual(pointTotals.map(x=>x.total),[10,10]);
 const d=await f.progress(),c=await f.progress('ATL',ATL,ATL);
 assert.equal(d.actualVerifiedQbos,1);
 assert.equal(d.attainmentPercent,10);
 assert.equal(c.actualVerifiedQbos,1);
 assert.equal(c.attainmentPercent,2.5);
 f.closeDb();
});
