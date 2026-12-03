// Compact Slack publication. Do not create a mention from a directory name.
const oneLine=(value,max)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,max).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export function formatCompactSdrUpdate(row,task,sdrName,ownerName=''){
 const t=task||{};
 const first='*'+oneLine(row.response_id,24)+' | '+oneLine(row.account,90)+' × '+oneLine(row.company_name,100)+' | '+oneLine(t.call_result,40).replace(/_/g,' ')+'*';
 const delegated=t.assigned_member_id&&t.completed_by_member_id&&t.assigned_member_id!==t.completed_by_member_id;
 const who=delegated?'ATL '+oneLine(sdrName||'(name unavailable)',90)+' on behalf of SDR '+oneLine(ownerName||'(name unavailable)',90):oneLine(sdrName||'SDR (name unavailable)',90);
 const second=who+' · '+oneLine(t.followup_stage||'MANUAL',24)+' · '+oneLine([row.actual_date,row.meeting_time,row.time_zone].filter(Boolean).join(' '),100)+' | '+oneLine(t.notes||'No additional notes.',220);
 return first+'\n'+second;
}
