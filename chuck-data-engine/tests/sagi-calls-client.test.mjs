import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchSagiCallPage,summarizeSagiCallPage} from '../src/features/sagi/callsClient.js';
const key='test-not-a-real-key-12345678901234567890';
function fixture(){
 return {data:[{id:123,workspace_id:42,user_id:44,user_name:'Sample SDR',call_date:'2026-11-12',call_time:'11:05:04',call_direction:'outbound',call_status:'completed',call_disposition:'',call_duration:19,contact_number:'+1999999999',contact_email:'private@example.test',call_recording:'https://example.test/audio.wav',call_notes:'private call notes'}],total:1,page:1,per_page:2};
}

test('GET-only correct fixed SuperAGI API with private X-API-KEY, two calls max',async()=>{
 let args;
 const client=async (url,options)=>{args={url,options};return Response.json(fixture())};
 const r=await fetchSagiCallPage({apiKey:key,fetchImpl:client,page:1,pageSize:2});
 assert.equal(args.url,'https://sales.superagi.com/api/external/calls/list?page=1&page_size=2');
 assert.equal(args.options.method,'GET');
 assert.equal(args.options.headers['X-API-KEY'],key);
 assert.equal(args.options.redirect,'manual');
 assert.equal(r.calls.length,1);
 assert.equal(r.calls[0].disposition,'Unmarked');
 // SAGI-003 (owner-approved): provider fields are kept in memory for storage.
 assert.equal(r.calls[0].contactNumber,'+1999999999');
 assert.equal(r.calls[0].contactEmail,'private@example.test');
 assert.equal(r.calls[0].callNotes,'private call notes');
 assert.equal(r.calls[0].callRecordingUrl,'https://example.test/audio.wav');
 // The log-safe summary still carries none of them.
 const summary=summarizeSagiCallPage(r,'SAGI_Bremer');
 assert.equal(summary.outboundOnPage,1);
 const summaryText=JSON.stringify(summary);
 for(const sensitive of ['Sample SDR','+1999999999','private@example.test','private call notes','audio.wav'])
  assert(!summaryText.includes(sensitive));
});

test('reject provider errors without exposing HTTP body or API key',async()=>{
 await assert.rejects(fetchSagiCallPage({apiKey:key,fetchImpl:async()=>new Response('secret body',{status:403})}),/SAGI_HTTP_403/);
 await assert.rejects(fetchSagiCallPage({apiKey:key,fetchImpl:async()=>{throw new Error('SECRET '+key)}}),/SAGI_NETWORK_ERROR/);
});

test('optional 999-record historical fetch explicitly sorts newest-first and bounds response',async()=>{
 let urlSeen;
 const result=await fetchSagiCallPage({
  apiKey:key,page:2,pageSize:999,sortBy:'call_date',sortOrder:'desc',
  maxResponseBytes:2097152,
  fetchImpl:async url=>{
   urlSeen=String(url);
   return Response.json({...fixture(),page:2,per_page:999});
  }
 });
 const url=new URL(urlSeen);
 assert.equal(url.searchParams.get('sort_by'),'call_date');
 assert.equal(url.searchParams.get('sort_order'),'desc');
 assert.equal(url.searchParams.get('page_size'),'999');
 assert.equal(result.page,2);
});
test('sort options are strict and unsorted API calls remain backward compatible',async()=>{
 await assert.rejects(fetchSagiCallPage({apiKey:key,sortBy:'id',sortOrder:'desc'}),/SAGI_INVALID_SORT/);
 await assert.rejects(fetchSagiCallPage({apiKey:key,sortBy:'call_date'}),/SAGI_INVALID_SORT/);
 await assert.rejects(fetchSagiCallPage({apiKey:key,maxResponseBytes:2097153}),/SAGI_INVALID_RESPONSE_LIMIT/);
 const url=await fetchSagiCallPage({apiKey:key,fetchImpl:async u=>{
  assert(!String(u).includes('sort_by'));
  return Response.json(fixture());
 }});
 assert.equal(url.calls.length,1);
});
