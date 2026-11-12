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
 const text=JSON.stringify(r);
 for(const sensitive of ['+1999999999','private@example.test','private call notes','audio.wav'])assert(!text.includes(sensitive));
 const summary=summarizeSagiCallPage(r,'SAGI_Bremer');
 assert.equal(summary.outboundOnPage,1);
 assert(!JSON.stringify(summary).includes('Sample SDR'));
});

test('reject provider errors without exposing HTTP body or API key',async()=>{
 await assert.rejects(fetchSagiCallPage({apiKey:key,fetchImpl:async()=>new Response('secret body',{status:403})}),/SAGI_HTTP_403/);
 await assert.rejects(fetchSagiCallPage({apiKey:key,fetchImpl:async()=>{throw new Error('SECRET '+key)}}),/SAGI_NETWORK_ERROR/);
});
