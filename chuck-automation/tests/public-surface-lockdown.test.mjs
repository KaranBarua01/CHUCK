import test from 'node:test';
import assert from 'node:assert/strict';
import {handleRequest,isServiceBindingHost,isServiceBindingOnlyPath,hasOperatorToken} from '../src/app.js';

const PUBLIC='https://chuck-automation.injindiaops.workers.dev';
const BINDING='https://chuck-automation.internal';
const OPERATOR='o'.repeat(40);
const BRIDGE='b'.repeat(40);
const OTP='t'.repeat(40);

async function withoutNetwork(run){
 const original=globalThis.fetch,calls=[];
 globalThis.fetch=async (...args)=>{calls.push(String(args[0]?.url||args[0]));throw new Error('network disabled in test');};
 try{return {result:await run(),calls};}finally{globalThis.fetch=original;}
}

test('binding-host helpers accept only private *.internal hostnames',()=>{
 for(const host of ['chuck-automation.internal','chuck.internal','CHUCK.INTERNAL'])
  assert.equal(isServiceBindingHost(host),true,host);
 for(const host of ['chuck-automation.injindiaops.workers.dev','internal','chuck.internal.example.com','evil-internal','','chuck..internal'])
  assert.equal(isServiceBindingHost(host),false,host);
 for(const path of ['/internal/lynx-otp/deliver','/internal/lynx-admin/apply','/internal/lynx-pm/outcome','/internal/lynx-campaigns/v1/enqueue'])
  assert.equal(isServiceBindingOnlyPath(path),true,path);
 for(const path of ['/internal/intelligence/backfill','/slack/events','/'])
  assert.equal(isServiceBindingOnlyPath(path),false,path);
});

test('public hostname never reaches LYNX bridges, even with valid tokens',async()=>{
 const env={
  LYNX_OTP_DISPATCH_ENABLED:'true',LYNX_OTP_DISPATCH_TOKEN:OTP,SLACK_BOT_TOKEN:'xoxb-'+'1'.repeat(20),
  CHUCK_LYNX_PM_WORKFLOWS_ENABLED:'true',CHUCK_LYNX_ADMIN_BRIDGE_ENABLED:'true',LYNX_ADMIN_BRIDGE_TOKEN:BRIDGE,
  CHUCK_CAMPAIGN_SLACK_ENABLED:'true',LYNX_CAMPAIGN_SLACK_BRIDGE_TOKEN:'c'.repeat(40)
 };
 const headers={'content-type':'application/json','x-lynx-otp-dispatch':OTP,'x-lynx-admin-internal':BRIDGE,
  authorization:'Bearer '+BRIDGE,'x-chuck-campaign-bridge':'c'.repeat(40)};
 for(const path of ['/internal/lynx-otp/deliver','/internal/lynx-admin/preview','/internal/lynx-pm/outcome','/internal/lynx-campaigns/v1/enqueue']){
  const {result,calls}=await withoutNetwork(()=>handleRequest(new Request(PUBLIC+path,{method:'POST',headers,body:'{}'}),env,{}));
  assert.equal(result.status,404,path);
  assert.deepEqual(await result.json(),{error:'Not found'},path);
  assert.equal(calls.length,0,path);
 }
});

test('service-binding hostname still reaches LYNX bridges unchanged',async()=>{
 const pm=await handleRequest(new Request(BINDING+'/internal/lynx-pm/outcome',{method:'POST',
  headers:{'content-type':'application/json',authorization:'Bearer wrong'},body:'{}'}),
  {CHUCK_LYNX_PM_WORKFLOWS_ENABLED:'true',LYNX_ADMIN_BRIDGE_TOKEN:BRIDGE},{});
 assert.equal(pm.status,403);
 assert.match((await pm.json()).error,/authentication required/);

 const otp=await handleRequest(new Request(BINDING+'/internal/lynx-otp/deliver',{method:'POST',
  headers:{'content-type':'text/plain','x-lynx-otp-dispatch':OTP},body:'x'}),
  {LYNX_OTP_DISPATCH_ENABLED:'true',LYNX_OTP_DISPATCH_TOKEN:OTP,SLACK_BOT_TOKEN:'xoxb-'+'1'.repeat(20)},{});
 assert.equal(otp.status,400);

 const campaign=await handleRequest(new Request('https://chuck.internal/internal/lynx-campaigns/v1/enqueue',{method:'GET'}),{},{});
 assert.notDeepEqual(await campaign.json(),{error:'Not found'});
});

test('operator intelligence routes stay reachable on the public hostname behind their token',async()=>{
 const response=await handleRequest(new Request(PUBLIC+'/internal/intelligence/check-slack',{method:'POST'}),
  {CHUCK_INTEL_ADMIN_TOKEN:OPERATOR},{});
 assert.equal(response.status,403);
 assert.equal((await response.json()).error,'Unauthorized.');
});

test('public status page exposes liveness only',async()=>{
 const response=await handleRequest(new Request(PUBLIC+'/'),{SLACK_BOT_TOKEN:'x',GOOGLE_DRIVE_FOLDER_ID:'folder'},{});
 assert.equal(response.status,200);
 const body=await response.json();
 assert.deepEqual(Object.keys(body).sort(),['name','phase','status','version']);
 assert.equal(body.status,'online');
 assert.equal(typeof body.phase,'number');
});

test('legacy QFR diagnostics require the operator token and never call out otherwise',async()=>{
 const env={CHUCK_INTEL_ADMIN_TOKEN:OPERATOR,CHUCK_QBO_DB_PRIMARY_ENABLED:'true'};
 for(const path of ['/diagnostics/truth?refresh=1','/diagnostics/qfr','/test/qfr?refresh=true']){
  for(const authorization of [undefined,'Bearer wrong','Bearer '+OPERATOR.slice(1),OPERATOR]){
   const headers=authorization?{authorization}:{};
   const {result,calls}=await withoutNetwork(()=>handleRequest(new Request(PUBLIC+path,{headers}),env,{}));
   assert.equal(result.status,404,path+' '+authorization);
   assert.equal(calls.length,0,path+' '+authorization);
  }
 }
 const short=await handleRequest(new Request(PUBLIC+'/diagnostics/truth',{headers:{authorization:'Bearer short'}}),
  {CHUCK_INTEL_ADMIN_TOKEN:'short'},{});
 assert.equal(short.status,404);
 const {result}=await withoutNetwork(()=>handleRequest(new Request(PUBLIC+'/diagnostics/truth',
  {headers:{authorization:'Bearer '+OPERATOR}}),env,{}));
 assert.equal(result.status,200);
 assert.equal((await result.json()).truth.success,false);
});

test('operator token comparison rejects missing, short and mismatched secrets',()=>{
 const req=value=>new Request(PUBLIC+'/',{headers:value?{authorization:value}:{}});
 assert.equal(hasOperatorToken(req('Bearer '+OPERATOR),{CHUCK_INTEL_ADMIN_TOKEN:OPERATOR}),true);
 assert.equal(hasOperatorToken(req('Bearer '+OPERATOR),{}),false);
 assert.equal(hasOperatorToken(req('Bearer '+OPERATOR+'x'),{CHUCK_INTEL_ADMIN_TOKEN:OPERATOR}),false);
 assert.equal(hasOperatorToken(req(OPERATOR),{CHUCK_INTEL_ADMIN_TOKEN:OPERATOR}),false);
 assert.equal(hasOperatorToken(req('Bearer abc'),{CHUCK_INTEL_ADMIN_TOKEN:'abc'}),false);
});
