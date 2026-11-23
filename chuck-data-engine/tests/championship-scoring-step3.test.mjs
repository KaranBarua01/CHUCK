import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {classifyChampionshipQbo,sundayWeekStart} from '../src/features/championship/scoringSource.js';
import {
 awardVerifiedChampionshipQbo,reverseChampionshipAward,
 reconcileChampionshipLedger,championshipProductionTotals,auditChampionshipSourceAlignment
} from '../src/features/championship/scoringLedger.js';
import {resolveChampionshipPrincipal} from '../src/features/championship/identityAccess.js';
import {serveChampionshipLedgerHealth} from '../src/features/championship/scoringGateway.js';

const SDR='U0SDR000001',OTHER='U0SDR000002',ATL1='U0ATL000001';
const ATL2='U0ATL000002',TL='U0TL0000001',OWNER='U0AVDCE4CNB',ADMIN='U0ADMIN00001';
const NOW=Date.parse('2026-11-17T14:00:00.000Z');
const sourceDate='2026-11-02';
const migration=filename=>fs.readFileSync(new URL('../migrations/'+filename,import.meta.url),'utf8');

function fixture({history=true,write=true}={}){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec('PRAGMA foreign_keys=ON');
 sqlite.exec([
  'CREATE TABLE org_people(member_id TEXT PRIMARY KEY,email TEXT,team TEXT,role TEXT,active INTEGER)',
  'CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT)',
  'CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT,PRIMARY KEY(public_id,permission))',
  'CREATE TABLE lynx_admin_full_grants(public_id TEXT PRIMARY KEY,revoked_at_utc TEXT)',
  'CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,qbo TEXT,email TEXT,booked_date TEXT,achievement_date TEXT,month_key TEXT,week_start TEXT,approved TEXT,is_approved INTEGER,refresh_run_id TEXT,verdict TEXT,actual_date TEXT,workflow_submission_id TEXT,workflow_source_channel_id TEXT,workflow_sdr_member_id TEXT,workflow_atl_member_id TEXT,workflow_tl_member_id TEXT,workflow_last_decision_json TEXT,workflow_nonmeeting_events_json TEXT)',
  'CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,approval_status TEXT,approval_event_id TEXT)',
  'CREATE TABLE qfr_refresh_runs(status TEXT,started_at TEXT,completed_at TEXT)',
  'CREATE TABLE qbo_intake_submissions(submission_id TEXT PRIMARY KEY,response_id TEXT,qbo_type TEXT,approval_status TEXT,source_channel_id TEXT,sdr_member_id TEXT,atl_member_id TEXT,tl_member_id TEXT,external_qfr_rid TEXT)',
  'CREATE TABLE qbo_intake_events(event_id TEXT PRIMARY KEY,submission_id TEXT,event_type TEXT,actor_member_id TEXT,happened_at TEXT)'
 ].join(';')+';');
 const p=sqlite.prepare('INSERT INTO org_people VALUES(?,?,?,?,?)');
 for(const row of [
  [SDR,'sdr@sample.invalid','SDR','SDR',1],
  [OTHER,'other@sample.invalid','SDR','SDR',1],
  [ATL1,'atl1@sample.invalid','SDR','ATL',1],
  [ATL2,'atl2@sample.invalid','SDR','ATL',1],
  [TL,'tl@sample.invalid','SDR','TL',1],
  [OWNER,'owner@sample.invalid','COE','COE_ATL',1],
  [ADMIN,'admin@sample.invalid','APM','PM',1]
 ])p.run(...row);
 sqlite.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?)')
  .run('owner-public',OWNER,1,'2026-11-16T10:00:00Z','verified-slack');
 sqlite.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?)')
  .run('admin-public',ADMIN,1,'2026-11-16T10:00:00Z','verified-slack');
 sqlite.prepare('INSERT INTO lynx_otp_access_grants VALUES(?,?,NULL)')
  .run('owner-public','lynx.admin');
 sqlite.prepare('INSERT INTO lynx_otp_access_grants VALUES(?,?,NULL)')
  .run('admin-public','lynx.admin');
 sqlite.prepare('INSERT INTO lynx_admin_full_grants VALUES(?,NULL)').run('owner-public');
 sqlite.exec(migration('championship-002-identity-history.sql'));
 sqlite.exec(migration('championship-003-scoring-ledger.sql'));
 const membership=(date='2026-11-01',atl=ATL1,id='verified-membership-nov01')=>
  sqlite.prepare('INSERT INTO championship_membership_events('+
   'event_id,sdr_member_id,atl_member_id,tl_member_id,action,effective_on,'+
   'evidence_ref,verified_by_member_id,reason,recorded_at_utc) '+
   'VALUES(?,?,?,?,?,?,?,?,?,?)').run(
    id,SDR,atl,TL,'ASSIGN',date,'signed-2026-Nov-roster',OWNER,
    'Verified management assignment','2026-11-17T12:00:00Z');
 if(history)membership();
 const qbo=(id='4001',kind='Meeting',opts={})=>{
  const date=opts.date||sourceDate;
  const type=kind==='Meeting'?'Meeting':'NonMeeting';
  sqlite.prepare('INSERT INTO qbo_records (id,record_type,qbo,email,booked_date,achievement_date,month_key,week_start,approved,is_approved,refresh_run_id,verdict,actual_date) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
   id,type,kind,opts.email||'sdr@sample.invalid',opts.bookedDate||date,
   date,date.slice(0,7),sundayWeekStart(date),
   opts.approved===undefined?'Yes':opts.approved,
   opts.isApproved===undefined?1:opts.isApproved,
   opts.source||'SCHEDULE_202611171330',opts.verdict||'Pending',date
  );
 };
 qbo();
 sqlite.prepare('INSERT INTO qfr_refresh_runs VALUES(?,?,?)').run(
  'Success','2026-11-17T13:30:00Z','2026-11-17T13:30:52Z');
 const stage=(id='A101',kind='Meeting',opt={})=>{
  qbo(id,kind,{source:'CHUCK_SLACK',approved:'Yes',isApproved:1,
   date:opt.date||sourceDate,bookedDate:opt.bookedDate});
  sqlite.prepare('INSERT INTO qbo_intake_submissions VALUES(?,?,?,?,?,?,?,?,?)')
   .run('stage-'+id,id,kind,'APPROVED',opt.channel||'Dcompany-sdr',
    SDR,ATL1,TL,opt.external||null);
  sqlite.prepare('INSERT INTO qbo_intake_events VALUES(?,?,?,?,?)')
   .run('decision-'+id,'stage-'+id,kind==='Meeting'?'APPROVED':'AUTO_ACCEPTED',
    ATL1,'2026-11-17T13:00:00Z');
  const canonicalDecision={event_id:'decision-'+id,event_type:'APPROVED',
    actor_member_id:ATL1,happened_at_utc:'2026-11-17T13:00:00Z'};
  const nonmeetingEvents=[{origin:'CHUCK_RUNTIME',data:{
    event_id:'qbo-auto-accepted:stage-'+id,event_type:'AUTO_ACCEPTED',
    actor_member_id:'CHUCK_SYSTEM'}}];
  sqlite.prepare('UPDATE qbo_records SET workflow_submission_id=?,workflow_source_channel_id=?,workflow_sdr_member_id=?,workflow_atl_member_id=?,workflow_tl_member_id=?,workflow_last_decision_json=?,workflow_nonmeeting_events_json=? WHERE id=?')
   .run('stage-'+id,opt.channel||'Dcompany-sdr',SDR,ATL1,TL,
    kind==='Meeting'?JSON.stringify(canonicalDecision):null,
    kind==='Meeting'?'[]':JSON.stringify(nonmeetingEvents),id);
  if(kind==='Meeting')sqlite.prepare('INSERT INTO qbo_activity VALUES(?,?,?)')
   .run(id,'APPROVED','decision-'+id);
 };
 const verify=(id,kind='NDA',action='VERIFY',supersedes=null,vid='proof-'+id+'-'+action)=>
  sqlite.prepare('INSERT INTO championship_qbo_verification_events '+
   '(event_id,source_namespace,source_response_id,qbo_kind,action,supersedes_event_id,'+
   'evidence_ref,verified_by_member_id,reason,recorded_at_utc) '+
   'VALUES(?,?,?,?,?,?,?,?,?,?)').run(
    vid,'QFR',id,kind,action,supersedes,'independent-document-ref',OWNER,
    'Verified document and independent source','2026-11-17T13:10:00Z');
 const link=(alias='A101',canonical='4001',id='link-alias-A101')=>
  sqlite.prepare('INSERT INTO championship_source_equivalence_events '+
   '(event_id,alias_namespace,alias_response_id,qbo_kind,canonical_namespace,'+
   'canonical_response_id,action,evidence_ref,verified_by_member_id,reason,recorded_at_utc) '+
   'VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
    id,'CHUCK_SLACK',alias,'Meeting','QFR',canonical,'LINK',
    'reviewed-cross-source-record',OWNER,
    'Verified identical real world achievement','2026-11-17T13:20:00Z');
 const db={
  prepare(query){
   const statement=sqlite.prepare(query);
   return {bind(...args){return {
    async all(){return {success:true,results:statement.all(...args)}},
    async first(){return statement.get(...args)||null},
    async run(){return statement.run(...args)}
   }}};
  },
  async batch(statements){
   sqlite.exec('BEGIN IMMEDIATE');
   try{const results=[];for(const s of statements)results.push(await s.run());
    sqlite.exec('COMMIT');return results;}
   catch(e){sqlite.exec('ROLLBACK');throw e;}
  }
 };
 const env={CHUCK_DATA_DB:db,
  CHUCK_CHAMPIONSHIP_SCORING_WRITES_ENABLED:write?'true':'false',
  CHUCK_CHAMPIONSHIP_SLACK_RELEASE_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS:'Dcompany-sdr',
  CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'Ctest-channel',
  CHUCK_QBO_PRODUCTION_PILOT_CHANNEL_ID:'Cpilot-channel'};
 const award=(id='4001')=>awardVerifiedChampionshipQbo(env,id,{now:NOW});
 const classify=(id='4001')=>classifyChampionshipQbo(env,id,{now:NOW});
 const owner=()=>resolveChampionshipPrincipal(db,{
  publicId:'owner-public',slackMemberId:OWNER});
 const admin=()=>resolveChampionshipPrincipal(db,{
  publicId:'admin-public',slackMemberId:ADMIN});
 const reverse=async(eventId,opts={})=>reverseChampionshipAward(env,{
  awardEventId:eventId,reason:opts.reason||'Source formally invalidated by approved reviewer',
  evidenceRef:opts.evidenceRef||'signed-correction-audit-reference',
  principal:opts.principal===undefined?await owner():opts.principal,now:NOW+30000
 });
 const close=()=>sqlite.close();
 const count=t=>sqlite.prepare('SELECT COUNT(*) AS n FROM '+t).get().n;
 return {sqlite,db,env,qbo,stage,verify,link,membership,award,classify,reverse,
  owner,admin,count,close};
}

