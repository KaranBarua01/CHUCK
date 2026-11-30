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
test('aggregate counts, distinct domains and exact attribution; never conflates delivery',()=>{
 const b=(id,name,day,owner,client,n,f)=>({workbook_id:id,workbook_name:name,processed_at:day+'T12:00:00Z',workbook_owner:owner,client_id:client,total_rows:n,new_contacts:f});
 const data={books:[b('0','A_2026_November_3_OEM.csv','2026-11-17','U1',1,3,3),b('1','A_2026_November_4_OEM.csv','2026-11-23','U1',1,8,5),b('2','B_2026_November_4_OEM.csv','2026-11-24','U2',2,4,2)],people:[{user_id:11,slack_member_id:'U1',display_name:'One',operational_team:'COE'},{user_id:12,slack_member_id:'U2',display_name:'Two',operational_team:'COE'}],clients:[{client_id:1,account_key:'A',display_name:'A'},{client_id:2,account_key:'B',display_name:'B'}],aliases:[],domainRows:[{workbook_name:'A_2026_November_3_OEM.csv',domain:'old.com'},{workbook_name:'A_2026_November_4_OEM.csv',domain:'old.com'},{workbook_name:'A_2026_November_4_OEM.csv',domain:'new.com'},{workbook_name:'B_2026_November_4_OEM.csv',domain:'new.com'}],qbos:[{account:'A',prospect_email:'p@example.com',qbo:'Meeting',achievement_date:'2026-11-24'},{account:'B',prospect_email:'p@example.com',qbo:'NDA',achievement_date:'2026-11-24'}],contacts:[{email:'p@example.com',appearances:'A_2026_November_4_OEM.csv'}],shares:[],jobs:[],refresh:[],bridgeSync:[]};
 const r=aggregateCoe(data,{start:'2026-11-22',end:'2026-11-28',ownerId:null,clientId:null});
 assert.equal(r.totals.sheets,2);assert.equal(r.totals.contacts,12);assert.equal(r.totals.newContacts,7);assert.equal(r.totals.domains,2);assert.equal(r.totals.newDomains,1);assert.equal(r.totals.totalQbos,2);assert.equal(r.totals.coeEmailOverlap,2);assert.equal(r.totals.traceableQbos,1);assert.equal(r.sharing.recordedSdrShares,null);assert.ok(!JSON.stringify(r).includes('p@example.com'));
 const f=aggregateCoe(data,{start:'2026-11-22',end:'2026-11-28',ownerId:12,clientId:null});assert.equal(f.totals.contacts,4);assert.equal(f.totals.traceableQbos,0);assert.equal(f.totals.totalQbos,2);
});
test('unauthenticated and wrong-method requests fail closed',async()=>{
 assert.equal((await serveCoeDashboard(new Request('https://internal/v1/private/coe/dashboard'),{})).status,404);
 const t='x'.repeat(40);assert.equal((await serveCoeDashboard(new Request('https://internal/v1/private/coe/dashboard',{headers:{'x-chuck-insights-token':t}}),{CHUCK_QBO_INSIGHTS_TOKEN:t})).status,405);
});

test('portfolio counts include untraced QBOs, retain separate research credit, and avoid double counting',()=>{
 const people=[{user_id:1,slack_member_id:'U1',display_name:'Researcher',operational_team:'COE'},{user_id:2,slack_member_id:'U2',display_name:'Account owner',operational_team:'COE'}];
 const clients=[{client_id:1,account_key:'A',display_name:'A'},{client_id:2,account_key:'B',display_name:'B'},{client_id:3,account_key:'C',display_name:'C'}];
 const assignments=[{client_id:1,user_id:2,evidence_status:'CURRENT_SOURCE_ONLY'},{client_id:3,user_id:1},{client_id:3,user_id:2}];
 const books=[{workbook_id:'x',workbook_name:'A_2026_November_4_OEM.csv',workbook_owner:'U1',client_id:1,total_rows:8,new_contacts:5,processed_at:'2026-11-23T12:00:00Z'}];
 const qbos=[['A','one@example.com'],['A','two@example.com'],['B','three@example.com'],['C','four@example.com']].map(([account,prospect_email])=>({account,prospect_email,achievement_date:'2026-11-24',qbo:'Meeting'}));
 const fixture={books,domainRows:[],qbos,contacts:[{email:'one@example.com',workbook_name:books[0].workbook_name}],people,clients,aliases:[],shares:[],jobs:[],refresh:[],bridgeSync:[],assignments};
 const input={start:'2026-11-22',end:'2026-11-28',ownerId:null,clientId:null};
 const r=aggregateCoe(fixture,input),a=r.attribution;
 assert.equal(a.allAssignedQbos,2);assert.equal(a.allAssignedTracedQbos,1);assert.equal(a.allAssignedUntracedQbos,1);
 assert.equal(a.unassignedQbos,1);assert.equal(a.multipleAssignedQbos,1);
 assert.equal(a.allAssignedQbos+a.unassignedQbos+a.multipleAssignedQbos,r.totals.totalQbos);
 assert.equal(a.allTracedQbos+a.allUntracedQbos,r.totals.totalQbos);
 assert.equal(a.traceOwnerDiffersQbos,1);assert.equal(a.currentSourceOnlyQbos,2);
 assert.equal(r.members.find(m=>m.id===1).traceableQbos,1);
 assert.equal(r.members.find(m=>m.id===2).accountQbos,2);
 assert.equal(r.members.find(m=>m.id===2).accountUntracedQbos,1);
 assert.equal(r.accuracy.historicalWorkbooksWithVerifiedClient,1);
 const f=aggregateCoe(fixture,{...input,ownerId:2});
 assert.equal(f.totals.accountQbos,2);assert.equal(f.totals.traceableQbos,0);assert.equal(f.totals.totalQbos,4);
 const g=aggregateCoe(fixture,{...input,ownerId:1});
 assert.equal(g.totals.accountQbos,0);assert.equal(g.totals.traceableQbos,1);
 assert.ok(!JSON.stringify(r).includes('one@example.com'));
});
