import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {resolveChampionshipPrincipal} from '../src/features/championship/identityAccess.js';
import {sundayWeekStart} from '../src/features/championship/scoringSource.js';
import {awardVerifiedChampionshipQbo} from '../src/features/championship/scoringLedger.js';
import {openChampionshipSeason,finalizeChampionshipSeason} from '../src/features/championship/seasonLifecycle.js';
import {readChampionshipDashboard,DASHBOARD_SCHEMA} from '../src/features/championship/dashboardRead.js';
import {serveChampionshipDashboard} from '../src/features/championship/dashboardGateway.js';

const SDR1='U0SDR000001',SDR2='U0SDR000002';
const ATL1='U0ATL000001',ATL2='U0ATL000002',TL1='U0TL0000001';
const TL2='U0TL0000002',OWNER='U0AVDCE4CNB',ADMIN='U0ADMIN00001';
const NOW=Date.parse('2026-11-17T14:00:00Z'),DEC=Date.parse('2026-12-01T14:00:00Z');
const migration=n=>fs.readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8');
const proof={evidenceRef:'verified-championship-signed-policy',
 reason:'Documented verified championship season decision'};
function setup(){
 const sql=new DatabaseSync(':memory:');
 sql.exec('PRAGMA foreign_keys=ON');
 sql.exec([
  'CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,email TEXT,team TEXT,role TEXT,active INTEGER)',
  'CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT)',
  'CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT,PRIMARY KEY(public_id,permission))',
  'CREATE TABLE lynx_admin_full_grants(public_id TEXT PRIMARY KEY,revoked_at_utc TEXT)',
  'CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,qbo TEXT,email TEXT,booked_date TEXT,achievement_date TEXT,month_key TEXT,week_start TEXT,approved TEXT,is_approved INTEGER,refresh_run_id TEXT)',
  'CREATE TABLE qfr_refresh_runs(status TEXT,started_at TEXT,completed_at TEXT)',
  'CREATE TABLE qbo_intake_submissions(response_id TEXT PRIMARY KEY,qbo_type TEXT,external_qfr_rid TEXT,booked_date TEXT,approval_status TEXT,source_channel_id TEXT)'
 ].join(';')+';');
 const people=[
  [SDR1,'Driver One','d1@sample.invalid','SDR','SDR',1],
  [SDR2,'Driver Two','d2@sample.invalid','SDR','SDR',1],
  [ATL1,'Constructor One','atl1@sample.invalid','SDR','ATL',1],
  [ATL2,'Constructor Two','atl2@sample.invalid','SDR','ATL',1],
  [TL1,'Team One','tl1@sample.invalid','SDR','TL',1],
  [TL2,'Team Two','tl2@sample.invalid','SDR','TL',1],
  [OWNER,'Super Admin','owner@sample.invalid','COE','COE_ATL',1],
  [ADMIN,'Ordinary Admin','admin@sample.invalid','APM','PM',1]
 ];
 const p=sql.prepare('INSERT INTO org_people VALUES(?,?,?,?,?,?)');
 for(const person of people){
  p.run(...person);
  sql.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?)')
   .run('otp-'+person[0],person[0],1,'2026-11-16T10:00:00Z','verified-slack');
 }
 for(const member of [OWNER,ADMIN]){
  sql.prepare('INSERT INTO lynx_otp_access_grants VALUES(?,?,NULL)')
   .run('otp-'+member,'lynx.admin');
 }
 sql.prepare('INSERT INTO lynx_admin_full_grants VALUES(?,NULL)').run('otp-'+OWNER);
 for(const n of ['championship-002-identity-history.sql',
  'championship-003-scoring-ledger.sql','championship-004-seasons-races.sql',
  'championship-005-targets-allocations.sql'])sql.exec(migration(n));
 const roster=(sdr,atl,tl)=>{
  sql.prepare('INSERT INTO championship_membership_events '+
   '(event_id,sdr_member_id,atl_member_id,tl_member_id,action,effective_on,'+
   'evidence_ref,verified_by_member_id,reason,recorded_at_utc) '+
   'VALUES(?,?,?,?,?,?,?,?,?,?)').run(
    'roster-'+sdr,sdr,atl,tl,'ASSIGN','2026-11-01',
    'verified-historical-roster',OWNER,'Independently verified signed roster',
    '2026-11-17T12:00:00Z');
 };
 roster(SDR1,ATL1,TL1);roster(SDR2,ATL2,TL2);
 const qbo=(id,who,date)=>{
  sql.prepare('INSERT INTO qbo_records VALUES(?,?,?,?,?,?,?,?,?,?,?)')
   .run(id,'Meeting','Meeting',who===SDR1?'d1@sample.invalid':'d2@sample.invalid',
    date,date,date.slice(0,7),sundayWeekStart(date),'Yes',1,'SCHEDULE_202611171330');
 };
 qbo('4001',SDR1,'2026-11-02');qbo('4002',SDR2,'2026-11-10');
 sql.prepare('INSERT INTO qfr_refresh_runs VALUES(?,?,?)')
  .run('Success','2026-11-17T13:50:00Z','2026-11-17T13:50:00Z');
 const db={
  prepare(query){
   const st=sql.prepare(query);
   return {bind(...args){return {
    async all(){return {success:true,results:st.all(...args)}},
    async first(){return st.get(...args)||null},
    async run(){return st.run(...args)}
   }}};
  },
  async batch(statements){
   sql.exec('BEGIN IMMEDIATE');
   try{const out=[];for(const s of statements)out.push(await s.run());
    sql.exec('COMMIT');return out;}
   catch(e){sql.exec('ROLLBACK');throw e;}
  }
 };
 const secret='S'.repeat(48);
 const env={CHUCK_DATA_DB:db,
  CHUCK_CHAMPIONSHIP_DASHBOARD_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED:'true',
  CHUCK_QBO_INSIGHTS_TOKEN:secret,
  CHUCK_CHAMPIONSHIP_SEASON_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_SCORING_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_SLACK_RELEASE_ENABLED:'false',
  CHUCK_CHAMPIONSHIP_ALLOWED_SLACK_CHANNEL_IDS:''};
 const principal=id=>resolveChampionshipPrincipal(db,{
  publicId:'otp-'+id,slackMemberId:id});
 const read=(id=SDR1,opts={})=>readChampionshipDashboard(env,{
  publicId:'otp-'+id,slackMemberId:id,seasonMonth:'2026-11',now:NOW,...opts});
 const begin=async()=>openChampionshipSeason(env,{
  seasonMonth:'2026-11',principal:await principal(OWNER),...proof,now:NOW});
 const award=async(id)=>awardVerifiedChampionshipQbo(env,id,{now:NOW});
 const request=(payload,token=secret,method='POST')=>
  new Request('https://chuck-data-engine.internal/v1/private/championship/dashboard',{
   method,headers:{'Content-Type':'application/json',
    'x-chuck-insights-token':token},
   ...(method==='GET'?{}:{body:JSON.stringify(payload)})
  });
 return {sql,db,env,secret,principal,read,begin,award,request,
  close:()=>sql.close()};
}
test('dashboard only returns a zero-score verified state, never raw QBO counts',async()=>{
 const f=setup();
 const result=await f.read();
 assert.equal(result.ok,true);assert.equal(result.schema,DASHBOARD_SCHEMA);
 assert.equal(result.readOnly,true);
 assert.equal(result.season.status,'NOT_OPEN');
 assert.equal(result.season.official,false);
 assert.equal(result.standings.drivers.length,0);
 assert.equal(result.overview.sourceMix.meetings,0);
 assert.equal(result.overview.attendance.showRate,null);
 assert.equal(result.selectedTarget.targetQbos,8);
 assert.equal(result.selectedTarget.attainmentPercent,0);
 assert.equal(result.selectedTarget.forecast,null);
 assert.equal(result.reconciliation.pendingSourceCount,null);
 assert.equal(result.reconciliation.sourceCoverageStatus,'RESTRICTED');
 assert.equal(result.ownDriverPosition.status,'UNRANKED');
 assert.equal(result.ownDriverPosition.rank,null);
 assert.equal(result.races.length,5);
 assert(!JSON.stringify(result).includes('sample.invalid'));
 assert(!JSON.stringify(result).includes('4001'));
 f.close();
});
test('two verified awards rank equal and expose only scoped Driver/Constructor identity',async()=>{
 const f=setup();
 assert.equal((await f.begin()).status,'OPEN');
 assert.equal((await f.award('4001')).status,'AWARDED');
 assert.equal((await f.award('4002')).status,'AWARDED');
 const a=await f.read(SDR1),b=await f.read(SDR2);
 assert.deepEqual(a.standings.drivers.map(x=>x.memberId),[SDR1]);
 assert.deepEqual(b.standings.drivers.map(x=>x.memberId),[SDR2]);
 assert.equal(a.ownDriverPosition.rank,1);
 assert.equal(a.ownDriverPosition.status,'JOINT_LEAD');
 assert.equal(a.ownDriverPosition.sharedRank,true);
 assert.equal(a.overview.driverProductionPoints,10);
 assert.equal(a.overview.constructorProductionPoints,10);
 assert.equal(a.overview.sourceMix.meetings,1);
 assert.equal(a.selectedTarget.verifiedQbos,1);
 assert.equal(a.selectedTarget.attainmentPercent,12.5);
 assert.equal(a.races[0].drivers[0].name,'Driver One');
 assert.equal(a.races[1].drivers.length,0);
 assert.equal(a.races[2].drivers.length,0);
 assert.equal(a.policy.targetEditsAffectProduction,false);
 assert(!JSON.stringify(a).includes('Driver Two'));
 f.close();
});
test('ATL1 scope never reveals ATL2 roster or current target',async()=>{
 const f=setup();await f.begin();
 await f.award('4001');await f.award('4002');
 const first=await f.read(ATL1);
 assert.equal(first.visibility,'ATL_HISTORICAL_CLUSTER');
 assert.deepEqual(first.standings.drivers.map(x=>x.memberId),[SDR1]);
 assert.deepEqual(first.standings.constructors.map(x=>x.memberId),[ATL1]);
 assert.equal(first.selectedTarget.targetQbos,null);
 assert.equal(first.selectedTarget.attainmentPercent,null);
 assert.equal(first.selectedTarget.forecast,null);
 assert.equal((await f.read(ATL1,{targetKind:'SDR',targetMemberId:SDR2})).status,403);
 assert.equal((await f.read(ATL1,{targetKind:'SDR',targetMemberId:SDR1})).selectedTarget.memberId,SDR1);
 f.close();
});
test('TL hierarchy and ordinary Admin permissions remain independent',async()=>{
 const f=setup();await f.begin();
 await f.award('4001');await f.award('4002');
 const tl=await f.read(TL1),admin=await f.read(ADMIN);
 assert.equal(tl.visibility,'TL_HISTORICAL_CLUSTER');
 assert.deepEqual(tl.standings.constructors.map(x=>x.memberId),[ATL1]);
 assert.equal(tl.selectedTarget,null);
 assert.equal(admin.visibility,'AUTHORIZED_ADMIN_GLOBAL');
 assert.equal(admin.subject.administrativeRole,'ADMIN');
 assert.equal(admin.standings.drivers.length,2);
 assert.deepEqual(admin.standings.drivers.map(x=>x.rank),[1,1]);
 assert(admin.standings.drivers.every(x=>x.sharedRank));
 assert.equal(admin.reconciliation.pendingSourceCount,0);
 assert.equal(admin.reconciliation.candidateSourceCount,2);
 assert.equal(admin.selectedTarget,null);
 const select=await f.read(ADMIN,{targetKind:'SDR',targetMemberId:SDR2});
 assert.equal(select.selectedTarget.memberId,SDR2);
 f.close();
});
test('SDR cannot request another SDR target, even by guessing exact member ID',async()=>{
 const f=setup();await f.begin();await f.award('4001');
 const blocked=await f.read(SDR1,{targetKind:'SDR',targetMemberId:SDR2});
 assert.equal(blocked.ok,false);
 assert.equal(blocked.status,403);
 assert.equal(blocked.reason,'TARGET_SCOPE_FORBIDDEN');
 const valid=await f.read(SDR1,{targetKind:'SDR',targetMemberId:SDR1});
 assert.equal(valid.ok,true);
 f.close();
});
test('spoofed role, unknown source identity and inactive employee are denied',async()=>{
 const f=setup();
 const unknown=await readChampionshipDashboard(f.env,{
  publicId:'otp-'+SDR1,slackMemberId:SDR2,
  seasonMonth:'2026-11',now:NOW});
 assert.equal(unknown.ok,false);assert.equal(unknown.status,403);
 const spoof=await f.read(SDR1,{targetKind:'MANAGER'});
 assert.equal(spoof.status,400);
 f.sql.prepare('UPDATE org_people SET active=0 WHERE member_id=?').run(SDR1);
 assert.equal((await f.read()).status,403);
 f.close();
});
test('unreconciled membership prevents target certification; verified no-show not fabricated',async()=>{
 const f=setup();
 f.sql.prepare("UPDATE org_people SET email='changed@sample.invalid' WHERE member_id=?").run(SDR1);
 const result=await f.read();
 assert.equal(result.ok,true);
 assert.equal(result.overview.attendance.status,'OUTCOME_RECONCILIATION_PENDING');
 assert.equal(result.selectedTarget.targetSource,'STANDARD_8_RULE');
 assert.equal(result.selectedTarget.forecast,null);
 f.close();
});
test('gateway must be explicitly enabled, token authenticated, POST-only and bounded',async()=>{
 const f=setup();
 const payload={publicId:'otp-'+SDR1,slackMemberId:SDR1,month:'2026-11'};
 f.env.CHUCK_CHAMPIONSHIP_DASHBOARD_ENABLED='false';
 assert.equal((await serveChampionshipDashboard(f.request(payload),f.env)).status,404);
 f.env.CHUCK_CHAMPIONSHIP_DASHBOARD_ENABLED='true';
 f.env.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED='false';
 assert.equal((await serveChampionshipDashboard(f.request(payload),f.env)).status,404);
 f.env.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED='true';
 assert.equal((await serveChampionshipDashboard(f.request(payload,'wrong'),f.env)).status,404);
 assert.equal((await serveChampionshipDashboard(f.request(payload,f.secret,'GET'),f.env)).status,405);
 assert.equal((await serveChampionshipDashboard(f.request({...payload,role:'SUPER_ADMIN'}),f.env)).status,400);
 assert.equal((await serveChampionshipDashboard(f.request({...payload,month:'2026-13'}),f.env)).status,400);
 assert.equal((await serveChampionshipDashboard(f.request({...payload,slackMemberId:SDR2}),f.env)).status,403);
 const r=await serveChampionshipDashboard(f.request(payload),f.env);
 assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'private, no-store');
 assert.equal((await r.json()).subject.memberId,SDR1);
 f.close();
});
test('gateway denies cross-scope target selection with no attacker membership data',async()=>{
 const f=setup();await f.begin();
 const payload={publicId:'otp-'+SDR1,slackMemberId:SDR1,month:'2026-11',
  targetKind:'SDR',targetMemberId:SDR2};
 const response=await serveChampionshipDashboard(f.request(payload),f.env);
 assert.equal(response.status,403);
 assert(!JSON.stringify(await response.json()).includes(SDR2));
 f.close();
});
test('completed season remains provisional until explicitly finalized, then official',async()=>{
 const f=setup();await f.begin();
 await f.award('4001');await f.award('4002');
 let a=await f.read(ADMIN,{now:DEC});
 assert.equal(a.season.official,false);
 f.sql.exec('DELETE FROM qfr_refresh_runs');
 f.sql.prepare('INSERT INTO qfr_refresh_runs VALUES(?,?,?)')
  .run('Success','2026-12-01T13:50:00Z','2026-12-01T13:50:00Z');
 const finalized=await finalizeChampionshipSeason(f.env,{
  seasonMonth:'2026-11',principal:await f.principal(OWNER),...proof,now:DEC});
 assert.equal(finalized.status,'FINALIZED');
 a=await f.read(ADMIN,{now:DEC});
 assert.equal(a.season.official,true);
 assert.equal(a.season.provisional,false);
 assert.equal(a.races[0].displayState,'FINAL');
 f.close();
});

