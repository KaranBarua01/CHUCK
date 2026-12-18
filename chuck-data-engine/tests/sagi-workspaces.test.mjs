import test from 'node:test';
import assert from 'node:assert/strict';
import {SAGI_WORKSPACES, loadSagiWorkspaceKeys, credentialCoverage, workspaceSecretName, loadSagiWorkspaceKeysFromEnv, credentialCoverageFromEnv} from '../src/features/sagi/workspaceConfig.js';
import {probeSagiWorkspaces} from '../src/features/sagi/workspaceProbe.js';

const keyOf = (i) => 'fake-test-only-key-'+String(i).padStart(40,'0');
const secret = () => JSON.stringify(Object.fromEntries(SAGI_WORKSPACES.map((item,i)=>[item.label,keyOf(i)]) ));

test('manifest covers 38 unique configured workspaces, including all unmapped SAGI workspaces',()=>{
 assert.equal(SAGI_WORKSPACES.length,38);
 assert.equal(new Set(SAGI_WORKSPACES.map(x=>x.label.toLowerCase())).size,SAGI_WORKSPACES.length);
 for(const label of ['SAGI_Bremer','Sagi_Pacrim','Sagi_Tennesse','SAGI_precisioner','Sagi_Cmdt','Sagi_Integrity_Rotational_Molding','Sagi_Duramold','Sagi_Radii','Sagi_Frey&Weiss','Sagi_Laser_Manufacturing']){
  assert(SAGI_WORKSPACES.some(x=>x.label===label),label);
 }
 assert.deepEqual([...new Set(SAGI_WORKSPACES.map(x=>x.workflowGroup))].sort(),['Unassigned','WF1','WF2','WF3']);
});

test('secret resolver accepts 33 exact label-key matches without exposing key values in coverage',()=>{
 const keys=loadSagiWorkspaceKeys(secret());
 assert.equal(keys.size,SAGI_WORKSPACES.length);
 assert.equal(keys.get('SAGI_Bremer'),keyOf(0));
 const report=credentialCoverage(secret());
 assert.deepEqual({total:report.total,present:report.present,missing:report.missing,unexpected:report.unexpected,duplicateValues:report.duplicateValues},{total:SAGI_WORKSPACES.length,present:SAGI_WORKSPACES.length,missing:0,unexpected:0,duplicateValues:0});
 assert(!JSON.stringify(report).includes(keyOf(0)));
});

test('secret resolver blocks missing, unknown, mismatched or duplicate credentials',()=>{
 const v=JSON.parse(secret());
 delete v.SAGI_Bremer;
 assert.throws(()=>loadSagiWorkspaceKeys(JSON.stringify(v)),/SAGI_SECRET_INCOMPLETE/);
 v.SAGI_Bremer=keyOf(0);v.SAGI_HACKER='never-allowed';
 assert.throws(()=>loadSagiWorkspaceKeys(JSON.stringify(v)),/SAGI_SECRET_UNKNOWN_WORKSPACE/);
 delete v.SAGI_HACKER;
 v[SAGI_WORKSPACES[1].label]=v.SAGI_Bremer;
 assert.throws(()=>loadSagiWorkspaceKeys(JSON.stringify(v)),/SAGI_SECRET_DUPLICATE_KEY/);
 assert.throws(()=>loadSagiWorkspaceKeys('{bad json'),/SAGI_SECRET_INVALID_JSON/);
 assert.throws(()=>loadSagiWorkspaceKeys(''),/SAGI_SECRET_MISSING/);
});

test('33-workspace probe returns only anonymous status summaries, not API keys or call records',async()=>{
 const calls=[];
 const fake=async ({apiKey,page,pageSize})=>{
  calls.push({apiKey,page,pageSize});
  return {page,total:13,requestedPageSize:pageSize,invalidRecords:0,calls:[{callId:'1',workspaceId:'421',sdrName:'Test Sensitive Name',direction:'outbound',disposition:'Unmarked'}]};
 };
 const result=await probeSagiWorkspaces({secretJson:secret(),fetchPage:fake,batchSize:SAGI_WORKSPACES.length,pauseMs:0});
 assert.equal(result.totalWorkspaces,SAGI_WORKSPACES.length);
 assert.equal(result.tested,SAGI_WORKSPACES.length);
 assert.equal(result.ok,SAGI_WORKSPACES.length);
 assert.equal(result.failed,0);
 assert.equal(result.results.length,SAGI_WORKSPACES.length);
 assert.equal(calls.length,SAGI_WORKSPACES.length);
 assert(calls.every(c=>c.page===1&&c.pageSize===2));
 assert(!JSON.stringify(result).includes('Sensitive'));
 assert(!JSON.stringify(result).includes(keyOf(0)));
 assert(result.results.every(x=>x.status==='connected'&&x.outboundOnPage===1));
});

test('probe supports bounded batches so 33 API calls need not run in one Worker request',async()=>{
 let n=0;
 const fake=async ()=>{n++;return {page:1,total:0,requestedPageSize:2,invalidRecords:0,calls:[]}};
 const r=await probeSagiWorkspaces({secretJson:secret(),fetchPage:fake,offset:10,batchSize:5,pauseMs:0});
 assert.equal(r.tested,5);
 assert.equal(n,5);
 assert.equal(r.nextOffset,15);
 assert.equal(r.results[0].workspace,SAGI_WORKSPACES[10].label);
 assert.throws(()=>probeSagiWorkspaces({secretJson:secret(),offset:-1}),/SAGI_INVALID_OFFSET/);
});

