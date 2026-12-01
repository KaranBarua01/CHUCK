// One-time enrollment confirmation only. This code cannot start a login,
// verify a login challenge or mint a session. Repair confirmation is a
// separate purpose, limited to owner-authorized missing employee login identities.
import {verifySdrSlackIdentity,verifyEmployeeSlackIdentity} from './sdrLoginProvisioning.js';
export const SDR_ENROLLMENT_TTL_MS=180000;
const ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const validEnrollmentCode=value=>typeof value==='string'&&/^ENR-[A-HJ-NP-Z2-9]{8}$/.test(value);
export const validRepairCode=value=>typeof value==='string'&&/^RPR-[A-HJ-NP-Z2-9]{8}$/.test(value);
const reject=(status,message)=>({status,body:{ok:false,error:message}});
const encode=new TextEncoder();
function generateCode(purpose){
 return (purpose==='repair'?'RPR-':'ENR-')+Array.from(crypto.getRandomValues(new Uint8Array(8)),b=>ALPHABET[b&31]).join('');
}
async function key(secret){
 if(typeof secret!=='string'||secret.length<32)throw Error('Enrollment signing unavailable');
 return crypto.subtle.importKey('raw',encode.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
const signed=(requestId,actor,member,hash,code,purpose='enrollment')=>encode.encode(JSON.stringify([purpose==='repair'?'LYNX_SDR_LOGIN_REPAIR_V1':'LYNX_SDR_ENROLLMENT_V1',requestId,actor,member,hash,code]));
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const unhex=value=>Uint8Array.from(value.match(/../g)||[],h=>parseInt(h,16));
async function enrollmentMac(secret,requestId,actor,member,hash,code,purpose){
 return hex(await crypto.subtle.sign('HMAC',await key(secret),signed(requestId,actor,member,hash,code,purpose)));
}
async function sendEnrollment(env,person,actor,code,fetcher,purpose){
 // No credential or Slack response is logged. Separate from the sign-in OTP
 // dispatch path: the confirmation token cannot be presented to login.
 const headers={Authorization:'Bearer '+env.SLACK_BOT_TOKEN,'Content-Type':'application/json'};
 const call=async(method,body)=>{
  const response=await fetcher('https://slack.com/api/'+method,{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(6000)});
  const data=await response.json();
  if(!response.ok||!data.ok)throw Error('Slack delivery unavailable');
  return data;
 };
 const opened=await call('conversations.open',{users:person.member_id});
 const channel=opened.channel;
 if(!channel||!/^D[A-Z0-9]+$/.test(channel.id||'')||channel.user&&channel.user!==person.member_id)
  throw Error('Slack DM unavailable');
 await call('chat.postMessage',{channel:channel.id,unfurl_links:false,unfurl_media:false,text:
  purpose==='repair'?
  'LYNX login access repair confirmation\nYour Super Admin <@'+actor+'> is requesting to restore missing ordinary employee login access for your existing employee record. '+
  'If you approve this repair, provide this repair-only confirmation code to that Super Admin for the Repair Login Access form:\n'+code+
  '\nThis code expires in 3 minutes, cannot sign in to your account, and cannot grant administrative privileges. Never share a LYNX sign-in OTP. If you did not request this repair, ignore this message and contact Super Admin.':
  'LYNX SDR registration confirmation\n'+
  'Your authorized onboarding manager <@'+actor+'> is registering you as an SDR. '+
  'If you agree to this registration, provide the following enrollment-only code to that manager for the Add SDR form:\n'+code+
  '\nThis code expires in 3 minutes and cannot sign in to your account. Never share a LYNX sign-in OTP. If you did not request this registration, ignore this message and contact your manager.'});
}
export async function startSdrEnrollment(env,{person,actor,requestId,hash,now=Date.now(),purpose='enrollment'},fetcher=fetch){
 const db=env.CHUCK_DATA_DB;
 const profile=await (purpose==='repair'?verifyEmployeeSlackIdentity:verifySdrSlackIdentity)(env,person,fetcher);
 if(!profile.ok)return reject(profile.status,profile.message);
 const member=person.member_id,code=generateCode(purpose),expires=now+SDR_ENROLLMENT_TTL_MS;
 const mac=await enrollmentMac(env.LYNX_ADMIN_BRIDGE_TOKEN,requestId,actor,member,hash,code,purpose);
 // Atomic per-target cooldown and caps; failed sends count too, preventing abuse.
 const inserted=await db.prepare(
  'INSERT INTO lynx_sdr_enrollment_challenges(request_id,actor_member_id,member_id,payload_hash,code_mac,issued_ms,expires_ms,attempts_left,delivered) '+
  'SELECT ?,?,?,?,?,?,?,5,0 WHERE NOT EXISTS (SELECT 1 FROM lynx_sdr_enrollment_challenges WHERE member_id=? AND issued_ms>?) '+
  'AND (SELECT COUNT(*) FROM lynx_sdr_enrollment_challenges WHERE member_id=? AND issued_ms>?)<5 '+
  'AND (SELECT COUNT(*) FROM lynx_sdr_enrollment_challenges WHERE actor_member_id=? AND issued_ms>?)<20 '+
  'ON CONFLICT(request_id) DO NOTHING'
 ).bind(requestId,actor,member,hash,mac,now,expires,member,now-60000,member,now-3600000,actor,now-3600000).run();
 if(Number(inserted.meta?.changes)!==1)return reject(429,'Enrollment code was recently requested. Wait one minute before requesting another.');
 try{
  await sendEnrollment(env,person,actor,code,fetcher,purpose);
  const marked=await db.prepare('UPDATE lynx_sdr_enrollment_challenges SET delivered=1 WHERE request_id=? AND consumed_ms IS NULL AND delivered=0').bind(requestId).run();
  if(Number(marked.meta?.changes)!==1)throw Error('Enrollment delivery state unavailable');
 }catch{return reject(503,purpose==='repair'?'The repair code could not be delivered. No login access was changed; retry after one minute.':'The enrollment code could not be delivered. No employee was created; retry after one minute.');}
 // Only transient challenges are pruned; registration/audit records are untouched.
 try{await db.prepare('DELETE FROM lynx_sdr_enrollment_challenges WHERE request_id IN (SELECT request_id FROM lynx_sdr_enrollment_challenges WHERE expires_ms<? LIMIT 1000)').bind(now-7*86400000).run()}catch{/* optional expiry cleanup */}
 return {status:200,body:{ok:true,...(purpose==='repair'?{repairCodeSent:true}:{enrollmentCodeSent:true}),expiresInSeconds:180}};
}
export async function checkSdrEnrollment(env,{requestId,actor,member,hash,code,now,purpose='enrollment'}){
 if(purpose==='repair'?!validRepairCode(code):!validEnrollmentCode(code))return reject(400,purpose==='repair'?'Enter the repair-only code sent to the existing employee.':'Enter the enrollment-only code sent to the new SDR.');
 const db=env.CHUCK_DATA_DB;
 const row=await db.prepare('SELECT code_mac,attempts_left FROM lynx_sdr_enrollment_challenges WHERE request_id=? AND actor_member_id=? AND member_id=? AND payload_hash=? AND delivered=1 AND consumed_ms IS NULL AND expires_ms>? AND attempts_left>0').bind(requestId,actor,member,hash,now).first();
 if(!row||!/^[0-9a-f]{64}$/.test(row.code_mac))return reject(409,purpose==='repair'?'Repair code expired, used, or invalidated. Review and request a new code.':'Enrollment code expired, used, or invalidated. Review and request a new code.');
 const matched=await crypto.subtle.verify('HMAC',await key(env.LYNX_ADMIN_BRIDGE_TOKEN),unhex(row.code_mac),signed(requestId,actor,member,hash,code,purpose));
 if(!matched){
  await db.prepare('UPDATE lynx_sdr_enrollment_challenges SET attempts_left=attempts_left-1 WHERE request_id=? AND actor_member_id=? AND member_id=? AND payload_hash=? AND delivered=1 AND consumed_ms IS NULL AND expires_ms>? AND attempts_left>0').bind(requestId,actor,member,hash,now).run();
  return reject(409,purpose==='repair'?'Incorrect repair code. Check the code or request a new one.':'Incorrect enrollment code. Check the code or request a new one.');
 }
 return {status:200,body:{ok:true},mac:row.code_mac};
}
export function consumeSdrEnrollmentStatements(db,{requestId,actor,member,hash,mac,now}){
 // In the SAME business transaction. A race, exhausted attempts or replay
 // aborts the entire registration; a failed business write leaves code unused.
 return [
  db.prepare('UPDATE lynx_sdr_enrollment_challenges SET consumed_ms=? WHERE request_id=? AND actor_member_id=? AND member_id=? AND payload_hash=? AND code_mac=? AND delivered=1 AND consumed_ms IS NULL AND expires_ms>? AND attempts_left>0').bind(now,requestId,actor,member,hash,mac,now),
  db.prepare('INSERT INTO lynx_admin_mapping_write_guard(request_id,step,guard) VALUES(?,?,changes())').bind(requestId,'sdr_enrollment_code')
 ];
}
