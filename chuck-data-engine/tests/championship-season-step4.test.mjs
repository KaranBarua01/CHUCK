import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {sundayWeekStart} from '../src/features/championship/scoringSource.js';
import {awardVerifiedChampionshipQbo,reverseChampionshipAward} from '../src/features/championship/scoringLedger.js';
import {resolveChampionshipPrincipal} from '../src/features/championship/identityAccess.js';
import {
 championshipWeeklyRaces,championshipMonthBounds,validChampionshipMonth,
 championshipChicagoDate,championshipCurrentSeasonEvent,readChampionshipSeasonBoard
} from '../src/features/championship/raceBoard.js';
import {
 openChampionshipSeason,reopenChampionshipSeason,finalizeChampionshipSeason,
 reviewChampionshipSourceExclusion,championshipSeasonSourceCoverage
} from '../src/features/championship/seasonLifecycle.js';
import {serveChampionshipSeasonHealth} from '../src/features/championship/seasonGateway.js';

const SDR1='U0SDR000001',SDR2='U0SDR000002';
const ATL1='U0ATL000001',ATL2='U0ATL000002',TL='U0TL0000001';
const OWNER='U0AVDCE4CNB',ADMIN='U0ADMIN00001';
const NOW=Date.parse('2026-12-01T14:00:00Z');
const EARLY=Date.parse('2026-11-17T14:00:00Z');
const FUTURE=Date.parse('2026-12-02T14:00:00Z');
const migration=n=>fs.readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8');

