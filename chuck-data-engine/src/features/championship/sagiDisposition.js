/**
 * CHUCK Championship Step 07: deterministic, coverage-aware SAGI disposition taxonomy.
 * This normalizes SOURCE LABELS ONLY; no category proves a booked meeting,
 * successful prospect engagement, opportunity linkage or conversion.
 * Novel values are UNKNOWN and are counted, never silently dropped.
 */
export const SAGI_DISPOSITION_RULES='SAGI_DISPOSITION_V1_2026_11_18';
export const SAGI_BUCKETS=Object.freeze([
 'NO_RESPONSE','VOICEMAIL','CONNECTED_OR_ENGAGED','NOT_INTERESTED',
 'WRONG_CONTACT','INVALID_NUMBER','CALLBACK_REQUEST','UNKNOWN'
]);
const alias=new Map();
function add(group,labels){for(const s of labels)alias.set(s,group)}
add('NO_RESPONSE',['no answer','busy']);
add('VOICEMAIL',['voicemail','voice mail']);
add('CONNECTED_OR_ENGAGED',['connected','interested','presentation','presentations','meeting']);
add('NOT_INTERESTED',['not interested','not intrested']);
add('WRONG_CONTACT',['not the right person','not the correct person','not the right peron','not right person']);
add('INVALID_NUMBER',['wrong number','not in service','not in servioce',
 'no longer in service','no longer in services','number not in use']);
add('CALLBACK_REQUEST',['call back later','call back','callback requested']);
const normalize=x=>typeof x==='string'?x.trim().toLowerCase().replace(/\s+/g,' '):'';
export function classifySagiDisposition(value){
 const key=normalize(value);
 const bucket=alias.get(key)||'UNKNOWN';
 return Object.freeze({bucket,known:bucket!=='UNKNOWN'});
}
export function summarizeSagiBuckets(groups){
 const byBucket=Object.fromEntries(SAGI_BUCKETS.map(k=>[k,0]));
 let total=0;
 for(const row of groups){
  const n=Number(row.n);
  if(!Number.isSafeInteger(n)||n<0)throw Error('INVALID_SAGI_AGGREGATE');
  const key=classifySagiDisposition(row.disposition).bucket;
  byBucket[key]+=n;total+=n;
  if(!Number.isSafeInteger(total))throw Error('SAGI_AGGREGATE_OVERFLOW');
 }
 const known=total-byBucket.UNKNOWN;
 return Object.freeze({
  rulesVersion:SAGI_DISPOSITION_RULES,
  outboundCalls:total,knownDispositionCalls:known,
  unknownDispositionCalls:byBucket.UNKNOWN,
  outcomeCoveragePercent:total?Math.round(known*1000/total)/10:null,
  // The word 'connected' in a SAGI disposition is not a verified QBO.
  verifiedCallToQboLinkage:false,conversionRate:null,
  buckets:Object.freeze(byBucket)
 });
}
