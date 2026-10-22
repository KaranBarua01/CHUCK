import test from 'node:test';
import assert from 'node:assert/strict';
import {runBremerPilot} from '../scripts/mi-01-bremer-pilot.mjs';

const rootTs='1700000000.123456';
const hash='a'.repeat(64);
const graphHash='b'.repeat(64);
const reportHash='c'.repeat(64);
const meetingId='cb_'+'d'.repeat(40);
const graphJob='cg_'+'e'.repeat(40);
const strategyJob='sj_'+'f'.repeat(40);
const token='t'.repeat(48);
const ready={ok:true,engineBound:true,archiveBound:true,databaseBound:true,
 autoProcessingEnabled:false,globalCollectionEnabled:false,rulesetVersion:'1.0.0'};
const preview={ok:true,status:'eligible',clientId:'bremer',sourceHash:hash,sourceMessages:2};
function fakeService(overrides={}){
 const calls=[],counts={};
 const values={
  'check-processor':ready,
  'pilot-preview':preview,
  'pilot-process':{ok:true,status:'processed',meetingId,clientId:'bremer',
    sourceHash:hash,sourceVersion:1,rulesetVersion:'1.0.0',
    coverage:{source_line_count:20,accounted_line_count:20}},
  'pilot-collect':{ok:true,status:'created',meetingId,clientId:'bremer',sourceMessages:2},
  'connected-start':{ok:true,status:'created',jobId:graphJob},
  'connected-advance':[{ok:true,status:'part_saved'},{ok:true,status:'published',
    jobId:graphJob,graphHash}],
  'connected-read':{ok:true,status:'current',graphHash,sourceCount:1},
  'strategy-start':{ok:true,status:'created',jobId:strategyJob},
  'strategy-advance':[{ok:true,status:'assessment_saved'},
    {ok:true,status:'published',reportHash,assessmentCount:2}],
  'strategy-read':{ok:true,status:'current',graphHash,reportHash,assessmentCount:2}
 };
 const service={...values,...overrides};
 return {calls,fetch:async (url,options)=>{
   const route=new URL(url).pathname.split('/').at(-1);
   calls.push({route,method:options.method,body:JSON.parse(options.body),
     bearer:options.headers.authorization});
   const raw=service[route],i=counts[route]??0;
   counts[route]=i+1;
   const value=Array.isArray(raw)?raw[Math.min(i,raw.length-1)]:raw;
   if(!value)return Response.json({ok:false,error:'UNEXPECTED_ROUTE'}, {status:404});
   return Response.json(value, {status: value.ok===false ? 409:200});
 }};
}
test('MI-01 preflight only checks processor and previews eligible source',async()=>{
 const s=fakeService();
 const receipt=await runBremerPilot({mode:'preflight',rootTs,token,fetchImpl:s.fetch});
 assert.deepEqual(s.calls.map(c=>c.route),['check-processor','pilot-preview']);
 assert(s.calls.every(c=>c.method==='POST'&&c.bearer==='Bearer '+token));
 assert.equal(receipt.status,'eligible');
 assert.equal(receipt.sourceHash,hash);
 assert.equal(receipt.sourceMessages,2);
 assert(!JSON.stringify(receipt).includes(token));
});
test('MI-01 rejects auto-enabled processor before touching a meeting',async()=>{
 const s=fakeService({'check-processor':{...ready,autoProcessingEnabled:true}});
 await assert.rejects(runBremerPilot({mode:'process',rootTs,token,fetchImpl:s.fetch}),
  /AUTOMATIC_PROCESSING_MUST_BE_OFF/);
 assert.deepEqual(s.calls.map(x=>x.route),['check-processor']);
});
test('MI-01 rejects cross-client preview with no write',async()=>{
 const s=fakeService({'pilot-preview':{...preview,clientId:'other'}});
 await assert.rejects(runBremerPilot({mode:'process',rootTs,token,fetchImpl:s.fetch}),
  /NOT_APPROVED_BREMER_SOURCE/);
 assert.deepEqual(s.calls.map(x=>x.route),['check-processor','pilot-preview']);
});
test('MI-01 process uses approved fresh hash and publishes connected graph',async()=>{
 const s=fakeService();
 const receipt=await runBremerPilot({mode:'process',rootTs,token,fetchImpl:s.fetch});
 assert.equal(receipt.status,'current');
 assert.equal(receipt.meetingId,meetingId);
 assert.equal(receipt.graphHash,graphHash);
 assert.equal(receipt.coverage.accounted_line_count,20);
 assert.deepEqual(s.calls.map(x=>x.route),
 ['check-processor','pilot-preview','pilot-process','connected-start',
 'connected-advance','connected-advance','connected-read']);
 assert.deepEqual(s.calls.find(x=>x.route==='pilot-process').body,
  {rootTs,expectedHash:hash});
 assert.deepEqual(s.calls.find(x=>x.route==='connected-start').body,
  {sources:[{meetingId,expectedHash:hash}]});
 assert(!s.calls.some(x=>x.route.startsWith('strategy-')));
});
test('MI-01 strategy uses existing published graph without new source collection',async()=>{
 const s=fakeService();
 const receipt=await runBremerPilot({mode:'strategy',token,fetchImpl:s.fetch});
 assert.equal(receipt.status,'current');
 assert.equal(receipt.reportHash,reportHash);
 assert.equal(receipt.assessmentCount,2);
 assert.deepEqual(s.calls.map(x=>x.route),
  ['check-processor','connected-read','strategy-start','strategy-advance',
    'strategy-advance','strategy-read']);
 assert.deepEqual(s.calls.find(x=>x.route==='strategy-start').body,
  {expectedGraphHash:graphHash});
});
test('MI-01 never proceeds after invalid root or short token',async()=>{
 const s=fakeService();
 await assert.rejects(runBremerPilot({mode:'process',rootTs:'abc',token,fetchImpl:s.fetch}),
  /INVALID_ROOT_TS/);
 await assert.rejects(runBremerPilot({mode:'preflight',rootTs,token:'bad',fetchImpl:s.fetch}),
  /ADMIN_TOKEN_NOT_CONFIGURED/);
 assert.equal(s.calls.length,0);
});

