/**
 * SAGI-004: stamp each call with LYNX's client id (client_registry.client_id via
 * sagi_workspace_mapping) and SDR user id (user_registry.user_id).
 *
 * Attribution must equal LYNX's SAGI Calls view (lynx main 6da9a14,
 * call-insights-api.ts workspaceSql/employeeSql and call-insights-model.ts
 * normalizeCallerName/employeeNameIndex): normalized exact name match on
 * display name, full name or sagi_caller_name; a name shared by several
 * employees, the no-agent caller and listed non-SDR callers stay NULL. Never fuzzy.
 *
 * Every pass re-derives both ids for calls on or after the window start and
 * rewrites only rows whose stored id differs, so changed or removed links
 * propagate (to NULL when a link disappears).
 */
import {sagiHistorySince} from './ingest.js';

export const SAGI_IDENTITY_DEFAULT_SINCE='2026-12-01';
export const NON_SDR_CALLERS=Object.freeze(['logan roliff']);
export const NO_AGENT_CALLER='unassigned';
export const normalizeCallerName=name=>String(name??'').toLowerCase()
 .replace(/[\u2019']/g,'').replace(/[.\-_,]/g,' ').replace(/\s+/g,' ').trim();

export const IDENTITY_WORKSPACE_SQL="SELECT m.workspace_label,c.client_id FROM sagi_workspace_mapping m "+
 "JOIN client_registry c ON lower(trim(c.account_key))=lower(trim(m.account))";
export const IDENTITY_EMPLOYEE_SQL="SELECT u.user_id,u.display_name,p.name full_name,u.sagi_caller_name "+
 "FROM user_registry u LEFT JOIN org_people p ON p.member_id=u.slack_member_id";

export const sagiIdentityStampEnabled=env=>String(env?.SAGI_IDENTITY_STAMP_ENABLED||'')==='true';

export function employeeNameIndex(rows){
 const index=new Map();
 for(const r of rows)for(const raw of [r.display_name,r.full_name,r.sagi_caller_name]){
  if(typeof raw!=='string')continue;
  const n=normalizeCallerName(raw);if(!n)continue;
  const s=index.get(n)??new Set();s.add(Number(r.user_id));index.set(n,s);
 }
 return index;
}
export function sdrUserIdFor(index,sdrName){
 const n=normalizeCallerName(sdrName);
 if(!n||n===NO_AGENT_CALLER||NON_SDR_CALLERS.includes(n))return null;
 const ids=index.get(n);
 return ids&&ids.size===1?[...ids][0]:null;
}
export function workspaceClientIndex(rows){
 const map=new Map();
 for(const r of rows)map.set(String(r.workspace_label),Number(r.client_id));
 return map;
}

export async function stampSagiCallIdentity(env,{batchSize=50}={}){
 if(!sagiIdentityStampEnabled(env))return {status:'disabled'};
 const db=env?.CHUCK_DATA_DB;
 if(!db?.prepare||!db?.batch)throw Error('SAGI_D1_UNAVAILABLE');
 const since=sagiHistorySince(env)??SAGI_IDENTITY_DEFAULT_SINCE;
 const [employees,workspaces,names,labels]=await Promise.all([
  db.prepare(IDENTITY_EMPLOYEE_SQL).all(),
  db.prepare(IDENTITY_WORKSPACE_SQL).all(),
  db.prepare('SELECT DISTINCT sdr_name FROM sagi_call_logs WHERE call_date_local>=?').bind(since).all(),
  db.prepare('SELECT DISTINCT workspace_label FROM sagi_call_logs WHERE call_date_local>=?').bind(since).all()
 ]);
 const index=employeeNameIndex(employees?.results||[]);
 const clients=workspaceClientIndex(workspaces?.results||[]);
 const statements=[];
 let matchedNames=0,mappedWorkspaces=0;
 for(const {sdr_name:name} of names?.results||[]){
  const id=sdrUserIdFor(index,name);if(id!==null)matchedNames++;
  statements.push(db.prepare('UPDATE sagi_call_logs SET sdr_user_id=? WHERE sdr_name IS ? AND call_date_local>=? AND sdr_user_id IS NOT ?')
   .bind(id,name??null,since,id));
 }
 for(const {workspace_label:label} of labels?.results||[]){
  const id=clients.has(label)?clients.get(label):null;if(id!==null)mappedWorkspaces++;
  statements.push(db.prepare('UPDATE sagi_call_logs SET client_id=? WHERE workspace_label=? AND call_date_local>=? AND client_id IS NOT ?')
   .bind(id,label,since,id));
 }
 let changed=0;
 for(let i=0;i<statements.length;i+=batchSize){
  const results=await db.batch(statements.slice(i,i+batchSize));
  for(const r of results||[])changed+=Number(r?.meta?.changes||0);
 }
 return {status:'stamped',since,names:(names?.results||[]).length,matchedNames,
  workspaces:(labels?.results||[]).length,mappedWorkspaces,rowsChanged:changed};
}