test('Step 03 schema is additive, re-runnable and starts with no scores',()=>{
 const f=fixture();
 assert.doesNotThrow(()=>f.sqlite.exec(migration('championship-003-scoring-ledger.sql')));
 for(const table of ['championship_qbo_verification_events',
  'championship_source_equivalence_events','championship_scoring_events',
  'championship_point_entries']) assert.equal(f.count(table),0);
 assert.equal(f.count('qbo_records'),1);
 f.close();
});
test('strict canonical Meeting and NDA proof survives removal of legacy intake tables',async()=>{
 const f=fixture();
 f.stage('261102-1');
 f.stage('A105','NDA');
 // No accidental scoring: this is a read-only eligibility check.
 f.env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED='true';
 f.sqlite.exec('DROP TABLE qbo_intake_events;DROP TABLE qbo_intake_submissions');
 assert.equal((await f.classify('261102-1')).status,'ELIGIBLE');
 const pilot=f.stage; // A-series Meetings remain excluded in strict numeric mode.
 // NDA requires its independently reviewed evidence before earning points.
 assert.equal((await f.classify('A105')).reason,'QBO_VERIFICATION_MISSING');
 assert.equal(f.count('championship_point_entries'),0);
 f.close();
});

test('strict canonical source fails closed on mismatched approval actor or changed RID date',async()=>{
 const f=fixture();
 f.stage('261102-1');
 f.env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED='true';
 f.sqlite.exec('DROP TABLE qbo_intake_events;DROP TABLE qbo_intake_submissions');
 f.sqlite.prepare('UPDATE qbo_records SET workflow_last_decision_json=? WHERE id=?')
  .run(JSON.stringify({event_id:'decision-261102-1',event_type:'APPROVED',
    actor_member_id:OTHER}),'261102-1');
 assert.equal((await f.classify('261102-1')).reason,'MEETING_REVIEWER_UNRECONCILED');
 f.sqlite.prepare('UPDATE qbo_records SET workflow_last_decision_json=? WHERE id=?')
  .run(JSON.stringify({event_id:'decision-261102-1',event_type:'APPROVED',
    actor_member_id:ATL1}),'261102-1');
 f.sqlite.prepare('UPDATE qbo_records SET booked_date=? WHERE id=?').run('2026-11-03','261102-1');
 // Source mismatch check precedes historical attribution.
 assert.equal((await f.classify('261102-1')).reason,'SLACK_ORIGINAL_BOOKED_DATE_MISMATCH');
 f.close();
});

