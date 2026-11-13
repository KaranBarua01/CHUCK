/**
 * TEMPORARY emergency one-shot. Uses the deployed Bremer secret and remote D1
 * service binding, never GitHub's deploy-only Cloudflare token.
 *
 * Fetch only the first two validated calls (the existing diagnostic page),
 * write them through the normal idempotent writer, and permanently skip
 * subsequent minute ticks. Return history cursor to page 1 so the regular
 * 50-row hourly sync can backfill from the beginning.
 */
import {syncSagiWorkspace} from './ingest.js';

const WORKSPACE='SAGI_Bremer';
export async function runBremerFirstPageOnce(env,{sync=syncSagiWorkspace}={}){
 if(String(env?.SAGI_BREMER_ONE_SHOT_ENABLED||'')!=='true')return {status:'disabled'};
 const db=env?.CHUCK_DATA_DB;
 if(!db?.prepare||!db?.batch)throw Error('SAGI_D1_UNAVAILABLE');
 // Avoid any overwrite if the hourly pipeline or an earlier test succeeded.
 const existing=await db.prepare(
  'SELECT COUNT(*) AS n FROM sagi_call_logs WHERE workspace_label=?'
 ).bind(WORKSPACE).first();
 if(Number(existing?.n||0)>0)return {status:'already_has_data',stored:Number(existing.n)};
 const prior=await db.prepare(
  'SELECT last_attempt_at_utc FROM sagi_sync_state WHERE workspace_label=?'
 ).bind(WORKSPACE).first();
 // One attempt only, even if the API fails. Investigate before any retry.
 if(prior?.last_attempt_at_utc)return {status:'already_attempted'};
 const result=await sync(env,{
  workspace:WORKSPACE,client:'Bremer',apiKey:env.SAGI_BREMER_API_KEY,
  pageSize:2,maxPages:1,recentPages:0
 });
 if(result.status==='partial'||result.status==='success'){
  // A 2-row pilot is NOT a completed backfill: hourly size-50 ingestion must
  // start again from page 1. Retain real partial status and last-attempt audit.
  await db.prepare("UPDATE sagi_sync_state SET cursor='1' WHERE workspace_label=?")
   .bind(WORKSPACE).run();
  const after=await db.prepare(
   'SELECT COUNT(*) AS n FROM sagi_call_logs WHERE workspace_label=?'
  ).bind(WORKSPACE).first();
  if(Number(after?.n||0)<2)throw Error('SAGI_D1_VERIFY_FAILED');
  return {status:'verified',stored:Number(after.n)};
 }
 return {status:result.status};
}
