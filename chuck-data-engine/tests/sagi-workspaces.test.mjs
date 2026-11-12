import test from 'node:test';
import assert from 'node:assert/strict';
import {SAGI_WORKSPACES, loadSagiWorkspaceKeys, credentialCoverage} from '../src/features/sagi/workspaceConfig.js';
import {probeSagiWorkspaces} from '../src/features/sagi/workspaceProbe.js';

const keyOf = (i) => 'fake-test-only-key-'+String(i).padStart(40,'0');
const secret = () => JSON.stringify(Object.fromEntries(SAGI_WORKSPACES.map((item,i)=>[item.label,keyOf(i)]) ));

test('manifest covers 33 unique configured workspaces, including all unmapped SAGI workspaces',()=>{
 assert.equal(SAGI_WORKSPACES.length,33);
 assert.equal(new Set(SAGI_WORKSPACES.map(x=>x.label.toLowerCase())).size,33);
 for(const label of ['SAGI_Bremer','Sagi_Pacrim','Sagi_Tennesse','SAGI_precisioner','Sagi_Cmdt']){
  assert(SAGI_WORKSPACES.some(x=>x.label===label),label);
 }
 assert.deepEqual([...new Set(SAGI_WORKSPACES.map(x=>x.workflowGroup))].sort(),['WF1','WF2','WF3']);
});

test('secret resolver accepts 33 exact label-key matches without exposing key values in coverage',()=>{
 const keys=loadSagiWorkspaceKeys(secret());
 assert.equal(keys.size,33);
 assert.equal(keys.get('SAGI_Bremer'),keyOf(0));
 const report=credentialCoverage(secret());
 assert.deepEqual({total:report.total,present:report.present,missing:report.missing,unexpected:report.unexpected,duplicateValues:report.duplicateValues},{total:33,present:33,missing:0,unexpected:0,duplicateValues:0});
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
 const result=await probeSagiWorkspaces({secretJson:secret(),fetchPage:fake,batchSize:33,pauseMs:0});
 assert.equal(result.totalWorkspaces,33);
 assert.equal(result.tested,33);
 assert.equal(result.ok,33);
 assert.equal(result.failed,0);
 assert.equal(result.results.length,33);
 assert.equal(calls.length,33);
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