function setup({seasonWrite=true,scoringWrite=true}={}){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec('PRAGMA foreign_keys=ON');
 sqlite.exec([
  'CREATE TABLE org_people(member_id TEXT PRIMARY KEY,email TEXT,team TEXT,role TEXT,active INTEGER)',
  'CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT)',
  'CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT,PRIMARY KEY(public_id,permission))',
  'CREATE TABLE lynx_admin_full_grants(public_id TEXT PRIMARY KEY,revoked_at_utc TEXT)',
  'CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,qbo TEXT,email TEXT,booked_date TEXT,achievement_date TEXT,month_key TEXT,week_start TEXT,approved TEXT,is_approved INTEGER,refresh_run_id TEXT,updated_at TEXT,workflow_submission_id TEXT,workflow_source_channel_id TEXT,workflow_sdr_member_id TEXT,workflow_atl_member_id TEXT,workflow_tl_member_id TEXT,workflow_last_decision_json TEXT,workflow_nonmeeting_events_json TEXT)',
  'CREATE TABLE qfr_refresh_runs(status TEXT,started_at TEXT,completed_at TEXT)',
  'CREATE TABLE qbo_intake_submissions(response_id TEXT PRIMARY KEY,qbo_type TEXT,booked_date TEXT,approval_status TEXT,source_channel_id TEXT,external_qfr_rid TEXT)'
 ].join(';')+';');
 const org=sqlite.prepare('INSERT INTO org_people VALUES(?,?,?,?,?)');
 for(const row of [
  [SDR1,'sdr1@sample.invalid','SDR','SDR',1],
  [SDR2,'sdr2@sample.invalid','SDR','SDR',1],
  [ATL1,'atl1@sample.invalid','SDR','ATL',1],
  [ATL2,'atl2@sample.invalid','SDR','ATL',1],
  [TL,'tl@sample.invalid','SDR','TL',1],
  [OWNER,'owner@sample.invalid','COE','COE_ATL',1],
  [ADMIN,'admin@sample.invalid','APM','PM',1]
 ])org.run(...row);
 for(const [member,pub] of [[OWNER,'owner-public'],[ADMIN,'admin-public'],
  [SDR1,'sdr1-public'],[SDR2,'sdr2-public'],
  [ATL1,'atl1-public'],[ATL2,'atl2-public'],[TL,'tl-public']]){
  sqlite.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?)')
   .run(pub,member,1,'2026-11-16T08:00:00Z','verified-slack');
 }
 for(const [member,pub] of [[OWNER,'owner-public'],[ADMIN,'admin-public']]){
  sqlite.prepare('INSERT INTO lynx_otp_access_grants VALUES(?,?,NULL)')
   .run(pub,'lynx.admin');
 }
 sqlite.prepare('INSERT INTO lynx_admin_full_grants VALUES(?,NULL)').run('owner-public');
 for(const name of ['championship-002-identity-history.sql',
   'championship-003-scoring-ledger.sql',
   'championship-004-seasons-races.sql'])sqlite.exec(migration(name));
 const db={
  prepare(sql){
   const statement=sqlite.prepare(sql);
   return {bind(...args){return {
    async all(){return {success:true,results:statement.all(...args)}},
    async first(){return statement.get(...args)||null},
    async run(){return statement.run(...args)}
   }}};
  },
  async batch(statements){
   sqlite.exec('BEGIN IMMEDIATE');
   try{
    const out=[];
    for(const stmt of statements)out.push(await stmt.run());
    sqlite.exec('COMMIT');return out;
   }catch(e){sqlite.exec('ROLLBACK');throw e;}
  }
 };
 const env={CHUCK_DATA_DB:db,
  CHUCK_CHAMPIONSHIP_SEASON_WRITES_ENABLED:seasonWrite?'true':'false',
  CHUCK_CHAMPIONSHIP_SCORING_WRITES_ENABLED:scoringWrite?'true':'false',
  CHUCK_CHAMPIONSHIP_SLACK_RELEASE_ENABLED:'false',
  CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS:'',
  CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'Ctest1234',
  CHUCK_QBO_PRODUCTION_PILOT_CHANNEL_ID:'Cpilot1234'};
 const person=async(member)=>{
  const publicId=member===OWNER?'owner-public':member===ADMIN?'admin-public':
   member===SDR1?'sdr1-public':member===SDR2?'sdr2-public':
   member===ATL1?'atl1-public':member===ATL2?'atl2-public':'tl-public';
  return resolveChampionshipPrincipal(db,{publicId,slackMemberId:member});
 };
 const putRoster=(member=SDR1,atl=ATL1,date='2026-11-01',id='roster-'+member+'-'+date)=>
  sqlite.prepare('INSERT INTO championship_membership_events '+
   '(event_id,sdr_member_id,atl_member_id,tl_member_id,action,effective_on,evidence_ref,'+
   'verified_by_member_id,reason,recorded_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?)')
   .run(id,member,atl,TL,'ASSIGN',date,'signed-roster-evidence',OWNER,
    'Verified reporting membership','2026-11-17T12:00:00Z');
 putRoster();
 const record=(id,member=SDR1,date='2026-11-02',kind='Meeting',extra={})=>{
  const email=member===SDR1?'sdr1@sample.invalid':'sdr2@sample.invalid';
  sqlite.prepare('INSERT INTO qbo_records(id,record_type,qbo,email,booked_date,achievement_date,month_key,week_start,approved,is_approved,refresh_run_id,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
   .run(id,kind==='Meeting'?'Meeting':'NonMeeting',kind,email,date,date,
    date.slice(0,7),sundayWeekStart(date),
    extra.approved??'Yes',extra.isApproved??1,extra.source||'SCHEDULE_202612011355',
    '2026-12-01T13:55:00Z');
 };
 const refresh=(at='2026-12-01T13:55:00Z',status='Success')=>{
  sqlite.exec('DELETE FROM qfr_refresh_runs');
  sqlite.prepare('INSERT INTO qfr_refresh_runs VALUES(?,?,?)')
   .run(status,at,at);
 };
 refresh();record('4001');
 const evidence={evidenceRef:'reviewed-season-control-evidence',
  reason:'Documented reviewed championship season decision'};
 const season=(seasonMonth='2026-11',opts={})=>openChampionshipSeason(env,{
  seasonMonth,principal:opts.principal||null,...evidence,now:opts.now||NOW});
 const reopen=(seasonMonth='2026-11',opts={})=>reopenChampionshipSeason(env,{
  seasonMonth,principal:opts.principal||null,...evidence,now:opts.now||FUTURE});
 const closeSeason=(seasonMonth='2026-11',opts={})=>
  finalizeChampionshipSeason(env,{
   seasonMonth,principal:opts.principal||null,...evidence,now:opts.now||NOW});
 const exclusion=(id,opts={})=>reviewChampionshipSourceExclusion(env,{
  seasonMonth:opts.month||'2026-11',sourceNamespace:opts.namespace||'QFR',
  sourceResponseId:id,action:opts.action||'EXCLUDE',
  principal:opts.principal||null,...evidence,now:opts.now||NOW});
 const award=(id='4001',now=NOW)=>
  awardVerifiedChampionshipQbo(env,id,{now});
 const reverse=async(eventId,principal=undefined)=>
  reverseChampionshipAward(env,{awardEventId:eventId,
   principal:principal===undefined?await person(OWNER):principal,
   reason:'Independent reviewer formally invalidated this source QBO',
   evidenceRef:'approved-source-invalidation',
   now:FUTURE});
 return {sqlite,db,env,person,record,putRoster,refresh,
  season,reopen,closeSeason,exclusion,award,reverse,
  count:table=>sqlite.prepare('SELECT COUNT(*) n FROM '+table).get().n,
  close:()=>sqlite.close()};
}
async function superOwner(f,method,...args){
 const principal=await f.person(OWNER);
 return method(principal,...args);
}
const standings=(f,month='2026-11',principal=null,now=NOW)=>
 readChampionshipSeasonBoard(f.env,{seasonMonth:month,principal,now});

