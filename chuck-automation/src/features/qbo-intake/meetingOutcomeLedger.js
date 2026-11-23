// Canonical QFR PM outcome ledger is embedded in qbo_activity; original source
// SQL lives only in the isolated Node legacy test fixture module.
import {readTwoTableQfrOutcomeHistory,readTwoTableQfrOutcomeAttempt,saveTwoTableQfrMeetingOutcome} from './twoTableQfrOutcome.js';
const clean=x=>String(x??'').trim();
export const legacyOutcomeLedgerEnabled=env=>String(env?.CHUCK_QFR_MEETING_OUTCOME_LEDGER_ENABLED||'').toLowerCase()==='true';
export const legacyAttemptKey=row=>{
 const key=['qfr',clean(row?.actual_date),clean(row?.meeting_time),clean(row?.time_zone)].join('|');
 if(key.length>180||key.length<12)throw Error('Invalid QFR meeting attempt identity');
 return key;
};
const compat=env=>typeof CHUCK_QBO_CANONICAL_BUILD==='undefined' && String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true';
export async function readLegacyOutcomeHistory(env,row,options={}){
 if(compat(env))return (await import('./meetingOutcomeLedger.compat.js')).readLegacyOutcomeHistory(env,row,options);
 return readTwoTableQfrOutcomeHistory(env,row,options);
}
export async function readLegacyOutcomeAttempt(env,row){
 if(compat(env))return (await import('./meetingOutcomeLedger.compat.js')).readLegacyOutcomeAttempt(env,row);
 return readTwoTableQfrOutcomeAttempt(env,row);
}
export async function saveLegacyMeetingOutcome(env,options){
 if(compat(env))return (await import('./meetingOutcomeLedger.compat.js')).saveLegacyMeetingOutcome(env,options);
 return saveTwoTableQfrMeetingOutcome(env,options);
}
