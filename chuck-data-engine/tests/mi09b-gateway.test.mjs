import test from 'node:test';
import assert from 'node:assert/strict';
import {serveLynxWorkspace} from '../src/features/intelligence/workspaceGateway.js';

const subject='U_'+'a'.repeat(32),readToken='r'.repeat(48),writeToken='w'.repeat(48);
const env={CHUCK_LYNX_WRITE_TOKEN:writeToken,CHUCK_LYNX_READ_TOKEN:readToken,CHUCK_LYNX_READ_ENABLED:'true',CHUCK_LYNX_WRITE_ENABLED:'true'};
const call=(name,body,role='reviewer',token=writeToken,method='POST')=>serveLynxWorkspace(new Request('https://chuck.internal/v1/lynx/bremer/workspace/'+name,{method,headers:{'content-type':'application/json','x-chuck-lynx-write-token':token,'x-mi-actor-subject':subject,'x-mi-actor-role':role},body:method==='POST'?JSON.stringify(body):undefined}),env);

test('MI09B gateway exposes only exact reviewer refresh commands behind the distinct write capability',async()=>{
  for(const [name,body] of [['refresh-preview',{}],['refresh-start',{}],['refresh-advance',{}],['refresh-pause',{}],['refresh-resume',{}]]){
    const response=await call(name,body);assert.equal(response.status,400,name);
  }
  assert.equal((await call('refresh-preview',{},'writer')).status,403);
  assert.equal((await call('refresh-preview',{},'reviewer',readToken)).status,404);
  assert.equal((await call('refresh-delete',{})).status,404);
  assert.equal((await call('refresh-preview',{},'reviewer',writeToken,'GET')).status,405);
});

test('MI09B gateway validates status exactly and strips internal errors',async()=>{
  const bad=await call('refresh-status',{jobId:'../../private'});assert.equal(bad.status,400);
  const extra=await call('refresh-status',{jobId:'job_'+'1'.repeat(40),raw:true});assert.equal(extra.status,400);
  const unavailable=await call('refresh-status',{jobId:'job_'+'1'.repeat(40)});assert.equal(unavailable.status,503);
  const body=await unavailable.json();assert.deepEqual(body,{ok:false,error:'Workspace unavailable',code:'unavailable'});
});

test('MI09B gateway enforces JSON and its 8 KiB boundary before backend work',async()=>{
  const url='https://chuck.internal/v1/lynx/bremer/workspace/refresh-preview';
  const headers={'x-chuck-lynx-write-token':writeToken,'x-mi-actor-subject':subject,'x-mi-actor-role':'reviewer'};
  assert.equal((await serveLynxWorkspace(new Request(url,{method:'POST',headers,body:'{}'}),env)).status,415);
  assert.equal((await serveLynxWorkspace(new Request(url,{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({padding:'x'.repeat(9000)})}),env)).status,413);
});
