import test from 'node:test';
import assert from 'node:assert/strict';
import {ctDay,ctMidnight,validRange,aggregateCoe,serveCoeDashboard,canReadCoeDashboard} from '../src/features/coe/dashboardRead.js';
test('Chicago midnight handles both DST transitions',()=>{
 assert.equal(ctMidnight('2026-03-08'),'2026-03-08T06:00:00.000Z');
 assert.equal(ctMidnight('2026-03-09'),'2026-03-09T05:00:00.000Z');
 assert.equal(ctMidnight('2026-11-01'),'2026-11-01T05:00:00.000Z');
 assert.equal(ctMidnight('2026-11-02'),'2026-11-02T06:00:00.000Z');
 assert.equal(ctDay('2026-11-23T05:59:59Z'),'2026-11-22');
 assert.equal(validRange('2026-02-30','2026-03-02',Date.parse('2026-11-30')),false);
});
test('aggregate research counts and distinct domains; never conflates delivery',()=>{
 const b=(id,name,day,owner,client,n,f)=>({workbook_id:id,workbook_name:name,processed_at:day+'T12:00:00Z',workbook_owner:owner,client_id:client,total_rows:n,new_contacts:f});
 const data={books:[b('0','A_2026_November_3_OEM.csv','2026-11-17','U1',1,3,3),b('1','A_2026_November_4_OEM.csv','2026-11-23','U1',1,8,5),b('2','B_2026_November_4_OEM.csv','2026-11-24','U2',2,4,2)],people:[{user_id:11,slack_member_id:'U1',display_name:'One',operational_team:'COE'},{user_id:12,slack_member_id:'U2',display_name:'Two',operational_team:'COE'}],clients:[{client_id:1,account_key:'A',display_name:'A'},{client_id:2,account_key:'B',display_name:'B'}],aliases:[],domainRows:[{workbook_name:'A_2026_November_3_OEM.csv',domain:'old.com'},{workbook_name:'A_2026_November_4_OEM.csv',domain:'old.com'},{workbook_name:'A_2026_November_4_OEM.csv',domain:'new.com'},{workbook_name:'B_2026_November_4_OEM.csv',domain:'new.com'}],qbos:[{account:'A',prospect_email:'p@example.com',qbo:'Meeting',achievement_date:'2026-11-24'},{account:'B',prospect_email:'p@example.com',qbo:'NDA',achievement_date:'2026-11-24'}],contacts:[{email:'p@example.com',appearances:'A_2026_November_4_OEM.csv'}],shares:[],jobs:[],refresh:[],bridgeSync:[]};
 const r=aggregateCoe(data,{start:'2026-11-22',end:'2026-11-28',ownerId:null,clientId:null});
 assert.equal(r.totals.sheets,2);assert.equal(r.totals.contacts,12);assert.equal(r.totals.newContacts,7);assert.equal(r.totals.domains,2);assert.equal(r.totals.newDomains,1);assert.equal(r.totals.accountQbos,0);assert.equal(r.sharing.recordedSdrShares,null);assert.ok(!JSON.stringify(r).includes('p@example.com'));
 const f=aggregateCoe(data,{start:'2026-11-22',end:'2026-11-28',ownerId:12,clientId:null});assert.equal(f.totals.contacts,4);assert.equal(f.totals.accountQbos,0);
});
test('unauthenticated and wrong-method requests fail closed',async()=>{
 assert.equal((await serveCoeDashboard(new Request('https://internal/v1/private/coe/dashboard'),{})).status,404);
 const t='x'.repeat(40);assert.equal((await serveCoeDashboard(new Request('https://internal/v1/private/coe/dashboard',{headers:{'x-chuck-insights-token':t}}),{CHUCK_QBO_INSIGHTS_TOKEN:t})).status,405);
});

