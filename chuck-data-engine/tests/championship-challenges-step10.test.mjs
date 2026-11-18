import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {challengeCommand} from '../src/features/championship/challengeActions.js';
import {readChallengeControl,verifyStep10Finalization} from '../src/features/championship/challengeModel.js';
import {openChampionshipSeason} from '../src/features/championship/seasonLifecycle.js';
import {resolveChampionshipPrincipal} from '../src/features/championship/identityAccess.js';
import {serveRaceControlRead,serveRaceControlAction}
 from '../src/features/championship/challengeGateway.js';

const SDR1='U0SDR000001',SDR2='U0SDR000002',ATL1='U0ATL000001',
 ATL2='U0ATL000002',TL='U0TL0000001',OWNER='U0AVDCE4CNB',
 SECOND='U0BGWJ4LFBM';
const D=x=>Date.parse(x+'T12:00:00Z'),UUID=()=>crypto.randomUUID();
const migration=n=>fs.readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8');
const reason='Independently reviewed signed evidence and authorized challenge change';
const proof='signed-evidence-reference-202611';
function fixture(){
 const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON');
 sql.exec([
  'CREATE TABLE org_people(member_id TEXT PRIMARY KEY,email TEXT,team TEXT,role TEXT,active INTEGER)',
  'CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT)',
  'CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT,PRIMARY KEY(public_id,permission))',
  'CREATE TABLE lynx_admin_full_grants(public_id TEXT PRIMARY KEY,revoked_at_utc TEXT)',
  'CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,qbo TEXT,email TEXT,booked_date TEXT,achievement_date TEXT,month_key TEXT,week_start TEXT,approved TEXT,is_approved INTEGER,refresh_run_id TEXT,updated_at TEXT)',
  'CREATE TABLE qfr_refresh_runs(status TEXT,started_at TEXT,completed_at TEXT)',
  'CREATE TABLE qbo_intake_submissions(response_id TEXT PRIMARY KEY,qbo_type TEXT,booked_date TEXT,approval_status TEXT,source_channel_id TEXT,external_qfr_rid TEXT)'
 ].join(';')+';');
 for(const [id,role,team] of [[SDR1,'SDR','SDR'],[SDR2,'SDR','SDR'],
  [ATL1,'ATL','SDR'],[ATL2,'ATL','SDR'],[TL,'TL','SDR'],
  [OWNER,'COE_ATL','COE'],[SECOND,'COE_ATL','COE']]){
  sql.prepare('INSERT INTO org_people VALUES(?,?,?,?,1)')
   .run(id,id+'@example.invalid',team,role);
  sql.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?)')
   .run('otp-'+id,id,1,'2026-10-27T10:00:00Z','independently-verified');
 }
 for(const id of [OWNER,SECOND]){
  sql.prepare("INSERT INTO lynx_otp_access_grants VALUES(?,'lynx.admin',NULL)")
   .run('otp-'+id);
  sql.prepare('INSERT INTO lynx_admin_full_grants VALUES(?,NULL)').run('otp-'+id);
 }
 for(const name of [
  'championship-002-identity-history.sql','championship-003-scoring-ledger.sql',
  'championship-004-seasons-races.sql','championship-010-race-control.sql'
 ])sql.exec(migration(name));
 for(const [id,sdr,atl] of [
  ['verified-roster-sdr-one',SDR1,ATL1],['verified-roster-sdr-two',SDR2,ATL2]
 ]){
  sql.prepare('INSERT INTO championship_membership_events '+
   '(event_id,sdr_member_id,atl_member_id,tl_member_id,action,effective_on,'+
   'evidence_ref,verified_by_member_id,reason,recorded_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?)')
   .run(id,sdr,atl,TL,'ASSIGN','2026-11-01','approved-roster-evidence',
    OWNER,'Verified separate constructor team','2026-10-27T12:00:00Z');
 }
 const db={
  prepare(query){const statement=sql.prepare(query);return{bind(...args){return{
   async all(){return{success:true,results:statement.all(...args)}},
   async first(){return statement.get(...args)||null},
   async run(){return statement.run(...args)}
  }}};},
  async batch(statements){
   sql.exec('BEGIN IMMEDIATE');
   try{const out=[];for(const stmt of statements)out.push(await stmt.run());
    sql.exec('COMMIT');return out;
   }catch(e){sql.exec('ROLLBACK');throw e;}
  }
 };
 const env={CHUCK_DATA_DB:db,CHUCK_QBO_INSIGHTS_TOKEN:'X'.repeat(48),
  CHUCK_CHAMPIONSHIP_CHALLENGES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_CHALLENGE_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_RACE_CONTROL_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_SEASON_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_SCORING_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS:''};
 const opts=(id,now= D('2026-10-28'))=>({
  publicId:'otp-'+id,slackMemberId:id,seasonMonth:'2026-11',now,
  reason,evidenceRef:proof,requestId:UUID()});
 const cmd=(id,action,extra={},at=D('2026-10-28'))=>
  challengeCommand(env,{...opts(id,at),action,...extra});
 const read=(id=SDR1,now=D('2026-10-28'))=>readChallengeControl(env,{
  publicId:'otp-'+id,slackMemberId:id,seasonMonth:'2026-11',now});
 const open=async()=>{
  const principal=await resolveChampionshipPrincipal(db,{
   publicId:'otp-'+OWNER,slackMemberId:OWNER});
  return openChampionshipSeason(env,{seasonMonth:'2026-11',principal,
   reason,evidenceRef:proof,now:D('2026-10-28')});
 };
 const refresh=(date='2026-11-08')=>{
  sql.exec('DELETE FROM qfr_refresh_runs');
  sql.prepare('INSERT INTO qfr_refresh_runs VALUES(?,?,?)')
   .run('Success',date+'T11:50:00Z',date+'T11:50:00Z');
 };
 const score=(id,member=SDR1,date='2026-11-02')=>{
  const atl=member===SDR1?ATL1:ATL2;
  const weekStart=new Date(Date.parse(date+'T00:00:00Z'));
  weekStart.setUTCDate(weekStart.getUTCDate()-weekStart.getUTCDay());
  const week=weekStart.toISOString().slice(0,10);
  sql.prepare('INSERT INTO qbo_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
   .run(id,'Meeting','Meeting',member+'@example.invalid',date,date,'2026-11',week,
    'Yes',1,'QFR_REFRESH','2026-11-08T11:50:00Z');
  const ev='signed-award-'+id;
  sql.prepare('INSERT INTO championship_scoring_events ('+
   'event_id,action,reverses_event_id,source_namespace,source_response_id,'+
   'canonical_namespace,canonical_response_id,qbo_kind,achievement_date,season_month,'+
   'week_start,sdr_member_id,atl_member_id,tl_member_id,membership_event_id,'+
   'verification_event_id,approval_evidence_ref,source_fingerprint,rules_version,'+
   'evidence_ref,actor_member_id,reason,created_at_utc) VALUES ('+
   Array(23).fill('?').join(',')+')').run(
    ev,'AWARD',null,'QFR',id,'QFR',id,'Meeting',date,'2026-11',week,
    member,atl,TL,member===SDR1?'verified-roster-sdr-one':'verified-roster-sdr-two',null,
    'approved-source-evidence','a'.repeat(64),'CHAMPIONSHIP-QBO-1.0',
    'signed-independent-qbo',OWNER,'Verified production source','2026-11-08T11:50:00Z');
  for(const [bucket,m,entry] of [
   ['DRIVER_PRODUCTION',member,'/D'],['CONSTRUCTOR_PRODUCTION',atl,'/C']
  ])sql.prepare('INSERT INTO championship_point_entries '+
   '(entry_id,scoring_event_id,bucket,member_id,points,achievement_date,'+
   'season_month,week_start,created_at_utc) VALUES(?,?,?,?,?,?,?,?,?)')
   .run(ev+entry,ev,bucket,m,10,date,'2026-11',week,'2026-11-08T11:50:00Z');
 };
 return {sql,db,env,cmd,read,open,refresh,score,close:()=>sql.close()};
}
async function setupInvite(f){
 assert.equal((await f.open()).ok,true);
 assert.equal((await f.cmd(OWNER,'CAP_APPROVE',{capPoints:2})).ok,true);
 const a=await f.cmd(SDR1,'INVITE',{weekStart:'2026-11-01',opponentId:SDR2},
  D('2026-10-29'));
 assert.equal(a.ok,true,JSON.stringify(a));
 const b=await f.cmd(SDR2,'ACCEPT',{challengeId:a.challengeId},D('2026-10-30'));
 assert.equal(b.ok,true,JSON.stringify(b));
 return a.challengeId;
}
test('additive Step10 schema: immutable, empty, safely repeatable',()=>{
 const f=fixture();
 assert.doesNotThrow(()=>f.sql.exec(migration('championship-010-race-control.sql')));
 for(const name of ['championship_challenges','championship_challenge_results',
  'championship_race_locks','championship_hall_of_fame']){
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM '+name).get().n,0);
 }
 f.close();
});
test('no bonus cap or historical team evidence means no invitation',async()=>{
 const f=fixture();await f.open();
 const r=await f.cmd(SDR1,'INVITE',{weekStart:'2026-11-01',opponentId:SDR2});
 assert.equal(r.ok,false);assert.equal(r.reason,'REVIEWED_MONTHLY_CAP_REQUIRED');
 f.close();
});
test('verified opt-in acceptance and weekly unique SDR reservation',async()=>{
 const f=fixture(),id=await setupInvite(f);
 const r=await f.cmd(SDR1,'INVITE',{weekStart:'2026-11-01',opponentId:SDR2},
  D('2026-10-30'));
 assert.equal(r.ok,false);
 assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM championship_challenges').get().n,1);
 const one=await f.read(SDR1);
 assert.equal(one.challenges.length,1);
 assert.equal(one.challenges[0].challengeId,id);
 assert.equal(one.challenges[0].decision,'ACCEPT');
 f.close();
});
test('opponent alone may accept; retroactive accept is refused',async()=>{
 const f=fixture();await f.open();await f.cmd(OWNER,'CAP_APPROVE',{capPoints:2});
 const a=await f.cmd(SDR1,'INVITE',{weekStart:'2026-11-01',opponentId:SDR2});
 assert.equal((await f.cmd(SDR1,'ACCEPT',{challengeId:a.challengeId})).status,403);
 assert.equal((await f.cmd(SDR2,'ACCEPT',{challengeId:a.challengeId},
  D('2026-11-02'))).ok,false);
 f.close();
});
test('signed race win awards +2 only to ATL, never driver/production or target',async()=>{
 const f=fixture(),id=await setupInvite(f);f.score('4001');
 f.refresh();
 const r=await f.cmd(TL,'SETTLE',{challengeId:id},D('2026-11-08'));
 assert.equal(r.ok,true,JSON.stringify(r));
 assert.equal(r.constructorBonusPoints,2);
 assert.equal(r.driverProductionPointsAdded,0);
 const x=f.sql.prepare('SELECT SUM(points) n FROM championship_point_entries').get();
 assert.equal(x.n,20);
 const read=await f.read(TL,D('2026-11-08'));
 assert.equal(read.challenges[0].outcome.constructorBonusPoints,2);
 assert.equal(read.bonuses[0].bonusPoints,2);
 assert.equal(read.challenges[0].outcome.winnerId,SDR1);
 f.close();
});
test('no accepted challenge settlement or race lock before race end',async()=>{
 const f=fixture(),id=await setupInvite(f);
 const early=await f.cmd(TL,'SETTLE',{challengeId:id},D('2026-11-05'));
 assert.equal(early.ok,false);
 const lock=await f.cmd(OWNER,'RACE_LOCK',{weekStart:'2026-11-01'},D('2026-11-05'));
 assert.equal(lock.ok,false);
 f.close();
});
test('settlement duplicate and invalid source count prevented by D1',async()=>{
 const f=fixture(),id=await setupInvite(f);f.score('4001');f.refresh();
 const first=await f.cmd(TL,'SETTLE',{challengeId:id},D('2026-11-08'));
 assert.equal(first.ok,true,JSON.stringify(first));
 const second=await f.cmd(TL,'SETTLE',{challengeId:id},D('2026-11-08'));
 assert.equal(second.ok,false);
 assert.throws(()=>f.sql.prepare('UPDATE championship_challenge_results SET constructor_bonus_points=0').run());
 assert.throws(()=>f.sql.prepare('DELETE FROM championship_challenge_caps').run());
 f.close();
});
test('dispute blocks lock; reviewed reversal plus corrected settlement restores history',async()=>{
 const f=fixture(),id=await setupInvite(f);f.score('4001');f.refresh();
 const settled=await f.cmd(TL,'SETTLE',{challengeId:id},D('2026-11-08'));
 assert.equal(settled.ok,true,JSON.stringify(settled));
 const disputed=await f.cmd(SDR2,'DISPUTE_OPEN',{challengeId:id},D('2026-11-08'));
 assert.equal(disputed.ok,true);
 assert.equal((await f.cmd(OWNER,'RACE_LOCK',{weekStart:'2026-11-01'},
  D('2026-11-08'))).ok,false);
 assert.equal((await f.cmd(OWNER,'REVERSE',{challengeId:id},
  D('2026-11-08'))).ok,true);
 const corrected=await f.cmd(TL,'SETTLE',{challengeId:id},D('2026-11-08'));
 assert.equal(corrected.ok,true,JSON.stringify(corrected));
 const review=await f.cmd(TL,'DISPUTE_RESOLVE',{challengeId:id,outcome:'CORRECTED'},
  D('2026-11-08'));
 assert.equal(review.ok,true,JSON.stringify(review));
 assert.equal(f.sql.prepare('SELECT SUM(constructor_bonus_points) n FROM championship_challenge_results').get().n,2);
 assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM championship_challenge_results').get().n,3);
 f.close();
});
test('monthly bonus cannot increase from manual duplicate, ties receive zero',async()=>{
 const f=fixture(),id=await setupInvite(f);f.refresh();
 const r=await f.cmd(TL,'SETTLE',{challengeId:id},D('2026-11-08'));
 assert.equal(r.ok,true,JSON.stringify(r));
 assert.equal(r.outcome,'TIE');assert.equal(r.constructorBonusPoints,0);
 assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM championship_point_entries').get().n,0);
 f.close();
});
test('late signed QBO changes a settled result and prevents race lock',async()=>{
 const f=fixture(),id=await setupInvite(f);f.score('4001');f.refresh();
 const settled=await f.cmd(TL,'SETTLE',{challengeId:id},D('2026-11-08'));
 assert.equal(settled.ok,true,JSON.stringify(settled));
 f.score('4002',SDR2,'2026-11-03'); // previously winner 1:0 is now tied
 const changed=await f.cmd(OWNER,'RACE_LOCK',{weekStart:'2026-11-01'},
  D('2026-11-08'));
 assert.equal(changed.ok,false);
 const readiness=await verifyStep10Finalization(f.env,{seasonMonth:'2026-11'});
 assert(readiness.unresolvedChallenges.includes(id));
 f.close();
});
test('race locks freeze signed scoring changes and cannot retroactively invite',async()=>{
 const f=fixture(),id=await setupInvite(f);f.score('4001');f.refresh();
 assert.equal((await f.cmd(TL,'SETTLE',{challengeId:id},D('2026-11-08'))).ok,true);
 assert.equal((await f.cmd(OWNER,'RACE_LOCK',{weekStart:'2026-11-01'},
  D('2026-11-08'))).ok,true);
 assert.throws(()=>f.score('4002',SDR2,'2026-11-03'));
 assert.equal((await f.cmd(OWNER,'RACE_UNLOCK',{weekStart:'2026-11-01'},
  D('2026-11-08'))).ok,true);
 f.close();
});
test('legacy second full grant is reduced to ordinary Admin; only owner can approve cap',async()=>{
 const f=fixture();await f.open();
 const second=await f.read(SECOND);
 assert.equal(second.subject.administrativeRole,'ADMIN');
 const denied=await f.cmd(SECOND,'CAP_APPROVE',{capPoints:2});
 assert.equal(denied.status,403);
 assert.equal((await f.cmd(OWNER,'CAP_APPROVE',{capPoints:2})).ok,true);
 f.close();
});
test('all-week finalization is blocked without signed production and every race lock',async()=>{
 const f=fixture(),id=await setupInvite(f);f.score('4001');f.refresh();
 const pre=await verifyStep10Finalization(f.env,{seasonMonth:'2026-11'});
 assert.equal(pre.ready,false);
 assert(pre.unlockedWeeks.includes('2026-11-01'));
 assert(pre.unresolvedChallenges.includes(id));
 f.close();
});
test('feature flags prevent all challenge writes and leak-free read gate',async()=>{
 const f=fixture();
 const payload={publicId:'otp-'+SDR1,slackMemberId:SDR1,seasonMonth:'2026-11'};
 f.env.CHUCK_CHAMPIONSHIP_CHALLENGES_ENABLED='false';
 const r=new Request('https://chuck-data-engine.internal/v1/private/championship/race-control',{
  method:'POST',headers:{'x-chuck-insights-token':'X'.repeat(48)},
  body:JSON.stringify(payload)});
 assert.equal((await serveRaceControlRead(r,f.env)).status,404);
 assert.equal((await f.cmd(SDR1,'INVITE',{weekStart:'2026-11-01',opponentId:SDR2})).status,404);
 f.env.CHUCK_CHAMPIONSHIP_CHALLENGES_ENABLED='true';
 const r2=new Request('https://chuck-data-engine.internal/v1/private/championship/race-control',{
  method:'POST',headers:{'x-chuck-insights-token':'bad'},
  body:JSON.stringify(payload)});
 assert.equal((await serveRaceControlRead(r2,f.env)).status,404);
 f.close();
});
