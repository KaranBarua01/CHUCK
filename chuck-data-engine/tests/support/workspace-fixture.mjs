import {R2Mock} from './workspace-r2.mjs';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import clientWorker from '../../../chuck-client-intelligence/src/worker.mjs';
import dataWorker from '../../src/data-engine-worker.js';
import {collectBremerEvidence} from '../../src/features/intelligence/evidenceArchive.js';
import {startConnectedJob,advanceConnectedJob} from '../../src/features/intelligence/connectedIntelligence.js';
import {startStrategyJob,advanceStrategyJob,readStrategyMemory} from '../../src/features/intelligence/strategyMemory.js';
const sql=readFileSync(new URL('../../migrations/inj-cb-001-evidence-archive.sql',import.meta.url),'utf8');
const workspaceId='T0AGTJJ2562',channelId='C0BMTE5G97D';
const bridgeToken='x'.repeat(64),adminToken='a'.repeat(64);
function fixture(i){
 const rootTs=String(1792077475+i*1000)+'.664159',
  replyTs=String(1792077475+i*1000)+'.790929';
 const identity={workspaceId,channelId,rootTs};
 return {identity,root:{ts:rootTs,user:'U0B4Q20EP71',
  text:'*<https://circleback.ai/meetings/test|*Bremer <> Fictional Gearworks - Introduction*>*'},
  reply:{ts:replyTs,thread_ts:rootTs,user:'U0B4Q20EP71',bot_id:'B0B5ZPWUCBS',
   text:'*Overview*\n• Fictional Gearworks requires aluminum castings, '+(400+i)+' units per year\n'+
    '• Bremer can manufacture aluminum castings'}};
}
function setup(n=2){
 const db=new DatabaseSync(':memory:');db.exec(sql);
 const fixtures=Array.from({length:n},(_,i)=>fixture(i+1));
 const bucket=new R2Mock(),objects=bucket.objects,failWrites=new Set();
 const d1={
  prepare(query){return {bind(...params){return{
   first:async()=>db.prepare(query).get(...params),
   all:async()=>({results:db.prepare(query).all(...params)}),
   run:async()=>db.prepare(query).run(...params)
  };}};},
  async batch(stmts){db.exec('BEGIN');
   try{for(const x of stmts)await x.run();db.exec('COMMIT');}
   catch(e){db.exec('ROLLBACK');throw e;}
  }
 };
 const env={
  CHUCK_INTEL_DB:d1,CHUCK_CB_ARCHIVE:bucket,
  CHUCK_CLIENT_INTELLIGENCE:{fetch:req=>clientWorker.fetch(req)},
  CHUCK_INTEL_BRIDGE_TOKEN:bridgeToken,
  CHUCK_INTEL_ENABLED:'true',
  CHUCK_CB_EVIDENCE_ENABLED:'true',
  CHUCK_INTEL_PROCESS_ENABLED:'false',
  CHUCK_STRATEGY_PILOT_ENABLED:'false',
  SLACK_BOT_TOKEN:'mock'
 };
 const collector=async url=>{
  const ts=new URL(url).searchParams.get('ts');
  const f=fixtures.find(x=>x.identity.rootTs===ts);
  if(!f)throw Error('BAD_FIXTURE_TS');
  return Response.json({ok:true,messages:[f.root,f.reply],has_more:false,
   response_metadata:{next_cursor:''}});
 };
 const automation={
  DATA_ENGINE:{fetch:req=>dataWorker.fetch(req,env)},
  CHUCK_INTEL_BRIDGE_TOKEN:bridgeToken,
  CHUCK_INTEL_ADMIN_TOKEN:adminToken,
  CHUCK_STRATEGY_PILOT_ENABLED:'false',
  CHUCK_INTEL_ENABLED:'false',
  CHUCK_CB_EVIDENCE_ENABLED:'false',
  CHUCK_INTEL_PROCESS_ENABLED:'false'
 };
 return {db,objects,failWrites,bucket,env,automation,fixtures,collector};
}
async function archive(s){
 const sources=[];
 for(const f of s.fixtures){
  const result=await collectBremerEvidence(s.env,f.identity,{fetchImpl:s.collector});
  const row=s.db.prepare('SELECT id,thread_hash FROM intel_cb_meetings WHERE id=?')
   .get(result.meetingId);
  sources.push({meetingId:row.id,expectedHash:row.thread_hash});
 }
 s.env.CHUCK_INTEL_ENABLED='false';
 s.env.CHUCK_CB_EVIDENCE_ENABLED='false';
 return sources;
}
async function connected(s,sources){
 const job=await startConnectedJob(s.env,{sources});
 for(let n=0;n<50;n++){
  const step=await advanceConnectedJob(s.env,{jobId:job.jobId});
  if(step.status==='published'||step.status==='unchanged')
   return {...step,jobId:job.jobId};
 }
 throw Error('CONNECTED_FIXTURE_TIMEOUT');
}
async function ready(n=2,{selected}={}){
 const s=setup(n),sources=await archive(s);
 const cg=await connected(s,selected??sources);
 s.env.CHUCK_STRATEGY_PILOT_ENABLED='true';
 s.automation.CHUCK_STRATEGY_PILOT_ENABLED='true';
 return {...s,sources,graph:cg};
}
async function finish(s){
 const job=await startStrategyJob(s.env,{expectedGraphHash:s.graph.graphHash});
 for(let n=0;n<10;n++){
  const step=await advanceStrategyJob(s.env,{jobId:job.jobId});
  if(step.status==='published'||step.status==='unchanged')
   return {...step,jobId:job.jobId};
 }
 throw Error('STRATEGY_FIXTURE_TIMEOUT');
}
export async function readyWorkspace(){
 const s=await ready(1),report=await finish(s);
 const list=await readStrategyMemory(s.env,{}, {publishedRead:true});
 s.env.CHUCK_STRATEGY_PILOT_ENABLED='false';
 return {...s,report,assessmentId:list.items[0].id};
}