test('only uniquely assigned account totals are returned; no hidden counts or denominators',()=>{
 const people=[{user_id:1,slack_member_id:'U1',display_name:'One',operational_team:'COE'},{user_id:2,slack_member_id:'U2',display_name:'Two',operational_team:'COE'}];
 const clients=['A','B','C','D','E'].map((name,i)=>({client_id:i+1,account_key:name,display_name:name}));
 const assignments=[{client_id:1,user_id:1},{client_id:3,user_id:1},{client_id:3,user_id:2},{client_id:4,user_id:2},{client_id:5,user_id:1}];
 const qbos=[{account:'A',qbo_count:2},{account:'A Alias',qbo_count:3},{account:'B',qbo_count:123456},{account:'C',qbo_count:654321},{account:'D',qbo_count:7},{account:'Secret unknown account',qbo_count:987654}];
 const fixture={books:[],domainRows:[],qbos,people,clients,aliases:[{client_id:1,source_alias:'A Alias',normalized_alias:'a alias'}],shares:[],jobs:[],refresh:[],bridgeSync:[],assignments};
 const input={start:'2026-11-22',end:'2026-11-28',ownerId:null,clientId:null};
 const r=aggregateCoe(fixture,input);
 assert.equal(r.schema,'CHUCK_COE_DASHBOARD/v2');assert.equal(r.qboScope,'assigned-accounts-only');
 assert.equal(r.totals.accountQbos,12);assert.deepEqual(r.clients.map(x=>[x.name,x.accountQbos]),[['D',7],['A',5],['E',0]]);
 assert.equal(r.members.find(m=>m.id===1).accountQbos,5);
 const f=aggregateCoe(fixture,{...input,ownerId:1});assert.equal(f.totals.accountQbos,5);assert.deepEqual(f.clients.map(x=>x.name),['A','E']);
 const g=aggregateCoe(fixture,{...input,clientId:4,ownerId:1});assert.equal(g.totals.accountQbos,0);assert.deepEqual(g.clients,[]);
 const h=aggregateCoe(fixture,{...input,clientId:2});assert.equal(h.totals.accountQbos,0);assert.deepEqual(h.clients,[]);
 function assertPrivate(v){if(!v||typeof v!=='object')return;for(const [k,x] of Object.entries(v)){if(/qbo|trace|overlap|attribution|meeting|nda|rfq/i.test(k))assert.ok(['qboScope','accountQbos','qbos'].includes(k),k);assertPrivate(x);}}
 for(const x of [r,f,g,h]){assertPrivate(x);const json=JSON.stringify(x);for(const hidden of ['123456','654321','987654','Secret unknown account'])assert.ok(!json.includes(hidden));}
});

test('account research deduplicates domains within verified clients and preserves assignment-only QBO scope',()=>{
 const people=[{user_id:1,slack_member_id:'U1',display_name:'One',operational_team:'COE'},{user_id:2,slack_member_id:'U2',display_name:'Two',operational_team:'COE'}];
 const clients=['Alpha','Beta','Gamma'].map((name,i)=>({client_id:i+1,account_key:name,display_name:name}));
 const book=(id,name,day,owner,cid,contacts,newContacts)=>({workbook_id:id,workbook_name:name,processed_at:day+'T12:00:00Z',workbook_owner:owner,client_id:cid,total_rows:contacts,new_contacts:newContacts});
 const books=[book('p','Alpha_2026_November_3_OEM.csv','2026-11-17','U1',1,1,1),book('a1','Alpha_2026_November_4_Pumps.csv','2026-11-23','U1',1,8,5),book('a2','Alpha_2026_November_4_Valves.csv','2026-11-24','U1',1,6,3),book('b1','Beta_2026_November_4_OEM.csv','2026-11-25','U2',2,4,2),book('x','Unknown_2026_November_4_OEM.csv','2026-11-25','U1',null,9,4)];
 const domainRows=[['p','old.com'],['a1','old.com'],['a1','shared.com'],['a2','shared.com'],['a2','alpha.com'],['b1','shared.com'],['b1','beta.com'],['x','unknown.com']].map(([id,domain])=>({workbook_name:books.find(b=>b.workbook_id===id).workbook_name,domain}));
 const fixture={books,domainRows,people,clients,aliases:[],qbos:[{account:'Alpha',qbo_count:3},{account:'Beta',qbo_count:987654}],assignments:[{client_id:1,user_id:2}],shares:[],jobs:[],refresh:[],bridgeSync:[]};
 const input={start:'2026-11-22',end:'2026-11-28',ownerId:null,clientId:null};
 const r=aggregateCoe(fixture,input),a=r.accountResearch.find(x=>x.id===1),b=r.accountResearch.find(x=>x.id===2);
 assert.deepEqual([a.sheets,a.contacts,a.newContacts,a.domains,a.newDomains],[2,14,8,3,2]);
 assert.deepEqual([b.sheets,b.contacts,b.newContacts,b.domains,b.newDomains],[1,4,2,2,2]);
 assert.equal(r.accountResearch.length,2);assert.equal(r.totals.domains,5);assert.equal(r.totals.newDomains,4);
 assert.equal(r.totals.contacts,27);assert.equal(r.accountResearch.reduce((n,x)=>n+x.contacts,0),18);
 assert.equal(r.clients.length,1);assert.equal(r.clients[0].accountQbos,3);
 assert.ok(r.accountResearch.every(x=>!Object.hasOwn(x,'accountQbos')));
 assert.ok(!JSON.stringify(r).includes('987654'));
 const f=aggregateCoe(fixture,{...input,ownerId:1});assert.equal(f.accountResearch.length,1);assert.equal(f.accountResearch[0].id,1);assert.equal(f.accountResearch[0].contacts,14);assert.equal(f.clients.length,0);assert.equal(f.totals.accountQbos,0);
 const g=aggregateCoe(fixture,{...input,clientId:2});assert.equal(g.accountResearch.length,1);assert.equal(g.accountResearch[0].contacts,4);assert.equal(g.clients.length,0);
});

