import test from 'node:test';import assert from 'node:assert/strict';
import {serveLynxWorkspace} from '../src/features/intelligence/workspaceGateway.js';
import {actor,env} from './support/mi09c-fixtures.mjs';
const WRITE='w'.repeat(48),READ='r'.repeat(48);
const req=(name,body,role='reviewer',token=WRITE)=>new Request('https://chuck-data-engine.internal/v1/lynx/bremer/workspace/'+name,{method:'POST',headers:{'content-type':'application/json','x-chuck-lynx-write-token':token,'x-mi-actor-subject':actor.userId,'x-mi-actor-role':role},body:JSON.stringify(body)});
const config=(enabled=true)=>({...env(),CHUCK_LYNX_WRITE_ENABLED:'true',CHUCK_LYNX_READ_ENABLED:'true',CHUCK_LYNX_WRITE_TOKEN:WRITE,CHUCK_LYNX_READ_TOKEN:READ,MI09C_SELECTIVE_BATCH_ENABLED:enabled?'true':undefined});
test('MI09C1 routes exist only behind Step9B reviewer write token and do not enable batch when flag absent',async()=>{
 for(const name of ['batch-preview','batch-start','batch-advance','batch-pause','batch-resume','batch-reconcile','batch-status']){
  assert.equal((await serveLynxWorkspace(req(name,{},'writer'),config())).status,403,name);
  assert.equal((await serveLynxWorkspace(req(name,{},'reviewer',READ),config())).status,404,name);
  assert.equal((await serveLynxWorkspace(req(name,{}),config())).status,400,name);
  const off=await serveLynxWorkspace(req(name,{}),config(false));
  assert.equal(off.status,503,name);
  assert.equal((await off.json()).code,'disabled');
 }
 assert.equal((await serveLynxWorkspace(req('batch-delete',{}),config())).status,404);
});
test('MI09C1 status via CHUCK strips storage keys and signatures, validates precise actor and batch id',async()=>{
 const res=await serveLynxWorkspace(req('batch-status',{batchId:'batch_'+'a'.repeat(40)}),config());
 assert.equal(res.status,200);assert.deepEqual(await res.json(),{ok:true,schema:'CHUCK_MI09C_BATCH_STATUS/v1',status:'not_found'});
 const extra=await serveLynxWorkspace(req('batch-status',{batchId:'batch_'+'a'.repeat(40),actor:actor.userId}),config());
 assert.equal(extra.status,400);
});
