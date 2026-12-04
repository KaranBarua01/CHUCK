// Both writers use the same small state transition, without modifying SDR call slots.
export function mergeDiscrepancy(previous,next,now=new Date().toISOString()){
 if(!next){
  if(!previous)return null;
  if(previous.status!=='OPEN')return previous;
  return {...previous,status:'RESOLVED',resolution:'EVIDENCE_CHANGED',resolved_at_utc:now,delivery_status:'PENDING'};
 }
 if(previous?.key===next.key)return previous;
 return {...next,status:'OPEN',opened_at_utc:now,delivery_status:'PENDING',delivery_attempts:0,
  slack_ts:previous?.slack_ts||null,delivery_pm:null};
}
export const pmFinished=r=>Boolean(r.pm_update_date_utc)||Number(r.is_show)===1||Number(r.is_no_show)===1||
 Number(r.is_cancelled)===1||[r.verdict,r.canonical_status].some(v=>/^(show|no show|declined|cancelled|canceled)$/i.test(String(v||'').trim()));
