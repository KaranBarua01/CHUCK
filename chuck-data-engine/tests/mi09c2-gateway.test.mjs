import test from 'node:test';
import assert from 'node:assert/strict';
import {serveLynxWorkspace} from '../src/features/intelligence/workspaceGateway.js';
import {R2Mock} from './support/workspace-r2.mjs';

const subject='U_'+'a'.repeat(32),WRITE='w'.repeat(48),READ='r'.repeat(48),base='https://chuck.internal/v1/lynx/bremer/workspace/';
const request=(name,body={},role='reviewer',token=WRITE)=>new Request(base+name,{method:'POST',headers:{'content-type':'application/json','x-chuck-lynx-write-token':token,'x-mi-actor-subject':subject,'x-mi-actor-role':role},body:JSON.stringify(body)});
const env=(enabled=true)=>({CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_ENABLED:'true',CHUCK_LYNX_READ_ENABLED:'true',CHUCK_LYNX_WRITE_TOKEN:WRITE,CHUCK_LYNX_READ_TOKEN:READ,MI09C_CONNECTED_ENABLED:enabled?'true':undefined});

test('MI09C2 CHUCK routes are reviewer-only, write-token isolated and dark by default',async()=>{
 for(const name of ['connected-start','connected-advance','connected-select','connected-status']){
  assert.equal((await serveLynxWorkspace(request(name,{},'writer'),env())).status,403,name);
  assert.equal((await serveLynxWorkspace(request(name,{},'reviewer',READ),env())).status,404,name);
  const off=await serveLynxWorkspace(request(name,{}),env(false));assert.equal(off.status,503,name);assert.equal((await off.json()).code,'disabled');
 }
 assert.equal((await serveLynxWorkspace(request('connected-delete',{}),env())).status,404);
});

test('MI09C2 CHUCK status safely returns not-found and rejects extra authority fields',async()=>{
 const id='refresh_'+'b'.repeat(40),response=await serveLynxWorkspace(request('connected-status',{refreshId:id}),env());
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{ok:true,schema:'CHUCK_MI09C2_REFRESH_STATUS/v1',status:'not_found'});
 const extra=await serveLynxWorkspace(request('connected-status',{refreshId:id,actor:subject}),env());assert.equal(extra.status,400);assert.equal((await extra.json()).code,'invalid');
});