test('personal global rank shows numeric next-position gap without leaking competitor identity',async()=>{
 const f=setup();
 await f.begin();await f.award('4001');await f.award('4002');
 f.sql.prepare('INSERT INTO qbo_records VALUES(?,?,?,?,?,?,?,?,?,?,?)')
  .run('4003','Meeting','Meeting','d1@sample.invalid',
   '2026-11-12','2026-11-12','2026-11','2026-11-08',
   'Yes',1,'SCHEDULE_202611171330');
 assert.equal((await f.award('4003')).status,'AWARDED');
 const leader=await f.read(SDR1),trailing=await f.read(SDR2);
 assert.equal(leader.ownDriverPosition.rank,1);
 assert.equal(leader.ownDriverPosition.status,'SOLE_LEAD');
 assert.equal(leader.ownDriverPosition.gapToTieNextRankQbos,null);
 assert.equal(trailing.ownDriverPosition.rank,2);
 assert.equal(trailing.ownDriverPosition.status,'TRAILING');
 assert.equal(trailing.ownDriverPosition.gapToTieNextRankPoints,10);
 assert.equal(trailing.ownDriverPosition.gapToTieNextRankQbos,1);
 assert.equal(trailing.standings.drivers.length,1);
 assert(!JSON.stringify(trailing).includes('Driver One'));
 assert(!JSON.stringify(trailing).includes(SDR1));
 f.close();
});
