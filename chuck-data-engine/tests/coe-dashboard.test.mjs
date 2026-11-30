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
