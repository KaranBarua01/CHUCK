// Post-cutover allocator. Only use after integer-key schema exists.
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
 // permanent reservations in the master and archive tables.
 // Exhaustion returns 0, rejected by the migrated positive-ID CHECK constraint.
 return "(SELECT CASE WHEN COALESCE(MAX(rid),"+lower+")<"+upper+" THEN COALESCE(MAX(rid),"+lower+")+1 ELSE 0 END FROM ("+
  'SELECT id AS rid FROM qbo_records UNION ALL SELECT record_id AS rid FROM qbo_admin_archives'+
  ") WHERE typeof(rid)='integer' AND rid BETWEEN "+(lower+1)+" AND "+upper+")";
}

// Deterministic compatibility for old references. Do not use this to identify
// source systems or to grant access. Always resolve the result against a real
// canonical row and apply the existing permission checks.
export function canonicalIntegerResponseId(value) {
 const text=String(value??'').trim();
 let m=/^o([1-9][0-9]*)$/i.exec(text);
 if(m){
  const n=Number(m[1]);
  if(!Number.isSafeInteger(n)||n>1287)return null;
  const d=new Date(Date.UTC(2025,2,1+Math.floor((n-1)/99)));
  const prefix=d.toISOString().slice(2,10).replace(/-/g,'');
  return Number(prefix+String(1+(n-1)%99).padStart(2,'0'));
 }
 m=/^a([1-9][0-9]*)$/i.exec(text);
 if(m){const n=Number(m[1]);return n<=99?25031400+n:null;}
 m=/^([0-9]{6})-([1-9][0-9]*)$/.exec(text);
 if(m){
  const n=Number(m[2]),p=m[1];
  if(n>999)return null;
  try{integerDatePrefix('20'+p.slice(0,2)+'-'+p.slice(2,4)+'-'+p.slice(4,6));}
  catch{return null;}
  return Number(p+String(n).padStart(3,'0'));
 }
 const n=Number(text);
 return /^[1-9][0-9]*$/.test(text)&&Number.isSafeInteger(n)?n:null;
}

export const integerResponseIdsEnabled=env=>String(env?.CHUCK_INTEGER_RESPONSE_IDS_ENABLED||'').toLowerCase()==='true';
// Use only on the gated post-migration runtime. The DB column is INTEGER;
// strings are retained at Slack/API boundaries, which require string values.
export const responseIdForStorage=(env,value)=>integerResponseIdsEnabled(env)
 ? String(canonicalIntegerResponseId(value)??'') : String(value??'').trim();

// Discover the canonical storage type at request entry; no extra flag or table
// must be switched at cutover. Never mutate the shared Worker environment.
export async function withIntegerResponseIdMode(env) {
 if(!env?.CHUCK_DATA_DB?.prepare)return env;
 try {
  const row=await env.CHUCK_DATA_DB.prepare('SELECT typeof(id) AS id_type FROM qbo_records LIMIT 1').first();
  return {...env,CHUCK_INTEGER_RESPONSE_IDS_ENABLED:row?.id_type==='integer'?'true':'false'};
 } catch {return env;}
}
