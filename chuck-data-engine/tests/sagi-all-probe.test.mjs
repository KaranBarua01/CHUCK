import test from 'node:test';
import assert from 'node:assert/strict';
import {SAGI_WORKSPACES} from '../src/features/sagi/workspaceConfig.js';
import {runAllSagiWorkspaceProbes} from '../scripts/sagi/probe_all_workspaces.mjs';
const secret=JSON.stringify(Object.fromEntries(SAGI_WORKSPACES.map((x,i)=>[x.label,'test-'+String(i).padStart(40,'0')])));

test('operator probe walks all 33 and yields only safe rollup, no data or credentials',async()=>{
 let pages=0;
 const data=await runAllSagiWorkspaceProbes({secretJson:secret,pauseMs:0,fetchPage:async()=>{
  pages++;return {page:1,total:17,requestedPageSize:2,invalidRecords:0,calls:[{callId:'123',workspaceId:'444',sdrName:'Private Person',direction:'outbound',disposition:'Connected'}]};
 }});
 assert.equal(data.totalWorkspaces,SAGI_WORKSPACES.length);assert.equal(data.checked,SAGI_WORKSPACES.length);
 assert.equal(data.connected,SAGI_WORKSPACES.length);assert.equal(pages,SAGI_WORKSPACES.length);
 assert.equal(data.summary.length,SAGI_WORKSPACES.length);
 assert(!JSON.stringify(data).includes('Private Person'));
 assert(!JSON.stringify(data).includes('test-'+String(0).padStart(40,'0')));
});

test('operator probe stops after 429 and reports position to resume later',async()=>{
 let n=0;
 const data=await runAllSagiWorkspaceProbes({secretJson:secret,pauseMs:0,fetchPage:async()=>{
  n++;throw new Error('SAGI_HTTP_429');
 }});
 assert.equal(n,1);assert.equal(data.rateLimited,true);
 assert.equal(data.checked,1);assert.equal(data.nextOffset,0);
});
