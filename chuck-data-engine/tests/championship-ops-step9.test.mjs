import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {readOpsControl,applyOpsControlAction,OPS_CONTROL_SCHEMA} from
 '../src/features/championship/opsControl.js';
import {serveOpsControlRead,serveOpsControlWrite} from
 '../src/features/championship/opsGateway.js';

const SDR='U0SDR000001',ATL='U0ATL000001',ATL2='U0ATL000002';
const TL='U0TL0000001',COE='U0COE000001',COE2='U0COE000002';
const COETL='U0COETL0001',APM='U0APM000001',PM='U0PM0000001';
const ADMIN='U0ADMIN00001',OWNER='U0AVDCE4CNB',SECOND='U0BGWJ4LFBM';
const NOW=Date.parse('2026-11-18T14:00:00Z');
const schema=n=>fs.readFileSync(new URL('../migrations/'+n,import.meta.url),'utf8');
const UUID=()=>crypto.randomUUID();
function fixture(){
 const sql=new DatabaseSync(':memory:');
 sql.exec('PRAGMA foreign_keys=ON');
 sql.exec([
  'CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,email TEXT,team TEXT,role TEXT,manager_member_id TEXT,active INTEGER)',
  'CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT)',
  'CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT,PRIMARY KEY(public_id,permission))',
  'CREATE TABLE lynx_admin_full_grants(public_id TEXT PRIMARY KEY,revoked_at_utc TEXT)',
  'CREATE TABLE account_team_mapping(account TEXT PRIMARY KEY,coe_member_id TEXT,apm_member_id TEXT,pm_member_id TEXT,atl_member_id TEXT,active INTEGER)'
 ].join(';')+';');
 const people=[
  [SDR,'Driver','SDR','SDR',ATL],[ATL,'ATL One','SDR','ATL',TL],
  [ATL2,'Unrelated ATL','SDR','ATL',null],[TL,'Department TL','SDR','TL',null],
  [COE,'COE owner','COE','COE',COETL],[COE2,'COE external','COE','COE',null],
  [COETL,'COE supervisor','COE','COE_TL',null],
  [APM,'Account coordinator','APM','APM',PM],[PM,'Project manager','APM','PM',null],
  [ADMIN,'Ordinary Admin','APM','PM',null],
  [OWNER,'Super Admin owner','COE','COE_ATL',null],
  [SECOND,'Former second admin','COE','COE_ATL',null]
 ];
 for(const [id,name,team,role,manager] of people){
  sql.prepare('INSERT INTO org_people VALUES(?,?,?,?,?,?,1)')
   .run(id,name,id+'@example.invalid',team,role,manager);
  sql.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?)')
   .run('otp-'+id,id,1,'2026-11-18T11:00:00Z','verified-fixture');
 }
 for(const id of [ADMIN,OWNER,SECOND])
  sql.prepare("INSERT INTO lynx_otp_access_grants VALUES(?,'lynx.admin',NULL)")
   .run('otp-'+id);
 for(const id of [OWNER,SECOND])
  sql.prepare('INSERT INTO lynx_admin_full_grants VALUES(?,NULL)').run('otp-'+id);
 for(const [account,coe,apm] of [
  ['CLIENT_ALPHA',COE,APM],['CLIENT_BETA',COE2,null]
 ])sql.prepare('INSERT INTO account_team_mapping VALUES(?,?,?,?,?,1)')
   .run(account,coe,apm,null,ATL);
 sql.exec(schema('championship-002-identity-history.sql'));
 sql.exec(schema('championship-009-ops-control.sql'));
 sql.prepare('INSERT INTO championship_membership_events '+
  '(event_id,sdr_member_id,atl_member_id,tl_member_id,action,effective_on,'+
  'evidence_ref,verified_by_member_id,reason,recorded_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?)')
 .run('confirmed-ops-roster-1',SDR,ATL,TL,'ASSIGN','2026-11-01',
  'independently-reviewed-roster',OWNER,'Synthetic verified team membership',
  '2026-11-18T10:00:00Z');
 const db={prepare(q){
  const s=sql.prepare(q);
  return {bind(...args){return{
   async all(){return{success:true,results:s.all(...args)}},
   async first(){return s.get(...args)||null},
   async run(){return s.run(...args)}
  }}};
 }};
 const env={CHUCK_DATA_DB:db,CHUCK_QBO_INSIGHTS_TOKEN:'S'.repeat(48),
  CHUCK_CHAMPIONSHIP_OPS_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_OPS_WRITES_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_IDENTITY_ENABLED:'true',
  CHUCK_CHAMPIONSHIP_PERFORMANCE_ENABLED:'false',
  CHUCK_CHAMPIONSHIP_CLIENT360_ENABLED:'false'};
 const actor=(id,other={})=>({publicId:'otp-'+id,
  slackMemberId:id,now:NOW,...other});
 const read=(id,other={})=>readOpsControl(env,{
  ...actor(id),month:'2026-11',...other});
 const detect=(id=ATL,other={})=>applyOpsControlAction(env,{
  ...actor(id),requestId:UUID(),stage:'DETECTED',
  scopeKind:'ATL',scopeRef:ATL,category:'COACHING_PLAN',priority:'HIGH',
  observation:'Review evidence before planning any coaching intervention.',
  evidenceRef:'source-reviewed-metric-202611',...other});
 const step=(id,caseState,stage,other={})=>applyOpsControlAction(env,{
  ...actor(id),requestId:UUID(),stage,
  caseId:caseState.caseId,previousEventId:caseState.eventId,
  observation:'A documented action and reviewer interpretation were recorded.',
  evidenceRef:'signed-review-evidence-202611',
  ...other});
 const request=(body,write=false,token='S'.repeat(48),method='POST')=>
  new Request('https://chuck-data-engine.internal/v1/private/championship/operations'+
   (write?'/action':''),{method,headers:{'Content-Type':'application/json',
     'x-chuck-insights-token':token},
    ...(method==='GET'?{}:{body:JSON.stringify(body)})});
 return {sql,db,env,read,actor,detect,step,request,close:()=>sql.close()};
}
test('Team Principal cockpit stays truthful with no signed performance sources',async()=>{
 const f=fixture(),x=await f.read(ATL);
 assert.equal(x.ok,true);
 assert.equal(x.schema,OPS_CONTROL_SCHEMA);
 assert.equal(x.operations.counts.open,0);
 assert.deepEqual(x.operations.scopes.map(s=>s.ref),[ATL]);
 assert.equal(x.sourceIntegrity.sourceAvailability.manager.status,'STEP07_NOT_RELEASED');
 assert.equal(x.sourceIntegrity.sourceAvailability.client.status,'STEP08_NOT_RELEASED');
 assert.equal(x.policy.noAutomaticCaseCreation,true);
 f.close();
});
test('TL can access only verified historical ATL subordinate, not all ATL roles',async()=>{
 const f=fixture(),x=await f.read(TL);
 assert.equal(x.ok,true);
 assert(x.operations.scopes.some(s=>s.kind==='TL'&&s.ref===TL));
 assert(x.operations.scopes.some(s=>s.kind==='ATL'&&s.ref===ATL));
 assert(!x.operations.scopes.some(s=>s.ref===ATL2));
 f.close();
});
test('one manager can detect, review, assign and action; independent TL resolves',async()=>{
 const f=fixture();
 const first=await f.detect();
 assert.equal(first.status,'DETECTED');
 const reviewed=await f.step(ATL,first,'REVIEWED');
 const assigned=await f.step(ATL,reviewed,'ASSIGNED',{
  ownerMemberId:ATL,dueOn:'2026-11-24'});
 const actioned=await f.step(ATL,assigned,'ACTIONED',{
  evidenceRef:'signed-after-action-evidence'});
 assert.equal(actioned.status,'ACTIONED');
 const self=await f.step(ATL,actioned,'RESOLVED');
 assert.equal(self.status,403); // independent closure
 const resolved=await f.step(TL,actioned,'RESOLVED',{
  evidenceRef:'independent-closeout-proof-202611'});
 assert.equal(resolved.status,'RESOLVED');
 const out=await f.read(ATL),c=out.operations.cases[0];
 assert.equal(c.stage,'RESOLVED');
 assert.equal(c.history.length,5);
 assert.equal(c.sourceEvidenceRef,'source-reviewed-metric-202611');
 assert.equal(c.afterEvidenceRef,'independent-closeout-proof-202611');
 assert.equal(out.operations.counts.open,0);
 assert.equal(out.operations.counts.resolved,1);
 const ledger=f.sql.prepare('SELECT COUNT(*) n FROM championship_ops_events').get();
 assert.equal(ledger.n,5);
 f.close();
});
test('missing reviewer/assignment evidence, owner and due date fail closed',async()=>{
 const f=fixture(),one=await f.detect();
 const early=await f.step(ATL,one,'ACTIONED');
 assert.equal(early.status,409);
 const bad=await f.step(ATL,one,'REVIEWED',{evidenceRef:'brief'});
 assert.equal(bad.status,400);
 const reviewed=await f.step(ATL,one,'REVIEWED');
 const without=await f.step(ATL,reviewed,'ASSIGNED');
 assert.equal(without.status,400);
 const unrelated=await f.step(ATL,reviewed,'ASSIGNED',{
  ownerMemberId:ATL2,dueOn:'2026-11-24'});
 assert.equal(unrelated.status,403);
 f.close();
});
test('CAS previous-event protects against stale or concurrent stage changes',async()=>{
 const f=fixture(),first=await f.detect();
 const reviewed=await f.step(ATL,first,'REVIEWED');
 const replay=await f.step(ATL,first,'REVIEWED');
 assert.equal(replay.status,409);
 const missing=await f.step(ATL,reviewed,'ACTIONED');
 assert.equal(missing.status,409);
 f.close();
});
test('request idempotency is persisted and changed payload is rejected',async()=>{
 const f=fixture(),id=UUID();
 const p={requestId:id};
 const a=await f.detect(ATL,p),b=await f.detect(ATL,p);
 assert.equal(a.applied,true);assert.equal(b.applied,false);
 assert.equal(a.caseId,b.caseId);
 const conflict=await f.detect(ATL,{requestId:id,priority:'CRITICAL'});
 assert.equal(conflict.status,409);
 assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM championship_ops_events').get().n,1);
 f.close();
});
test('immutable D1 actions reject UPDATE, DELETE and disconnected successor',async()=>{
 const f=fixture(),a=await f.detect();
 assert.throws(()=>f.sql.prepare("DELETE FROM championship_ops_events").run());
 assert.throws(()=>f.sql.prepare("UPDATE championship_ops_events SET priority='LOW'").run());
 const foreign=await f.step(ATL,a,'REVIEWED',{caseId:'ops-'+UUID()});
 assert.equal(foreign.status,409);
 f.close();
});
test('COE, COE manager, APM, PM see only exact current authorized accounts',async()=>{
 const f=fixture();
 const a=await f.read(COE),pm=await f.read(PM),supervisor=await f.read(COETL);
 assert.deepEqual(a.operations.scopes.map(s=>s.ref),['CLIENT_ALPHA']);
 assert.deepEqual(pm.operations.scopes.map(s=>s.ref),['CLIENT_ALPHA']);
 assert.deepEqual(supervisor.operations.scopes.map(s=>s.ref),['CLIENT_ALPHA']);
 const other=await f.read(COE2);
 assert.deepEqual(other.operations.scopes.map(s=>s.ref),['CLIENT_BETA']);
 f.close();
});
test('COE cannot view or create case outside current account ownership',async()=>{
 const f=fixture(),created=await f.detect(COE,{
  scopeKind:'CLIENT',scopeRef:'CLIENT_ALPHA',category:'CLIENT_COVERAGE'});
 assert.equal(created.ok,true);
 assert.equal((await f.read(COE2)).operations.cases.length,0);
 const fail=await f.detect(COE,{scopeKind:'CLIENT',scopeRef:'CLIENT_BETA',
  category:'CLIENT_COVERAGE'});
 assert.equal(fail.status,403);
 f.close();
});
test('ordinary Admin is global READ only even when underlying role is PM',async()=>{
 const f=fixture(),x=await f.read(ADMIN);
 assert.equal(x.visibility,'AUTHORIZED_ADMIN_GLOBAL');
 assert.equal(x.operations.writeEnabled,false);
 const refused=await f.detect(ADMIN,{scopeKind:'CLIENT',
  scopeRef:'CLIENT_ALPHA',category:'CLIENT_COVERAGE'});
 assert.equal(refused.status,403);
 f.close();
});
test('legacy second Super Admin cannot mutate Step09 queue',async()=>{
 const f=fixture();
 assert.equal((await f.read(SECOND)).subject.administrativeRole,'SUPER_ADMIN');
 const denied=await f.detect(SECOND,{scopeKind:'CLIENT',scopeRef:'CLIENT_ALPHA',
  category:'CLIENT_COVERAGE'});
 assert.equal(denied.status,403);
 const owner=await f.detect(OWNER,{scopeKind:'CLIENT',
  scopeRef:'CLIENT_ALPHA',category:'CLIENT_COVERAGE'});
 assert.equal(owner.ok,true);
 f.close();
});
test('nonmanager SDR has no COO cockpit or issue write permissions',async()=>{
 const f=fixture();
 assert.equal((await f.read(SDR)).status,403);
 assert.equal((await f.detect(SDR)).status,403);
 f.close();
});
test('feature switches disable write access separately from read access',async()=>{
 const f=fixture();
 f.env.CHUCK_CHAMPIONSHIP_OPS_WRITES_ENABLED='false';
 assert.equal((await f.detect()).status,404);
 assert.equal((await f.read(ATL)).ok,true);
 f.env.CHUCK_CHAMPIONSHIP_OPS_ENABLED='false';
 const request=f.request({publicId:'otp-'+ATL,slackMemberId:ATL,month:'2026-11'});
 assert.equal((await serveOpsControlRead(request,f.env)).status,404);
 f.close();
});
test('gateway needs an unguessable internal service token and rejects forged role',async()=>{
 const f=fixture();
 const body={publicId:'otp-'+ATL,slackMemberId:ATL,month:'2026-11'};
 assert.equal((await serveOpsControlRead(f.request(body,false,'wrong'),f.env)).status,404);
 assert.equal((await serveOpsControlRead(f.request({...body,role:'SUPER_ADMIN'}),f.env)).status,400);
 const ok=await serveOpsControlRead(f.request(body),f.env);
 assert.equal(ok.status,200);
 assert.equal(ok.headers.get('Cache-Control'),'private, no-store');
 const write={publicId:'otp-'+ATL,slackMemberId:ATL,
  requestId:UUID(),stage:'DETECTED',scopeKind:'ATL',scopeRef:ATL,
  category:'DATA_RECONCILIATION',priority:'HIGH',
  observation:'Review a verified source discrepancy before team action.',
  evidenceRef:'source-reviewed-mismatch-ref'};
 const resp=await serveOpsControlWrite(f.request(write,true),f.env);
 assert.equal(resp.status,200);
 assert.equal((await resp.json()).stage,'DETECTED');
 f.close();
});
