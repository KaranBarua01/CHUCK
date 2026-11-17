import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {
 resolveChampionshipPrincipal,resolveHistoricalChampionshipMembership,
 canAccessChampionship
} from '../src/features/championship/identityAccess.js';
import {serveChampionshipIdentityContext} from '../src/features/championship/identityGateway.js';

const SID='U0SDR000001', ATL1='U0ATL000001', ATL2='U0ATL000002';
const TL='U0TL0000001', OTHER='U0SDR000002', OWNER='U0AVDCE4CNB';
const ADMIN='U0ADMIN00001';
const MIGRATION=new URL('../migrations/championship-002-identity-history.sql',import.meta.url);
function setup({schema=true,grants=true}={}){
 const sql=new DatabaseSync(':memory:');
 sql.exec('PRAGMA foreign_keys=ON;');
 sql.exec([
  'CREATE TABLE org_people(member_id TEXT PRIMARY KEY,email TEXT,team TEXT,role TEXT,active INTEGER)',
  'CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT)',
  'CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT,PRIMARY KEY(public_id,permission))',
  'CREATE TABLE lynx_admin_full_grants(public_id TEXT PRIMARY KEY,revoked_at_utc TEXT)'
 ].join(';')+';');
 const members=[
  [SID,'sdr@sample.invalid','SDR','SDR',1],
  [ATL1,'atl1@sample.invalid','SDR','ATL',1],
  [ATL2,'atl2@sample.invalid','SDR','ATL',1],
  [TL,'tl@sample.invalid','SDR','TL',1],
  [OTHER,'other@sample.invalid','SDR','SDR',1],
  [OWNER,'owner@sample.invalid','COE','COE_ATL',1],
  [ADMIN,'admin@sample.invalid','APM','PM',1]
 ];
 const person=sql.prepare('INSERT INTO org_people VALUES(?,?,?,?,?)');
 for(const row of members)person.run(...row);
 const otp=sql.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?)');
 for(const [member] of members)otp.run('otp-'+member,member,1,'2026-11-16T10:00:00Z','verified-slack');
 if(grants){
  sql.prepare('INSERT INTO lynx_otp_access_grants VALUES(?, ?, NULL)').run('otp-'+OWNER,'lynx.admin');
  sql.prepare('INSERT INTO lynx_otp_access_grants VALUES(?, ?, NULL)').run('otp-'+ADMIN,'lynx.admin');
  sql.prepare('INSERT INTO lynx_admin_full_grants VALUES(?,NULL)').run('otp-'+OWNER);
  // A third identity must never become Super Admin just because both grants exist.
  sql.prepare('INSERT INTO lynx_admin_full_grants VALUES(?,NULL)').run('otp-'+ADMIN);
 }
 if(schema)sql.exec(fs.readFileSync(MIGRATION,'utf8'));
 const calls=[];
 const db={
  prepare(query){
   calls.push(query);
   const prepared=sql.prepare(query);
   return {bind(...args){return {
    async all(){return {success:true,results:prepared.all(...args)}},
    async first(){return prepared.get(...args) ?? null}
   }}};
  }
 };
 const assign=({sdr=SID,atl=ATL1,tl=TL,date='2026-11-01',id='membership-initial-nov01',supersedes=null,action='ASSIGN'}={})=>
  sql.prepare('INSERT INTO championship_membership_events '+
   '(event_id,sdr_member_id,atl_member_id,tl_member_id,action,effective_on,'+
   'supersedes_event_id,evidence_ref,verified_by_member_id,reason,recorded_at_utc) '+
   'VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
    id,sdr,action==='ASSIGN'?atl:null,action==='ASSIGN'?tl:null,action,date,
    supersedes,'approved-roster-2026-11',OWNER,
    'Reviewed historical reporting roster','2026-11-17T12:00:00Z');
 const alias=({aliasEmail='old-sdr@sample.invalid',member=SID,date='2026-11-01',id='identity-alias-nov01',supersedes=null,action='VERIFY'}={})=>
  sql.prepare('INSERT INTO championship_identity_events '+
   '(event_id,alias_kind,alias_norm,member_id,action,effective_on,'+
   'supersedes_event_id,evidence_ref,verified_by_member_id,reason,recorded_at_utc) '+
   'VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
    id,'EMAIL',aliasEmail.toLowerCase(),action==='VERIFY'?member:null,action,date,
    supersedes,'verified-directory-evidence',OWNER,
    'Approved identity reconciliation','2026-11-17T12:00:00Z');
 return {sql,db,calls,assign,alias};
}
async function principal(h,id){return resolveChampionshipPrincipal(h.db,{
 publicId:'otp-'+id,slackMemberId:id
});}
const historical=(h,email='sdr@sample.invalid',date='2026-11-10',params={})=>
 resolveHistoricalChampionshipMembership(h.db,{
  email,achievementDate:date,sourceKind:'QFR',...params
 });

