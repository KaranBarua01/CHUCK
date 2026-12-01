// QBO identity rules: historical A1/A2/... and CHQ-* records NEVER change.
// Future Slack Meeting/NDA/RFQ submissions share a YYMMDD-n sequence based on
// the form's QBO business date. Historical A-series identities remain valid.
// Identity shape validates only syntax; never use it to infer source ownership.
import {isIntegerDatedMeetingRid} from './integerRid.js';
export const isASeriesRid=value=>/^A[1-9][0-9]{0,14}$/.test(String(value||''));

const DATED_MEETING_RID=/^([0-9]{2})([0-9]{2})([0-9]{2})-([1-9][0-9]{0,14})$/;
const validIsoDate=date=>{
 if(!/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(String(date||'')))return false;
 const value=new Date(date+'T00:00:00.000Z');
 return Number.isFinite(value.getTime())&&value.toISOString().slice(0,10)===date;
};
export function datedMeetingPrefix(bookedDate){
 if(!validIsoDate(bookedDate))throw Error('Invalid booked date for YYMMDD Meeting Response ID');
 return bookedDate.slice(2,4)+bookedDate.slice(5,7)+bookedDate.slice(8,10);
}
export const isDatedMeetingRid=value=>{
 const match=DATED_MEETING_RID.exec(String(value||''));
 return Boolean(match&&validIsoDate('20'+match[1]+'-'+match[2]+'-'+match[3]));
};
export const isChuckMeetingRid=value=>isASeriesRid(value)||isDatedMeetingRid(value)||isIntegerDatedMeetingRid(value)||(/^250314[0-9]{2}$/.test(String(value??''))&&Number(value)>25031400);
export const isQboIntakeRid=value=>isChuckMeetingRid(value)||
 /^CHQ-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value||''));
export const qboIdLabel=value=>isChuckMeetingRid(value)?'Response ID':'CHUCK ID';

// D1 batch transactions serially update the same existing sequence row
// BEFORE inserting a QBO. A unique submission_key prevents Slack retries from
// assigning a second ID; D1 rolls the entire batch back on errors.
export const QBO_RID_COUNTER_SQL="UPDATE qbo_rid_sequence "+
 "SET next_number=next_number+1,updated_at=? "+
 "WHERE series='A' AND next_number<9007199254740990";
export const qboRidExpression=()=>
 "(SELECT 'A'||CAST(next_number-1 AS TEXT) FROM qbo_rid_sequence WHERE series='A')";

// The existing A-series row also serializes new daily QBO allocations,
// WITHOUT consuming an A number or creating another sequence table/row.
export const QBO_DATED_RID_SERIAL_LOCK_SQL=
 "UPDATE qbo_rid_sequence SET updated_at=? WHERE series='A'";

// Every date has its OWN suffix sequence. Compute MAX from existing references
// inside the atomic D1 batch, under the sequence-row write lock. Check all
// three existing QBO ID stores; never reuse an orphaned source/projection ID.
export function qboDatedRidExpression(bookedDate){
 const prefix=datedMeetingPrefix(bookedDate);
 const query=(table,col)=>
   "SELECT CAST(SUBSTR("+col+",8) AS INTEGER) AS serial FROM "+table+
   " WHERE "+col+" GLOB '"+prefix+"-*'"+
   " AND SUBSTR("+col+",8) GLOB '[1-9]*'"+
   " AND SUBSTR("+col+",8) NOT GLOB '*[^0-9]*'"+
   " AND LENGTH(SUBSTR("+col+",8))<=15";
 return "(SELECT '"+prefix+"-'||CAST(1+COALESCE(MAX(serial),0) AS TEXT) FROM ("+
   [query('qbo_intake_submissions','response_id'),
    query('qbo_tracker_test','id'),
    query('qbo_records','id')].join(' UNION ALL ')+"))";
}