test('period trends deduplicate separately, preserve portfolio scope, and count new domains only when first seen',()=>{
 const book=(id,day,n)=>({workbook_id:id,workbook_name:id,processed_at:day+'T12:00:00Z',workbook_owner:'U1',client_id:1,total_rows:n,new_contacts:n});
 const fixture={books:[book('p','2026-11-01',1),book('a','2026-11-20',2),book('b','2026-11-23',3)],domainRows:[{workbook_name:'p',domain:'old.com'},{workbook_name:'a',domain:'old.com'},{workbook_name:'a',domain:'new.com'},{workbook_name:'b',domain:'new.com'},{workbook_name:'b',domain:'later.com'}],people:[{user_id:1,slack_member_id:'U1',display_name:'One',operational_team:'COE'}],clients:[{client_id:1,account_key:'A',display_name:'A'},{client_id:2,account_key:'B',display_name:'B'}],aliases:[],assignments:[{client_id:1,user_id:1}],qbos:[{account:'A',day:'2026-11-20',qbo_count:2},{account:'A',day:'2026-11-23',qbo_count:3},{account:'B',day:'2026-11-23',qbo_count:987654}],shares:[],jobs:[],refresh:[],bridgeSync:[]};
 const r=aggregateCoe(fixture,{start:'2026-11-15',end:'2026-11-28',ownerId:null,clientId:null});
 assert.deepEqual(r.trends.weekly.map(b=>[b.start,b.contacts,b.domains,b.newDomains,b.accountQbos,b.accounts]),[['2026-11-15',2,2,1,2,1],['2026-11-22',3,2,1,3,1]]);
 assert.equal(r.trends.monthly[0].domains,3);assert.equal(r.trends.monthly[0].newDomains,2);assert.equal(r.totals.accountQbos,5);assert.ok(!JSON.stringify(r).includes('987654'));
 const earlier=aggregateCoe(fixture,{start:'2026-11-15',end:'2026-11-21',ownerId:null,clientId:null});
 assert.equal(earlier.totals.accountQbos,2);assert.equal(earlier.accuracy.historicalWorkbooks,2);
 const scoped=aggregateCoe(fixture,{start:'2026-11-15',end:'2026-11-28',ownerId:2,clientId:null});
 assert.ok(scoped.trends.weekly.every(x=>x.accountQbos===0));
});