test('approved QFR meeting earns exactly 10 Driver and 10 Constructor points atomically',async()=>{
 const f=fixture();
 const c=await f.classify();
 assert.equal(c.status,'ELIGIBLE');
 assert.equal(c.sdrMemberId,SDR);assert.equal(c.atlMemberId,ATL1);
 assert.equal(c.achievementDate,sourceDate);
 assert.equal(c.weekStart,'2026-11-01');
 const a=await f.award();
 assert.equal(a.status,'AWARDED');
 assert.equal(a.driverPoints,10);assert.equal(a.constructorPoints,10);
 assert.equal(f.count('championship_scoring_events'),1);
 assert.equal(f.count('championship_point_entries'),2);
 const totals=await reconcileChampionshipLedger(f.env,{seasonMonth:'2026-11'});
 assert.equal(totals.ok,true);assert.equal(totals.consistent,true);
 assert.equal(totals.activeAwards,1);
 assert.equal(totals.driver.points,10);assert.equal(totals.constructor.points,10);
 const drivers=await championshipProductionTotals(f.env,{
  seasonMonth:'2026-11',bucket:'DRIVER_PRODUCTION'});
 assert.deepEqual(drivers.totals.map(x=>[x.member_id,x.points]),[[SDR,10]]);
 f.close();
});
test('replay, verdict update, no-show and reschedule of meeting do not mint extra awards',async()=>{
 const f=fixture();
 const first=await f.award();assert.equal(first.status,'AWARDED');
 assert.equal((await f.award()).status,'ALREADY_AWARDED');
 f.sqlite.prepare('UPDATE qbo_records SET verdict=?,actual_date=? WHERE id=?')
  .run('No Show','2026-11-19','4001');
 assert.equal((await f.award()).status,'ALREADY_AWARDED');
 assert.equal(f.count('championship_point_entries'),2);
 f.close();
});
test('pending, rejected and contradictory meeting approval earn zero points',async()=>{
 const f=fixture();
 f.qbo('4002','Meeting',{approved:'No',isApproved:0});
 f.qbo('4003','Meeting',{approved:null,isApproved:0});
 f.qbo('4004','Meeting',{approved:'Yes',isApproved:0});
 assert.equal((await f.classify('4002')).status,'REJECTED');
 assert.equal((await f.classify('4003')).reason,'MEETING_APPROVAL_PENDING');
 assert.equal((await f.classify('4004')).reason,'MEETING_APPROVAL_CONFLICT');
 for(const id of ['4002','4003','4004'])assert.equal((await f.award(id)).ok,false);
 assert.equal(f.count('championship_point_entries'),0);
 f.close();
});
test('NDA and RFQ require independent versioned verification, never source presence',async()=>{
 const f=fixture();
 f.qbo('5001','NDA',{approved:null,isApproved:0});
 f.qbo('6001','RFQ',{approved:null,isApproved:0});
 assert.equal((await f.award('5001')).reason,'QBO_VERIFICATION_MISSING');
 assert.equal((await f.award('6001')).reason,'QBO_VERIFICATION_MISSING');
 f.verify('5001','NDA');
 f.verify('6001','RFQ');
 assert.equal((await f.award('5001')).status,'AWARDED');
 assert.equal((await f.award('6001')).status,'AWARDED');
 const totals=await reconcileChampionshipLedger(f.env);
 assert.equal(totals.activeAwards,2);assert.equal(totals.driver.points,20);
 f.close();
});
test('revoke source NDA proof: no new award; historic points need explicit audited reversal',async()=>{
 const f=fixture();
 f.qbo('5001','NDA',{approved:null,isApproved:0});f.verify('5001','NDA');
 const award=await f.award('5001');assert.equal(award.status,'AWARDED');
 f.verify('5001','NDA','REVOKE','proof-5001-VERIFY','proof-5001-REVOKE');
 const classification=await f.classify('5001');
 assert.equal(classification.reason,'QBO_VERIFICATION_REVOKED');
 assert.equal((await f.award('5001')).ok,false);
 assert.equal((await reconcileChampionshipLedger(f.env)).activeAwards,1);
 const reversal=await f.reverse(award.eventId);
 assert.equal(reversal.status,'REVERSED');
 assert.equal((await reconcileChampionshipLedger(f.env)).activeAwards,0);
 f.close();
});
test('midmonth transfer preserves earlier Constructor, later events credit the new ATL',async()=>{
 const f=fixture();
 f.membership('2026-11-15',ATL2,'verified-transfer-nov15');
 f.qbo('4002','Meeting',{date:'2026-11-16'});
 const a=await f.award('4001'),b=await f.award('4002');
 assert.equal(a.status,'AWARDED');assert.equal(b.status,'AWARDED');
 const team=await championshipProductionTotals(f.env,{
  seasonMonth:'2026-11',bucket:'CONSTRUCTOR_PRODUCTION'});
 assert.deepEqual(team.totals.map(x=>[x.member_id,x.points]).sort(),
  [[ATL1,10],[ATL2,10]].sort());
 const rows=f.sqlite.prepare("SELECT DISTINCT atl_member_id FROM championship_scoring_events WHERE action='AWARD' ORDER BY atl_member_id").all();
 assert.deepEqual(rows.map(x=>x.atl_member_id),[ATL1,ATL2]);
 f.close();
});
test('missing historic membership and unknown SDR never become points by current mapping inference',async()=>{
 const f=fixture({history:false});
 assert.equal((await f.classify()).reason,'HISTORICAL_MEMBERSHIP_UNVERIFIED');
 f.membership();
 f.qbo('4002','Meeting',{email:'unknown@sample.invalid'});
 assert.equal((await f.classify('4002')).reason,'UNRESOLVED_SDR_IDENTITY');
 assert.equal(f.count('championship_scoring_events'),0);
 f.close();
});
test('source refresh must be successful and recent; previews do not alter existing ledger',async()=>{
 const f=fixture();
 f.sqlite.prepare('UPDATE qfr_refresh_runs SET completed_at=?')
  .run('2026-11-14T10:00:00Z');
 assert.equal((await f.classify()).reason,'QFR_REFRESH_STALE');
 f.sqlite.prepare('UPDATE qfr_refresh_runs SET status=?').run('Failed');
 assert.equal((await f.classify()).reason,'QFR_REFRESH_UNAVAILABLE');
 assert.equal(f.count('championship_point_entries'),0);
 f.close();
});
test('SLACK: unprojected, pilot/test, missing reviewer or mismatched team are pending',async()=>{
 const f=fixture();f.env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED='true';
 assert.equal((await f.classify('261102-1')).reason,'SOURCE_ROW_MISSING');
 f.stage('261102-1');
 assert.equal((await f.classify('261102-1')).status,'ELIGIBLE');
 f.env.CHUCK_CHAMPIONSHIP_SLACK_RELEASE_ENABLED='false';
 assert.equal((await f.classify('261102-1')).reason,'SLACK_CHAMPIONSHIP_ROLLOUT_DISABLED');
 f.env.CHUCK_CHAMPIONSHIP_SLACK_RELEASE_ENABLED='true';
 f.env.CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS='';
 assert.equal((await f.classify('261102-1')).reason,'SLACK_SOURCE_ALLOWLIST_UNCONFIGURED');
 f.env.CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS='Dcompany-sdr';
 f.sqlite.prepare('UPDATE qbo_records SET workflow_source_channel_id=?')
  .run('Cpilot-channel');
 assert.equal((await f.classify('261102-1')).reason,'SLACK_PILOT_OR_UNKNOWN_CHANNEL');
 f.sqlite.prepare('UPDATE qbo_records SET workflow_source_channel_id=?,workflow_atl_member_id=?')
  .run('Dcompany-sdr',ATL2);
 assert.equal((await f.classify('261102-1')).reason,'MEETING_REVIEWER_UNRECONCILED');
 assert.equal(f.count('championship_point_entries'),0);
 f.close();
});
test('SLACK approval event + source attribution can be awarded exactly once',async()=>{
 const f=fixture();f.env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED='true';
 f.stage('261102-1');
 assert.equal((await f.award('261102-1')).status,'AWARDED');
 assert.equal((await f.award('261102-1')).status,'ALREADY_AWARDED');
 assert.equal(f.count('championship_scoring_events'),1);
 assert.equal(f.count('championship_point_entries'),2);
 f.close();
});
test('explicit cross-source reference requires review; audited equivalence blocks double-count',async()=>{
 const f=fixture();f.env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED='true';
 f.stage('261102-1');
 // Strict source-certification consults only authoritative QBO and reviewed alias ledger.
 // Before a reviewed link, independent source rows are not silently equated.
 assert.equal((await f.classify('261102-1')).status,'ELIGIBLE');
 assert.equal((await f.classify('4001')).status,'ELIGIBLE');
 f.link('261102-1','4001');
 assert.equal((await f.classify('261102-1')).status,'DUPLICATE');
 assert.equal((await f.award('261102-1')).ok,false);
 // The reviewed canonical QFR source, rather than the CHUCK alias, scores once.
 assert.equal((await f.award('4001')).status,'AWARDED');
 assert.equal(f.count('championship_scoring_events'),1);
 f.close();
});
test('a source already holding live points cannot be aliased without reversal',async()=>{
 const f=fixture();f.env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED='true';
 f.stage('261102-1');
 const initial=await f.award('261102-1');
 assert.equal(initial.status,'AWARDED');
 assert.throws(()=>f.link('261102-1','4001'));
 const r=await f.reverse(initial.eventId);
 assert.equal(r.status,'REVERSED');
 assert.doesNotThrow(()=>f.link('261102-1','4001'));
 assert.equal((await f.classify('261102-1')).status,'DUPLICATE');
 assert.equal((await reconcileChampionshipLedger(f.env)).consistent,true);
 f.close();
});
test('reversal requires a verified Super Admin, explicit evidence and preserves old attribution',async()=>{
 const f=fixture();
 const a=await f.award();const unverified={ok:true,memberId:OWNER,adminRole:'SUPER_ADMIN'};
 assert.equal((await f.reverse(a.eventId,{principal:unverified})).status,'FORBIDDEN');
 const admin=await f.admin();
 assert.equal((await f.reverse(a.eventId,{principal:admin})).status,'FORBIDDEN');
 assert.equal((await f.reverse(a.eventId,{reason:'short'})).status,'INVALID');
 const rv=await f.reverse(a.eventId);
 assert.equal(rv.status,'REVERSED');
 assert.equal((await f.reverse(a.eventId)).status,'ALREADY_REVERSED');
 const row=f.sqlite.prepare("SELECT atl_member_id,achievement_date FROM championship_scoring_events WHERE action='REVERSE'").get();
 assert.equal(row.atl_member_id,ATL1);assert.equal(row.achievement_date,sourceDate);
 const v=await reconcileChampionshipLedger(f.env);
 assert.equal(v.consistent,true);assert.equal(v.driver.points,0);
 assert.equal(v.constructor.points,0);
 assert.equal(f.count('championship_point_entries'),4);
 assert.equal((await f.award()).reason,'PREVIOUSLY_REVERSED_VERSION');
 f.close();
});
test('after evidenced reversal, changed source achievement receives a new version without editing old score',async()=>{
 const f=fixture();
 const a=await f.award();await f.reverse(a.eventId);
 f.sqlite.prepare('UPDATE qbo_records SET achievement_date=?,booked_date=?,month_key=?,week_start=? WHERE id=?')
  .run('2026-11-03','2026-11-03','2026-11','2026-11-01','4001');
 const second=await f.award();assert.equal(second.status,'AWARDED');
 assert.notEqual(second.eventId,a.eventId);
 assert.equal((await reconcileChampionshipLedger(f.env)).consistent,true);
 const totals=await championshipProductionTotals(f.env,{seasonMonth:'2026-11',bucket:'DRIVER_PRODUCTION'});
 assert.deepEqual(totals.totals.map(x=>x.points),[10]);
 f.close();
});
test('DB rejects direct mutation, second live award, altered reversal and tampered points',async()=>{
 const f=fixture();
 const a=await f.award();assert.equal(a.status,'AWARDED');
 f.verify('5001','NDA');
 f.stage('A101');f.link('A101','4001');
 assert.throws(()=>f.sqlite.exec("UPDATE championship_point_entries SET points=0"));
 assert.throws(()=>f.sqlite.exec("DELETE FROM championship_scoring_events"));
 assert.throws(()=>f.sqlite.exec("UPDATE championship_qbo_verification_events SET reason='X'"));
 assert.throws(()=>f.sqlite.exec("DELETE FROM championship_source_equivalence_events"));
 const original=f.sqlite.prepare('SELECT * FROM championship_scoring_events WHERE event_id=?').get(a.eventId);
 const cols=Object.keys(original);
 const wrong={...original,event_id:'AWARD-'+'b'.repeat(64),source_fingerprint:'b'.repeat(64)};
 assert.throws(()=>f.sqlite.prepare('INSERT INTO championship_scoring_events('+
  cols.join(',')+') VALUES('+cols.map(()=>'?').join(',')+')')
  .run(...cols.map(k=>wrong[k])));
 assert.equal(f.count('championship_point_entries'),2);
 f.close();
});
test('failed transactional points write rolls back scoring event',async()=>{
 const f=fixture();
 const original=f.db.batch;
 f.db.batch=async statements=>{
  f.sqlite.exec('BEGIN IMMEDIATE');
  try{await statements[0].run();throw Error('Injected second-statement failure');}
  finally{f.sqlite.exec('ROLLBACK');}
 };
 assert.equal((await f.award()).status,'RECONCILIATION_REQUIRED');
 assert.equal(f.count('championship_scoring_events'),0);
 assert.equal(f.count('championship_point_entries'),0);
 f.db.batch=original;
 assert.equal((await f.award()).status,'AWARDED');
 f.close();
});
test('reconciliation detects an incomplete pair, never calls it settled',async()=>{
 const f=fixture();
 const a=await f.award();assert.equal(a.status,'AWARDED');
 const award=f.sqlite.prepare('SELECT * FROM championship_scoring_events WHERE event_id=?').get(a.eventId);
 const cols=Object.keys(award);
 // Direct privileged insert of a different award without its two entries:
 const bad={...award,event_id:'AWARD-'+'e'.repeat(64),source_response_id:'other-id',
  canonical_response_id:'other-id',source_fingerprint:'e'.repeat(64)};
 f.sqlite.prepare('INSERT INTO championship_scoring_events('+cols.join(',')+') VALUES('+
  cols.map(()=>'?').join(',')+')').run(...cols.map(k=>bad[k]));
 const report=await reconcileChampionshipLedger(f.env);
 assert.equal(report.consistent,false);
 assert.equal(report.missingOrMalformedPairs,1);
 f.close();
});
test('scoring flag defaults fail closed; date boundaries and source ownership are deterministic',async()=>{
 const f=fixture({write:false});
 assert.equal((await f.award()).status,'DISABLED');
 assert.equal(f.count('championship_scoring_events'),0);
 assert.equal(sundayWeekStart('2026-11-01'),'2026-11-01');
 assert.equal(sundayWeekStart('2026-11-07'),'2026-11-01');
 assert.equal(sundayWeekStart('2026-11-08'),'2026-11-08');
 assert.equal(sundayWeekStart('2026-02-30'),null);
 f.qbo('A999','Meeting',{source:'SCHEDULE_202611171330'});
 assert.equal((await f.classify('A999')).reason,'UNKNOWN_SOURCE_OWNER');
 f.close();
});

