// Post-cutover allocator. Only use after integer-key schema and alias ledger exist.
export function integerDatePrefix(bookedDate) {
 const date=String(bookedDate??'');
 if(!/^20[1-9][0-9]-[0-9]{2}-[0-9]{2}$/.test(date))throw Error('Invalid integer Response ID date');
 const d=new Date(date+'T00:00:00.000Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date)throw Error('Invalid integer Response ID date');
 return date.slice(2,4)+date.slice(5,7)+date.slice(8,10);
}
export function isIntegerDatedMeetingRid(value,bookedDate) {
 const text=String(value??'');
 if(!/^[1-9][0-9]{8}$/.test(text)||text.slice(6)==='000')return false;
 const prefix=text.slice(0,6);
 try {
  const parsed=integerDatePrefix('20'+prefix.slice(0,2)+'-'+prefix.slice(2,4)+'-'+prefix.slice(4,6));
  return parsed===prefix&&(bookedDate==null||integerDatePrefix(bookedDate)===prefix);
 } catch {return false;}
}
export function integerDatedRidExpression(bookedDate) {
 const lower=Number(integerDatePrefix(bookedDate))*1000,upper=lower+999;
 // The existing single INSERT transaction serializes MAX allocation. Check all
 // permanent reservations, including archives and the private migration ledger.
 // Exhaustion returns 0, rejected by the migrated positive-ID CHECK constraint.
 return "(SELECT CASE WHEN COALESCE(MAX(rid),"+lower+")<"+upper+" THEN COALESCE(MAX(rid),"+lower+")+1 ELSE 0 END FROM ("+
  'SELECT id AS rid FROM qbo_records UNION ALL SELECT record_id AS rid FROM qbo_admin_archives UNION ALL SELECT response_id AS rid FROM qbo_response_id_aliases'+
  ") WHERE typeof(rid)='integer' AND rid BETWEEN "+(lower+1)+" AND "+upper+")";
}
