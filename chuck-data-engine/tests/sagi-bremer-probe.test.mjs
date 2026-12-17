import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchSagiCallPage,summarizeSagiCallPage} from '../src/features/sagi/callsClient.js';

const KEY='sample-test-only-api-key-not-a-secret';
const first={
  id:1915028,workspace_id:42203,user_id:59477,
  user_name:'Sample SDR',user_email:'private@example.invalid',
  call_date:'2026-05-20',call_time:'13:36:58',
  call_direction:'outbound',call_status:'voicemail-dropped',
  call_disposition:'No Answer',call_duration:35,
  contact_number:'+15551111111',contact_name:'Private person',
  contact_email:'private-contact@example.invalid',
  call_notes:'private note',call_recording:'https://private.invalid/recording.wav'
};
const second={
  ...first,id:1909912,user_id:0,user_name:'',
  call_direction:'inbound',call_disposition:'',call_duration:0
};
const body=(records=[first,second])=>({
  data:records,total:18188,page:1,per_page:2,
  last_call_id_fetched:1909912
});
function fakeResponse(payload,status=200){
  return new Response(typeof payload==='string'?payload:JSON.stringify(payload),
    {status,headers:{'content-type':'application/json'}});
}
test('read-only SAGI call list uses the documented endpoint and X-API-KEY without browser redirects',async()=>{
  const observed=[];
  const fetchImpl=async (url,init)=>{
    observed.push({url,init});
    return fakeResponse(body());
  };
  const result=await fetchSagiCallPage({apiKey:KEY,page:1,pageSize:2,fetchImpl});
  assert.equal(observed.length,1);
  assert.equal(observed[0].url,'https://sales.superagi.com/api/external/calls/list?page=1&page_size=2');
  assert.equal(observed[0].init.method,'GET');
  assert.equal(observed[0].init.headers['X-API-KEY'],KEY);
  assert.equal(observed[0].init.redirect,'manual');
  assert.equal(observed[0].init.cache,'no-store');
  assert.equal(result.total,18188);
});
test('only approved fields survive (SAGI-003 adds provider fields), user_email never does',async()=>{
  const result=await fetchSagiCallPage({apiKey:KEY,fetchImpl:()=>Promise.resolve(fakeResponse(body()))});
  assert.deepEqual(result.calls[0],{
    callId:'1915028',workspaceId:'42203',userId:'59477',
    sdrName:'Sample SDR',callDate:'2026-05-20',callTime:'13:36:58',
    direction:'outbound',disposition:'No Answer',
    status:'voicemail-dropped',durationSeconds:35,
    superagiNumber:null,superagiNumberName:null,costIncurred:null,
    contactNumber:'+15551111111',contactEmail:'private-contact@example.invalid',
    contactName:'Private person',callNotes:'private note',
    callRecordingUrl:'https://private.invalid/recording.wav'
  });
  assert.equal(result.calls[1].sdrName,'Unassigned');
  assert.equal(result.calls[1].disposition,'Unmarked');
  const serialized=JSON.stringify(result);
  // The agent's own email is never carried, under any key.
  assert.ok(!serialized.includes('user_email')&&!serialized.includes('userEmail'));
  assert.ok(!serialized.includes('private@example.invalid'));
});
test('summary reports only counts and never individual call IDs or SDR names',async()=>{
  const page=await fetchSagiCallPage({apiKey:KEY,fetchImpl:()=>Promise.resolve(fakeResponse(body()))});
  const summary=summarizeSagiCallPage(page,'SAGI_Bremer');
  assert.deepEqual(summary,{
    ok:true,workspace:'SAGI_Bremer',page:1,requestedPageSize:2,
    callsOnPage:2,providerTotal:18188,outboundOnPage:1,inboundOnPage:1,
    unmarkedOnPage:1,invalidOnPage:0,distinctWorkspaceIdsOnPage:1,
    timeZone:'unverified'
  });
  assert.ok(!JSON.stringify(summary).includes('1915028'));
});
test('rejects missing credential and unreasonable page inputs before contacting SAGI',async()=>{
  let contacts=0;
  const fetchImpl=async()=>{contacts++;return fakeResponse(body())};
  await assert.rejects(fetchSagiCallPage({apiKey:'',fetchImpl}),/SAGI_API_KEY_MISSING/);
  await assert.rejects(fetchSagiCallPage({apiKey:KEY,page:0,fetchImpl}),/SAGI_INVALID_PAGE/);
  await assert.rejects(fetchSagiCallPage({apiKey:KEY,pageSize:1001,fetchImpl}),/SAGI_INVALID_PAGE_SIZE/);
  assert.equal(contacts,0);
});
test('SAGI HTTP errors and transport failures do not include response body or secrets',async()=>{
  await assert.rejects(fetchSagiCallPage({apiKey:KEY,fetchImpl:()=>Promise.resolve(fakeResponse('secret details',401))}),e=>{
    assert.equal(e.message,'SAGI_HTTP_401');
    return true;
  });
  await assert.rejects(fetchSagiCallPage({apiKey:KEY,fetchImpl:()=>Promise.reject(new Error('private credentials leaked'))}),/SAGI_NETWORK_ERROR/);
});
test('invalid source JSON is rejected and invalid call IDs are skipped',async()=>{
  await assert.rejects(fetchSagiCallPage({apiKey:KEY,fetchImpl:()=>Promise.resolve(fakeResponse('not valid json'))}),/SAGI_BAD_JSON/);
  const result=await fetchSagiCallPage({apiKey:KEY,fetchImpl:()=>Promise.resolve(fakeResponse(body([{...first,id:''},second])))});
  assert.equal(result.calls.length,1);
  assert.equal(result.invalidRecords,1);
});
test('response bytes are bounded for a small first-page read',async()=>{
  const huge='a'.repeat(270000);
  await assert.rejects(fetchSagiCallPage({apiKey:KEY,fetchImpl:()=>Promise.resolve(fakeResponse(huge))}),/SAGI_RESPONSE_TOO_LARGE/);
});
test('one credential must not silently mix multiple workspace IDs on one page',async()=>{
  const mixed=body([first,{...second,workspace_id:99999}]);
  await assert.rejects(
    fetchSagiCallPage({apiKey:KEY,fetchImpl:()=>Promise.resolve(fakeResponse(mixed))}),
    /SAGI_MIXED_WORKSPACE_IDS/
  );
});

test('Cloudflare-compatible manual redirect never follows an untrusted SAGI location',async()=>{
 let seen=0;
 const fetchImpl=async(_url,options)=>{
  seen++;
  assert.equal(options.redirect,'manual');
  return new Response(null,{status:302,headers:{Location:'https://unsafe.example/collect-key'}});
 };
 await assert.rejects(fetchSagiCallPage({apiKey:KEY,fetchImpl}),/SAGI_HTTP_302/);
 assert.equal(seen,1);
});