test('probe short-circuits on provider 429 and does not hammer remaining workspaces',async()=>{
 let n=0;
 const fake=async()=>{n++;throw new Error('SAGI_HTTP_429')};
 const result=await probeSagiWorkspaces({secretJson:secret(),fetchPage:fake,batchSize:10,pauseMs:0});
 assert.equal(n,1);
 assert.equal(result.rateLimited,true);
 assert.equal(result.tested,1);
 assert.equal(result.nextOffset,0);
 assert.equal(result.failed,1);
 assert.equal(result.results[0].status,'rate_limited');
});

test('probe masks arbitrary failures and never logs secrets, response bodies or user names',async()=>{
 const fake=async()=>{throw new Error('sensitive-name '+keyOf(0))};
 const result=await probeSagiWorkspaces({secretJson:secret(),fetchPage:fake,batchSize:1,pauseMs:0});
 assert.equal(result.failed,1);
 assert.equal(result.results[0].status,'error');
 assert.equal(result.results[0].errorCode,'SAGI_PROBE_FAILED');
 assert(!JSON.stringify(result).includes(keyOf(0)));
});

function individualSecrets(){
 const env=Object.create(null);
 for(let i=0;i<SAGI_WORKSPACES.length;i++){
  const label=SAGI_WORKSPACES[i].label;
  env[workspaceSecretName(label)]=keyOf(i);
 }
 return env;
}

test('individual Cloudflare secret names match the Windows bulk uploader for all 33 accounts',()=>{
 const expected=new Map([
  ['SAGI_Bremer','SAGI_BREMER_API_KEY'],
  ['Sagi_E&M','SAGI_E_M_API_KEY'],
  ['Sagi_Pro-con','SAGI_PRO_CON_API_KEY'],
  ['Sagi_Magic metal','SAGI_MAGIC_METAL_API_KEY'],
  ['Sagi_Cmdt','SAGI_CMDT_API_KEY'],
  ['SAGI_Focal_Point','SAGI_FOCAL_POINT_API_KEY']
 ]);
 for(const [label,name] of expected)assert.equal(workspaceSecretName(label),name);
 const names=SAGI_WORKSPACES.map(x=>workspaceSecretName(x.label));
 assert.equal(names.length,SAGI_WORKSPACES.length);
 assert.equal(new Set(names).size,SAGI_WORKSPACES.length);
 assert.throws(()=>workspaceSecretName('SAGI_Unknown'),/SAGI_SECRET_UNKNOWN_WORKSPACE/);
});

test('CHUCK resolves all 33 individually uploaded Worker secrets without a JSON bundle',()=>{
 const env=individualSecrets();
 const resolved=loadSagiWorkspaceKeysFromEnv(env);
 assert.equal(resolved.size,SAGI_WORKSPACES.length);
 assert.equal(resolved.get('SAGI_Bremer'),keyOf(0));
 assert.equal(resolved.get('Sagi_Cmdt'),keyOf(SAGI_WORKSPACES.findIndex(x=>x.label==='Sagi_Cmdt')));
 assert.deepEqual(credentialCoverageFromEnv(env),{
  total:SAGI_WORKSPACES.length,present:SAGI_WORKSPACES.length,missing:0,unexpected:0,duplicateValues:0
 });
 assert(!JSON.stringify(credentialCoverageFromEnv(env)).includes(keyOf(0)));
});

test('CHUCK does not silently mix partial individual keys or use an obsolete JSON bundle',()=>{
 const env=individualSecrets();
 env.SAGI_WORKSPACE_KEYS_JSON=secret();
 delete env.SAGI_BREMER_API_KEY;
 assert.throws(()=>loadSagiWorkspaceKeysFromEnv(env),/SAGI_SECRET_INCOMPLETE/);
 env.SAGI_BREMER_API_KEY=keyOf(0);
 env.SAGI_EQUIMIN_API_KEY=keyOf(0);
 assert.throws(()=>loadSagiWorkspaceKeysFromEnv(env),/SAGI_SECRET_DUPLICATE_KEY/);
 assert.equal(loadSagiWorkspaceKeysFromEnv({SAGI_WORKSPACE_KEYS_JSON:secret()}).size,SAGI_WORKSPACES.length);
 assert.throws(()=>loadSagiWorkspaceKeysFromEnv({}),/SAGI_SECRET_MISSING/);
});

test('read-only SAGI probe accepts Cloudflare Worker env secrets directly',async()=>{
 const seen=[];
 const probe=await probeSagiWorkspaces({env:individualSecrets(),batchSize:1,pauseMs:0,
  fetchPage:async ({apiKey,page,pageSize})=>{
   seen.push({apiKey,page,pageSize});
   return {page,total:1,requestedPageSize:2,invalidRecords:0,
    calls:[{callId:'800',workspaceId:'42203',sdrName:'Hidden',direction:'outbound',disposition:'No Answer'}]};
  }});
 assert.equal(seen[0].apiKey,keyOf(0));
 assert.equal(seen[0].pageSize,2);
 assert.equal(probe.ok,1);
 assert.equal(probe.results[0].workspace,'SAGI_Bremer');
 assert(!JSON.stringify(probe).includes(keyOf(0)));
 assert(!JSON.stringify(probe).includes('Hidden'));
});
