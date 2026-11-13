/**
 * One-time read of the first Bremer SAGI page into the already existing
 * injcoedb.sagi_call_logs table. No public endpoints, no contact PII.
 * Runs only in a short-lived manual GitHub Actions probe. Does NOT advance
 * hourly ingestion's sagi_sync_state cursor (page sizes can differ).
 */
import {fetchSagiCallPage} from '../../src/features/sagi/callsClient.js';

const D1_ID='c1de84d1-1068-44e5-a59a-39a22cba4a84';
const fail=code=>{throw Error(code)};
const key=process.env.SAGI_BREMER_API_KEY;
const account=process.env.CLOUDFLARE_ACCOUNT_ID;
const token=process.env.CLOUDFLARE_API_TOKEN;
const PAGE_SIZE=20;

async function query(sql,params=[]){
 const url='https://api.cloudflare.com/client/v4/accounts/'+account+'/d1/database/'+D1_ID+'/query';
 const res=await fetch(url,{method:'POST',headers:{
   Authorization:'Bearer '+token,'Content-Type':'application/json'
  },body:JSON.stringify({sql,params}),signal:AbortSignal.timeout(20000)});
 if(!res.ok)fail('D1_HTTP_'+res.status);
 const data=await res.json();
 if(!data?.success||!Array.isArray(data.result)||data.result.some(r=>r?.success===false))
  fail('D1_QUERY_FAILED');
 return data.result;
}
const valid=(v)=>typeof v==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v);
function buildPageUpsert(calls){
 const rows=[],params=[];
 for(const c of calls){
  if(!valid(c.callDate)||typeof c.callTime!=='string')fail('SAGI_BAD_CALL_CLOCK');
  const iso=new Date(c.callDate+'T'+c.callTime+'Z');
  if(!Number.isFinite(iso.getTime()))fail('SAGI_BAD_CALL_CLOCK');
  const hour=Number(c.callTime.slice(0,2));
  if(!Number.isInteger(hour)||hour<0||hour>23)fail('SAGI_BAD_CALL_CLOCK');
  // 12 bound parameters per row. Do not save numbers, contacts or recordings.
  params.push('SAGI_Bremer',c.callId,'Bremer',c.sdrName||'Unassigned',
    iso.toISOString(),c.callDate,String(hour),'UTC',c.direction,
    c.disposition||'Unmarked',c.status||'',
    Number.isSafeInteger(c.durationSeconds)?String(c.durationSeconds):'');
  rows.push('(?,?,?,?,?,?,?,?,?,?,?,NULLIF(?, \'\'),NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)');
 }
 const sql='INSERT INTO sagi_call_logs ('+
  'workspace_label,sagi_call_id,client_account,sdr_name,started_at_utc,'+
  'call_date_local,call_hour_local,call_timezone,direction,disposition,'+
  'call_status,duration_seconds,source_updated_at_utc,ingested_at_utc,last_seen_at_utc'+
  ') VALUES '+rows.join(',')+
  ' ON CONFLICT(workspace_label,sagi_call_id) DO UPDATE SET '+
  'client_account=excluded.client_account,sdr_name=excluded.sdr_name,'+
  'started_at_utc=excluded.started_at_utc,call_date_local=excluded.call_date_local,'+
  'call_hour_local=excluded.call_hour_local,call_timezone=excluded.call_timezone,'+
  'direction=excluded.direction,disposition=excluded.disposition,'+
  'call_status=excluded.call_status,duration_seconds=excluded.duration_seconds,'+
  'last_seen_at_utc=CURRENT_TIMESTAMP';
 return {sql,params};
}
try{
 if(!token||!account)fail('CLOUDFLARE_GITHUB_CREDENTIALS_MISSING');
 console.log('SAGI_FIRST_PAGE_STAGE=PRECHECK_D1');
 const before=await query("SELECT COUNT(*) AS n FROM sagi_call_logs WHERE workspace_label='SAGI_Bremer'");
 console.log('SAGI_BREMER_ROWS_BEFORE='+Number(before[0]?.results?.[0]?.n||0));
 if(typeof key!=='string'||key.trim().length<12)fail('SAGI_GITHUB_API_KEY_NOT_CONFIGURED');
 console.log('SAGI_FIRST_PAGE_STAGE=FETCH');
 const page=await fetchSagiCallPage({apiKey:key,page:1,pageSize:PAGE_SIZE});
 if(page.page!==1||page.perPage!==PAGE_SIZE||page.invalidRecords!==0||
 !Array.isArray(page.calls)||page.calls.length!==Math.min(PAGE_SIZE,page.total)||
 new Set(page.calls.map(c=>c.workspaceId)).size!==1)
  fail('SAGI_PAGE_VALIDATION_FAILED');
 if(!page.calls.length)fail('SAGI_FIRST_PAGE_EMPTY');
 console.log('SAGI_PAGE_FETCHED='+page.calls.length);
 const {sql,params}=buildPageUpsert(page.calls);
 console.log('SAGI_FIRST_PAGE_STAGE=UPSERT_D1');
 await query(sql,params);
 const after=await query("SELECT COUNT(*) AS n FROM sagi_call_logs WHERE workspace_label='SAGI_Bremer'");
 const count=Number(after[0]?.results?.[0]?.n||0);
 if(count<page.calls.length)fail('D1_VERIFICATION_FAILED');
 console.log('SAGI_FIRST_PAGE_IMPORT=SUCCESS');
 console.log('SAGI_PAGE_ROWS_STORED='+page.calls.length);
 console.log('SAGI_BREMER_ROWS_AFTER='+count);
 console.log('SAGI_PROVIDER_TOTAL='+page.total);
}catch(error){
 const code=error instanceof Error&&/^[A-Z][A-Z0-9_]+$/.test(error.message)?error.message:'SAGI_FIRST_PAGE_PROBE_FAILED';
 console.error('SAGI_FIRST_PAGE_IMPORT=FAILED');
 console.error('SAGI_FIRST_PAGE_ERROR_CODE='+code);
 process.exitCode=1;
}
