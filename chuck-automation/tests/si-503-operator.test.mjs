import test from 'node:test';
import assert from 'node:assert/strict';
import {handleRequest} from '../src/app.js';

const admin='a'.repeat(64),secret='x'.repeat(64);
const body={expectedGraphHash:'f'.repeat(64)};
function makeEnv(){
 const captured=[];
 const env={
  CHUCK_INTEL_ADMIN_TOKEN:admin,CHUCK_INTEL_BRIDGE_TOKEN:secret,
  CHUCK_STRATEGY_PILOT_ENABLED:'true',
  CHUCK_INTEL_ENABLED:'false',CHUCK_CB_EVIDENCE_ENABLED:'false',
  CHUCK_INTEL_PROCESS_ENABLED:'false',
  DATA_ENGINE:{async fetch(request){
   captured.push({
    path:new URL(request.url).pathname,
    bridge:request.headers.get('x-chuck-intel-secret'),
    data:await request.json()
   });
   return Response.json({ok:true,status:'created',jobId:'sj_'+'f'.repeat(40)});
  }}
 };
 return {env,captured};
}
const call=(env,route,token=admin,data=body)=>handleRequest(
 new Request('https://chuck-automation/internal/intelligence/strategy-'+route,{
  method:'POST',headers:{
   'content-type':'application/json','authorization':'Bearer '+token
  },
  body:typeof data==='string'?data:JSON.stringify(data)
 }),env,{waitUntil:()=>{}});

test('SI-503 operator route requires admin bearer token before binding access',async()=>{
 const s=makeEnv();
 assert.equal((await call(s.env,'start','invalid')).status,403);
 assert.equal((await call(s.env,'start','')).status,403);
 assert.equal(s.captured.length,0);
 const res=await call(s.env,'start');
 assert.equal(res.status,200);
 assert.equal((await res.json()).status,'created');
 assert.equal(s.captured.length,1);
 assert.equal(s.captured[0].path,'/v1/intelligence/circleback/strategy-start');
 assert.equal(s.captured[0].bridge,secret);
 assert.deepEqual(s.captured[0].data,body);
});
test('SI-503 operator rejects invalid input and disabled strategy feature',async()=>{
 const s=makeEnv();
 assert.equal((await call(s.env,'read',admin,'{invalid')).status,400);
 assert.equal(s.captured.length,0);
 s.env.CHUCK_STRATEGY_PILOT_ENABLED='false';
 assert.equal((await call(s.env,'read',admin,{})).status,503);
 assert.equal(s.captured.length,0);
});
test('SI-503 operator applies collection flag to all strategic writes',async()=>{
 const s=makeEnv();
 s.env.CHUCK_INTEL_PROCESS_ENABLED='true';
 for(const route of ['start','advance','review-record'])
  assert.equal((await call(s.env,route)).status,409);
 assert.equal(s.captured.length,0);
 const read=await call(s.env,'read',admin,{});
 assert.equal(read.status,200);
 assert.equal(s.captured[0].path,'/v1/intelligence/circleback/strategy-read');
});
test('SI-503 operator protects review actions and never forwards arbitrary paths',async()=>{
 const s=makeEnv();
 const no=await call(s.env,'review-record','invalid',{decision:'approve_followup'});
 assert.equal(no.status,403);
 assert.equal(s.captured.length,0);
 const yes=await call(s.env,'review-record',admin,{decision:'request_evidence'});
 assert.equal(yes.status,200);
 assert.equal(s.captured[0].path,'/v1/intelligence/circleback/strategy-review-record');
 assert.equal((await call(s.env,'delete-all')).status,404);
 assert.equal(s.captured.length,1);
});
