/** CHUCK-only D1 reader. Source-owned ATL is never inferred from current mappings. */
import {resolveInsightsIdentityScope} from './qboInsightsAccess.js';
const HEADERS={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}
const response=(x,status=200)=>Response.json(x,{status,headers:HEADERS})
const text=x=>String(x??'').trim()
function validDate(x){if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;const d=new Date(x+'T00:00:00Z');return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===x}
const labelOk=s=>typeof s==='string'&&s.trim().length>=2&&s.length<=90
function scopeOk(s){return s&&typeof s==='object'&&!Array.isArray(s)&&(
 s.role==='admin'&&Object.keys(s).length===1||
 s.role==='atl'&&Object.keys(s).length===2&&labelOk(s.atl)||
 s.role==='tl'&&Object.keys(s).length===2&&Array.isArray(s.atls)&&s.atls.length>0&&s.atls.length<=50&&s.atls.every(labelOk))}
function allowed(s,r){const atl=text(r.atl).toLowerCase();return s.role==='admin'||s.role==='atl'&&text(s.atl).toLowerCase()===atl||s.role==='tl'&&s.atls.some(a=>text(a).toLowerCase()===atl)}
const privacy=s=>({scope:s.role,ownAtl:s.role==='atl'?s.atl:null,ownAtls:s.role==='tl'?s.atls:s.role==='atl'?[s.atl]:[],crossClusterAggregatesOnly:true})
function rangeOk(p){return validDate(p.start)&&validDate(p.end)&&validDate(p.asOf)&&p.start<=p.end&&p.end<=p.asOf&&
 (Date.parse(p.end)-Date.parse(p.start))/86400000<=731}
async function query(env,sql,params=[]){
 if(!/^\s*SELECT\b/.test(sql)||!env?.CHUCK_DATA_DB?.prepare)throw Error('D1 unavailable')
 const res=await env.CHUCK_DATA_DB.prepare(sql).bind(...params).all()
 return res?.results||[]
}
const qboType=r=>r.record_type==='Meeting'?'Meeting':text(r.qbo).toUpperCase()
const eligible=r=>qboType(r)==='Meeting'?text(r.approved).toLowerCase()==='yes':['NDA','RFQ'].includes(qboType(r))
function preview(r){
 const date=validDate(r.achievement_date)?r.achievement_date:validDate(r.booked_date)?r.booked_date:null
 // Keep the established browser/API identifier contract after the INTEGER PK migration.
 return {id:String(r.id),email:r.email||null,account:r.account||null,atl:r.atl||null,team_lead:r.team_lead||null,
  achievement_date:date,dateRecovered:!validDate(r.achievement_date)&&!!date,booked_date:r.booked_date||null,
  actual_date:r.actual_date||null,qbo:qboType(r),record_type:r.record_type,
  approved:r.approved??null,verdict:r.verdict??null,event:r.event??null,needs_rescheduling:Number(r.needs_rescheduling)===1,
  company_name:r.company_name||null,prospect_name:r.prospect_name||null,job_title:r.job_title||null,
  updated_at:r.updated_at||null}
}
// Display only: prospect attended, client absent on the current attempt = 'Show (needs rescheduling)'.
const NEEDS_RESCHEDULING='(SELECT CASE WHEN a.pm_prospect_showed=1 AND a.pm_client_showed=0 AND (q.refresh_run_id=\'CHUCK_SLACK\' OR a.pm_attempt_key=\'qfr|\'||trim(coalesce(q.actual_date,\'\'))||\'|\'||trim(coalesce(q.meeting_time,\'\'))||\'|\'||trim(coalesce(q.time_zone,\'\'))) THEN 1 ELSE 0 END FROM qbo_activity a WHERE a.response_id=q.id AND a.qbo_type=\'Meeting\') AS needs_rescheduling'
const QUERY='SELECT id,record_type,qbo,email,account,atl,team_lead,achievement_date,booked_date,actual_date,approved,is_approved,verdict,event,company_name,prospect_name,job_title,updated_at,'+NEEDS_RESCHEDULING+' FROM qbo_records q WHERE COALESCE(NULLIF(TRIM(achievement_date),\'\'),NULLIF(TRIM(booked_date),\'\')) BETWEEN ? AND ? ORDER BY id LIMIT 15000'
/** QFR refresh is the publication authority. A failed or stale refresh must not enable a forecast. */
async function refreshReadiness(env,nowMs){
 const result={forecastReady:false,freshnessReason:'refresh_unavailable',
  lastSuccessfulRefreshAt:null,latestRefreshStatus:null}
 try{
  const sql='SELECT status,started_at,completed_at FROM qfr_refresh_runs'
  const latest=(await query(env,sql+' ORDER BY started_at DESC LIMIT 1'))[0]
  const lastSuccess=(await query(env,sql+" WHERE LOWER(TRIM(status))='success' ORDER BY completed_at DESC LIMIT 1"))[0]
  result.latestRefreshStatus=latest?.status||null
  result.lastSuccessfulRefreshAt=lastSuccess?.completed_at||null
  if(!lastSuccess?.completed_at){result.freshnessReason='no_successful_refresh';return result}
  const completedMs=Date.parse(lastSuccess.completed_at)
  if(!Number.isFinite(completedMs)){result.freshnessReason='invalid_refresh_time';return result}
  if(completedMs>nowMs+60000){result.freshnessReason='future_refresh';return result}
  if(!latest || String(latest.status).toLowerCase()!=='success'){
   result.freshnessReason='latest_refresh_failed';return result
  }
  if(nowMs-completedMs>24*60*60*1000){
   result.freshnessReason='stale_refresh';return result
  }
  result.forecastReady=true;result.freshnessReason=null
 }catch{return result}
 return result
}

