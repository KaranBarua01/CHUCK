// Generate one localhost-only, never-deployed Worker bound to the existing
// production D1. Exposes exactly /preflight and /audit; no generic SQL endpoint.
import fs from 'node:fs';
import path from 'node:path';
import {summarySql,auditSql} from '../../scripts/qbo-canonical-audit-queries.mjs';

const root=process.cwd();
const config=fs.readFileSync(path.join(root,'wrangler.jsonc'),'utf8');
const match=config.match(/"CHUCK_QBO_INTAKE_TEST_CHANNEL_ID"\s*:\s*"([^"]+)"/);
if(!match)throw Error('Missing test-channel exclusion');
if(!/"CHUCK_QBO_CANONICAL_MEETING_UPDATES_ENABLED"\s*:\s*"true"/.test(config))
  throw Error('Canonical meeting updates must be enabled to audit live projection');
for(const sql of [summarySql,auditSql]){
  if(!/^\s*(WITH|SELECT)\b/i.test(sql)||
    /\b(INSERT|UPDATE|DELETE|DROP|ALTER|REPLACE|CREATE|ATTACH|DETACH)\b/i.test(sql))
    throw Error('Audit has unsafe SQL');
}
const temporaryConfig={
  name:'chuck-qbo-canonical-audit-one-shot-dev',
  main:'src/qbo-canonical-audit-one-shot-dev.js',
  compatibility_date:'2026-08-17',
  workers_dev:false,preview_urls:false,
  d1_databases:[{binding:'CHUCK_DATA_DB',database_name:'injcoedb',
    database_id:'c1de84d1-1068-44e5-a59a-39a22cba4a84',remote:true}]
};
fs.writeFileSync('wrangler.qbo-canonical-audit.jsonc',
  JSON.stringify(temporaryConfig,null,2)+'\n',{mode:0o600});
const source=`
const SUMMARY_SQL=${JSON.stringify(summarySql)};
const AUDIT_SQL=${JSON.stringify(auditSql)};
const TEST_CHANNEL=${JSON.stringify(match[1])};
const json=(body,status=200)=>new Response(JSON.stringify(body),
  {status,headers:{'content-type':'application/json'}});
export default {
  async fetch(request,env){
    if(request.method!=='POST'||!env.QBO_AUDIT_TOKEN||
      env.QBO_AUDIT_TOKEN.length<32||
      request.headers.get('x-qbo-audit-token')!==env.QBO_AUDIT_TOKEN)
      return new Response('Not Found',{status:404});
    const path=new URL(request.url).pathname;
    if(path==='/preflight'){
      try{
        await env.CHUCK_DATA_DB.prepare("SELECT id FROM qbo_records WHERE 0").all();
        await env.CHUCK_DATA_DB.prepare("SELECT submission_id FROM qbo_intake_submissions WHERE 0").all();
        await env.CHUCK_DATA_DB.prepare("SELECT event_id FROM qbo_intake_events WHERE 0").all();
        return json({ok:true,database:'injcoedb',preflight:'ready'});
      }catch{return json({ok:false,reason:'D1 preflight failed'},503)}
    }
    if(path!=='/audit')return new Response('Not Found',{status:404});
    try{
      const db=env.CHUCK_DATA_DB;
      const [summary,audits]=await Promise.all([
        db.prepare(SUMMARY_SQL).bind(TEST_CHANNEL).first(),
        db.prepare(AUDIT_SQL).bind(TEST_CHANNEL).first()
      ]);
      if(!summary||!audits||[summary,audits].some(group=>
        Object.values(group).some(v=>!Number.isSafeInteger(Number(v))||Number(v)<0)))
        return json({ok:false,reason:'Metric validation failed'},503);
      return json({ok:true,database:'injcoedb',summary,audits,
        changes_performed:0});
    }catch(error){
      // Intentionally do not expose SQL, identifiers or sensitive D1 errors.
      console.warn('QBO canonical D1 audit query failed');
      return json({ok:false,reason:'D1 read failed'},503);
    }
  }
};
`;
fs.writeFileSync('src/qbo-canonical-audit-one-shot-dev.js',source,{mode:0o600});
