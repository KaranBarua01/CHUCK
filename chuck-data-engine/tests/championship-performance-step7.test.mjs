import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {
 classifySagiDisposition,summarizeSagiBuckets,SAGI_DISPOSITION_RULES
} from '../src/features/championship/sagiDisposition.js';
import {readChampionshipPerformance,PERFORMANCE_SCHEMA}
 from '../src/features/championship/performanceRead.js';
import {serveChampionshipPerformance}
 from '../src/features/championship/performanceGateway.js';
import {resolveChampionshipPrincipal}
 from '../src/features/championship/identityAccess.js';
import {openChampionshipSeason}
 from '../src/features/championship/seasonLifecycle.js';
import {awardVerifiedChampionshipQbo}
 from '../src/features/championship/scoringLedger.js';
import {sundayWeekStart}
 from '../src/features/championship/scoringSource.js';

const SDR1='U0SDR000001',SDR2='U0SDR000002',ATL1='U0ATL000001';
const ATL2='U0ATL000002',TL1='U0TL0000001',TL2='U0TL0000002';
const OWNER='U0AVDCE4CNB',ADMIN='U0ADMIN00001';
const NOW=Date.parse('2026-11-18T13:00:00Z');
const file=n=>fs.readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8');
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec('PRAGMA foreign_keys=ON');
 sql.exec([
  'CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,email TEXT,team TEXT,role TEXT,active INTEGER)',
  'CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT)',
  'CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT,PRIMARY KEY(public_id,permission))',
  'CREATE TABLE lynx_admin_full_grants(public_id TEXT PRIMARY KEY,revoked_at_utc TEXT)',
  'CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,qbo TEXT,email TEXT,booked_date TEXT,achievement_date TEXT,month_key TEXT,week_start TEXT,approved TEXT,is_approved INTEGER,refresh_run_id TEXT,workflow_submission_id TEXT,workflow_sdr_member_id TEXT)',
   'CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,approval_status TEXT NOT NULL)',
  'CREATE TABLE qfr_refresh_runs(status TEXT,started_at TEXT,completed_at TEXT)',
  'CREATE TABLE qbo_intake_submissions(response_id TEXT PRIMARY KEY,sdr_member_id TEXT,booked_date TEXT,approval_status TEXT,external_qfr_rid TEXT,qbo_type TEXT)',
  'CREATE TABLE sagi_call_logs(workspace_label TEXT,sdr_name TEXT,call_date_local TEXT,call_hour_local INTEGER,direction TEXT,disposition TEXT)'
 ].join(';')+';');
 const people=[
  [SDR1,'Verified Driver 1','d1@example.invalid','SDR','SDR',1],
  [SDR2,'Verified Driver 2','d2@example.invalid','SDR','SDR',1],
  [ATL1,'Verified ATL 1','atl1@example.invalid','SDR','ATL',1],
  [ATL2,'Verified ATL 2','atl2@example.invalid','SDR','ATL',1],
  [TL1,'Verified TL 1','tl1@example.invalid','SDR','TL',1],
  [TL2,'Verified TL 2','tl2@example.invalid','SDR','TL',1],
  [OWNER,'Authorized Owner','owner@example.invalid','COE','COE_ATL',1],
  [ADMIN,'Ordinary Admin','admin@example.invalid','APM','PM',1]
 ];
 const person=sql.prepare('INSERT INTO org_people VALUES(?,?,?,?,?,?)');
 const otp=sql.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?)');
 for(const p of people){
  person.run(...p);
  otp.run('otp-'+p[0],p[0],1,'2026-11-16T12:00:00Z','verified-slack');
 }
 for(const id of [OWNER,ADMIN])
  sql.prepare('INSERT INTO lynx_otp_access_grants VALUES(?,?,NULL)')
   .run('otp-'+id,'lynx.admin');
 sql.prepare('INSERT INTO lynx_admin_full_grants VALUES(?,NULL)').run('otp-'+OWNER);
 for(const name of [
  'championship-002-identity-history.sql',
  'championship-003-scoring-ledger.sql',
  'championship-004-seasons-races.sql',
  'championship-005-targets-allocations.sql',
  'championship-007-sagi-identity-events.sql'
 ])sql.exec(file(name));
 const roster=sql.prepare(
  'INSERT INTO championship_membership_events '+
  '(event_id,sdr_member_id,atl_member_id,tl_member_id,action,effective_on,evidence_ref,verified_by_member_id,reason,recorded_at_utc) '+
  'VALUES(?,?,?,?,?,?,?,?,?,?)');
 roster.run('verified-roster-1',SDR1,ATL1,TL1,'ASSIGN','2026-11-01',
  'independent-dated-team-proof',OWNER,'signed source roster',
  '2026-11-17T12:00:00Z');
 roster.run('verified-roster-2',SDR2,ATL2,TL2,'ASSIGN','2026-11-01',
  'independent-dated-team-proof',OWNER,'signed source roster',
  '2026-11-17T12:00:00Z');
 const qbo=sql.prepare('INSERT INTO qbo_records(id,record_type,qbo,email,booked_date,achievement_date,month_key,week_start,approved,is_approved,refresh_run_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
 for(const [id,who,date]of [
  ['4001',SDR1,'2026-11-02'],['4002',SDR2,'2026-11-10']]){
  qbo.run(id,'Meeting','Meeting',who===SDR1?'d1@example.invalid':'d2@example.invalid',
   date,date,'2026-11',sundayWeekStart(date),'Yes',1,'SCHEDULE_202611181245');
 }
 sql.prepare('INSERT INTO qfr_refresh_runs VALUES(?,?,?)')
  .run('Success','2026-11-18T12:45:00Z','2026-11-18T12:45:00Z');
 const intake=sql.prepare('INSERT INTO qbo_intake_submissions(response_id,sdr_member_id,booked_date,approval_status) VALUES(?,?,?,?)');
 intake.run('A-INT-01',SDR1,'2026-11-02','APPROVED');
 intake.run('A-INT-02',SDR1,'2026-11-03','REJECTED');
 intake.run('A-INT-03',SDR1,'2026-11-04','PENDING');
 intake.run('A-INT-04',SDR2,'2026-11-03','APPROVED');
 // The same intake decisions are now counted from canonical CHUCK master
 // + Meeting Journey, not the legacy intake table. All four are synthetic
 // fixtures and cannot be mistaken for actual historical achievements.
 const master=sql.prepare('INSERT INTO qbo_records '+
  '(id,record_type,qbo,email,booked_date,achievement_date,month_key,week_start,'+
  'approved,is_approved,refresh_run_id,workflow_submission_id,workflow_sdr_member_id) '+
  'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
 const journey=sql.prepare('INSERT INTO qbo_activity VALUES(?,?)');
 for(const [id,sdr,date,status] of [
  ['A-INT-01',SDR1,'2026-11-02','APPROVED'],
  ['A-INT-02',SDR1,'2026-11-03','REJECTED'],
  ['A-INT-03',SDR1,'2026-11-04','PENDING'],
  ['A-INT-04',SDR2,'2026-11-03','APPROVED']]){
  master.run(id,'Meeting','Meeting',null,date,null,'2026-11',
   sundayWeekStart(date),status==='APPROVED'?'Yes':
   status==='REJECTED'?'No':null,status==='APPROVED'?1:0,
   'CHUCK_SLACK','submission-'+id,sdr);
  journey.run(id,status);
 }
 const db={
  prepare(query){
   const statement=sql.prepare(query);
   return {bind(...params){return{
    async all(){return{success:true,results:statement.all(...params)}},
    async first(){return statement.get(...params)||null},
    async run(){return statement.run(...params)}
   }}};
  },
  async batch(statements){
   sql.exec('BEGIN IMMEDIATE');
   try{
    const out=[];
    for(const st of statements)out.push(await st.run());
    sql.exec('COMMIT');return out;
   }catch(e){sql.exec('ROLLBACK');throw e}
  }
 };
 const secret='P'.repeat(48);
 const env={
  CHUCK_DATA_DB:db,CHUCK_QBO_INSIGHTS_TOKEN:secret,
  CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_DASHBOARD_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_PERFORMANCE_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_SEASON_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_SCORING_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_SLACK_RELEASE_ENABLED:'false',
  CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS:''
 };
 const principal=id=>resolveChampionshipPrincipal(db,{
  publicId:'otp-'+id,slackMemberId:id
 });
 const read=(id=SDR1,extra={})=>readChampionshipPerformance(env,{
  publicId:'otp-'+id,slackMemberId:id,seasonMonth:'2026-11',
  now:NOW,...extra
 });
 const link=(workspace,name,id,date='2026-11-01',action='LINK')=>
  sql.prepare('INSERT INTO championship_sagi_identity_events '+
    '(event_id,workspace_label,source_sdr_name,sdr_member_id,action,effective_on,evidence_ref,reviewed_by_member_id,recorded_at_utc) '+
    'VALUES(?,?,?,?,?,?,?,?,?)')
   .run('verified-'+workspace+'-'+name+'-'+date,workspace,name,id,
    action,date,'independently-reviewed-source-person-link',OWNER,'2026-11-18T10:00:00Z');
 const calls=(workspace,name,date,disposition,n=1,hr=10)=>{
  for(let i=0;i<n;i++)
   sql.prepare('INSERT INTO sagi_call_logs VALUES(?,?,?,?,?,?)')
    .run(workspace,name,date,hr,'outbound',disposition);
 };
 const begin=async()=>openChampionshipSeason(env,{
  seasonMonth:'2026-11',principal:await principal(OWNER),
  evidenceRef:'reviewed-2026-november-season',
  reason:'Independently approved synthetic test season',now:NOW
 });
 const award=async id=>awardVerifiedChampionshipQbo(env,id,{now:NOW});
 const request=(payload,token=secret,method='POST')=>
  new Request('https://chuck-data-engine.internal/v1/private/championship/performance',{
   method,headers:{'Content-Type':'application/json','x-chuck-insights-token':token},
   ...(method==='GET'?{}:{body:JSON.stringify(payload)})
  });
 return {sql,db,secret,env,read,link,calls,begin,award,request,
  close:()=>sql.close()};
}

test('disposition taxonomy groups supported variants and counts all unsupported outcomes',()=>{
 assert.equal(SAGI_DISPOSITION_RULES,'SAGI_DISPOSITION_V1_2026_11_18');
 assert.equal(classifySagiDisposition(' No Answer ').bucket,'NO_RESPONSE');
 assert.equal(classifySagiDisposition('Voice Mail').bucket,'VOICEMAIL');
 assert.equal(classifySagiDisposition('Not Intrested').bucket,'NOT_INTERESTED');
 assert.equal(classifySagiDisposition('Not the right peron').bucket,'WRONG_CONTACT');
 assert.equal(classifySagiDisposition('PRESENTATIONS').bucket,'CONNECTED_OR_ENGAGED');
 assert.equal(classifySagiDisposition('Call Back Later').bucket,'CALLBACK_REQUEST');
 assert.equal(classifySagiDisposition('client very secret').bucket,'UNKNOWN');
 const x=summarizeSagiBuckets([
  {disposition:'Unmarked',n:90},{disposition:'Connected',n:10},
  {disposition:'Voicemail',n:5},{disposition:'not in servioce',n:5}
 ]);
 assert.equal(x.outboundCalls,110);
 assert.equal(x.unknownDispositionCalls,90);
 assert.equal(x.knownDispositionCalls,20);
 assert.equal(x.outcomeCoveragePercent,18.2);
 assert.equal(x.conversionRate,null);
 assert.equal(x.verifiedCallToQboLinkage,false);
 assert.throws(()=>summarizeSagiBuckets([{disposition:'Connected',n:-1}]));
});
test('SDR sees verified personal production but no individual SAGI aggregates or call data',async()=>{
 const f=fixture();
 f.calls('SAGI_ALPHA','Verified Driver 1','2026-11-03','Connected',4);
 const result=await f.read(SDR1);
 assert.equal(result.ok,true);assert.equal(result.schema,PERFORMANCE_SCHEMA);
 assert.equal(result.readOnly,true);assert.equal(result.visibility,'SDR_SELF');
 assert.equal(result.production.verifiedQbos,0); // raw approved QFR rows NEVER grant points
 assert.equal(result.production.productiveDays,0);
 assert.equal(result.intake.approved,1);
 assert.equal(result.intake.rejected,1);
 assert.equal(result.intake.pending,1);
 assert.equal(result.intake.approvalRatePercent,50);
 assert.equal(result.intake.source,'CHUCK_MASTER_AND_JOURNEY');
 // Removing legacy intake completely must not break Performance's read model.
 f.sqlite.exec('DROP TABLE qbo_intake_submissions');
 const canonicalOnly=await f.read(SDR1);
 assert.equal(canonicalOnly.ok,true);
 assert.equal(canonicalOnly.intake.approved,1);
 assert.equal(canonicalOnly.intake.rejected,1);
 assert.equal(canonicalOnly.intake.pending,1);
 assert.equal(result.sagi.status,'RESTRICTED_TO_VERIFIED_MANAGERS');
 assert.equal(result.sagi.individualLogsExposed,false);
 assert.equal(result.team.personalSummary.verifiedTeamQbos,0);
 assert.equal(result.team.personalSummary.rosterSize,null);
 assert(!JSON.stringify(result).includes('SAGI_ALPHA'));
 assert(!JSON.stringify(result).includes('Connected'));
 assert(!JSON.stringify(result).includes('example.invalid'));
 f.close();
});
test('ATL only sees exact linked source-name calls in verified historical scope',async()=>{
 const f=fixture();
 await f.begin();await f.award('4001');await f.award('4002');
 f.link('SAGI_ALPHA','Source Alice',SDR1);
 f.calls('SAGI_ALPHA','Source Alice','2026-11-03','Connected',3);
 f.calls('SAGI_ALPHA','Source Alice','2026-11-03','Unmarked',2);
 f.calls('SAGI_BETA','Source Alice','2026-11-03','Connected',4);
 f.calls('SAGI_ALPHA','Source Bob','2026-11-03','Connected',5);
 const x=await f.read(ATL1);
 assert.equal(x.ok,true);
 assert.equal(x.visibility,'ATL_HISTORICAL_CLUSTER');
 assert.equal(x.production.verifiedQbos,1);
 assert.equal(x.production.mix.Meeting,1);
 assert.equal(x.production.productiveDays,1);
 assert.equal(x.sagi.outboundCalls,5);
 assert.equal(x.sagi.buckets.CONNECTED_OR_ENGAGED,3);
 assert.equal(x.sagi.unknownDispositionCalls,2);
 assert.equal(x.sagi.conversionRate,null);
 assert.equal(x.sagi.outcomeCoveragePercent,60);
 assert.equal(x.team.members.length,1);
 assert.equal(x.team.members[0].memberId,SDR1);
 assert.equal(x.team.members[0].linkedSagiOutboundCalls,5);
 assert(!JSON.stringify(x).includes('Source Alice'));
 assert(!JSON.stringify(x).includes('Source Bob'));
 assert(!JSON.stringify(x).includes('SAGI_ALPHA'));
 assert(!JSON.stringify(x).includes(SDR2));
 f.close();
});
test('TL cannot select another department member even when their source label is guessed',async()=>{
 const f=fixture();await f.begin();await f.award('4001');await f.award('4002');
 assert.equal((await f.read(TL1,{subjectMemberId:SDR2})).status,403);
 const scoped=await f.read(TL1,{subjectMemberId:SDR1});
 assert.equal(scoped.ok,true);assert.equal(scoped.selectedMemberId,SDR1);
 assert.equal(scoped.production.verifiedQbos,1);
 assert.equal(scoped.sagi.status,'NO_VERIFIED_MAPPED_CALLS');
 assert.equal(scoped.sagi.globalUnknownIdentityCalls,null);
 f.close();
});
test('source identity mapping needs its own evidence and exact workspace+name key',()=>{
 const f=fixture();
 assert.throws(()=>f.link('SAGI_ALPHA','Unmarked',SDR1));
 assert.throws(()=>f.link('SAGI_ALPHA','Unassigned',SDR1));
 f.link('SAGI_ALPHA','Source Alice',SDR1);
 assert.throws(()=>f.link('SAGI_ALPHA','Source Alice',SDR2));
 assert.throws(()=>f.sql.prepare('UPDATE championship_sagi_identity_events SET sdr_member_id=? WHERE workspace_label=?').run(SDR2,'SAGI_ALPHA'));
 assert.throws(()=>f.sql.prepare('DELETE FROM championship_sagi_identity_events WHERE workspace_label=?').run('SAGI_ALPHA'));
 f.close();
});
test('raw SAGI source activity cannot generate a call-to-QBO conversion rate',async()=>{
 const f=fixture();
 f.link('SAGI_ALPHA','Source Alice',SDR1);
 f.calls('SAGI_ALPHA','Source Alice','2026-11-03','Meeting',10);
 const result=await f.read(ATL1);
 assert.equal(result.ok,true);
 assert.equal(result.sagi.outboundCalls,10);
 assert.equal(result.sagi.verifiedCallToQboLinkage,false);
 assert.equal(result.activityVsQbo.conversionRate,null);
 assert.equal(result.activityVsQbo.canInferConversion,false);
 assert.equal(result.production.verifiedQbos,0);
 assert.equal(result.production.expected.byDay,null);
 f.close();
});
test('non-open season and unapproved calendar suppress expected trend, not observed production',async()=>{
 const f=fixture();await f.begin();await f.award('4001');
 const r=await f.read(SDR1);
 assert.equal(r.ok,true);
 assert.equal(r.production.verifiedQbos,1);
 assert.equal(r.production.productionPoints,10);
 assert.equal(r.production.expected.byDay,null);
 assert.equal(r.production.expected.status,'APPROVED_WORKDAY_CALENDAR_MISSING');
 assert.equal(r.production.target.targetQbos,8);
 assert.equal(r.team.personalSummary.verifiedTeamQbos,1);
 assert.equal(r.team.personalSummary.productionPoints,10);
 assert.equal(r.production.target.forecastStatus,'APPROVED_WORKDAY_CALENDAR_MISSING');
 assert.equal(r.production.days.reduce((n,x)=>n+x.verifiedQbos,0),1);
 f.close();
});
test('Step 07 private endpoint requires all three release flags and an internal token',async()=>{
 const f=fixture();
 const payload={publicId:'otp-'+SDR1,slackMemberId:SDR1,month:'2026-11'};
 f.env.CHUCK_CHAMPIONSHIP_PERFORMANCE_ENABLED='false';
 assert.equal((await serveChampionshipPerformance(f.request(payload),f.env)).status,404);
 f.env.CHUCK_CHAMPIONSHIP_PERFORMANCE_ENABLED='true';
 f.env.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED='false';
 assert.equal((await serveChampionshipPerformance(f.request(payload),f.env)).status,404);
 f.env.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED='true';
 assert.equal((await serveChampionshipPerformance(f.request(payload,'bad'),f.env)).status,404);
 assert.equal((await serveChampionshipPerformance(f.request(payload,f.secret,'GET'),f.env)).status,405);
 assert.equal((await serveChampionshipPerformance(f.request({...payload,role:'SUPER_ADMIN'}),f.env)).status,400);
 assert.equal((await serveChampionshipPerformance(f.request({...payload,slackMemberId:SDR2}),f.env)).status,403);
 const allowed=await serveChampionshipPerformance(f.request(payload),f.env);
 assert.equal(allowed.status,200);
 assert.equal(allowed.headers.get('Cache-Control'),'private, no-store');
 const result=await allowed.json();
 assert.equal(result.sagi.status,'RESTRICTED_TO_VERIFIED_MANAGERS');
 assert.equal(result.policy.individualCallLogsForSdr,false);
 f.close();
});
test('inactive verified identity cannot query aggregate or individual SAGI',async()=>{
 const f=fixture();
 f.sql.prepare('UPDATE org_people SET active=0 WHERE member_id=?').run(ATL1);
 const result=await f.read(ATL1);
 assert.equal(result.status,403);
 assert.equal(result.ok,false);
 f.close();
});
