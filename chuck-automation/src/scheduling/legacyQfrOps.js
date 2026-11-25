// QFR -> Ops: only publish accepted, source-verified NDA/RFQ after a
// successful authoritative QFR refresh. Never publish EOD preview records,
// modify historical IDs, or synthesize approvals.
import {postSlackMessage} from '../integrations/slack/client.js';
const START='2026-11-25';
const clean=v=>String(v??'').trim();
const safe=v=>clean(v).replace(/[<>\r\n\t]/g,' ').slice(0,400);
const key='QFR_OPS_HANDOFF';
const path='$.'+key;

export function legacyOpsCard(row){
  if(!/^\d{1,15}$/.test(clean(row?.id))||!['NDA','RFQ'].includes(row?.qbo)||
     !/^20\d{2}-\d{2}-\d{2}$/.test(row?.booked_date||'')||
     !clean(row?.account)||!clean(row?.company_name))return '';
  return '*'+row.qbo+' — QFR Ops Handoff*\n'+
    '*Response ID:* '+safe(row.id)+'\n'+
    '*Client:* '+safe(row.account)+'\n'+
    '*Company:* '+safe(row.company_name)+'\n'+
    '*Prospect:* '+safe(row.prospect_name||'Not provided')+'\n'+
    '*Received Date:* '+safe(row.booked_date)+'\n'+
    '*Source:* Legacy QFR (verified refresh)\n'+
    '*OS update:* Not confirmed by this handoff';
}
async function stableId(id){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('qfr-ops:'+id)));
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const h=[...bytes.slice(0,16)].map(x=>x.toString(16).padStart(2,'0')).join('');
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}
const stamp=()=>new Date().toISOString();
const resultsOf=r=>Array.isArray(r?.results)?r.results:[];
async function replaceReceipt(db,row,oldValue,value){
  const updated=await db.prepare(
    "UPDATE qbo_records SET workflow_delivery_json=json_set(workflow_delivery_json,?,json(?)) "+
    "WHERE id=? AND refresh_run_id=? AND workflow_delivery_json=?")
    .bind(path,JSON.stringify(value),row.id,row.refresh_run_id,oldValue).run();
  return Number(updated?.meta?.changes??0)===1;
}
// The legacy card is not a Meeting and never needs TL approval.
// Only the first successful post writes SENT. Ambiguous failures remain
// CLAIMED (manual reconciliation) rather than risking a duplicate.
export async function deliverVerifiedLegacyQfrOps(env,runId,{post=postSlackMessage,limit=12,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
  const db=env?.CHUCK_DATA_DB,dest=clean(env?.CHUCK_QBO_OPS_CHANNEL_ID);
  if(!db?.prepare||!/^C[A-Z0-9]{8,}$/.test(dest))
    return {status:'disabled',reason:'D1 or Ops destination unavailable'};
  if(!/^(?:SCHEDULE_|MANUAL_)[0-9A-Za-z_]+$/.test(clean(runId)))
    return {status:'invalid-refresh-run'};
  const q=await db.prepare(
    "SELECT q.id,q.qbo,q.account,q.company_name,q.prospect_name,q.booked_date,q.refresh_run_id,"+
    "q.workflow_delivery_json FROM qbo_records q "+
    "LEFT JOIN qbo_admin_archives a ON a.record_id=q.id AND a.restored_at IS NULL "+
    "WHERE q.refresh_run_id=? AND q.record_type='NonMeeting' "+
    "AND q.qbo IN ('NDA','RFQ') AND q.booked_date>=? AND a.record_id IS NULL "+
    "AND (json_extract(q.workflow_delivery_json,'$.QFR_OPS_HANDOFF.status') IS NULL "+
    "OR json_extract(q.workflow_delivery_json,'$.QFR_OPS_HANDOFF.status')='FAILED') "+
    "ORDER BY q.booked_date,q.id LIMIT ?"
  ).bind(runId,START,Math.min(40,Math.max(1,Math.trunc(limit)||40))).all();
  let sent=0,failed=0,skipped=0,attempts=0;
  for(const row of resultsOf(q)){
    const card=legacyOpsCard(row);
    if(!card){skipped++;continue;}
    const before=clean(row.workflow_delivery_json)||'{}';
    const claim={status:'CLAIMED',at:stamp(),destination:dest};
    if(!await replaceReceipt(db,row,before,claim)){skipped++;continue;}
    try{
      if(attempts++)await pause(1150); // Slack channel posting rate limit
      const posted=await post(env.SLACK_BOT_TOKEN,dest,card,{clientMsgId:await stableId(row.id)});
      if(!/^\d+\.\d+$/.test(clean(posted?.ts)))throw Error('Missing Slack delivery timestamp');
      const after=JSON.stringify({...JSON.parse(before),[key]:claim});
      if(!await replaceReceipt(db,row,after,{status:'SENT',at:stamp(),channel_id:dest,ts:posted.ts}))
        throw Error('Ops receipt persistence failed; manual reconciliation needed');
      sent++;
    }catch(error){
      // Explicit Slack rejection means no post was delivered; permit a later
      // retry. Network ambiguity remains CLAIMED until manual reconciliation.
      const safeRetry=error?.status===429||['ratelimited','channel_not_found','not_in_channel'].includes(error?.slackError);
      if(safeRetry){
        const claimed=JSON.stringify({...JSON.parse(before),[key]:claim});
        await replaceReceipt(db,row,claimed,{status:'FAILED',at:stamp(),reason:clean(error?.slackError||error?.message).slice(0,100)});
      }
      console.error('QFR Ops handoff requires reconciliation',{id:row.id,reason:clean(error?.message||error).slice(0,120)});
      failed++; // Uncertain Slack outcomes must not be blindly retried.
    }
  }
  return {status:'processed',sent,failed,skipped};
}