test('MI-01 accepts the actual processed status from production',async()=>{
 const s=fakeService();
 const result=await runBremerPilot({mode:'process',rootTs,token,fetchImpl:s.fetch});
 assert.equal(result.processingStatus,'processed');
 assert.equal(result.status,'current');
});
test('MI-01 full mode processes one archived meeting, then its own verified graph',async()=>{
 const s=fakeService();
 const result=await runBremerPilot({mode:'full',rootTs,token,fetchImpl:s.fetch});
 assert.equal(result.graphHash,graphHash);
 assert.equal(result.reportHash,reportHash);
 assert.equal(result.assessmentCount,2);
 assert.deepEqual(s.calls.map(x=>x.route),[
  'check-processor','pilot-preview','pilot-process','connected-start',
  'connected-advance','connected-advance','connected-read',
  'connected-read','strategy-start','strategy-advance','strategy-advance','strategy-read'
 ]);
 assert.deepEqual(s.calls.find(x=>x.route==='strategy-start').body,
  {expectedGraphHash:graphHash});
 assert(!s.calls.some(x=>x.route==='pilot-collect'));
});
test('MI-01 explicitly selected archive-full pins and collects only the selected source',async()=>{
 const s=fakeService();
 const result=await runBremerPilot({mode:'archive-full',rootTs,token,fetchImpl:s.fetch});
 assert.equal(result.archiveStatus,'created');
 assert.equal(result.reportHash,reportHash);
 assert.deepEqual(s.calls.slice(0,4).map(x=>x.route),[
  'check-processor','pilot-preview','pilot-collect','pilot-process'
 ]);
 assert.deepEqual(s.calls.find(x=>x.route==='pilot-collect').body,{
  rootTs,expectedHash:hash
 });
 assert(s.calls.every(x=>x.body?.rootTs===undefined||x.body.rootTs===rootTs));
});
test('MI-01 archive-full does not write when source is not approved Bremer evidence',async()=>{
 const s=fakeService({'pilot-preview':{...preview,clientId:'other'}});
 await assert.rejects(runBremerPilot({mode:'archive-full',rootTs,token,fetchImpl:s.fetch}),
  /NOT_APPROVED_BREMER_SOURCE/);
 assert.deepEqual(s.calls.map(x=>x.route),['check-processor','pilot-preview']);
});
test('MI-01 strategy refuses a graph different from the processed selection',async()=>{
 const s=fakeService();
 await assert.rejects(runBremerPilot({mode:'strategy',expectedGraphHash:'0'.repeat(64),token,fetchImpl:s.fetch}),
  /GRAPH_CHANGED_BEFORE_STRATEGY/);
 assert.deepEqual(s.calls.map(x=>x.route),['check-processor','connected-read']);
});
test('MI-01 fails when published strategic report and read-back hash differ',async()=>{
 const s=fakeService({'strategy-read':{ok:true,status:'current',
  graphHash,reportHash:'0'.repeat(64),assessmentCount:2}});
 await assert.rejects(runBremerPilot({mode:'full',rootTs,token,fetchImpl:s.fetch}),
  /STRATEGY_REPORT_HASH_MISMATCH/);
});

test('MI-01 archive-full must not process a different meeting than the archive result',async()=>{
 const s=fakeService({'pilot-collect':{ok:true,status:'created',
  meetingId:'cb_'+'0'.repeat(40),clientId:'bremer',sourceMessages:2}});
 await assert.rejects(runBremerPilot({mode:'archive-full',rootTs,token,fetchImpl:s.fetch}),
  /ARCHIVED_MEETING_ID_MISMATCH/);
 assert(!s.calls.some(x=>x.route==='connected-start'));
});
