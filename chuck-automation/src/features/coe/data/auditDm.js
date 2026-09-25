import { openSlackDM, postSlackMessage } from '../../../integrations/slack/client.js';
export async function sendCoeDataJobAuditDm(env,job={}){
  if(!env?.SLACK_BOT_TOKEN)return;
  const user=String(env.COE_DATA_AUDIT_USER_ID||job.requester_slack_id||job.requesterSlackId||'').trim(); if(!user)return;
  const dm=await openSlackDM(env.SLACK_BOT_TOKEN,user); const channel=String(typeof dm==='string'?dm:(dm?.channel?.id||dm?.channelId||dm?.id||'')).trim(); if(!channel)return;
  const text=[`COE Data Job: ${job.job_id||job.jobId||'Unknown'}`,`Command: ${job.command||'Unknown'}`,job.source_file?`Source: ${job.source_file}`:'',job.workbook_name?`Workbook: ${job.workbook_name}`:'',`Rows: total ${n(job.total_rows)} | matched ${n(job.matched_rows)} | inserted ${n(job.inserted_rows)} | updated ${n(job.updated_rows)} | skipped ${n(job.skipped_rows)} | failed ${n(job.failed_rows)}`,`Batches: ${n(job.completed_batches)}/${n(job.total_batches)}`,`Estimated writes: ${n(job.estimated_write_units)}`,`Status: ${job.status||'UNKNOWN'}`,job.error_message?`Error: ${String(job.error_message).slice(0,300)}`:''].filter(Boolean).join('\n');
  return postSlackMessage(env.SLACK_BOT_TOKEN,channel,text);
}
function n(v){const x=Number(v||0);return Number.isFinite(x)?Math.max(0,Math.trunc(x)):0;}