test('ledger health endpoint is flag+secret bound and never leaks client or employee records',async()=>{
 const f=fixture();
 const secret='I'.repeat(48);
 f.env.CHUCK_QBO_INSIGHTS_TOKEN=secret;
 const req=(input,token=secret,method='POST')=>
  new Request('https://internal.test/v1/private/championship/ledger-health',{
   method,headers:{'x-chuck-insights-token':token},
   ...(method==='GET'?{}:{body:JSON.stringify(input)})});
 assert.equal((await serveChampionshipLedgerHealth(req({seasonMonth:'2026-11'}),f.env)).status,404);
 f.env.CHUCK_CHAMPIONSHIP_LEDGER_HEALTH_ENABLED='true';
 assert.equal((await serveChampionshipLedgerHealth(req({seasonMonth:'2026-11'},'wrong'),f.env)).status,404);
 assert.equal((await serveChampionshipLedgerHealth(req({seasonMonth:'2026-11'},secret,'GET'),f.env)).status,405);
 assert.equal((await serveChampionshipLedgerHealth(req({seasonMonth:'2026-11',admin:true}),f.env)).status,400);
 const result=await serveChampionshipLedgerHealth(req({seasonMonth:'2026-11'}),f.env);
 assert.equal(result.status,200);
 assert.equal(result.headers.get('Cache-Control'),'private, no-store');
 const body=await result.json();
 assert.equal(body.ok,true);assert.equal(body.consistent,true);
 assert.equal(body.driver.points,0);assert.equal(body.constructor.points,0);
 assert(!JSON.stringify(body).includes('sample.invalid'));
 assert(!JSON.stringify(body).includes('U0SDR000001'));
 f.close();
});

