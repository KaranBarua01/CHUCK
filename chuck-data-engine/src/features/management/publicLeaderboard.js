/**
 * CHUCK D1-backed PUBLIC scoreboard. Only verified roster names and recorded
 * ATL names leave this module. Never return emails, Response IDs or clients.
 */
const SCHEMA='CHUCK_QBO_PUBLIC_LEADERBOARD/v1'
const headers={'Cache-Control':'public, max-age=60, stale-while-revalidate=30','X-Content-Type-Options':'nosniff'}
const json=(data,status=200)=>Response.json(data,{status,headers:status===200?headers:
 {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
const str=x=>String(x??'').trim()
const key=x=>str(x).toLowerCase()
const validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&
 !Number.isNaN(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x
const date=d=>d.toISOString().slice(0,10)
const shift=(s,n)=>date(new Date(Date.parse(s+'T00:00:00Z')+n*86400000))
const previousMonth=s=>date(new Date(Date.UTC(Number(s.slice(0,4)),Number(s.slice(5,7))-2,1)))
const monthEnd=s=>date(new Date(Date.UTC(Number(s.slice(0,4)),Number(s.slice(5,7)),0)))
function todayIst(ms){
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(ms))
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]))
 return p.year+'-'+p.month+'-'+p.day
}
async function select(db,sql,params=[]){
 if(!db?.prepare||!sql.trimStart().startsWith('SELECT'))throw Error('D1 read unavailable')
 const v=await db.prepare(sql).bind(...params).all()
 return Array.isArray(v?.results)?v.results:[]
}
function eligibleType(row){
 if(row.record_type==='Meeting')return key(row.approved)==='yes'?'meetings':null
 const type=str(row.qbo).toUpperCase()
 return type==='NDA'?'ndas':type==='RFQ'?'rfqs':null
}
const totals=()=>({total:0,meetings:0,ndas:0,rfqs:0})
function add(v,kind){v.total++;v[kind]++}
function workdays(a,b){
 let n=0
 for(let s=a;s<=b;s=shift(s,1)){
  const d=new Date(s+'T00:00:00Z').getUTCDay()
  if(d!==0&&d!==6)n++
 }
 return n
}
function msOf(s){
 if(typeof s!=='string'||!s.trim())return NaN
 const x=s.trim().replace(' ','T')
 return Date.parse(x.endsWith('Z')||/[+-]\d\d:\d\d$/.test(x)?x:x+'Z')
}
async function readFreshness(db,nowMs){
 const data={lastSuccessfulRefreshAt:null,latestRefreshStatus:null,forecastReady:false,reason:'refresh_unavailable'}
 try{
  const recent=(await select(db,'SELECT status,started_at,completed_at FROM qfr_refresh_runs ORDER BY started_at DESC LIMIT 1'))[0]
  const last=(await select(db,"SELECT completed_at FROM qfr_refresh_runs WHERE status='Success' ORDER BY completed_at DESC LIMIT 1"))[0]
  data.latestRefreshStatus=recent?.status||null
  data.lastSuccessfulRefreshAt=last?.completed_at||null
  if(!last){data.reason='no_successful_refresh';return data}
  const t=msOf(last.completed_at)
  if(!Number.isFinite(t)){data.reason='invalid_refresh_timestamp';return data}
  if(t>nowMs+60000){data.reason='future_refresh_timestamp';return data}
  if(key(recent?.status)!=='success'){data.reason='latest_refresh_failed';return data}
  if(nowMs-t>86400000){data.reason='stale_refresh';return data}
  data.forecastReady=true
  data.reason=null
 }catch{/* actuals may publish without QFR metadata; forecast never does */}
 return data
}
const ROWS=[
 'SELECT email,atl,record_type,qbo,approved,',
 "COALESCE(NULLIF(TRIM(achievement_date),''),NULLIF(TRIM(booked_date),'')) AS credit_date",
 'FROM qbo_records WHERE',
 "COALESCE(NULLIF(TRIM(achievement_date),''),NULLIF(TRIM(booked_date),'')) BETWEEN ? AND ?",
 'ORDER BY credit_date DESC,id DESC LIMIT 25001'
].join(' ')
const ROSTER='SELECT sdr_name,sdr_email,atl_name,active FROM sdr_reporting_mapping ORDER BY sdr_email LIMIT 501'
/** No request-controlled SQL, no row IDs, no inferred historical cluster ownership. */
export async function readPublicLeaderboard(env,{nowMs=Date.now()}={}){
 if(!Number.isFinite(nowMs))throw Error('Invalid observation time')
 const db=env?.CHUCK_DATA_DB,asOf=todayIst(nowMs),start=asOf.slice(0,7)+'-01',prevStart=previousMonth(asOf)
 const rows=await select(db,ROWS,[prevStart,asOf])
 if(rows.length>=25001)throw Error('Publication cap exceeded: refuse partial leaderboard')
 const roster=await select(db,ROSTER)
 if(roster.length>=501)throw Error('Roster cap exceeded')
 const nameByEmail=new Map(),staffByAtl=new Map(),seen=new Set()
 for(const p of roster){
  const email=key(p.sdr_email),name=str(p.sdr_name),atl=str(p.atl_name)
  if(email&&name){
   const prior=nameByEmail.get(email)
   if(prior===undefined)nameByEmail.set(email,name)
   else if(prior!==name)nameByEmail.set(email,null) // ambiguity: no invented name
  }
  const staffKey=key(atl)+'|'+email
  if(str(p.active)==='1'&&email&&atl&&!seen.has(staffKey)){
   seen.add(staffKey)
   staffByAtl.set(key(atl),(staffByAtl.get(key(atl))||0)+1)
  }
 }
 const mtd=totals(),previousMonthTotals=totals(),last7=totals(),preceding7=totals()
 const atl=new Map(),sdr=new Map(),daily=new Map()
 let unattributedAtlQbos=0,unmappedSdrQbos=0
 const currentStart=shift(asOf,-6),priorStart=shift(asOf,-13)
 for(const row of rows){
  const kind=eligibleType(row),d=row.credit_date
  if(!kind||!validDate(d))continue
  if(d>=currentStart)add(last7,kind)
  else if(d>=priorStart)add(preceding7,kind)
  if(d<start){add(previousMonthTotals,kind);continue}
  add(mtd,kind)
  let dailyRow=daily.get(d)
  if(!dailyRow){dailyRow={date:d,qbos:0};daily.set(d,dailyRow)}
  dailyRow.qbos++
  const atlName=str(row.atl)
  if(!atlName)unattributedAtlQbos++
  else{
   let a=atl.get(key(atlName))
   if(!a){a={name:atlName,qbos:0,meetings:0,ndas:0,rfqs:0};atl.set(key(atlName),a)}
   a.qbos++;a[kind]++
  }
  // Names are verified by roster; its CURRENT ATL never assigns an old QBO.
  const sdrKey=key(row.email),name=nameByEmail.get(sdrKey)
  if(!name){unmappedSdrQbos++;continue}
  // Distinct SDRs with identical display names never merge into one rank.
  let p=sdr.get(sdrKey)
  if(!p){p={name,qbos:0,meetings:0,ndas:0,rfqs:0,_sourceAtls:new Set()};sdr.set(sdrKey,p)}
  p.qbos++;p[kind]++
  if(atlName)p._sourceAtls.add(atlName)
 }
 const atls=[...atl.values()].map(v=>{
  const activeSdrs=staffByAtl.get(key(v.name))||0
  return {...v,activeSdrs:activeSdrs||null,
   perActiveSdr:activeSdrs?Math.round(v.qbos/activeSdrs*100)/100:null}
 }).sort((a,b)=>b.qbos-a.qbos||a.name.localeCompare(b.name))
 const sdrs=[...sdr.values()].map(({_sourceAtls,...p})=>({...p,
  sourceAtl:_sourceAtls.size===1?[..._sourceAtls][0]:_sourceAtls.size>1?'Multiple historical clusters':null
 })).sort((a,b)=>b.qbos-a.qbos||a.name.localeCompare(b.name))
 const refresh=await readFreshness(db,nowMs)
 const elapsed=workdays(start,asOf),all=workdays(start,monthEnd(asOf))
 const forecastReady=refresh.forecastReady&&elapsed>=3
 return {
  ok:true,schema:SCHEMA,source:'CHUCK_DATA_DB',month:asOf.slice(0,7),asOf,
  mtd,previousMonth:{month:prevStart.slice(0,7),...previousMonthTotals},last7,preceding7,
  mapping:{unattributedAtlQbos,unmappedSdrQbos,
   note:'Old records with no recorded ATL remain unattributed; never backfilled from the current roster.'},
  pace:{workingDaysElapsed:elapsed,workingDaysInMonth:all,
   perWorkingDay:elapsed?Math.round(mtd.total/elapsed*100)/100:null,
   forecastReady,projectedMonthEnd:forecastReady?Math.round(mtd.total/elapsed*all):null,
   forecastMethod:'Weekdays only; excludes unverified holidays, leave, staffing changes and targets.'},
  refresh:{...refresh,forecastReady},
  atl:atls.map((r,i)=>({rank:i+1,...r})),
  sdr:sdrs.map((r,i)=>({rank:i+1,...r})),
  daily:[...daily.values()].sort((a,b)=>a.date.localeCompare(b.date)),
  note:'Public aggregate names and counts only. No emails, clients, prospects, Response IDs or summaries.'
 }
}
export async function servePublicLeaderboard(request,env,options={}){
 if(env?.CHUCK_PUBLIC_QBO_LEADERBOARD_ENABLED!=='true')return json({ok:false,error:'Not found'},404)
 if(request.method!=='GET')return json({ok:false,error:'Method not allowed'},405)
 const url=new URL(request.url)
 if(url.pathname!=='/v1/public/qbo-leaderboard'||url.search)return json({ok:false,error:'Invalid request'},400)
 try{return json(await readPublicLeaderboard(env,options))}
 catch{return json({ok:false,error:'Leaderboard temporarily unavailable'},503)}
}