test('schema is additive, re-applicable, and no legacy tables are mutated',()=>{
 const h=setup();
 assert.doesNotThrow(()=>h.sql.exec(fs.readFileSync(MIGRATION,'utf8')));
 const tables=h.sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'championship_%'").all();
 assert.equal(tables.length,2);
 assert.equal(h.sql.prepare('SELECT COUNT(*) n FROM championship_membership_events').get().n,0);
 h.sql.close();
});
test('historic transfer keeps the earlier event credited to the prior ATL',async()=>{
 const h=setup();
 h.assign();
 h.assign({atl:ATL2,date:'2026-11-15',id:'membership-transfer-nov15'});
 const before=await historical(h,'sdr@sample.invalid','2026-11-12');
 const after=await historical(h,'sdr@sample.invalid','2026-11-16');
 assert.equal(before.ok,true);assert.equal(before.atlMemberId,ATL1);
 assert.equal(after.ok,true);assert.equal(after.atlMemberId,ATL2);
 assert.equal(before.membershipEventId,'membership-initial-nov01');
 h.sql.close();
});
test('no source-backed history cannot use current ATL or guess past membership',async()=>{
 const h=setup();
 const out=await historical(h);
 assert.deepEqual(out,{ok:false,reason:'HISTORICAL_MEMBERSHIP_UNVERIFIED'});
 assert(h.calls.every(q=>!q.includes('sdr_reporting_mapping')));
 h.sql.close();
});
test('alias is effective dated, strict, and requires verified evidence',async()=>{
 const h=setup();
 h.assign();h.alias();
 assert.equal((await historical(h,'old-sdr@sample.invalid','2026-11-10')).sdrMemberId,SID);
 assert.equal((await historical(h,'old-sdr@sample.invalid','2026-10-29')).reason,'OUTSIDE_MVP_SEASON');
 const conflict=await historical(h,'other@sample.invalid','2026-11-10');
 assert.equal(conflict.reason,'HISTORICAL_MEMBERSHIP_UNVERIFIED');
 h.alias({aliasEmail:'other@sample.invalid',date:'2026-11-01',id:'identity-conflict-nov01'});
 const conflicted=await historical(h,'other@sample.invalid','2026-11-10');
 assert.equal(conflicted.reason,'CONFLICTING_SDR_IDENTITIES');
 h.sql.close();
});
test('append-only updates, deletes and unrelated corrective replacement are rejected',()=>{
 const h=setup();h.assign();
 assert.throws(()=>h.sql.exec("UPDATE championship_membership_events SET atl_member_id='"+ATL2+"'"));
 assert.throws(()=>h.sql.exec("DELETE FROM championship_membership_events"));
 assert.throws(()=>h.assign({date:'2026-11-01',id:'membership-duplicate-nov01'}));
 assert.throws(()=>h.assign({date:'2026-11-15',id:'membership-invalid-replace',supersedes:'membership-initial-nov01'}));
 h.assign({id:'membership-correction-nov01',atl:ATL2,supersedes:'membership-initial-nov01'});
 assert.equal(h.sql.prepare('SELECT COUNT(*) n FROM championship_membership_events').get().n,2);
 h.sql.close();
});
test('source-date correction leaves verified history immutable and effective-date controlled',async()=>{
 const h=setup();h.assign();
 h.assign({id:'membership-correction-nov01',atl:ATL2,supersedes:'membership-initial-nov01'});
 const r=await historical(h,'sdr@sample.invalid','2026-11-12');
 assert.equal(r.atlMemberId,ATL2);
 assert.equal(r.membershipEventId,'membership-correction-nov01');
 h.sql.close();
});
test('reject malformed dates, unknown source, and missing schema before any point eligibility',async()=>{
 const h=setup({schema:false});
 assert.equal((await historical(h,'sdr@sample.invalid','2026-02-30')).reason,'INVALID_ACHIEVEMENT_DATE');
 assert.equal((await historical(h,'sdr@sample.invalid','2026-11-10',{sourceKind:'UNKNOWN'})).reason,'UNKNOWN_SOURCE_NAMESPACE');
 assert.equal((await historical(h)).reason,'HISTORICAL_IDENTITY_SERVICE_UNAVAILABLE');
 h.sql.close();
});
test('verified source member IDs are checked against org directory, not blindly accepted',async()=>{
 const h=setup();h.assign();
 assert.equal((await historical(h,'sdr@sample.invalid','2026-11-10',{
  sourceKind:'CHUCK_SLACK',sourceMemberId:OTHER
 })).reason,'CONFLICTING_SDR_IDENTITIES');
 assert.equal((await historical(h,'sdr@sample.invalid','2026-11-10',{
  sourceKind:'CHUCK_SLACK',sourceMemberId:SID
 })).sdrMemberId,SID);
 h.sql.close();
});
test('signed OTP and active organization identity are both required',async()=>{
 const h=setup();
 const s=await principal(h,SID);
 assert.equal(s.ok,true);assert.equal(s.role,'SDR');assert.equal(s.adminRole,'NONE');
 assert.equal((await principal(h,'U0UNKNOWN01')).ok,false);
 h.sql.prepare('UPDATE org_people SET active=0 WHERE member_id=?').run(SID);
 const revoked=await principal(h,SID);
 assert.equal(revoked.ok,false);
 h.sql.close();
});
test('SDR cannot access another driver or SAGI logs; ATL and TL obey exact team scope',async()=>{
 const h=setup();
 for(const member of [SID,ATL1,TL]){
  const p=await principal(h,member);
  const r={sdrMemberId:SID,atlMemberId:ATL1,tlMemberId:TL};
  assert.equal(canAccessChampionship(p,'championship.driver.read',r),true);
  assert.equal(canAccessChampionship(p,'championship.driver.read',{sdrMemberId:OTHER,atlMemberId:ATL2,tlMemberId:'U0UNKNOWN01'}),false);
  assert.equal(canAccessChampionship(p,'championship.sagi.calls.read',r),member!==SID);
  assert.equal(canAccessChampionship(p,'championship.employee.role.write',r),false);
 }
 const s=await principal(h,SID);
 assert.equal(canAccessChampionship(s,'championship.team.summary.read',{sdrMemberId:SID,aggregateOnly:true,containsClientOrPersonDetails:false}),true);
 assert.equal(canAccessChampionship(s,'championship.team.summary.read',{sdrMemberId:SID,aggregateOnly:true,containsClientOrPersonDetails:true}),false);
 assert.equal(canAccessChampionship(s,'championship.client.read',{authorizedMemberIds:[SID]}),true);
 assert.equal(canAccessChampionship(s,'championship.client.read',{authorizedMemberIds:[OTHER]}),false);
 h.sql.close();
});
test('ordinary Admin is read-only; only the two approved member IDs can become Super Admin',async()=>{
 const h=setup();
 const admin=await principal(h,ADMIN), owner=await principal(h,OWNER);
 assert.equal(admin.adminRole,'ADMIN');
 assert.equal(owner.adminRole,'SUPER_ADMIN');
 assert.equal(canAccessChampionship(admin,'championship.driver.read',{sdrMemberId:OTHER}),true);
 assert.equal(canAccessChampionship(admin,'championship.employee.role.write'),false);
 assert.equal(canAccessChampionship(admin,'championship.mapping.write'),false);
 assert.equal(canAccessChampionship(owner,'championship.employee.role.write'),true);
 assert.equal(canAccessChampionship(owner,'championship.mapping.write'),true);
 assert.equal(canAccessChampionship({...owner},'championship.employee.role.write'),false,
  'Cloned or browser-supplied principals cannot reuse private verification marker');
 assert.equal(canAccessChampionship({ok:true,memberId:OWNER,role:'TL',adminRole:'SUPER_ADMIN'},
  'championship.employee.role.write'),false);
 h.sql.close();
});
test('revoke alias and membership through new events, without deleting evidence',async()=>{
 const h=setup();h.assign();h.alias();
 h.alias({action:'REVOKE',member:null,date:'2026-11-16',id:'alias-revocation-nov16'});
 h.assign({action:'UNASSIGN',date:'2026-11-16',id:'membership-unassign-nov16'});
 assert.equal((await historical(h,'old-sdr@sample.invalid','2026-11-15')).ok,true);
 assert.equal((await historical(h,'old-sdr@sample.invalid','2026-11-17')).reason,'REVOKED_SDR_ALIAS');
 assert.equal((await historical(h,'sdr@sample.invalid','2026-11-17')).reason,'HISTORICAL_MEMBERSHIP_UNASSIGNED');
 h.sql.close();
});