test('changing a QBO from Meeting to NDA cannot create a second live award for one Response ID',async()=>{
 const f=fixture();
 const a=await f.award();
 assert.equal(a.status,'AWARDED');
 f.sqlite.prepare('UPDATE qbo_records SET record_type=?,qbo=?,approved=?,is_approved=? WHERE id=?')
  .run('NonMeeting','NDA',null,0,'4001');
 f.verify('4001','NDA');
 assert.equal((await f.award()).reason,'EXISTING_AWARD_MUST_BE_REVERSED');
 assert.equal(f.count('championship_point_entries'),2);
 assert.equal((await f.reverse(a.eventId)).status,'REVERSED');
 assert.equal((await f.award()).status,'AWARDED');
 const totals=await reconcileChampionshipLedger(f.env);
 assert.equal(totals.consistent,true);
 assert.equal(totals.activeAwards,1);assert.equal(totals.driver.points,10);
 f.close();
});
test('source equivalence corrections with a different QBO type are held pending',async()=>{
 const f=fixture();
 f.stage('A101');
 f.link('A101','4001');
 f.sqlite.prepare('UPDATE qbo_records SET qbo=?,record_type=? WHERE id=?')
  .run('NDA','NonMeeting','A101');
 f.sqlite.prepare('UPDATE qbo_intake_submissions SET qbo_type=? WHERE response_id=?')
  .run('NDA','A101');
 assert.equal((await f.classify('A101')).reason,'SOURCE_EQUIVALENCE_TYPE_CONFLICT');
 assert.equal(f.count('championship_point_entries'),0);
 f.close();
});