import {DatabaseSync} from 'node:sqlite';
test('COE dashboard authorizes live verified COE members or existing Admin grants only',async()=>{
 const db=new DatabaseSync(':memory:'),now=Date.now(),token='a'.repeat(64);
 try{
  db.exec("CREATE TABLE lynx_otp_sessions(token_hash TEXT,public_id TEXT,revoked_ms INTEGER,created_ms INTEGER,idle_expires_ms INTEGER,absolute_expires_ms INTEGER);CREATE TABLE lynx_otp_identities(public_id TEXT,slack_member_id TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT);CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT);CREATE TABLE org_people(member_id TEXT,active INTEGER,role TEXT,team TEXT);CREATE TABLE user_registry(slack_member_id TEXT,user_id INTEGER,operational_active INTEGER,primary_role_code TEXT,operational_team TEXT)");
  db.prepare("INSERT INTO lynx_otp_sessions VALUES(?,'employee',NULL,?,?,?)").run(token,now-1000,now+10000,now+20000);
  db.exec("INSERT INTO lynx_otp_identities VALUES('employee','U_TEST',1,'2026-11-01','verified');INSERT INTO lynx_otp_access_grants VALUES('employee','lynx.admin',NULL);INSERT INTO org_people VALUES('U_TEST',1,'SDR','SDR');INSERT INTO user_registry VALUES('U_TEST',1,1,'SDR','SDR')");
  const env={CHUCK_DATA_DB:{prepare(sql){return {bind(...args){return {async all(){return {results:db.prepare(sql).all(...args)}}}}}}}};
  const check=()=>canReadCoeDashboard(env,token,now);
  assert.equal(await check(),true); // no Super Admin table or grant needed
  assert.equal(await canReadCoeDashboard(env,'not-a-session',now),false);
  db.exec("UPDATE lynx_otp_access_grants SET permission='lynx.read_all'");assert.equal(await check(),false);
  db.exec("UPDATE lynx_otp_access_grants SET permission='lynx.admin',revoked_at_utc='revoked'");assert.equal(await check(),false);
  db.exec("UPDATE lynx_otp_access_grants SET revoked_at_utc=NULL;UPDATE lynx_otp_identities SET verified_by=''");assert.equal(await check(),false);
  db.exec("UPDATE lynx_otp_identities SET verified_by='verified',active=0");assert.equal(await check(),false);
  db.exec("UPDATE lynx_otp_identities SET active=1;UPDATE org_people SET active=0");assert.equal(await check(),false);
  db.exec("UPDATE org_people SET active=1;UPDATE user_registry SET operational_active=0");assert.equal(await check(),false);
  db.exec("UPDATE user_registry SET operational_active=1,primary_role_code='PM'");assert.equal(await check(),false);
  db.exec("UPDATE user_registry SET primary_role_code='SDR';UPDATE lynx_otp_sessions SET revoked_ms=1");assert.equal(await check(),false);
  db.exec("UPDATE lynx_otp_sessions SET revoked_ms=NULL,idle_expires_ms=0");assert.equal(await check(),false);
  db.prepare("UPDATE lynx_otp_sessions SET idle_expires_ms=?,absolute_expires_ms=?").run(now+1000,now);
  assert.equal(await check(),false);
  db.prepare("UPDATE lynx_otp_sessions SET absolute_expires_ms=?,created_ms=?").run(now+1000,now+1);
  assert.equal(await check(),false);
  db.prepare("UPDATE lynx_otp_sessions SET created_ms=?").run(now-1);
  assert.equal(await check(),true);
  db.exec("DELETE FROM lynx_otp_access_grants");assert.equal(await check(),false);
  for(const role of ['COE','COE_ATL','COE_TL']){
   db.prepare("UPDATE org_people SET role=?,team='COE'").run(role);
   db.prepare("UPDATE user_registry SET primary_role_code=?,operational_team='COE'").run(role);
   assert.equal(await check(),true,role+' needs no Admin grant');
  }
  db.exec("UPDATE user_registry SET operational_active=0");assert.equal(await check(),false);
  db.exec("UPDATE user_registry SET operational_active=1;UPDATE org_people SET active=0");assert.equal(await check(),false);
  db.exec("UPDATE org_people SET active=1;UPDATE lynx_otp_identities SET verified_by=''");assert.equal(await check(),false);
  db.exec("UPDATE lynx_otp_identities SET verified_by='verified';UPDATE lynx_otp_sessions SET revoked_ms=1");assert.equal(await check(),false);
  db.exec("UPDATE lynx_otp_sessions SET revoked_ms=NULL;UPDATE user_registry SET primary_role_code='SDR',operational_team='SDR'");assert.equal(await check(),false);
  db.exec("UPDATE org_people SET role='SDR',team='SDR'");assert.equal(await check(),false);
  db.exec("UPDATE org_people SET role='COE',team='SDR';UPDATE user_registry SET primary_role_code='COE',operational_team='SDR'");assert.equal(await check(),false);
  // A missing organization row (external management viewer) is never accepted.
  db.exec("DELETE FROM org_people");assert.equal(await check(),false);
 }finally{db.close()}
});


