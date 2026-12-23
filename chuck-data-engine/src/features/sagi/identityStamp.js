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
 *
 * Cost: one grouped read over the window (IDENTITY_STATE_SQL, ranged on
 * idx_sagi_call_logs_day_workspace) lists every name and workspace with the ids
 * they carry now. An UPDATE runs only for a name or workspace that holds a row
 * whose id differs from its target; every UPDATE skipped would change 0 rows.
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

export const IDENTITY_STATE_SQL="SELECT sdr_name,sdr_user_id,workspace_label,client_id FROM sagi_call_logs "+
 "WHERE call_date_local>=? GROUP BY sdr_name,sdr_user_id,workspace_label,client_id";

/** A failure as "<class>: <message>" for the log, without row data: quoted literals, emails and
 * long digit runs are masked and the text is capped. SAGI_* codes pass through unchanged. */
export function stampErrorText(e){
 const message=String(e?.message??e??'');
 if(/^SAGI_[A-Z0-9_]+$/.test(message))return message;
 const kind=String(e?.name||'Error').replace(/[^A-Za-z0-9_]/g,'').slice(0,40)||'Error';
 const text=message.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g,'?').replace(/[^\s@'"]+@[^\s@'"]+/g,'?').replace(/\d{4,}/g,'#').replace(/\s+/g,' ').trim().slice(0,200);
 return kind+': '+(text||'no message');
}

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
 const [employees,workspaces,state]=await Promise.all([
  db.prepare(IDENTITY_EMPLOYEE_SQL).all(),
  db.prepare(IDENTITY_WORKSPACE_SQL).all(),
  db.prepare(IDENTITY_STATE_SQL).bind(since).all()
 ]);
 const index=employeeNameIndex(employees?.results||[]);
 const clients=workspaceClientIndex(workspaces?.results||[]);
 // Ids each name and workspace carries in the window now (SQL NULL kept as null).
 const nameIds=new Map(),labelIds=new Map();
 for(const r of state?.results||[]){
  const name=r.sdr_name??null,user=r.sdr_user_id==null?null:Number(r.sdr_user_id),client=r.client_id==null?null:Number(r.client_id);
  (nameIds.get(name)??nameIds.set(name,new Set()).get(name)).add(user);
  (labelIds.get(r.workspace_label)??labelIds.set(r.workspace_label,new Set()).get(r.workspace_label)).add(client);
 }
 const differs=(ids,target)=>[...ids].some(v=>v!==target);
 const statements=[];
 let matchedNames=0,mappedWorkspaces=0;
 for(const [name,ids] of nameIds){
  const id=sdrUserIdFor(index,name);if(id!==null)matchedNames++;
  if(differs(ids,id))statements.push(db.prepare('UPDATE sagi_call_logs SET sdr_user_id=? WHERE sdr_name IS ? AND call_date_local>=? AND sdr_user_id IS NOT ?')
   .bind(id,name,since,id));
 }
 for(const [label,ids] of labelIds){
  const id=clients.has(label)?clients.get(label):null;if(id!==null)mappedWorkspaces++;
  if(differs(ids,id))statements.push(db.prepare('UPDATE sagi_call_logs SET client_id=? WHERE workspace_label=? AND call_date_local>=? AND client_id IS NOT ?')
   .bind(id,label,since,id));
 }
 let changed=0,rowsRead=0,d1Ms=0;
 for(const r of [employees,workspaces,state]){rowsRead+=Number(r?.meta?.rows_read||0);d1Ms+=Number(r?.meta?.duration||0)}
 for(let i=0;i<statements.length;i+=batchSize){
  const results=await db.batch(statements.slice(i,i+batchSize));
  for(const r of results||[]){changed+=Number(r?.meta?.changes||0);rowsRead+=Number(r?.meta?.rows_read||0);d1Ms+=Number(r?.meta?.duration||0)}
 }
 return {status:'stamped',since,names:nameIds.size,matchedNames,
  workspaces:labelIds.size,mappedWorkspaces,updates:statements.length,rowsChanged:changed,
  rowsRead,d1Ms:Math.round(d1Ms)};
}
