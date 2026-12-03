// Compact Slack publication. Do not create a mention from a directory name.
const oneLine=(value,max)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,max).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export function formatCompactSdrUpdate(row,task,sdrName){
 const t=task||{};
 const first='*'+oneLine(row.response_id,24)+' | '+oneLine(row.account,90)+' × '+oneLine(row.company_name,100)+' | '+oneLine(t.call_result,40).replace(/_/g,' ')+'*';
 const second=oneLine(sdrName||'SDR (name unavailable)',90)+' · '+oneLine(t.followup_stage||'MANUAL',24)+' · '+oneLine([row.actual_date,row.meeting_time,row.time_zone].filter(Boolean).join(' '),100)+' | '+oneLine(t.notes||'No additional notes.',220);
 return first+'\n'+second;
}
