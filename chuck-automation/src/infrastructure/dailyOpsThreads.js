// Slack presentation only. One durable, serialized set of roots per CT day/channel.
import {postSlackMessage} from '../integrations/slack/client.js';
const titles=Object.freeze({sod:'🌅 SOD MEETING REPORT',approved:'📌 APPROVED MEETINGS',outcomes:'📋 MEETING OUTCOMES',eod:'📊 EOD MEETING REPORT'});
export const dailyOpsThreadsEnabled=(env,channel,date=opsBusinessDate())=>String(env?.CHUCK_OPS_DAILY_THREADS_ENABLED||'').toLowerCase()==='true'&&
  /^C[A-Z0-9]{8,}$/.test(String(channel||''))&&channel===String(env?.CHUCK_QBO_OPS_CHANNEL_ID||'')&&
  (!env?.CHUCK_OPS_DAILY_THREADS_START_CT||date>=env.CHUCK_OPS_DAILY_THREADS_START_CT);
export function opsBusinessDate(at=new Date()){
  const d=new Date(at);
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);
  return ['year','month','day'].map(k=>parts.find(p=>p.type===k).value).join('-');
}
export function dailyOpsTitle(kind,date){
  if(!Object.hasOwn(titles,kind)||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Invalid daily OPS thread');
  const d=new Date(date+'T12:00:00Z');
  if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==date)throw Error('Invalid OPS date');
  const label=new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'2-digit',month:'short',year:'numeric'}).format(d).toUpperCase();
  return '*'+titles[kind]+' — '+label+'* #'+date.slice(2).replaceAll('-','');
}
async function stableId(key){
  const h=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)));
  h[6]=(h[6]&15)|64;h[8]=(h[8]&63)|128;
  const s=Array.from(h.slice(0,16),v=>v.toString(16).padStart(2,'0')).join('');
  return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-');
}
// Called inside one per-day DO; callers serialize access. Persist each successful
// root before sending the next. An ambiguous network failure is not blindly
// replayed: preserve original message delivery via the caller's fallback.
export async function ensureDailyOpsRoots(storage,env,channel,date,post=postSlackMessage,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
  if(!dailyOpsThreadsEnabled(env,channel,date))throw Error('Daily OPS threads not enabled for destination');
  const roots={};
  let posted=false;
  for(const kind of Object.keys(titles)){
    const title=dailyOpsTitle(kind,date);
    const key='ops-root:'+channel+':'+date+':'+kind;
    const prior=await storage.get(key);
    if(prior?.ts){roots[kind]=prior.ts;continue;}
    if(prior?.pending)throw Error('Daily OPS root requires reconciliation: '+kind);
    if(posted)await pause(1100); // Slack channel posting rate: avoid a burst of four roots.
    await storage.put(key,{pending:true});
    try{
      const result=await post(env.SLACK_BOT_TOKEN,channel,title,{clientMsgId:await stableId(key)});
      if(!/^\d+\.\d+$/.test(String(result?.ts||'')))throw Error('Missing Slack root timestamp');
      await storage.put(key,{ts:result.ts});
      roots[kind]=result.ts;
      posted=true;
    }catch(error){
      // Slack explicitly rejected these requests; retry is safe on next event.
      if(error?.status===429||error?.slackError==='ratelimited'||(error?.slackError&&error.slackError!=='unknown_error'&&error.slackError!=='internal_error'&&error.slackError!=='fatal_error'))
        await storage.delete(key);
      throw error;
    }
  }
  return roots;
}
export async function getDailyOpsRoot(env,channel,kind,date=opsBusinessDate()){
  if(!dailyOpsThreadsEnabled(env,channel,date))return '';
  dailyOpsTitle(kind,date);
  const ns=env.CONVERSATION_STATE;
  if(!ns)throw Error('Daily OPS state binding missing');
  const name='chuck:ops-daily:v1:'+channel+':'+date;
  const stub=typeof ns.getByName==='function'?ns.getByName(name):ns.get(ns.idFromName(name));
  const response=await stub.fetch('https://runtime-state.local/infra/ops-daily-threads',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({channel,date})
  });
  const data=await response.json();
  if(!response.ok||!data?.roots?.[kind])throw Error('Daily OPS roots unavailable');
  return data.roots[kind];
}
// Keep the existing notification destination and delivery semantics on failure.
export async function dailyOpsRootOrFallback(env,channel,kind,date){
  try{return await getDailyOpsRoot(env,channel,kind,date);}
  catch(error){console.warn('Daily OPS thread routing fallback',kind,String(error?.message||error).slice(0,120));return '';}
}
