/**
 * Temporary localhost-only remote D1 audit; generated files are NEVER deployed.
 * Reads organization mapping rows in memory, returns aggregate counts only.
 */
import fs from 'node:fs'
const cfg={name:'chuck-lynx-otp-d1-audit-local',main:'src/lynx-otp-d1-audit-local.js',
 compatibility_date:'2026-08-17',workers_dev:false,preview_urls:false,
 d1_databases:[{binding:'CHUCK_DATA_DB',database_name:'injcoedb',
 database_id:'c1de84d1-1068-44e5-a59a-39a22cba4a84',remote:true}]}
fs.writeFileSync('wrangler.lynx-otp-d1-audit.jsonc',JSON.stringify(cfg,null,2)+'\n',{mode:0o600})
const worker=String.raw`
const response=(x,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}})
const clean=x=>String(x||'').trim()
export default {
 async fetch(request,env){
  if(request.method!=='POST'||new URL(request.url).pathname!=='/status'||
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
   const adminTables=['account_team_mapping','admin_control_audit_log','mapping_audit_log']
   const adminSchema={}
   for(const name of adminTables){
    const present=await exists(name)
    adminSchema[name]={present,columns:present?
      ((await db.prepare('PRAGMA table_info('+name+')').all()).results||[]).map(x=>x.name):[]}
    if(present){
     const aggregate=await db.prepare('SELECT COUNT(*) AS n FROM '+name).first()
     adminSchema[name].count=Number(aggregate?.n||0)
    }
   }
   const currentMemberId='U0AVDCE4CNB'
   const connectedEmail='karan.b@insidejobsales.com'
   const currentOrg=await db.prepare(
    'SELECT member_id,role,email,active FROM org_people WHERE member_id=? LIMIT 1'
   ).bind(currentMemberId).first()
   const currentMap=await db.prepare(
    'SELECT sdr_member_id,sdr_email,active FROM sdr_reporting_mapping WHERE sdr_member_id=? LIMIT 1'
   ).bind(currentMemberId).first()
   const currentOtp=await db.prepare(
    'SELECT public_id,role,active FROM lynx_otp_identities WHERE slack_member_id=? LIMIT 1'
   ).bind(currentMemberId).first()
   const currentAccount={
    orgPresent:Boolean(currentOrg),orgActive:currentOrg?.active===1,
    orgRole:currentOrg?.role||null,orgEmailMatches:lower(currentOrg?.email)===connectedEmail,
    mappingPresent:Boolean(currentMap),mappingActive:currentMap?.active===1,
    mappingEmailMatches:lower(currentMap?.sdr_email)===connectedEmail,
    otpPresent:Boolean(currentOtp),otpActive:currentOtp?.active===1,
    otpRole:currentOtp?.role||null
   }
   const output={ok:true,database:'injcoedb',tables,columns:cols,
    currentAccount,adminSchema,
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
fs.writeFileSync('src/lynx-otp-d1-audit-local.js',worker,{mode:0o600})
console.log('LOCAL_OTP_D1_AUDIT_GENERATED=YES')
