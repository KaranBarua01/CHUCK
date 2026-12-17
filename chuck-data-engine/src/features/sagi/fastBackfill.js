/**
 * TEMPORARY accelerated SAGI historical import on the existing Data Engine.
 *
 * Uses the same 500-call, 15-page maximum per workspace as the 18:00-01:00
 * IST scheduled reconciler. This does NOT expand the approved historical cap.
 *
 * At most 12 workspaces per fast tick and 2 concurrent SAGI requests. Reuses
 * the per-workspace checkpoint/lease and idempotent D1 UPSERTs from backfill.
 * Avoids repeated 429/error calls and expires automatically, even if the
 * temporary Cloudflare trigger is not immediately removed.
 */
import {SAGI_WORKSPACES,loadAvailableSagiWorkspaceKeys} from './workspaceConfig.js';
import {fetchSagiCallPage} from './callsClient.js';
import {SAGI_BACKFILL_STATE_SCHEMA,backfillOneWorkspace} from './backfill.js';

export const SAGI_FAST_BACKFILL_CRON='*/2 * * * *';
export const SAGI_FAST_BACKFILL_EXPIRY_UTC='2026-11-14T06:00:00.000Z';
const MAX_WORKSPACES_PER_TICK=12;
const MAX_CONCURRENCY=2;
const COOLDOWN_MS={error:10*60*1000,rate_limited:30*60*1000,running:20*60*1000};
const toEpoch=stamp=>{
 if(!stamp||typeof stamp!=='string')return 0;
 const parsed=Date.parse(stamp.includes('T')?stamp:stamp.replace(' ','T')+'Z');
 return Number.isFinite(parsed)?parsed:0;
};
const errorCode=e=>{
 const code=e instanceof Error?e.message:'';
 return /^SAGI_(?:[A-Z_]+|HTTP_[0-9]{3})$/.test(code)?code:'SAGI_FAST_IMPORT_FAILED';
};

/**
 * Favor never-attempted workspaces, then oldest recent attempt. A failed
 * workspace cannot monopolize all ticks or starve healthy workspaces.
 */
export function chooseFastBackfillTargets(states,nowMs,{maxWorkspaces=MAX_WORKSPACES_PER_TICK}={}){
 if(!Array.isArray(states)||!Number.isSafeInteger(nowMs)||
    !Number.isInteger(maxWorkspaces)||maxWorkspaces<1||maxWorkspaces>12)
  throw Error('SAGI_FAST_INVALID_SELECTION');
 const byName=new Map(states.map(x=>[x.workspace_label,x]));
 const active=SAGI_WORKSPACES.map((workspace,index)=>{
  const st=byName.get(workspace.label);
  return {workspace,index,phase:st?.phase||'pending',attempted:toEpoch(st?.last_attempt_at_utc)};
 }).filter(x=>{
  if(x.phase==='complete'||x.phase==='capped')return false;
  const cooldown=COOLDOWN_MS[x.phase]||0;
  return !cooldown||!x.attempted||nowMs-x.attempted>=cooldown;
 }).sort((a,b)=>(a.attempted-b.attempted)||(a.index-b.index));
 return active.slice(0,maxWorkspaces).map(x=>x.workspace);
}

export async function runFastSagiBackfill(env,{
 fetchPage=fetchSagiCallPage,
 runOne=backfillOneWorkspace,
 nowMs=Date.now(),
 maxWorkspaces=MAX_WORKSPACES_PER_TICK,
 concurrency=MAX_CONCURRENCY
}={}){
 if(String(env?.SAGI_FAST_BACKFILL_ENABLED||'')!=='true'||
    String(env?.SAGI_BACKFILL_ENABLED||'')!=='true')
  return {status:'disabled'};
 if(!Number.isSafeInteger(nowMs)||nowMs>=Date.parse(SAGI_FAST_BACKFILL_EXPIRY_UTC))
  return {status:'expired'};
 if(!Number.isInteger(concurrency)||concurrency<1||concurrency>2)
  throw Error('SAGI_FAST_INVALID_CONCURRENCY');
 const db=env?.CHUCK_DATA_DB;
 if(!db?.prepare||!db?.batch)throw Error('SAGI_D1_UNAVAILABLE');
 // Ensure progress table exists even if the regular 18:00 hourly job has not
 // executed. The user may also have created this identical table in D1 Studio.
 await db.prepare(SAGI_BACKFILL_STATE_SCHEMA).run();
 const result=await db.prepare(
  "SELECT workspace_label,phase,last_attempt_at_utc FROM sagi_backfill_state WHERE instr(workspace_label,':')=0"
 ).all();
 const states=Array.isArray(result?.results)?result.results:[];
 const completed=states.filter(x=>x.phase==='complete'||x.phase==='capped').length;
 if(completed===SAGI_WORKSPACES.length)
  return {status:'complete',attempted:0,completed};
 const targets=chooseFastBackfillTargets(states,nowMs,{maxWorkspaces});
 if(!targets.length)
  return {status:'cooldown',attempted:0,completed};
 const {keys}=loadAvailableSagiWorkspaceKeys(env);
 const counts={attempted:0,stored:0,completed:0,resized:0,locked:0,failed:0,rateLimited:false};
 for(let start=0;start<targets.length;start+=concurrency){
  const batch=targets.slice(start,start+concurrency);
  const reports=await Promise.all(batch.map(async target=>{
   try{return await runOne(env,{
    workspace:target.label,apiKey:keys.get(target.label),
    client:target.label==='SAGI_Bremer'?'Bremer':null,fetchPage
   });}catch(e){return {workspace:target.label,status:'error',code:errorCode(e)};}
  }));
  for(const r of reports){
   counts.attempted++;
   counts.stored+=Number.isSafeInteger(r.seen)?r.seen:0;
   if(r.status==='complete'||r.status==='capped')counts.completed++;
   if(r.status==='resized')counts.resized++;
   if(r.status==='locked')counts.locked++;
   if(r.status==='error'||r.status==='rate_limited')counts.failed++;
   if(r.status==='rate_limited'||r.code==='SAGI_HTTP_429')counts.rateLimited=true;
  }
  // A provider 429 terminates this tick; do not issue remaining requests.
  if(counts.rateLimited)break;
 }
 return {schema:'SAGI_FAST_BACKFILL/v1',
  status:counts.rateLimited?'rate_limited':counts.failed?'partial_failure':'progress',
  ...counts};
}