test('account QBOs follow the COE assigned on the day: a leaver keeps past days, a moved account splits by date',()=>{
 const people=[{user_id:11,slack_member_id:'U1',display_name:'Leaver',operational_team:'COE'},{user_id:12,slack_member_id:'U2',display_name:'Stayer',operational_team:'COE'},{user_id:13,slack_member_id:'U3',display_name:'Mover',operational_team:'COE'}];
 const clients=[{client_id:1,account_key:'A',display_name:'A'},{client_id:2,account_key:'B',display_name:'B'}];
 // Leaver exits 2026-12-10 10:00 CT (16:00Z): A has no COE afterwards. B moves 13 -> 12 on 2026-12-05.
 const assignments=[
  {client_id:1,user_id:11,effective_from_utc:'2026-12-01T12:00:00Z',effective_to_utc:'2026-12-10T16:00:00Z'},
  {client_id:2,user_id:13,effective_from_utc:null,effective_to_utc:'2026-12-05T18:00:00Z'},
  {client_id:2,user_id:12,effective_from_utc:'2026-12-05T18:00:00Z',effective_to_utc:null}];
 const qbos=[{client_id:1,day:'2026-11-20',qbo_count:1},{client_id:1,day:'2026-12-09',qbo_count:2},{client_id:1,day:'2026-12-10',qbo_count:40},{client_id:1,day:'2026-12-12',qbo_count:50},
  {client_id:2,day:'2026-12-04',qbo_count:3},{client_id:2,day:'2026-12-05',qbo_count:4},{client_id:2,day:'2026-12-18',qbo_count:5}];
 const fixture={books:[],domainRows:[],qbos,people,clients,aliases:[],assignments,shares:[],jobs:[],refresh:[],bridgeSync:[]};
 const input={start:'2026-11-15',end:'2026-12-21',ownerId:null,clientId:null};
 const r=aggregateCoe(fixture,input),by=id=>r.members.find(x=>x.id===id)?.accountQbos;
 assert.equal(by(11),3);assert.equal(by(13),3);assert.equal(by(12),9);
 assert.equal(r.totals.accountQbos,15);
 assert.deepEqual(r.clients.map(x=>[x.name,x.accountOwnerName,x.accountQbos]).sort(),[['A','Leaver',3],['B','Stayer',12]]);
 assert.equal(aggregateCoe(fixture,{...input,ownerId:11}).totals.accountQbos,3);
 assert.equal(aggregateCoe(fixture,{...input,ownerId:13}).totals.accountQbos,3);
 const late=aggregateCoe(fixture,{...input,start:'2026-12-10',end:'2026-12-21'});
 assert.equal(late.members.find(x=>x.id===11),undefined);
 assert.deepEqual(late.clients.map(x=>x.name),['B']);
 assert.equal(late.totals.accountQbos,5);
});

test('canonical Client ID is authoritative; null and unassigned IDs never fall back to names',()=>{
 const fixture={books:[],domainRows:[],qbos:[{client_id:1,account:'Old label',qbo_count:3},{client_id:2,account:'A',qbo_count:4},{client_id:null,account:'A',qbo_count:999999},{client_id:3,account:'A',qbo_count:777777}],people:[{user_id:11,slack_member_id:'U1',display_name:'One',operational_team:'COE'},{user_id:12,slack_member_id:'U2',display_name:'Two',operational_team:'COE'}],clients:[{client_id:1,account_key:'A',display_name:'A'},{client_id:2,account_key:'B',display_name:'B'},{client_id:3,account_key:'C',display_name:'C'}],aliases:[],assignments:[{client_id:1,user_id:11},{client_id:2,user_id:12}],shares:[],jobs:[],refresh:[],bridgeSync:[]};
 const input={start:'2026-11-01',end:'2026-11-30',ownerId:null,clientId:null};
 const r=aggregateCoe(fixture,input);
 assert.equal(r.totals.accountQbos,7);
 assert.equal(r.members.find(x=>x.id===11).accountQbos,3);
 assert.equal(r.members.find(x=>x.id===12).accountQbos,4);
 assert.equal(aggregateCoe(fixture,{...input,ownerId:11}).totals.accountQbos,3);
 assert.ok(!JSON.stringify(r).includes('999999'));
 assert.ok(!JSON.stringify(r).includes('777777'));
});
