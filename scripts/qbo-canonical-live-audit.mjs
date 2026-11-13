// Owner-only, private-repo live audit. Reads aggregate D1 counts through a
// temporary localhost-only Wrangler D1 binding; never through the public API.
// No person/contact fields are printed, and no database writes are issued.
import {readFileSync,appendFileSync} from 'node:fs';
import {summarySql,auditSql} from './qbo-canonical-audit-queries.mjs';

const config=readFileSync(new URL('../chuck-automation/wrangler.jsonc',import.meta.url),'utf8');
if(!/"CHUCK_QBO_CANONICAL_MEETING_UPDATES_ENABLED"\s*:\s*"true"/.test(config))
  throw Error('Canonical meeting flag is not active in the inspected source');
const token=process.env.QBO_AUDIT_TOKEN||'';
if(token.length<32)throw Error('Local diagnostic token missing');
const endpoint=process.env.QBO_AUDIT_LOCAL_ENDPOINT||'http://127.0.0.1:8881/audit';
for(const sql of [summarySql,auditSql]){
  if(!/^\s*(SELECT|WITH)\b/i.test(sql)||
    /\b(INSERT|UPDATE|DELETE|DROP|ALTER|REPLACE|CREATE|ATTACH|DETACH)\b/i.test(sql))
    throw Error('Unsafe diagnostic SQL blocked');
}
const response=await fetch(endpoint,{
  method:'POST',
  headers:{'x-qbo-audit-token':token,'Content-Type':'application/json'},
  body:JSON.stringify({request:'read-only-canonical-summary'})
});
if(!response.ok){
  const failure=await response.json().catch(()=>({}));
  const phase=['summary','audit','metrics'].includes(failure?.phase)?failure.phase:'unknown';
  const reason=/^[a-zA-Z0-9_.:-]{1,90}$/.test(String(failure?.reason||''))?
    failure.reason:'unclassified';
  throw Error('Local D1 audit unavailable: HTTP '+response.status+
    '; phase='+phase+'; reason='+reason);
}
const body=await response.json();
if(body?.ok!==true||body.database!=='injcoedb')
  throw Error('Local D1 diagnostic identity failed');
const {summary,audits}=body;
for(const group of [summary,audits]){
  if(!group||typeof group!=='object'||Object.values(group).some(v=>
    !Number.isSafeInteger(Number(v))||Number(v)<0))
    throw Error('Unexpected diagnostic metrics');
}
const reasons=[];
if(summary.approved_production_meetings===0)reasons.push('No approved production A-series Meeting is eligible');
for(const key of [
  'missing_official_rows','wrong_official_status','achievement_date_mismatches',
  'schedule_mismatches','missing_official_version','non_aseries_chuck_rows',
  'unapproved_or_unowned_rows'
])if(Number(summary[key])!==0)reasons.push(key+'='+summary[key]);
if(Number(summary.historical_qfr_rows)<1972)
  reasons.push('Historical QFR count below previous verified baseline');
for(const key of ['latest_identity_audit_mismatches','latest_reschedule_audit_mismatches'])
  if(Number(audits[key])!==0)reasons.push(key+'='+audits[key]);
const result={audit:'canonical-qbo-production-read-only',
  status:reasons.length?'NEEDS_REVIEW':'PASS',
  generated_at:new Date().toISOString(),summary,audits,reasons,
  changes_performed:0,personally_identifying_fields_returned:0};
console.log(JSON.stringify(result,null,2));
if(process.env.GITHUB_STEP_SUMMARY){
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    '### Canonical QBO D1 read-only audit\n\nStatus: **'+result.status+'**\n\n'+
    '```json\n'+JSON.stringify({summary,audits,reasons},null,2)+'\n```\n');
}
if(reasons.length)process.exitCode=1;
