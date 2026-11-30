import test from 'node:test';
import assert from 'node:assert/strict';
import {ctDay,ctMidnight,validRange,aggregateCoe,serveCoeDashboard} from '../src/features/coe/dashboardRead.js';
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