test('calendar: November has five partial-aware races, month boundary and leap/DST are date-only',()=>{
 assert.equal(validChampionshipMonth('2026-00'),false);
 assert.equal(validChampionshipMonth('2026-13'),false);
 assert.equal(validChampionshipMonth('2026-11'),true);
 const nov=championshipWeeklyRaces('2026-11');
 assert.equal(nov.length,5);
 assert.deepEqual([nov[0].from,nov[0].to,nov[0].weekStart],
  ['2026-11-01','2026-11-07','2026-11-01']);
 assert.deepEqual([nov[4].from,nov[4].to,nov[4].weekStart,nov[4].isPartialWeek],
  ['2026-11-29','2026-11-30','2026-11-29',true]);
 const dec=championshipWeeklyRaces('2026-12');
 assert.deepEqual([dec[0].from,dec[0].to,dec[0].weekStart,dec[0].isPartialWeek],
  ['2026-12-01','2026-12-05','2026-11-29',true]);
 assert.equal(championshipMonthBounds('2028-02').end,'2028-02-29');
 assert.equal(championshipWeeklyRaces('2027-03')[0].weekStart,'2027-02-28');
 assert.equal(championshipChicagoDate(Date.parse('2026-11-01T04:00:00Z')),'2026-10-31');
});

