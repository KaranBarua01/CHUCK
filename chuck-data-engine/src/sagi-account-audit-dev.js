/** Localhost-only temporary CHUCK D1 mapping audit; SELECTs only; no keys or person records returned. */
const json=(x,s=200)=>Response.json(x,{status:s,headers:{'Cache-Control':'no-store'}});
async function read(db,sql,params=[]){
 if(!/^\s*SELECT\b/i.test(sql))throw Error('Read only');
 const r=await db.prepare(sql).bind(...params).all();
 return r.results||[];
}
const first=async(db,sql,params=[])=>((await read(db,sql,params))[0]||{});
function same(x,y){
 if(typeof x!=='string'||typeof y!=='string'||x.length<32||y.length<32)return false;
 let diff=x.length^y.length;
 for(let i=0;i<Math.max(x.length,y.length);i++)diff|=(x.charCodeAt(i)||0)^(y.charCodeAt(i)||0);
 return diff===0;
}
export default {
 async fetch(request,env){
  if(request.method!=='POST'||new URL(request.url).pathname!=='/internal-sagi-map-audit'||
      !same(request.headers.get('x-audit-token'),env.AUDIT_TOKEN))
   return json({ok:false},404);
  const db=env.CHUCK_DATA_DB;
  if(!db?.prepare)return json({error:'D1-unavailable'},503);
  try{
   const mappingCols=await read(db,"SELECT name,type,pk FROM pragma_table_info('account_team_mapping')");
   const reportingCols=await read(db,"SELECT name,type FROM pragma_table_info('sdr_reporting_mapping')");
   const orgCols=await read(db,"SELECT name,type FROM pragma_table_info('org_people')");
   const tables=await read(db,`SELECT name FROM sqlite_master WHERE type='table' AND
     (LOWER(name) LIKE '%sagi%' OR LOWER(name) LIKE '%call%' OR LOWER(name) LIKE '%dial%' OR
     LOWER(name) LIKE '%workspace%' OR LOWER(name) LIKE '%api%' OR
     LOWER(name) LIKE '%client%' OR LOWER(name) LIKE '%account%')
     ORDER BY name LIMIT 60`);
   const otherSchemas={};
   for(const {name} of tables) {
     if(!/^[A-Za-z0-9_]+$/.test(name))continue;
     otherSchemas[name]=await read(db,'SELECT name,type FROM pragma_table_info(?)',[name]);
   }
   const mapping=await first(db,`SELECT
      COUNT(*) AS total_rows,
      SUM(CASE WHEN active=1 THEN 1 ELSE 0 END) AS active_rows,
      SUM(CASE WHEN active<>1 OR active IS NULL THEN 1 ELSE 0 END) AS inactive_rows,
      COUNT(DISTINCT LOWER(TRIM(account))) AS distinct_account_names,
      SUM(CASE WHEN TRIM(COALESCE(account,''))='' THEN 1 ELSE 0 END) AS blank_accounts,
      SUM(CASE WHEN TRIM(COALESCE(coe_member_id,''))='' THEN 1 ELSE 0 END) AS missing_coe,
      SUM(CASE WHEN TRIM(COALESCE(sdr_member_id,''))='' THEN 1 ELSE 0 END) AS missing_sdr,
      SUM(CASE WHEN TRIM(COALESCE(apm_member_id,''))='' THEN 1 ELSE 0 END) AS missing_apm,
      SUM(CASE WHEN TRIM(COALESCE(pm_member_id,''))='' THEN 1 ELSE 0 END) AS missing_pm,
      SUM(CASE WHEN active=1 AND TRIM(COALESCE(coe_member_id,''))<>'' THEN 1 ELSE 0 END) AS active_with_coe,
      SUM(CASE WHEN active=1 AND TRIM(COALESCE(sdr_member_id,''))<>'' THEN 1 ELSE 0 END) AS active_with_sdr,
      SUM(CASE WHEN active=1 AND TRIM(COALESCE(apm_member_id,''))<>'' THEN 1 ELSE 0 END) AS active_with_apm,
      SUM(CASE WHEN active=1 AND TRIM(COALESCE(pm_member_id,''))<>'' THEN 1 ELSE 0 END) AS active_with_pm
      FROM account_team_mapping`);
   const duplicates=await first(db,`SELECT COUNT(*) duplicate_normalized_account_names FROM (
     SELECT LOWER(TRIM(account)) key FROM account_team_mapping GROUP BY key HAVING COUNT(*)>1)`);
   const dangling=await first(db,`SELECT COUNT(*) AS active_sdr_without_reporting_record
      FROM account_team_mapping a
      WHERE a.active=1 AND TRIM(COALESCE(a.sdr_member_id,''))<>''
      AND NOT EXISTS (
       SELECT 1 FROM sdr_reporting_mapping s
       WHERE s.sdr_member_id=a.sdr_member_id AND s.active=1)`);
   const related=await first(db,`SELECT
      (SELECT COUNT(*) FROM org_people) AS org_people_rows,
      (SELECT COUNT(*) FROM sdr_reporting_mapping) AS sdr_reporting_rows,
      (SELECT COUNT(*) FROM sdr_reporting_mapping WHERE active=1) AS active_sdr_reporting,
      (SELECT COUNT(*) FROM account_team_mapping WHERE LOWER(TRIM(account)) LIKE 'sagi_%') AS sagi_prefixed_account_names,
      (SELECT COUNT(*) FROM account_team_mapping WHERE LOWER(TRIM(account))='bremer') AS exact_bremer_mapping,
      (SELECT COUNT(*) FROM account_team_mapping WHERE LOWER(TRIM(account))='bremer' AND active=1) AS active_bremer_mapping`);
   const qboCoverage=await first(db,`SELECT
      COUNT(*) AS qbo_rows,
      COUNT(DISTINCT NULLIF(LOWER(TRIM(q.account)),'')) AS distinct_qbo_accounts,
      SUM(CASE WHEN TRIM(COALESCE(q.account,''))<>'' AND EXISTS (
       SELECT 1 FROM account_team_mapping a WHERE a.active=1 AND
         LOWER(TRIM(a.account))=LOWER(TRIM(q.account))
      ) THEN 1 ELSE 0 END) AS qbo_rows_with_active_account_mapping
      FROM qbo_records q`);
   return json({ok:true,database:'CHUCK_DATA_DB',
     schema:{account_team_mapping:mappingCols,sdr_reporting_mapping:reportingCols,org_people:orgCols},
     candidateTables:tables.map(x=>x.name),candidateSchemas:otherSchemas,
     accountMapping:{...mapping,...duplicates,...dangling},
     related:{...related,...qboCoverage}});
  }catch(e){return json({error:'read-only-audit-unavailable',detail:String(e).slice(0,200)},503)}
 }
};