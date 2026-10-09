import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const sql=readFileSync(new URL('../db/queries/0001_live_acceptance_readonly.sql',import.meta.url),'utf8');
const migration=readFileSync(new URL('../db/migrations/0001_phase2_foundation.sql',import.meta.url),'utf8');
const job='job_95c654b2-9729-4c6a-b042-af0adc27bfef';
test('D1 final audit query is one and only one read-only SELECT',()=>{
  const body=sql.replace(/^--[^\n]*$/gm,'').trim();
  assert.match(body,/^SELECT\s/i);
  assert.equal((body.match(/;/g)||[]).length,1);
  assert.ok(body.endsWith(';'));
  assert.doesNotMatch(body,/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|REPLACE|ATTACH|DETACH|VACUUM|PRAGMA)\b/i);
  assert.ok(body.includes(job));
});
test('D1 final audit query matches real migration and reads without mutations',()=>{
 const db=new DatabaseSync(':memory:');
 try {
  db.exec(migration);
  db.prepare('INSERT INTO chmi_jobs(job_id,requester_id,idempotency_key,question,market,region,request_json,plan_json,state,cancel_requested) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(job,'phase2-operator','acceptance-test-key','Sample','Synthetic Market Acceptance','US','{}','{}','cancelled',1);
  for(const [id,action] of [['one','job_planned'],['two','job_cancel_requested']]){
    db.prepare('INSERT INTO chmi_audit(event_id,job_id,actor_id,action) VALUES(?,?,?,?)').run(id,job,'phase2-operator',action);
  }
  db.prepare('INSERT INTO chmi_budget_daily(day_utc,operation,attempted_count,allowed_count) VALUES(?,?,?,?)')
   .run('2026-10-09','new_jobs',1,1);
  const row=db.prepare(sql).get();
  assert.equal(row.state,'cancelled');
  assert.equal(row.audit_events,2);
  assert.equal(row.planning_audits,1);
  assert.equal(row.cancellation_audits,1);
  assert.equal(row.job_evidence,0);
  assert.equal(row.all_documents,0);
  assert.equal(row.daily_jobs_allowed,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chmi_jobs').get().n,1);
 }finally{db.close();}
});
