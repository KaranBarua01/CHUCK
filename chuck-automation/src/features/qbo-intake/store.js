// Canonical production boundary for Slack Meeting, NDA and RFQ submissions.
// Historical non-strict unit fixtures use the isolated compatibility module.
import {savePendingQboTwoTables} from './twoTableIntakeStore.js';
export async function savePendingQboIntake(env,payload){
 if(typeof CHUCK_QBO_CANONICAL_BUILD==='undefined'&&
    String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true'){
  const compat=await import('./store.compat.js');
  return compat.savePendingQboIntake(env,payload);
 }
 return savePendingQboTwoTables(env,payload);
}
