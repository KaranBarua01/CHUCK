import {responseIdForStorage} from './integerRid.js';
// Minimal read-only canonical QBO Master projection. No legacy test tracker imports.
const clean=x=>String(x??'').trim();
export async function readQboProductionMirror(env,responseId){
 if(!env?.CHUCK_DATA_DB?.prepare)return null;
 return env.CHUCK_DATA_DB.prepare(
  "SELECT id,record_type,qbo,approved,is_approved,canonical_status,verdict,"+
  "meeting_datetime_ct,meeting_datetime_ist,refresh_run_id,updated_at "+
  "FROM qbo_records WHERE id=? LIMIT 1"
 ).bind(responseIdForStorage(env,responseId)).first();
}
