import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {readClient360,CLIENT360_SCHEMA} from '../src/features/championship/client360Read.js';
import {serveClient360} from '../src/features/championship/client360Gateway.js';
const SDR='U0SDR000001',ATL='U0ATL000001',TL='U0TL0000001';
const COE1='U0COE000001',COE2='U0COE000002',COETL='U0COETL0001';
const APM='U0APM000001',PM='U0PM0000001',ADMIN='U0ADMIN00001';
const NOW=Date.parse('2026-11-18T14:00:00Z');
const sqlfile=n=>fs.readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8');
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec('PRAGMA foreign_keys=ON');
 sql.exec([
  'CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,email TEXT,team TEXT,role TEXT,manager_member_id TEXT,active INTEGER)',
  'CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT)',
  'CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT,PRIMARY KEY(public_id,permission))',
  'CREATE TABLE lynx_admin_full_grants(public_id TEXT PRIMARY KEY,revoked_at_utc TEXT)',
  'CREATE TABLE account_team_mapping(account TEXT PRIMARY KEY,coe_member_id TEXT,apm_member_id TEXT,pm_member_id TEXT,atl_member_id TEXT,active INTEGER)',
  'CREATE TABLE qbo_records(id TEXT PRIMARY KEY,account TEXT,qbo TEXT,achievement_date TEXT,month_key TEXT,company_name TEXT,prospect_name TEXT,prospect_email TEXT,canonical_status TEXT)',
  'CREATE TABLE qfr_refresh_runs(status TEXT,completed_at TEXT,started_at TEXT)'
 ].join(';')+';');
 const people=[
  [SDR,'Driver One','SDR','SDR',null],[ATL,'Constructor','SDR','ATL',null],
  [TL,'Team Lead','SDR','TL',null],[COE1,'COE One','COE','COE',COETL],
  [COE2,'COE Two','COE','COE',null],[COETL,'COE TL','COE','COE_TL',null],
  [APM,'Account PM','APM','APM',PM],[PM,'Department PM','APM','PM',null],
  [ADMIN,'Ordinary Admin','APM','PM',null]
 ];
 for(const [id,name,team,role,manager] of people){
  sql.prepare('INSERT INTO org_people VALUES(?,?,?,?,?,?,1)')
   .run(id,name,id+'@example.invalid',team,role,manager);
  sql.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?)')
   .run('otp-'+id,id,1,'2026-11-16T10:00:00Z','verified-synthetic-roster');
 }
 sql.prepare('INSERT INTO lynx_otp_access_grants VALUES(?,?,NULL)')
  .run('otp-'+ADMIN,'lynx.admin');
 for(const [account,coe,apm,pm] of [
  ['CLIENT_ALPHA',COE1,APM,null],['CLIENT_BETA',COE2,null,null]
 ])sql.prepare('INSERT INTO account_team_mapping VALUES(?,?,?,?,?,1)')
  .run(account,coe,apm,pm,ATL);
 for(const n of [
  'championship-002-identity-history.sql',
  'championship-003-scoring-ledger.sql',
  'championship-008-client360-evidence.sql'
 ])sql.exec(sqlfile(n));
 sql.prepare('INSERT INTO championship_membership_events '+
  '(event_id,sdr_member_id,atl_member_id,tl_member_id,action,effective_on,evidence_ref,'+
  'verified_by_member_id,reason,recorded_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?)')
  .run('reviewed-roster-202611',SDR,ATL,TL,'ASSIGN','2026-11-01',
   'signed-synthetic-team-roster',ADMIN,'Test roster with approval',
   '2026-11-16T12:00:00Z');
 sql.prepare('INSERT INTO qfr_refresh_runs VALUES(?,?,?)')
  .run('Success','2026-11-18T13:30:00Z','2026-11-18T13:30:00Z');
 const db={prepare(q){
  const st=sql.prepare(q);
  return {bind(...args){return{
   async all(){return {success:true,results:st.all(...args)}},
   async first(){return st.get(...args)||null},
   async run(){return st.run(...args)}
  }}};
 }};
 const env={CHUCK_DATA_DB:db,CHUCK_QBO_INSIGHTS_TOKEN:'C'.repeat(48),
  CHUCK_CHAMPIONSHIP_CLIENT360_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED:'true'};
 const read=(id=COE1,other={})=>readClient360(env,{
  publicId:'otp-'+id,slackMemberId:id,seasonMonth:'2026-11',now:NOW,...other
 });
 const addSource=(id,account,day='2026-11-02',kind='Meeting',
  company='Example Devices',email='prospect@example.invalid')=>
  sql.prepare('INSERT INTO qbo_records VALUES(?,?,?,?,?,?,?,?,?)')
   .run(id,account,kind,day,day.slice(0,7),company,
    'Synthetic Contact',email,'Approved');
 const award=(id,kind='Meeting',date='2026-11-02')=>{
  const event='AWARD-SYNTHETIC-'+id+'-'+date;
  let proof=null;
  if(kind!=='Meeting'){
   proof='VERIFIED-QBO-'+id+'-'+kind;
   sql.prepare('INSERT INTO championship_qbo_verification_events '+
    '(event_id,source_namespace,source_response_id,qbo_kind,action,supersedes_event_id,'+
    'evidence_ref,verified_by_member_id,reason,recorded_at_utc) '+
    'VALUES(?,?,?,?,?,NULL,?,?,?,?)')
    .run(proof,'QFR',id,kind,'VERIFY','signed-synthetic-proof',ADMIN,
     'Independently verified synthetic source','2026-11-16T12:00:00Z');
  }
  const sunday=new Date(Date.parse(date+'T00:00:00Z'));
  sunday.setUTCDate(sunday.getUTCDate()-sunday.getUTCDay());
  const week=sunday.toISOString().slice(0,10);
  sql.prepare('INSERT INTO championship_scoring_events '+
   '(event_id,action,reverses_event_id,source_namespace,source_response_id,'+
   'canonical_namespace,canonical_response_id,qbo_kind,achievement_date,'+
   'season_month,week_start,sdr_member_id,atl_member_id,tl_member_id,'+
   'membership_event_id,verification_event_id,approval_evidence_ref,'+
   'source_fingerprint,rules_version,evidence_ref,actor_member_id,reason,created_at_utc) '+
   'VALUES(?,?,NULL,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
   .run(event,'AWARD','QFR',id,'QFR',id,kind,date,date.slice(0,7),week,
    SDR,ATL,TL,'reviewed-roster-202611',proof,'QFR-APPROVED-SYNTH',
    'a'.repeat(64),'CHAMPIONSHIP-QBO-1.0','signed-synthetic-award',ADMIN,
    'Independently approved synthetic QBO','2026-11-18T13:00:00Z');
  sql.prepare('INSERT INTO championship_point_entries VALUES(?,?,?,?,?,?,?,?,?)')
   .run(event+'/D',event,'DRIVER_PRODUCTION',SDR,10,date,date.slice(0,7),week,
    '2026-11-18T13:00:00Z');
  sql.prepare('INSERT INTO championship_point_entries VALUES(?,?,?,?,?,?,?,?,?)')
   .run(event+'/C',event,'CONSTRUCTOR_PRODUCTION',ATL,10,date,date.slice(0,7),week,
    '2026-11-18T13:00:00Z');
  return event;
 };
 const alias=(key,account,date='2026-11-01',action='VERIFY')=>
  sql.prepare('INSERT INTO championship_client_alias_events VALUES(?,?,?,?,?,?,?,?)')
   .run('verified-client-alias-'+key+'-'+date,key,account,action,date,
    'independently-reviewed-alias',ADMIN,'2026-11-18T10:00:00Z');
 const link=(op,scoringId,stage='LINK',date='2026-11-01')=>
  sql.prepare('INSERT INTO championship_client_opportunity_events VALUES(?,?,?,?,?,?,?,?,?)')
   .run('link-'+op+'-'+scoringId+date,op,scoringId,'CLIENT_ALPHA',stage,date,
    'reviewed-opportunity-proof',ADMIN,'2026-11-18T10:00:00Z');
 const threshold=(days,when='2026-11-01')=>
  sql.prepare('INSERT INTO championship_client_threshold_events VALUES(?,?,?,?,?,?,?,?,?)')
   .run('approved-threshold-'+String(days)+when,'CLIENT_ALPHA',
    'INACTIVITY_CALENDAR_DAYS','APPROVE',days,when,
    'signed-client-activity-policy',ADMIN,'2026-11-18T10:00:00Z');
 const request=(body,token='C'.repeat(48),method='POST')=>new Request(
  'https://chuck-data-engine.internal/v1/private/championship/client360',{
   method,headers:{'Content-Type':'application/json','x-chuck-insights-token':token},
   ...(method==='GET'?{}:{body:JSON.stringify(body)})
  });
 return {sql,db,env,read,addSource,award,alias,link,threshold,request,close:()=>sql.close()};
}
test('empty ledger does not turn raw QBO into signed client production',async()=>{
 const f=fixture();
 f.addSource('30001','CLIENT_ALPHA');
 const result=await f.read();
 assert.equal(result.ok,true);
 assert.equal(result.schema,CLIENT360_SCHEMA);
 assert.equal(result.summary.verifiedQbos,0);
 assert.equal(result.summary.status,'NO_VERIFIED_LEDGER_AWARDS');
 assert.deepEqual(result.accounts.map(x=>x.account),['CLIENT_ALPHA']);
 assert.equal(result.accounts[0].rawSourceRows,1);
 assert.equal(result.daily.reduce((n,d)=>n+d.verifiedQbos,0),0);
 assert.equal(result.meetings.length,0);
 assert.equal(result.sourceCoverage.rawUnmatchedAliases,null);
 f.close();
});
test('COE cannot read another COE client by guessing its exact account name',async()=>{
 const f=fixture();
 const denied=await f.read(COE1,{account:'CLIENT_BETA'});
 assert.equal(denied.status,403);
 const other=await f.read(COE2);
 assert.equal(other.ok,true);
 assert.deepEqual(other.accounts.map(x=>x.account),['CLIENT_BETA']);
 f.close();
});
test('COE TL inheritance uses verified current manager linkage and never role title alone',async()=>{
 const f=fixture();
 const tl=await f.read(COETL);
 assert.deepEqual(tl.accounts.map(a=>a.account),['CLIENT_ALPHA']);
 f.sql.prepare('UPDATE org_people SET manager_member_id=NULL WHERE member_id=?').run(COE1);
 const expired=await f.read(COETL);
 assert.equal(expired.ok,true);assert.equal(expired.accounts.length,0);
 f.close();
});
test('APM direct owner and PM verified supervisor gain only approved current account scope',async()=>{
 const f=fixture();
 assert.deepEqual((await f.read(APM)).accounts.map(a=>a.account),['CLIENT_ALPHA']);
 assert.deepEqual((await f.read(PM)).accounts.map(a=>a.account),['CLIENT_ALPHA']);
 assert.equal((await f.read(PM,{account:'CLIENT_BETA'})).status,403);
 f.close();
});
test('SDR cannot open private client detail even with matching QBO achievement',async()=>{
 const f=fixture();f.addSource('30001','CLIENT_ALPHA');f.award('30001');
 assert.equal((await f.read(SDR)).status,403);
 f.close();
});
test('signed meeting gives exactly one account achievement, contributor and meeting row',async()=>{
 const f=fixture();f.addSource('30001','CLIENT_ALPHA');f.award('30001');
 const x=await f.read(COE1,{account:'CLIENT_ALPHA'});
 assert.equal(x.ok,true);
 assert.equal(x.summary.verifiedQbos,1);
 assert.equal(x.summary.mix.Meeting,1);
 assert.equal(x.daily.find(d=>d.day==='2026-11-02').verifiedQbos,1);
 assert.equal(x.contributors.length,1);
 assert.equal(x.contributors[0].verifiedQbos,1);
 assert.equal(x.meetings[0].kind,'Meeting');
 assert.equal(x.meetings[0].status,'APPROVED_QBO_NOT_ATTENDANCE_PROOF');
 assert(!JSON.stringify(x).includes('prospect@example.invalid'));
 f.close();
});
test('unreviewed alias never maps source event into the wrong client',async()=>{
 const f=fixture();
 f.addSource('30001','unreviewed label');f.award('30001');
 const x=await f.read(COE1,{account:'CLIENT_ALPHA'});
 assert.equal(x.summary.verifiedQbos,0);
 f.alias('unreviewed label','CLIENT_ALPHA');
 const linked=await f.read(COE1,{account:'CLIENT_ALPHA'});
 assert.equal(linked.summary.verifiedQbos,1);
 assert.equal(linked.accounts[0].rawSourceRows,1);
 f.close();
});
test('repeat source email is review signal, never deduplicated automatically',async()=>{
 const f=fixture();
 f.addSource('30001','CLIENT_ALPHA','2026-11-02');
 f.addSource('30002','CLIENT_ALPHA','2026-11-04');
 f.award('30001','Meeting','2026-11-02');
 f.award('30002','Meeting','2026-11-04');
 const r=await f.read(COE1,{account:'CLIENT_ALPHA'});
 assert.equal(r.summary.verifiedQbos,2);
 assert(r.repeats.candidates.some(x=>x.kind==='PROSPECT_EMAIL_EXACT'&&x.recordCount===2));
 assert.equal(r.repeats.automaticallyDuplicate,false);
 assert(!JSON.stringify(r).includes('prospect@example.invalid'));
 f.close();
});
test('approved inactivity alerts require actual signed history and a reviewed threshold',async()=>{
 const f=fixture();
 f.addSource('30001','CLIENT_ALPHA');f.award('30001');
 let r=await f.read(COE1,{account:'CLIENT_ALPHA'});
 assert.equal(r.inactivity.status,'THRESHOLD_NOT_APPROVED');
 f.threshold(7);
 r=await f.read(COE1,{account:'CLIENT_ALPHA'});
 assert.equal(r.inactivity.status,'APPROVED_INACTIVITY_TRIGGERED');
 assert.equal(r.inactivity.alert,true);
 assert.equal(r.inactivity.thresholdDays,7);
 assert.equal(r.inactivity.daysSinceVerifiedQbo,16);
 f.close();
});
test('opportunity progression without reviewed evidence remains unknown',async()=>{
 const f=fixture();
 f.addSource('30001','CLIENT_ALPHA','2026-11-02','Meeting');
 f.addSource('30002','CLIENT_ALPHA','2026-11-04','NDA');
 const e1=f.award('30001','Meeting','2026-11-02');
 f.award('30002','NDA','2026-11-04');
 const before=await f.read(COE1,{account:'CLIENT_ALPHA'});
 assert.equal(before.opportunity.verifiedLinkedOpportunities,0);
 assert.equal(before.opportunity.meetingToNda,0);
 assert.equal(before.opportunity.conversionRate,null);
 f.link('Opportunity-A001',e1);
 const after=await f.read(COE1,{account:'CLIENT_ALPHA'});
 assert.equal(after.opportunity.verifiedLinkedOpportunities,1);
 assert.equal(after.opportunity.meetingToNda,0);
 f.close();
});
test('append-only aliases, reviewed opportunity links and thresholds cannot be rewritten',()=>{
 const f=fixture();
 f.alias('client label','CLIENT_ALPHA');
 f.threshold(7);
 assert.throws(()=>f.sql.prepare('DELETE FROM championship_client_alias_events').run());
 assert.throws(()=>f.sql.prepare('UPDATE championship_client_threshold_events SET threshold_days=8').run());
 f.close();
});
test('gateway requires token, both release gates and rejects role/identity spoofing',async()=>{
 const f=fixture();
 const body={publicId:'otp-'+COE1,slackMemberId:COE1,month:'2026-11'};
 f.env.CHUCK_CHAMPIONSHIP_CLIENT360_ENABLED='false';
 assert.equal((await serveClient360(f.request(body),f.env)).status,404);
 f.env.CHUCK_CHAMPIONSHIP_CLIENT360_ENABLED='true';
 f.env.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED='false';
 assert.equal((await serveClient360(f.request(body),f.env)).status,404);
 f.env.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED='true';
 assert.equal((await serveClient360(f.request(body,'wrong'),f.env)).status,404);
 assert.equal((await serveClient360(f.request({...body,role:'SUPER_ADMIN'}),f.env)).status,400);
 assert.equal((await serveClient360(f.request({...body,slackMemberId:COE2}),f.env)).status,403);
 const valid=await serveClient360(f.request(body),f.env);
 assert.equal(valid.status,200);
 assert.equal(valid.headers.get('Cache-Control'),'private, no-store');
 f.close();
});
