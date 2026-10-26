import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/data-engine-worker.js';
import * as sharedGateway from '../src/features/intelligence/sharedGateway.js';
import {setup,actor,company} from './support/external-fixture.mjs';
const READ='fictional-read-'.padEnd(48,'r'),WRITE='fictional-write-'.padEnd(48,'w');
const input={scope:company,question:'Where is fictional repair demand?',hypothesis:'Still unknown until source review',market:'Fictional machinery',application:'Repair',idempotencyKey:'new-company-case'};
const person=actor('a',['read','case.write','case.review']);
function req(route,body=input,write=true,overrides={}){return new Request('https://data.example.invalid/v1/lynx/shared/'+route,{method:'POST',headers:{'content-type':'application/json',...(write?{'x-chuck-lynx-write-token':WRITE}:{'x-chuck-lynx-read-token':READ}),'x-mi-actor-subject':person.userId,'x-mi-policy-version':'mi-07/v1','x-mi-grants':JSON.stringify(person.grants),...overrides},body:JSON.stringify(body)});}
const env=()=>({...setup(),CHUCK_LYNX_READ_TOKEN:READ,CHUCK_LYNX_WRITE_TOKEN:WRITE,CHUCK_SHARED_READ_ENABLED:'true',CHUCK_SHARED_WRITE_ENABLED:'true'});
test('shared Worker creates and reads a real company case without any meeting',async()=>{
 const e=env(),response=await worker.fetch(req('case-create'),e);assert.equal(response.status,200);const c=await response.json();
 const r=await worker.fetch(req('case',{scope:company,caseId:c.caseId},false),e);assert.equal(r.status,200);assert.deepEqual((await r.json()).case.scope,company);
 assert.equal(r.headers.get('cache-control'),'private, no-store');
});
test('shared disabled flags, equal credentials and legacy policy do not reach R2',async()=>{
 for(const patch of [{CHUCK_SHARED_WRITE_ENABLED:undefined},{CHUCK_LYNX_WRITE_TOKEN:READ}]){const e={...env(),...patch};assert.equal((await worker.fetch(req('case-create'),e)).status,404);assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,0);}
 const e=env();assert.equal((await worker.fetch(req('case-create',input,true,{'x-mi-policy-version':'mi-03/v1'}),e)).status,403);assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,0);
});
test('read token cannot create, forged grants unknown scope and role override rejected',async()=>{
 const e=env();assert.equal((await worker.fetch(req('case-create',input,false),e)).status,404);
 assert.equal((await worker.fetch(req('case-create',{...input,actor:'forged'}),e)).status,400);
 assert.equal((await worker.fetch(req('case-create',{...input,scope:{visibility:'company_internal',clientId:'bremer'}}),e)).status,400);
 assert.equal((await worker.fetch(req('case-create',input,true,{'x-mi-grants':'[{"scopeKey":"company_internal","permissions":["admin"]}]'}),e)).status,403);
 assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,0);
});
test('shared requests cap actual R2 calls and only cache immutable revision bytes inside one request',async()=>{
 assert.equal(typeof sharedGateway.createRequestArchive,'function');
 const e=env(),b=e.CHUCK_CB_ARCHIVE;let gets=0;const get=b.get.bind(b);b.get=async k=>{gets++;return get(k);};
 const immutable='workspace/mi07/company_internal/sources/revisions/src_test/000001-'+'a'.repeat(64)+'.json';
 await b.put(immutable,JSON.stringify({synthetic:'immutable'}));
 const {archive,stats}=sharedGateway.createRequestArchive(b,5);
 for(let i=0;i<3;i++)assert.deepEqual(await (await archive.get(immutable)).json(),{synthetic:'immutable'});
 assert.equal(gets,1);assert.equal(stats.cacheHits,2);
 for(let i=0;i<4;i++)await archive.get('workspace/mi07/company_internal/sources/heads/source.json');
 await assert.rejects(archive.get('workspace/mi07/company_internal/sources/heads/source.json'),/REQUEST_WORK_LIMIT/);
 assert.equal(gets,5);assert.equal(stats.operations,5);
 const second=sharedGateway.createRequestArchive(b,5);await second.archive.get(immutable);assert.equal(gets,6);
});
