/**
 * All-workspace hourly SAGI reconciliation. Only CHUCK's private Worker
 * contacts SAGI; no per-workspace public API or extra D1 database is created.
 *
 * Cloudflare UTC 12:30–19:30 = 18:00–01:00 Asia/Kolkata (8 daily runs).
 */
import {SAGI_WORKSPACES,loadAvailableSagiWorkspaceKeys} from './workspaceConfig.js';
import {fetchSagiCallPage} from './callsClient.js';
import {syncSagiWorkspace} from './ingest.js';
import {runSagiBackfillBatch} from './backfill.js';

export const SAGI_HOURLY_CRON='30 12-19 * * *';
// Calling continues until about 14:00-15:00 CT (20:00-21:00 UTC in winter), after
// the last hourly run. Kept as a separate trigger so the existing one never changes.
export const SAGI_LATE_CRON='30 20,21 * * *';
export const SAGI_SYNC_CRONS=Object.freeze(new Set([SAGI_HOURLY_CRON,SAGI_LATE_CRON]));
export const SAGI_IST_HOURS=Object.freeze([18,19,20,21,22,23,0,1,2,3]);
const positive=(n,max)=>Number.isSafeInteger(n)&&n>=1&&n<=max;
const safeError=error=>{
 const code=error instanceof Error?error.message:'';
 return /^SAGI_(?:[A-Z_]+|HTTP_[0-9]{3})$/.test(code)?code:'SAGI_SYNC_ERROR';
};

/** A complete pass attempts all 33 workspaces unless the provider rate limits us. */
export async function syncAllSagiWorkspaces(env,{
 fetchPage=fetchSagiCallPage,concurrency=3,pageSize=50,maxPages=3,
 workspaces=SAGI_WORKSPACES
}={}){
 if(String(env?.SAGI_SYNC_ENABLED||'')!=='true')
  return {status:'disabled',attempted:0,total:SAGI_WORKSPACES.length};
 if(!env?.CHUCK_DATA_DB?.prepare||!env.CHUCK_DATA_DB.batch)throw Error('SAGI_D1_UNAVAILABLE');
 if(!positive(concurrency,4)||!positive(pageSize,50)||!positive(maxPages,5)||maxPages<2)
  throw Error('SAGI_INVALID_LIMIT');
 if(!Array.isArray(workspaces)||workspaces.some(w=>
   !w||typeof w.label!=='string'||!SAGI_WORKSPACES.some(allowed=>allowed.label===w.label))||
   new Set(workspaces.map(w=>w.label)).size!==workspaces.length)throw Error('SAGI_INVALID_WORKSPACES');
 const {keys}=loadAvailableSagiWorkspaceKeys(env);
 const totals={total:workspaces.length,attempted:0,success:0,partial:0,locked:0,failed:0,skipped:0,rateLimited:false};
 const results=[];
 // A configured workspace without a usable secret is skipped alone (labels only in the report).
 for(const w of workspaces)if(!keys.has(w.label)){
  totals.skipped++;results.push({workspace:w.label,status:'skipped_missing_key'});
 }
 const runnable=workspaces.filter(w=>keys.has(w.label));
 for(let i=0;i<runnable.length;i+=concurrency){
  // At most four concurrent SAGI calls; each workspace has its own D1 cursor.
  const targets=runnable.slice(i,i+concurrency);
  const settled=await Promise.all(targets.map(async target=>{
   const workspace=target.label;
   try{
    const result=await syncSagiWorkspace(env,{
     workspace,apiKey:keys.get(workspace),fetchPage,
     pageSize,maxPages,recentPages:Math.min(2,maxPages-1),
     // Only Bremer's label has been explicitly verified; never invent the
     // other 32 client-account relationships, including 3 unlinked.
     client:workspace==='SAGI_Bremer'?'Bremer':null
    });
    return {workspace,status:result.status};
   }catch(e){return {workspace,status:'error',code:safeError(e)};}
  }));
  for(const row of settled){
   totals.attempted++;
   if(row.status==='success')totals.success++;
   else if(row.status==='partial')totals.partial++;
   else if(row.status==='locked')totals.locked++;
   else totals.failed++;
   if(row.code==='SAGI_HTTP_429')totals.rateLimited=true;
   // Only labels and coarse status codes, never API keys, call rows or SDR names.
   results.push(row);
  }
  // Avoid a stampede when SAGI requests a throttle. Already-started requests
  // in the current small batch may settle, but no further batches are launched.
  if(totals.rateLimited)break;
 }
 return {
  schema:'SAGI_SCHEDULED_SYNC/v1',
  status:totals.rateLimited?'rate_limited':totals.failed?'partial_failure':
   totals.skipped?'completed_with_skips':'completed',
  ...totals,results
 };
}

/** Exact cron dispatch. Other existing CHUCK cron events are unaffected. */
export async function runScheduledSagi(event,env,options={}){
 if(!SAGI_SYNC_CRONS.has(event?.cron))
  return {status:'ignored'};
 if(String(env?.SAGI_BACKFILL_ENABLED||'')==='true'){
  const report=await runSagiBackfillBatch(env,options);
  if(report.rateLimited)return report;
  // Completed workspaces immediately resume hourly recency reconciliation,
  // while unfinished workspaces continue historical backfill independently.
  const ready=new Set(report.readyWorkspaceLabels||[]);
  if(!ready.size)return report;
  const sorted=options.fetchPage||((args)=>fetchSagiCallPage({
   ...args,sortBy:'call_date',sortOrder:'desc'
  }));
  const recency=await syncAllSagiWorkspaces(env,{
   ...options,fetchPage:sorted,
   workspaces:SAGI_WORKSPACES.filter(w=>ready.has(w.label))
  });
  if(report.status==='ready_for_incremental')return recency;
  return {...report,incrementalAttempted:recency.attempted,
    incrementalFailed:recency.failed};
 }
 return syncAllSagiWorkspaces(env,options);
}
