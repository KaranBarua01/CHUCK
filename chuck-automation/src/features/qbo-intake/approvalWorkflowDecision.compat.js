// Node non-strict historical QBO approval tests only; not shipped in strict Worker.
export async function readLegacyDecision(env,row){
 const e=await env.CHUCK_DATA_DB.prepare("SELECT actor_member_id,details_json FROM qbo_intake_events WHERE event_id=? LIMIT 1")
  .bind('qbo-decision-v1:'+row.submission_id).first();
 if(!e)return null;
 try{return {actor:e.actor_member_id,audit:JSON.parse(e.details_json||'{}')}}catch{return null;}
}
