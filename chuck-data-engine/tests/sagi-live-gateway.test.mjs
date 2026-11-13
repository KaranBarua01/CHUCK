import test from 'node:test';
import assert from 'node:assert/strict';
import {handleSagiRead, readSagiAggregates} from '../src/features/sagi/gateway.js';

const values=Object.fromEntries(Array.from({length:33},(_,i)=>['SAGI_'+i, 'FAKE'+i]));
const emptyRequest=new Request('https://chuck.internal/v1/sagi/diagnostics');
const provider=async ({apiKey,page,pageSize})=>{
 assert.equal(apiKey,'fake-bremer-key-long-12345');
 assert.equal(page,1);assert.equal(pageSize,2);
 return {page:1,total:18188,requestedPageSize:2,invalidRecords:0,calls:[
 {callId:'1915028',workspaceId:'42203',sdrName:'Private SDR',direction:'outbound',disposition:'No Answer'},
 {callId:'1909912',workspaceId:'42203',sdrName:'Private SDR',direction:'inbound',disposition:'Unmarked'}
 ]};
};
test('live Bremer probe reports only counts and never raw names or call IDs', async()=>{
 const env={SAGI_BREMER_API_KEY:'fake-bremer-key-long-12345'};
 const res=await handleSagiRead(emptyRequest,env,{fetchPage:provider});
 assert.equal(res.status,200);
 const data=await res.json();
 assert.equal(data.schema,'SAGI_PROBE/v1');
 assert.equal(data.workspace,'SAGI_Bremer');
 assert.equal(data.providerTotal,18188);
 assert.equal(data.outboundOnPage,1);
 assert.equal(data.timeZone,'unverified');
 assert(!JSON.stringify(data).includes('1915028'));
 assert(!JSON.stringify(data).includes('Private SDR'));
 assert(!JSON.stringify(data).includes('fake-bremer'));
});
test('no credentials returns unavailable without contacting SAGI',async()=>{
 let contacts=0;
 const res=await handleSagiRead(emptyRequest,{}, {fetchPage:async()=>{contacts++;throw Error('unexpected')}});
 assert.equal(res.status,503);
 assert.equal(contacts,0);
 assert(!JSON.stringify(await res.json()).includes('secret'));
});
test('upstream HTTP failure is sanitized into a stable error code',async()=>{
 const res=await handleSagiRead(emptyRequest,{SAGI_BREMER_API_KEY:'fake-bremer-key-long-12345'},{
  fetchPage:async()=>{throw Error('SAGI_HTTP_401')}});
 assert.equal(res.status,503);
 const data=await res.json();
 assert.equal(data.reason,'SAGI_HTTP_401');
});
test('reject unexpected request path, method and query',async()=>{
 const env={SAGI_BREMER_API_KEY:'fake-bremer-key-long-12345'};
 for(const [url,method] of [
  ['https://chuck.internal/v1/sagi/diagnostics?workspace=unknown','GET'],
  ['https://chuck.internal/v1/sagi/diagnostics','POST'],
  ['https://chuck.internal/v1/sagi/leak','GET']]){
  const res=await handleSagiRead(new Request(url,{method}),env,{fetchPage:provider});
  assert.notEqual(res.status,200);
 }
});
test('aggregate reader returns real D1 outbound bucket counts and no raw contact data',async()=>{
 let sql='',params=[];
 const env={CHUCK_DATA_DB:{prepare(s){
  sql=s;
  return {bind(...p){
   params=p;
   return {all:async()=>({results:[
    {d:'2026-11-10',h:10,w:'SAGI_Bremer',s:'SDR A',p:'No Answer',cl:'Bremer',n:5},
    {d:'2026-11-10',h:11,w:'SAGI_Bremer',s:'SDR A',p:'Unmarked',cl:'Bremer',n:2}
   ]})};
  }};
 }}};
 const data=await readSagiAggregates(env,{from:'2026-11-01',to:'2026-11-12'});
 assert.equal(data.schema,'SAGI_CALLING_AGGREGATES/v1');
 assert.equal(data.total,7);
 assert.equal(data.rows.length,2);
 assert.equal(data.rows[0].n,5);
 assert.match(sql,/sagi_call_logs/);
 assert.match(sql,/direction='outbound'/);
 assert.deepEqual(params,['2026-11-01','2026-11-12']);
});
test('aggregate reader refuses invalid dates and missing D1',async()=>{
 await assert.rejects(readSagiAggregates({}, {from:'2026-11-01',to:'2026-11-12'}),/SAGI_D1_UNAVAILABLE/);
 await assert.rejects(readSagiAggregates({CHUCK_DATA_DB:{prepare(){throw Error('should not run')}}},{from:'2026-11-40',to:'2026-11-12'}),/SAGI_INVALID_DATE/);
});
test('aggregate endpoint exposes no sample data when database is empty',async()=>{
 const env={CHUCK_DATA_DB:{prepare(){return {bind(){return {all:async()=>({results:[]})}}}}}};
 const res=await handleSagiRead(new Request('https://chuck.internal/v1/sagi/aggregates?from=2026-11-01&to=2026-11-12'),env);
 assert.equal(res.status,200);
 const json=await res.json();
 assert.equal(json.total,0);assert.deepEqual(json.rows,[]);
});

test('temporary sorted 999 Bremer diagnostics validates descending dates, emits only safe counts',async()=>{
 let calls=0;
 const res=await handleSagiRead(emptyRequest,{
  SAGI_BREMER_API_KEY:'fake-bremer-key-long-12345',SAGI_SORT_DIAGNOSTIC_ENABLED:'true'
 },{fetchPage:async args=>{
  calls++;assert.equal(args.sortBy,'call_date');assert.equal(args.sortOrder,'desc');
  assert.equal(args.pageSize,999);assert.equal(args.maxResponseBytes,2097152);
  return {page:1,perPage:999,total:2,invalidRecords:0,requestedPageSize:999,calls:[
   {callId:'1',workspaceId:'42203',callDate:'2026-11-13',direction:'outbound',
    disposition:'Unmarked',sdrName:'Private One'},
   {callId:'2',workspaceId:'42203',callDate:'2026-11-12',direction:'outbound',
    disposition:'Connected',sdrName:'Private Two'}
  ]};
 }});
 assert.equal(calls,1);assert.equal(res.status,200);
 const obj=await res.json();
 assert.equal(obj.requestedPageSize,999);
 assert.equal(obj.timeZone,'unverified');assert.equal(obj.outboundOnPage,2);
 assert(!JSON.stringify(obj).includes('Private One'));
});
test('temporary diagnostics downshifts oversized page without raw call disclosure',async()=>{
 const sizes=[];
 const res=await handleSagiRead(emptyRequest,{
  SAGI_BREMER_API_KEY:'fake-bremer-key-long-12345',SAGI_SORT_DIAGNOSTIC_ENABLED:'true'
 },{fetchPage:async args=>{
  sizes.push(args.pageSize);
  if(args.pageSize===999)throw Error('SAGI_RESPONSE_TOO_LARGE');
  return {page:1,perPage:500,total:1,invalidRecords:0,requestedPageSize:500,calls:[
   {callId:'1',workspaceId:'42203',callDate:'2026-11-13',direction:'outbound',
    disposition:'Unmarked',sdrName:'Private One'}
  ]};
 }});
 assert.equal(res.status,200);
 assert.deepEqual(sizes,[999,500]);
 const data=await res.json();
 assert.equal(data.requestedPageSize,500);
 assert(!JSON.stringify(data).includes('Private One'));
});