export async function readInsightsSnapshot(env,{start,end,asOf,scope},{nowMs=Date.now()}={}){
 if(!rangeOk({start,end,asOf})||!scopeOk(scope))throw Error('Invalid scope or period')
 const all=await query(env,QUERY,[start,end])
 const unique=[...new Map(all.map(r=>[r.id,r])).values()]
 const filtered=unique.filter(r=>allowed(scope,r))
 const list=await query(env,'SELECT sdr_member_id,sdr_name,sdr_email,atl_name,tl_name FROM sdr_reporting_mapping WHERE active=1 ORDER BY sdr_name LIMIT 500')
 const people=list.filter(r=>allowed(scope,{atl:r.atl_name}))
  .map(r=>({id:r.sdr_member_id,name:r.sdr_name,email:r.sdr_email,atl:r.atl_name,teamLead:r.tl_name,active:true}))
 const qualified=filtered.filter(eligible)
 const freshness=await refreshReadiness(env,nowMs)
 const clusters=new Map(),daily=new Map()
 for(const r of unique.filter(eligible)){
  const name=text(r.atl)
  if(!name)continue
  const key=name.toLowerCase(),v=clusters.get(key)||{atl:name,eligibleQbos:0}
  v.eligibleQbos++
  clusters.set(key,v)
  const date=preview(r).achievement_date
  if(!date)continue
  const dailyKey=key+':'+date
  const entry=daily.get(dailyKey)||{atl:name,date,eligibleQbos:0,meetings:0,ndas:0,rfqs:0}
  entry.eligibleQbos++
  if(qboType(r)==='Meeting')entry.meetings++
  else if(qboType(r)==='NDA')entry.ndas++
  else if(qboType(r)==='RFQ')entry.rfqs++
  daily.set(dailyKey,entry)
 }
 return {ok:true,schema:'CHUCK_QBO_INSIGHTS/v1',source:'CHUCK_DATA_DB',asOf,start,end,
  records:filtered.map(preview),people,
  eligible:{total:qualified.length,meetings:qualified.filter(r=>qboType(r)==='Meeting').length,
   ndas:qualified.filter(r=>qboType(r)==='NDA').length,rfqs:qualified.filter(r=>qboType(r)==='RFQ').length},
  approvals:{
   approved:filtered.filter(r=>qboType(r)==='Meeting'&&text(r.approved).toLowerCase()==='yes').length,
   rejected:filtered.filter(r=>qboType(r)==='Meeting'&&text(r.approved).toLowerCase()==='no').length,
   pending:filtered.filter(r=>qboType(r)==='Meeting'&&!['yes','no'].includes(text(r.approved).toLowerCase())).length},
  crossClusters:[...clusters.values()].sort((a,b)=>b.eligibleQbos-a.eligibleQbos||a.atl.localeCompare(b.atl)),
  crossClusterDaily:[...daily.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.atl.localeCompare(b.atl)),
  mapping:{unattributedAtlQbos:unique.filter(r=>eligible(r)&&!text(r.atl)).length,
   knownUnmappedSdrs:filtered.filter(r=>!text(r.email)).length},
  dataQuality:{recordLimitReached:all.length>=15000,legacyBookedDateFallback:filtered.some(r=>preview(r).dateRecovered),...freshness},
  privacy:privacy(scope)}
}
export async function readInsightsRecord(env,{scope,id}){
 if(!scopeOk(scope)||typeof id!=='string'||!id||id.length>120)return null
 const rows=await query(env,'SELECT id,record_type,qbo,email,account,atl,team_lead,achievement_date,booked_date,actual_date,approved,verdict,event,company_name,prospect_name,job_title,call_summary,updated_at,'+NEEDS_RESCHEDULING+' FROM qbo_records q WHERE id=? LIMIT 1',[id])
 const r=rows[0]
 return r&&allowed(scope,r)?{...preview(r),call_summary:env?.CHUCK_QBO_CALL_SUMMARIES_ENABLED==='true'?(r.call_summary||null):null}:null
}
function equal(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32||a.length>256||b.length>256)return false
 const x=new TextEncoder().encode(a),y=new TextEncoder().encode(b)
 let diff=x.length^y.length
 for(let i=0;i<Math.max(x.length,y.length);i++)diff|=(x[i]||0)^(y[i]||0)
 return diff===0
}
export async function servePrivateInsights(request,env){
 if(env?.CHUCK_QBO_INSIGHTS_ENABLED!=='true'||!equal(request.headers.get('x-chuck-insights-token'),env?.CHUCK_QBO_INSIGHTS_TOKEN))
  return response({ok:false,error:'Not found'},404)
 if(request.method!=='POST')return response({ok:false,error:'Method not allowed'},405)
 let input
 try{
  const raw=await request.text()
  if(raw.length>1024)throw Error('Too large')
  input=JSON.parse(raw)
  // Old password-issued roles are no longer accepted, even via a stale
  // LYNX Worker version. A current OTP session must be verified for each read.
  if(input&&Object.hasOwn(input,'scope'))return response({ok:false,error:'Identity session required'},403)
  if(!input||typeof input!=='object'||Array.isArray(input)||
    typeof input.sessionHash!=='string'||!/^[a-f0-9]{64}$/.test(input.sessionHash)||
    !['access','snapshot','record'].includes(input.mode)||
    Object.keys(input).some(k=>!['mode','sessionHash','id','start','end','asOf'].includes(k)))throw Error('Invalid shape')
  if(input.mode==='access'&&Object.keys(input).length!==2)throw Error('Invalid access request')
  if(input.mode==='snapshot'&&(!rangeOk(input)||'id' in input))throw Error('Invalid dates')
  if(input.mode==='record'&&(typeof input.id!=='string'||!input.id||input.id.length>120||
    ['start','end','asOf'].some(k=>k in input)))throw Error('Invalid ID')
 }catch{return response({ok:false,error:'Invalid request'},400)}
 try{
  const scope=await resolveInsightsIdentityScope(env,input.sessionHash)
  if(!scope)return response({ok:false,error:'Your LYNX identity has no private Insights permission'},403)
  if(input.mode==='access')return response({ok:true,role:scope.role,ownAtl:scope.role==='atl'?scope.atl:null,ownAtls:privacy(scope).ownAtls})
  if(input.mode==='record'){
   const record=await readInsightsRecord(env,{scope,id:input.id})
   return record?response({ok:true,record}):response({ok:false,error:'Not found'},404)
  }
  return response(await readInsightsSnapshot(env,{scope,start:input.start,end:input.end,asOf:input.asOf}))
 }catch{return response({ok:false,error:'CHUCK Insights unavailable'},503)}
}