test('source-drift audit detects upstream rejection but does not silently reverse points',async()=>{
 const f=fixture();
 const a=await f.award();assert.equal(a.status,'AWARDED');
 const first=await auditChampionshipSourceAlignment(f.env,{seasonMonth:'2026-11',now:NOW});
 assert.equal(first.ok,true);assert.equal(first.sourceAlignmentVerified,true);
 assert.equal(first.aligned,1);
 f.sqlite.prepare('UPDATE qbo_records SET approved=?,is_approved=? WHERE id=?')
  .run('No',0,'4001');
 const drift=await auditChampionshipSourceAlignment(f.env,{seasonMonth:'2026-11',now:NOW});
 assert.equal(drift.ok,true);assert.equal(drift.sourceAlignmentVerified,false);
 assert.equal(drift.needsReview,1);
 assert.equal(drift.reasons.MEETING_REJECTED,1);
 assert.equal((await reconcileChampionshipLedger(f.env)).driver.points,10,
  'A source rejection must not silently edit an existing award');
 assert.equal((await f.reverse(a.eventId)).status,'REVERSED');
 const cleared=await auditChampionshipSourceAlignment(f.env,{seasonMonth:'2026-11',now:NOW});
 assert.equal(cleared.inspected,0);assert.equal(cleared.sourceAlignmentVerified,true);
 f.close();
});
test('stale QFR refresh disables source revalidation without forfeiting settled points',async()=>{
 const f=fixture();
 assert.equal((await f.award()).status,'AWARDED');
 f.sqlite.prepare('UPDATE qfr_refresh_runs SET completed_at=?')
  .run('2026-11-14T13:00:00Z');
 const audit=await auditChampionshipSourceAlignment(f.env,{seasonMonth:'2026-11',now:NOW});
 assert.equal(audit.aligned,0);
 assert.equal(audit.cannotRevalidate,1);
 assert.equal(audit.needsReview,0);
 assert.equal((await reconcileChampionshipLedger(f.env)).driver.points,10);
 f.close();
});
