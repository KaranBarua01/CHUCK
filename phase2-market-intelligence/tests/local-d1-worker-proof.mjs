// Loopback Worker + D1 proof (local-only CI, or operator-run isolated remote D1).
// Must never be pointed at a remotely deployed Worker or external host.
import assert from 'node:assert/strict';

// The exact loopback endpoints are identical in CI local D1 and the
// separately authorized remote D1 binding proof. No external host.
const remoteProof=process.env.CHUCK_REMOTE_PROOF_ACTIVE==='1';
if(process.env.CHUCK_REMOTE_PROOF_ACTIVE!==undefined&&!remoteProof)
  throw new Error('Unsupported CHUCK_REMOTE_PROOF_ACTIVE mode');
if(remoteProof&&process.env.CHUCK_REMOTE_TEST_CONFIRM!=='I_APPROVE_ONE_REMOTE_D1_PROBE')
  throw new Error('Remote fixture writes require operator confirmation');

const ORIGIN='http://127.0.0.1:8789';
const ALPHA='source_test_worker_alpha';
const BETA='source_test_worker_beta';
async function req(path,{method='GET',body,expected=200}={}){
  const url=ORIGIN+path;
  const options={method,signal:AbortSignal.timeout(10000)};
  if(body!==undefined){
    options.headers={'content-type':'application/json'};
    options.body=JSON.stringify(body);
  }
  const response=await fetch(url,options);
  assert.equal(response.status,expected,'Unexpected status for '+path);
  return response.headers.get('content-type')?.includes('application/json')?
    response.json():response.text();
}
const reserve=(sourceId,atUtc,n,expected=200)=>
  req('/fixture/reserve',{method:'POST',body:{
    sourceId,atUtc,reservationId:'pilot_'+String(n).padStart(16,'0'),
  },expected});

assert.deepEqual(await req('/fixture/health'),
  {mode:'offline_d1_worker_fixture',networkRequests:0});
const seeded=await req('/fixture/seed',{method:'POST'});
assert.equal(seeded.seeded,2);
const stats=()=>req('/fixture/status');
const quota=async values=>{
  const actual=await stats();
  assert.deepEqual(actual,{mode:'offline_d1_worker_fixture',...values});
};
await quota({global:0,source:0,reservations:0,clocks:0});
assert.equal((await reserve(ALPHA,'2026-10-09T12:00:00Z',1)).state,'reserved');
assert.equal((await reserve(ALPHA,'2026-10-09T12:00:01Z',2,409)).ok,false);
await quota({global:1,source:1,reservations:1,clocks:1});
assert.equal((await reserve(ALPHA,'2026-10-09T13:00:00Z',1,409)).ok,false);
await quota({global:1,source:1,reservations:1,clocks:1});
assert.equal((await reserve(ALPHA,'2026-10-09T13:00:00Z',3)).state,'reserved');
assert.equal((await reserve(BETA,'2026-10-09T12:10:00Z',4)).state,'reserved');
await quota({global:3,source:3,reservations:3,clocks:2});
assert.equal((await reserve(BETA,'2026-10-09T13:10:00Z',5,409)).ok,false);
assert.equal((await reserve(ALPHA,'2026-10-09T14:00:00Z',6,409)).ok,false);
await quota({global:3,source:3,reservations:3,clocks:2});

// Independent HTTP requests race through the Worker binding, not a
// shared Node DatabaseSync connection. Only one same-second request
// may reserve the cross-day clock, regardless of request order.
const competing=await Promise.all(Array.from({length:8},(_,i)=>
  (async()=>{
    const token=String(i+10).padStart(16,'0');
    const response=await fetch(ORIGIN+'/fixture/reserve',{
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({sourceId:ALPHA,
        reservationId:'pilot_'+token,atUtc:'2026-10-10T15:00:00Z'}),
      signal:AbortSignal.timeout(10000),
    });
    assert.ok(response.status===200||response.status===409,
      'Concurrent request must succeed or explicitly reject, got '+response.status);
    return {code:response.status,body:await response.json()};
  })()
));
assert.equal(competing.filter(x=>x.code===200).length,1);
assert.equal(competing.filter(x=>x.code===409).length,7);
await quota({global:4,source:4,reservations:4,clocks:2});

const revoke=await req('/fixture/revoke',{method:'POST'});
assert.equal(revoke.ok,true);
assert.equal((await reserve(BETA,'2026-10-11T16:00:00Z',50,409)).ok,false);
await quota({global:4,source:4,reservations:4,clocks:2});
const fakeReal=await req('/fixture/reserve',{method:'POST',expected:400,body:{
  sourceId:'source_fed_board_press',
  reservationId:'pilot_0000000000000099',
  atUtc:'2026-10-11T16:00:00Z',
}});
assert.equal(fakeReal.reason,'fictional_source_only');
const missing=await fetch(ORIGIN+'/unknown',{signal:AbortSignal.timeout(5000)});
assert.equal(missing.status,404);

console.log('PASS local Worker D1 batch: atomically committed quotas, rejected replay/over-limit/revocation, 1 of 8 competing requests accepted.');
console.log(remoteProof?
  'PASS remote test-only D1; fictional sources, no publisher HTTP, Worker deployment or production approval.':
  'PASS local-only; fictional sources; zero remote D1, publisher HTTP, Worker deployment or production approval.');
