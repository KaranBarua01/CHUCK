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
const worker=String.raw\`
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
   const mapped=(await db.prepare('SELECT sdr_member_id,sdr_name,sdr_email,atl_member_id,tl_member_id,active FROM sdr_reporting_mapping LIMIT 500').all()).results||[]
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
   const output={ok:true,database:'injcoedb',tables,columns:cols,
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
\`
fs.writeFileSync('src/lynx-otp-d1-audit-local.js',worker,{mode:0o600})
console.log('LOCAL_OTP_D1_AUDIT_GENERATED=YES')