test('schema additive, idempotent; lifecycle and exclusion tables start empty',()=>{
 const f=setup();
 assert.doesNotThrow(()=>f.sqlite.exec(migration('championship-004-seasons-races.sql')));
 assert.equal(f.count('championship_season_events'),0);
 assert.equal(f.count('championship_season_exclusion_events'),0);
 assert.equal(f.count('qbo_records'),1);
 f.close();
});
test('fake principal, ordinary Admin and disabled flag cannot open or finalize',async()=>{
 const f=setup();
 const admin=await f.person(ADMIN),owner=await f.person(OWNER);
 assert.equal(owner.adminRole,'SUPER_ADMIN');
 assert.equal(admin.adminRole,'ADMIN');
 assert.equal((await f.season('2026-11',{principal:admin})).status,'FORBIDDEN');
 assert.equal((await f.season('2026-11',{principal:{...owner}})).status,'FORBIDDEN');
 f.env.CHUCK_CHAMPIONSHIP_SEASON_WRITES_ENABLED='false';
 assert.equal((await f.season('2026-11',{principal:owner})).status,'FORBIDDEN');
 assert.equal(f.count('championship_season_events'),0);
 f.close();
});
test('scoring cannot occur before OPEN, then works and board reads only immutable ledger',async()=>{
 const f=setup();
 assert.equal((await f.award()).status,'RECONCILIATION_REQUIRED');
 assert.equal(f.count('championship_point_entries'),0);
 assert.equal((await f.season('2026-11',{principal:await f.person(OWNER)})).status,'OPEN');
 assert.equal((await f.award()).status,'AWARDED');
 const board=await standings(f);
 assert.equal(board.ok,true);assert.equal(board.provisional,true);
 assert.equal(board.drivers[0].memberId,SDR1);
 assert.equal(board.drivers[0].points,10);
 assert.equal(board.constructors[0].memberId,ATL1);
 assert.equal(board.races[0].drivers[0].points,10);
 assert.equal(board.races[1].drivers.length,0);
 assert.equal(board.ledger.consistent,true);
 f.close();
});
test('verified transfers stay with old Constructor and later weeks go to new ATL',async()=>{
 const f=setup();
 f.putRoster(SDR1,ATL2,'2026-11-15');
 f.record('4002',SDR1,'2026-11-16');
 assert.equal((await f.season('2026-11',{principal:await f.person(OWNER)})).status,'OPEN');
 assert.equal((await f.award('4001')).status,'AWARDED');
 assert.equal((await f.award('4002')).status,'AWARDED');
 const b=await standings(f);
 assert.equal(b.drivers[0].points,20);
 assert.deepEqual(b.constructors.map(x=>[x.memberId,x.points]).sort(),
  [[ATL1,10],[ATL2,10]].sort());
 assert.equal(b.races[0].constructors[0].memberId,ATL1);
 assert.equal(b.races[2].constructors[0].memberId,ATL2);
 f.close();
});
test('tied monthly and weekly standings share rank without arbitrary competitive winners',async()=>{
 const f=setup();
 f.putRoster(SDR2,ATL2,'2026-11-01');
 f.record('4002',SDR2,'2026-11-03');
 const owner=await f.person(OWNER);
 await f.season('2026-11',{principal:owner});
 await f.award('4001');await f.award('4002');
 const b=await standings(f);
 assert.deepEqual(b.drivers.map(x=>x.rank),[1,1]);
 assert.deepEqual(b.constructors.map(x=>x.rank),[1,1]);
 assert(b.drivers.every(x=>x.isJointRank===true));
 assert.equal(b.driverWinners,2);
 assert.equal(b.constructorWinners,2);
 assert.equal(b.races[0].driverWinners,2);
 f.close();
});
test('SDR/ATL/TL and Admin views enforce SQL record-level scopes BEFORE aggregation',async()=>{
 const f=setup();
 f.putRoster(SDR2,ATL2,'2026-11-01');
 f.record('4002',SDR2,'2026-11-03');
 await f.season('2026-11',{principal:await f.person(OWNER)});
 await f.award('4001');await f.award('4002');
 const sdr=await standings(f,'2026-11',await f.person(SDR1));
 const atl=await standings(f,'2026-11',await f.person(ATL1));
 const tl=await standings(f,'2026-11',await f.person(TL));
 const adm=await standings(f,'2026-11',await f.person(ADMIN));
 assert.equal(sdr.scope,'SDR_SELF');assert.deepEqual(sdr.drivers.map(x=>x.memberId),[SDR1]);
 assert.equal(atl.scope,'ATL_HISTORICAL_CLUSTER');
 assert.deepEqual(atl.drivers.map(x=>x.memberId),[SDR1]);
 assert.equal(atl.constructors[0].memberId,ATL1);
 assert.equal(tl.scope,'TL_HISTORICAL_CLUSTER');assert.equal(tl.drivers.length,2);
 assert.equal(adm.scope,'AUTHORIZED_ADMIN_GLOBAL');assert.equal(adm.drivers.length,2);
 assert.equal((await standings(f,'2026-11',{
  ok:true,memberId:OWNER,role:'TL',adminRole:'SUPER_ADMIN'
 })).reason,'FORBIDDEN');
 f.close();
});
test('reviewed exclusions reconcile pending candidate inventory, and reinstate removes coverage',async()=>{
 const f=setup();
 f.record('4002',SDR1,'2026-11-03');
 const principal=await f.person(OWNER);
 await f.season('2026-11',{principal});
 await f.award('4001');
 let coverage=await championshipSeasonSourceCoverage(f.env,{seasonMonth:'2026-11'});
 assert.deepEqual([coverage.total,coverage.covered,coverage.pending],[2,1,1]);
 assert.equal((await f.exclusion('4002',{principal})).status,'EXCLUDE');
 coverage=await championshipSeasonSourceCoverage(f.env,{seasonMonth:'2026-11'});
 assert.deepEqual([coverage.total,coverage.covered,coverage.pending],[2,2,0]);
 assert.equal((await f.exclusion('4002',{principal})).status,'ALREADY_EXCLUDED');
 assert.equal((await f.award('4002')).ok,false);
 assert.equal((await f.exclusion('4002',{principal,action:'REINSTATE'})).status,'REINSTATE');
 assert.equal((await championshipSeasonSourceCoverage(f.env,{seasonMonth:'2026-11'})).pending,1);
 assert.equal((await f.exclusion('4002',{principal})).status,'EXCLUDE');
 assert.equal(f.count('championship_season_exclusion_events'),3);
 f.close();
});
test('season cannot finalize during month, with unknown QBO, or stale refresh',async()=>{
 const f=setup();
 const owner=await f.person(OWNER);
 await f.season('2026-11',{principal:owner});
 assert.equal((await f.closeSeason('2026-11',{principal:owner,now:EARLY})).reason,
  'SEASON_HAS_NOT_ENDED');
 assert.equal((await f.closeSeason('2026-11',{principal:owner})).reason,
  'UNRESOLVED_CHAMPIONSHIP_CANDIDATES');
 await f.award('4001');
 f.refresh('2026-11-26T13:55:00Z');
 assert.equal((await f.closeSeason('2026-11',{principal:owner})).reason,
  'QFR_REFRESH_STALE_OR_FAILED');
 assert.equal(f.count('championship_season_events'),1);
 f.close();
});
test('finalized season locks scoring and preserves certified tie-aware snapshot',async()=>{
 const f=setup();
 const owner=await f.person(OWNER);
 assert.equal((await f.season('2026-11',{principal:owner})).status,'OPEN');
 const a=await f.award();
 assert.equal(a.status,'AWARDED');
 const final=await f.closeSeason('2026-11',{principal:owner});
 assert.equal(final.status,'FINALIZED');
 assert.equal(final.candidates,1);assert.equal(final.verifiedAwards,1);
 assert.equal(final.raceCount,5);
 assert.equal(f.count('championship_season_events'),2);
 const snapshot=await standings(f);
 assert.equal(snapshot.ok,true);
 assert.equal(snapshot.provisional,false);
 assert.equal(snapshot.state,'FINALIZED');
 assert.equal(snapshot.hash,final.snapshotSha256);
 f.record('4002',SDR1,'2026-11-03');
 assert.equal((await f.award('4002')).ok,false);
 assert.equal((await f.reverse(a.eventId)).ok,false);
 assert.equal((await f.exclusion('4002',{principal:owner})).reason,'SEASON_NOT_OPEN');
 const state=await championshipCurrentSeasonEvent(f.db,'2026-11');
 assert.equal(state.state,'FINALIZED');
 assert.throws(()=>f.sqlite.exec("UPDATE championship_season_events SET action='OPEN'"));
 assert.throws(()=>f.sqlite.exec("DELETE FROM championship_season_events"));
 f.close();
});
test('reopening requires verified Super Admin; corrections never overwrite prior certified snapshot',async()=>{
 const f=setup();
 const owner=await f.person(OWNER),ordinary=await f.person(ADMIN);
 await f.season('2026-11',{principal:owner});
 const award=await f.award();await f.closeSeason('2026-11',{principal:owner});
 assert.equal((await f.reopen('2026-11',{principal:ordinary})).status,'FORBIDDEN');
 const reopen=await f.reopen('2026-11',{principal:owner});
 assert.equal(reopen.status,'REOPENED');
 assert.equal((await standings(f)).provisional,true);
 assert.equal((await f.reverse(award.eventId)).status,'REVERSED');
 assert.equal((await standings(f)).drivers.length,0);
 assert.equal(f.count('championship_season_events'),3);
 const firstFinal=f.sqlite.prepare("SELECT snapshot_json FROM championship_season_events WHERE action='FINALIZE'").get();
 assert(firstFinal.snapshot_json.includes(SDR1));
 f.close();
});
test('direct INSERT finalization with wrong counters and invalid transitions rejected at SQL level',async()=>{
 const f=setup();
 const owner=await f.person(OWNER);
 await f.season('2026-11',{principal:owner});
 const latest=await championshipCurrentSeasonEvent(f.db,'2026-11');
 const insert=f.sqlite.prepare('INSERT INTO championship_season_events '+
  '(event_id,season_month,action,previous_event_id,rule_version,'+
  'ledger_event_count,point_entry_count,signed_points_total,'+
  'source_candidate_count,source_exclusion_count,'+
  'snapshot_json,snapshot_sha256,evidence_ref,actor_member_id,reason,created_at_utc)'+
  'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
 assert.throws(()=>insert.run('season-forged','2026-11','FINALIZE',latest.event.event_id,
  'CHAMPIONSHIP-SEASON-1.0',99,0,0,1,0,'{}','a'.repeat(64),
  'source-evidence',OWNER,'Forged finalization counters','2026-12-01T14:00:00Z'));
 assert.equal((await f.exclusion("4001",{principal:owner})).status,"EXCLUDE");
 assert.throws(()=>f.sqlite.exec("DELETE FROM championship_season_exclusion_events"));
 assert.equal(f.count('championship_season_events'),1);
 f.close();
});
test('strict source inventory and exclusion avoid legacy intake tables entirely',async()=>{
 const f=setup();
 f.env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED='true';
 f.env.CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS='Cproduction001';
 f.sqlite.exec('DROP TABLE qbo_intake_submissions');
 const coverage=await championshipSeasonSourceCoverage(f.env,{seasonMonth:'2026-11'});
 assert.equal(coverage.ok,true);
 assert.equal(coverage.approvedStageOnly,0);
 assert.equal(coverage.total,1);
 const owner=await f.person(OWNER);
 assert.equal((await f.season('2026-11',{principal:owner})).status,'OPEN');
 const missing=await f.exclusion('A501',{principal:owner,namespace:'CHUCK_SLACK'});
 assert.equal(missing.reason,'SOURCE_EVIDENCE_NOT_FOUND');
 f.close();
});

test('source-only approved production intake without canonical projection blocks finalization',async()=>{
 const f=setup();
 const owner=await f.person(OWNER);
 f.env.CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS='Cproduction001';
 f.sqlite.prepare('INSERT INTO qbo_intake_submissions VALUES(?,?,?,?,?,?)')
  .run('A501','Meeting','2026-11-05','APPROVED','Cproduction001',null);
 await f.season('2026-11',{principal:owner});
 await f.award('4001');
 const inventory=await championshipSeasonSourceCoverage(f.env,{seasonMonth:'2026-11'});
 assert.equal(inventory.approvedStageOnly,1);
 assert.equal(inventory.allAccountedFor,false);
 assert.equal((await f.closeSeason('2026-11',{principal:owner})).reason,
  'UNRESOLVED_CHAMPIONSHIP_CANDIDATES');
 f.close();
});
test('private season-health route is disabled, token-bound and leaks no member IDs',async()=>{
 const f=setup();const secret='S'.repeat(48);
 f.env.CHUCK_QBO_INSIGHTS_TOKEN=secret;
 const req=(obj,token=secret,method='POST')=>
  new Request('https://internal.test/v1/private/championship/season-health',{
   method,headers:{'x-chuck-insights-token':token},
   ...(method==='GET'?{}:{body:JSON.stringify(obj)})});
 assert.equal((await serveChampionshipSeasonHealth(
  req({seasonMonth:'2026-11'}),f.env)).status,404);
 f.env.CHUCK_CHAMPIONSHIP_SEASON_HEALTH_ENABLED='true';
 assert.equal((await serveChampionshipSeasonHealth(
  req({seasonMonth:'2026-11'},'bad'),f.env)).status,404);
 assert.equal((await serveChampionshipSeasonHealth(
  req({seasonMonth:'2026-11',role:'SUPER_ADMIN'}),f.env)).status,400);
 assert.equal((await serveChampionshipSeasonHealth(
  req({seasonMonth:'2026-11'},secret,'GET'),f.env)).status,405);
 const response=await serveChampionshipSeasonHealth(req({seasonMonth:'2026-11'}),f.env);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('Cache-Control'),'private, no-store');
 const data=await response.json();
 assert.equal(data.readOnly,true);assert.equal(data.candidateSources,1);
 assert.equal(data.unaccountedSources,1);
 assert.equal(data.verifiedActiveAwards,0);
 assert(!JSON.stringify(data).includes(SDR1));
 assert(!JSON.stringify(data).includes('sample.invalid'));
 f.close();
});
test('no automatic season opening/finalization or production writes in an empty release',async()=>{
 const f=setup({seasonWrite:false,scoringWrite:false});
 const view=await standings(f);
 assert.equal(view.state,'NOT_OPEN');
 assert.equal(view.drivers.length,0);
 assert.equal(view.races.length,5);
 assert.equal((await f.award()).status,'DISABLED');
 assert.equal((await f.season('2026-11',{principal:await f.person(OWNER)})).status,'FORBIDDEN');
 assert.equal(f.count('championship_season_events'),0);
 assert.equal(f.count('championship_point_entries'),0);
 f.close();
});
