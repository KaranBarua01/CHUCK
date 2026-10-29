import test from 'node:test';
import assert from 'node:assert/strict';
import {serveLynxWorkspace} from '../src/features/intelligence/workspaceGateway.js';
import dataWorker from '../src/data-engine-worker.js';
import {R2Mock} from './support/workspace-r2.mjs';
const subject='U_'+'a'.repeat(32),secret='w'.repeat(48),readToken='r'.repeat(48);
const url='https://chuck-data-engine.internal/v1/lynx/bremer/workspace/';
function env(){return {CHUCK_LYNX_READ_ENABLED:'true',CHUCK_LYNX_WRITE_ENABLED:'false',
 CHUCK_LYNX_READ_TOKEN:readToken,CHUCK_LYNX_WRITE_TOKEN:secret};}
const req=(path,data={},options={})=>new Request(url+path,{method:options.method||'POST',headers:{'content-type':'application/json',
 'x-chuck-lynx-write-token':options.token||secret,'x-chuck-lynx-read-token':options.readToken||readToken,
 'x-mi-actor-subject':options.actor===undefined?subject:options.actor,'x-mi-actor-role':options.role||'writer'},body:JSON.stringify(data)});
test('MI-06: all write routes disabled before a separate explicit feature flag',async()=>{
 const x=env();for(const path of ['case-create','event-record','review-record']){
  const r=await serveLynxWorkspace(req(path,{}),x);assert.equal(r.status,404);
 }
});
test('MI-06: viewer cannot mutate using read-only secret',async()=>{
 const x={...env(),CHUCK_LYNX_WRITE_ENABLED:'true'};
 const r=await serveLynxWorkspace(req('case-create',{}, {token:readToken}),x);
 assert.equal(r.status,404);
});
test('MI-06: engine denies forged actor, wrong role and malformed body before R2 access',async()=>{
 const x={...env(),CHUCK_LYNX_WRITE_ENABLED:'true'};
 const a=await serveLynxWorkspace(req('case-create',{}, {actor:'somebody@external.test'}),x);
 assert.equal(a.status,403);
 const b=await serveLynxWorkspace(req('review-record',{}, {role:'writer'}),x);
 assert.equal(b.status,403);
 const c=await serveLynxWorkspace(req('event-record',{actor:{userId:subject},caseId:'wrong'},{}),x);
 assert.equal(c.status,400);
 const d=await serveLynxWorkspace(req('case-create',{}),{...x,CHUCK_LYNX_WRITE_TOKEN:readToken});
 assert.equal(d.status,404);
});
test('MI-06: reader route cannot be reached with write secret alone',async()=>{
 const x={...env(),CHUCK_LYNX_WRITE_ENABLED:'true',CHUCK_LYNX_READ_ENABLED:'false'};
 const r=await serveLynxWorkspace(req('cases',{}),x);
 assert.equal(r.status,404);
});
test('MI-06: CSRF remains responsibility of signed LYNX gateway and is not exposed in engine',async()=>{
 const x={...env(),CHUCK_LYNX_WRITE_ENABLED:'true'};
 const r=await serveLynxWorkspace(new Request(url+'csrf',{method:'GET'}),x);
 assert.equal(r.status,404);
});

test('MI-06: real Data Engine Worker registers isolated read and write routes without enabling ingestion',async()=>{
 const e={...env(),CHUCK_LYNX_WRITE_ENABLED:'true',CHUCK_CB_ARCHIVE:new R2Mock()};
 const input={question:'Fictional component requirement?',hypothesis:'Review needed',market:'Fictional parts',application:'Unknown',idempotencyKey:'worker-route'};
 const created=await dataWorker.fetch(req('case-create',input),e);
 assert.equal(created.status,200);const c=await created.json();
 const detail=await dataWorker.fetch(req('case',{caseId:c.caseId},{role:'reader'}),e);
 assert.equal(detail.status,200);assert.equal((await detail.json()).case.verificationStatus,'unverified');
 assert.equal(e.CHUCK_INTEL_ENABLED,undefined);
 assert.equal((await dataWorker.fetch(req('anything-else',{}),e)).status,404);
});

test('MI-06: an equal read/write credential disables both capabilities',async()=>{
 const e={...env(),CHUCK_LYNX_WRITE_ENABLED:'true',CHUCK_LYNX_READ_TOKEN:secret};
 assert.equal((await serveLynxWorkspace(req('cases',{}, {readToken:secret}),e)).status,404);
});

test('MI-10: authorized overview returns bounded aggregate counts, never case content or identifiers',async()=>{
 const e={...env(),CHUCK_LYNX_WRITE_ENABLED:'true',CHUCK_CB_ARCHIVE:new R2Mock()};
 const created=await dataWorker.fetch(req('case-create',{
  question:'Fictional turbine validation?',hypothesis:'Needs review',market:'Fictional market',
  application:'Fictional component',idempotencyKey:'mi10-overview-case'
 }),e);
 assert.equal(created.status,200);
 const caseRecord=await created.json();
 const response=await dataWorker.fetch(req('overview',{}, {role:'reader'}),e);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 const result=await response.json();
 assert.equal(result.schema,'CHUCK_MI10_WORKSPACE_OVERVIEW/v1');
 assert.equal(result.status,'current');
 assert.equal(result.metrics.find(x=>x.id==='visible_cases').value,1);
 assert.equal(result.metrics.find(x=>x.id==='verified_outcomes').value,null);
 assert.equal(JSON.stringify(result).includes(caseRecord.caseId),false);
 assert.equal(JSON.stringify(result).includes('Fictional turbine validation?'),false);
});
