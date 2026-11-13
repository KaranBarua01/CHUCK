/**
 * Temporary localhost-only remote D1 OTP schema bootstrap; never deployed.
 * Only creates isolated OTP tables and seeds exact-matched Slack roster.
 */
import fs from 'node:fs'
const cfg={name:'chuck-lynx-otp-d1-bootstrap-local',main:'src/lynx-otp-d1-bootstrap-local.js',
 compatibility_date:'2026-08-17',workers_dev:false,preview_urls:false,
 d1_databases:[{binding:'CHUCK_DATA_DB',database_name:'injcoedb',
 database_id:'c1de84d1-1068-44e5-a59a-39a22cba4a84',remote:true}]}
fs.writeFileSync('wrangler.lynx-otp-d1-bootstrap.jsonc',JSON.stringify(cfg,null,2)+'\n',{mode:0o600})
const text=fs.readFileSync('migrations/lynx-otp-001.sql','utf8')
const ddl=text.replace(/^--.*$/gm,'').split(';').map(x=>x.trim()).filter(Boolean)
if(ddl.length!==8||ddl.some(x=>!/^CREATE (?:TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS (?:lynx_otp_|idx_lynx_otp_)/.test(x))||
   /\b(?:DROP|DELETE|UPDATE|INSERT|ALTER)\b/i.test(ddl.join(' ')))
 throw Error('Unsafe or unexpected LYNX OTP source-controlled migration')
const worker=String.raw`
const DDL=${JSON.stringify(ddl)};
const response=(x,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}})
const clean=x=>String(x||'').trim()
export default {
 async fetch(request,env){
  const pathname=new URL(request.url).pathname
  if(request.method!=='POST'||!['/status','/apply'].includes(pathname)||
   !env.OTP_LOCAL_AUDIT_TOKEN||env.OTP_LOCAL_AUDIT_TOKEN.length<32||
   request.headers.get('x-otp-local-token')!==env.OTP_LOCAL_AUDIT_TOKEN)
   return response({ok:false},404)
  const db=env.CHUCK_DATA_DB
  if(!db?.prepare)return response({ok:false,reason:'no_d1_binding'},503)
  try{
   const exists=async table=>Boolean(await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=? LIMIT 1").bind(table).first())
   const names=['org_people','sdr_reporting_mapping','lynx_otp_identities','lynx_otp_challenges','lynx_otp_sessions','qbo_records']
   const tables={}
   for(const n of names)tables[n]=await exists(n)
   if(!tables.org_people||!tables.sdr_reporting_mapping||!tables.qbo_records)
    return response({ok:true,database:'injcoedb',tables,roster:'missing_source_tables'})
   const cols={}
   for(const t of ['org_people','sdr_reporting_mapping',...(tables.lynx_otp_identities?['lynx_otp_identities']:[])])
    cols[t]=((await db.prepare('PRAGMA table_info('+t+')').all()).results||[]).map(x=>x.name)
   const org=(await db.prepare('SELECT member_id,name,email,team,role,active FROM org_people LIMIT 500').all()).results||[]
   const mapped=(await db.prepare('SELECT sdr_member_id,sdr_name,sdr_email,atl_member_id,atl_name,atl_email,tl_member_id,tl_name,tl_email,active FROM sdr_reporting_mapping LIMIT 500').all()).results||[]
   const a=org.filter(x=>Number(x.active)===1&&clean(x.team).toUpperCase()==='SDR')
   const byId=new Map(a.map(x=>[clean(x.member_id),x]))
   const roles={}
   for(const p of a){const role=clean(p.role).toUpperCase();roles[role]=(roles[role]||0)+1}
   const idOk=s=>/^[UW][A-Z0-9]{8,16}$/.test(clean(s))
   const activeMapped=mapped.filter(x=>Number(x.active)===1)
   const discrepancy={
    orgInvalidSlackIds:a.filter(x=>!idOk(x.member_id)).length,
    duplicateOrgIds:a.length-new Set(a.map(x=>clean(x.member_id))).size,
    mappingInvalidSlackIds:activeMapped.filter(x=>!idOk(x.sdr_member_id)).length,
    mappedMissingOrg:activeMapped.filter(x=>!byId.has(clean(x.sdr_member_id))).length,
    mappedMissingEmail:activeMapped.filter(x=>!clean(x.sdr_email)).length,
    orgSdrNoActiveMapping:a.filter(x=>clean(x.role).toUpperCase()==='SDR'&&
       !activeMapped.some(m=>clean(m.sdr_member_id)===clean(x.member_id))).length,
    mappedAtlAbsent:activeMapped.filter(x=>!byId.has(clean(x.atl_member_id))).length,
    mappedTlAbsent:activeMapped.filter(x=>!byId.has(clean(x.tl_member_id))).length
   }
   const lower=s=>clean(s).toLowerCase()
   const uniqueMapped=(id,col)=>activeMapped.filter(x=>clean(x[col])===id)
   const potential=a.filter(p=>{
    const id=clean(p.member_id),email=lower(p.email),role=clean(p.role).toUpperCase()
    if(!idOk(id)||!email||!clean(p.name))return false
    if(role==='SDR'){
     const v=uniqueMapped(id,'sdr_member_id')
     return v.length===1&&lower(v[0].sdr_email)===email
    }
    if(role==='ATL'){
     const v=uniqueMapped(id,'atl_member_id')
     return v.length>0&&v.every(m=>lower(m.atl_email)===email&&clean(m.atl_name))
      &&new Set(v.map(m=>lower(m.atl_name))).size===1
    }
    if(role==='TL'){
     const v=uniqueMapped(id,'tl_member_id')
     return v.length>0&&v.every(m=>lower(m.tl_email)===email&&clean(m.tl_name))
      &&new Set(v.map(m=>lower(m.tl_name))).size===1
    }
    return false
   })
   const qualifiedRoles={}
   for(const p of potential){const role=clean(p.role).toUpperCase();qualifiedRoles[role]=(qualifiedRoles[role]||0)+1}
   if(pathname==='/apply'){
    if(tables.lynx_otp_identities||tables.lynx_otp_challenges||tables.lynx_otp_sessions)
     return response({ok:false,reason:'otp_tables_already_exist_no_overwrite'},409)
    if(qualifiedRoles.SDR!==25||qualifiedRoles.ATL!==4||qualifiedRoles.TL!==1||
       potential.length!==30||discrepancy.orgInvalidSlackIds!==0||
       discrepancy.duplicateOrgIds!==0||discrepancy.mappedAtlAbsent!==0||
       discrepancy.mappedTlAbsent!==0)
     return response({ok:false,reason:'eligibility_changed_since_review',
      eligible:qualifiedRoles},409)
    const legacyCounts=async()=>Promise.all([
     db.prepare('SELECT COUNT(*) AS n FROM org_people').first(),
     db.prepare('SELECT COUNT(*) AS n FROM sdr_reporting_mapping').first(),
     db.prepare('SELECT COUNT(*) AS n FROM qbo_records').first()
    ])
    const before=await legacyCounts()
    const now=new Date().toISOString()
    const insert="INSERT INTO lynx_otp_identities "+
     "(public_id,slack_member_id,display_name,role,sdr_email,atl_name,tl_name,"+
     "active,verified_by,verified_at_utc,updated_at_utc) "+
     "VALUES (?,?,?,?,?,?,?,?,?,?,?)"
    const statements=DDL.map(sql=>db.prepare(sql))
    for(const p of potential){
     const id=clean(p.member_id),role=clean(p.role).toLowerCase()
     const memberMap=role==='sdr'?uniqueMapped(id,'sdr_member_id')[0]:
      role==='atl'?uniqueMapped(id,'atl_member_id')[0]:uniqueMapped(id,'tl_member_id')[0]
     const random=crypto.getRandomValues(new Uint8Array(16))
     const publicId='emp_'+Array.from(random,b=>b.toString(16).padStart(2,'0')).join('')
     statements.push(db.prepare(insert).bind(publicId,id,clean(p.name),role,
      role==='sdr'?clean(memberMap.sdr_email):null,
      role==='tl'?null:clean(memberMap.atl_name)||null,
      clean(memberMap.tl_name)||null,1,'CHUCK_EXACT_D1_ROSTER_V1',now,now))
    }
    await db.batch(statements)
    const after=await legacyCounts()
    const unchanged=before.every((x,i)=>Number(x?.n)===Number(after[i]?.n))
    const counts=(await db.prepare(
     'SELECT role,COUNT(*) AS n FROM lynx_otp_identities WHERE active=1 GROUP BY role'
    ).all()).results||[]
    const countMap=Object.fromEntries(counts.map(x=>[x.role,Number(x.n)]))
    const valid=unchanged&&countMap.sdr===25&&countMap.atl===4&&countMap.tl===1&&
     Boolean(await db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='lynx_otp_sessions'"
     ).first())
    return response({ok:valid,database:'injcoedb',status:valid?'verified':'failed',
     seededTotal:counts.reduce((n,x)=>n+Number(x.n),0),
     seededRoles:countMap,sourceRowsUnchanged:unchanged,
     otpTablesCreated:true,excludedUnmatchedMappings:discrepancy.mappedMissingOrg,
     secretsNotTouched:true},valid?200:503)
   }
   const output={ok:true,database:'injcoedb',tables,columns:cols,
    qualifiedRoles,excludedFromOtp:a.length-potential.length,
    activeTeamSdrPeople:a.length,activeRoles:roles,activeMappedSdr:activeMapped.length,
    discrepancies:discrepancy,
    totals:{org:org.length,mapping:mapped.length},
    readOnly:true}
   if(tables.lynx_otp_identities){
    output.otpPeople=(await db.prepare('SELECT role,COUNT(*) AS n FROM lynx_otp_identities WHERE active=1 GROUP BY role').all()).results||[]
   }
   return response(output)
  }catch(e){return response({ok:false,reason:'unavailable'},503)}
 }
}
`
fs.writeFileSync('src/lynx-otp-d1-bootstrap-local.js',worker,{mode:0o600})
console.log('LOCAL_OTP_D1_BOOTSTRAP_GENERATED=YES')