test('private Championship context endpoint denies invalid secrets, roles and anonymous calls',async()=>{
 const h=setup(),secret='S'.repeat(48);
 const env={CHUCK_DATA_DB:h.db,CHUCK_QBO_INSIGHTS_TOKEN:secret,
  CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED:'false'};
 const request=(body,token=secret,method='POST')=>
  new Request('https://internal.test/v1/private/championship/identity',{
   method,headers:{'x-chuck-insights-token':token},
   ...(method==='GET'?{}:{body:JSON.stringify(body)})});
 const member={publicId:'otp-'+SID,slackMemberId:SID};
 assert.equal((await serveChampionshipIdentityContext(request(member),env)).status,404);
 env.CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED='true';
 assert.equal((await serveChampionshipIdentityContext(request(member,'invalid'),env)).status,404);
 assert.equal((await serveChampionshipIdentityContext(request(member,secret,'GET'),env)).status,405);
 assert.equal((await serveChampionshipIdentityContext(request({...member,role:'SUPER_ADMIN'}),env)).status,400);
 assert.equal((await serveChampionshipIdentityContext(request({...member,slackMemberId:OTHER}),env)).status,403);
 const valid=await serveChampionshipIdentityContext(request(member),env);
 assert.equal(valid.status,200);
 assert.equal(valid.headers.get('Cache-Control'),'private, no-store');
 const data=await valid.json();
 assert.deepEqual(data,{ok:true,readOnly:true,memberId:SID,
  role:'SDR',team:'SDR',adminRole:'NONE'});
 assert(!JSON.stringify(data).includes('sdr@sample.invalid'));
 h.sql.close();
});
