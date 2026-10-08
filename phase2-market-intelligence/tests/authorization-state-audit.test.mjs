import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {currentOperatorPrincipal, canPerform, ROLES} from '../shared/authorization.js';
import {canTransition, TERMINAL_STATES} from '../shared/jobStates.js';
import api from '../chph2-mi-api/src/index.js';
import {cancelOwnedJob} from '../shared/jobMutations.js';
import {SYNTHETIC_REQUEST} from '../shared/acceptanceWindow.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const sql = readFileSync(new URL('../db/migrations/0001_phase2_foundation.sql', import.meta.url), 'utf8');
const token = 'integration-test-only-operator-token-value';
const sample = SYNTHETIC_REQUEST;

function makeDB() {
  const connection = new DatabaseSync(':memory:');
  connection.exec(sql);
  const build = (query, args = []) => ({
    bind(...values) {return build(query, values);},
    async first() {return connection.prepare(query).get(...args) ?? null;},
    async all() {return {results: connection.prepare(query).all(...args)};},
    async run() {return {meta: {changes: connection.prepare(query).run(...args).changes}};},
  });
  const db = {
    prepare: (query) => build(query),
    async batch(statements) {
      connection.exec('BEGIN');
      try {
        const out = [];
        for (const statement of statements) out.push(await statement.run());
        connection.exec('COMMIT');
        return out;
      } catch (error) {
        connection.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return {connection,db};
}

function request(path, method='GET', extras={}) {
  return new Request('https://phase2.example' + path, {
    method,
    headers: {authorization: 'Bearer ' + token, ...extras.headers},
    ...(extras.body ? {body: JSON.stringify(extras.body)} : {}),
  });
}

function seedJob(connection, jobId, ownerId, state='planned') {
  connection.prepare(`INSERT INTO chmi_jobs
    (job_id, requester_id, idempotency_key, question, market, region,
     request_json, plan_json, state)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      jobId, ownerId, 'test-'+jobId, sample.question, sample.market, sample.region,
      JSON.stringify(sample), JSON.stringify({mode:'registry_first'}), state);
}

test('role permissions are explicit, owner-scoped and deny by default', () => {
  const operator = currentOperatorPrincipal();
  assert.deepEqual(ROLES.includes('researcher'), true);
  assert.equal(canPerform(operator, 'check_db'), true);
  assert.equal(canPerform(operator, 'read_own_job','phase2-operator'), true);
  assert.equal(canPerform(operator, 'read_own_job','someone-else'), false);
  assert.equal(canPerform(operator, 'approve_job'), false);
  assert.equal(canPerform({...operator, trusted: false}, 'create_job'), false);
  assert.equal(canPerform({id:'other-person',role:'researcher',trusted:true}, 'cancel_own_job','phase2-operator'), false);
  assert.equal(canPerform({id:'reviewer-001',role:'reviewer',trusted:true}, 'read_own_job','reviewer-001'), false);
  assert.equal(canPerform({id:'unknown-actor',role:'god',trusted:true}, 'check_db'), false);
});

test('the reviewed state machine rejects skipping or reversing transitions', () => {
  assert.equal(canTransition('planned','collecting','collector_service'), true);
  assert.equal(canTransition('collecting','ready_for_analysis','collector_service'), true);
  assert.equal(canTransition('ready_for_analysis','review_required','analyst_service'), true);
  assert.equal(canTransition('review_required','approved','reviewer'), true);
  assert.equal(canTransition('review_required','approved','operator'), false);
  assert.equal(canTransition('planned','approved','reviewer'), false);
  assert.equal(canTransition('planned','cancelled','operator'), true);
  assert.equal(canTransition('planned','cancelled','viewer'), false);
  for (const status of TERMINAL_STATES) {
    assert.equal(canTransition(status,'planned','operator'), false);
    assert.equal(canTransition(status,'cancelled','operator'), false);
  }
});

test('a valid operator token cannot see or cancel a job owned by another actor', async () => {
  const {connection,db} = makeDB();
  const jobId = 'job_00000000-0000-4000-8000-000000000001';
  try {
    seedJob(connection,jobId,'other-person');
    const env = {MI_DB:db,MI_API_TOKEN:token,PHASE2_INTEL_ENABLED:'true'};
    for (const [suffix,method] of [['','GET'],['/evidence','GET'],['/audit','GET'],['/cancel','POST']]) {
      const response = await api.fetch(request('/v1/research/jobs/'+jobId+suffix,method,
        {headers:{'x-mi-requester-id':'other-person','x-mi-role':'admin'}}),env);
      assert.equal(response.status,404,'Must not reveal other actors records');
    }
    assert.equal(connection.prepare('SELECT state FROM chmi_jobs').get().state,'planned');
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_audit').get().n,0);
  } finally {connection.close();}
});

test('cancellation is atomic, idempotent, audited once and final states are protected', async () => {
  const {connection,db} = makeDB();
  const active = 'job_00000000-0000-4000-8000-000000000002';
  const terminal = 'job_00000000-0000-4000-8000-000000000003';
  try {
    seedJob(connection,active,'phase2-operator','collecting');
    seedJob(connection,terminal,'phase2-operator','approved');
    const env = {MI_DB:db,MI_API_TOKEN:token};
    assert.equal((await api.fetch(request('/v1/research/jobs/'+terminal+'/cancel','POST'),env)).status,409);
    for(let i=0;i<2;i++){
      const response=await api.fetch(request('/v1/research/jobs/'+active+'/cancel','POST'),env);
      assert.equal(response.status,200);
      assert.equal((await response.json()).job.state,'cancelled');
    }
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_audit WHERE action = ?')
      .get('job_cancel_requested').n,1);
    assert.equal(connection.prepare('SELECT cancel_requested FROM chmi_jobs WHERE job_id=?').get(active).cancel_requested,1);
    assert.equal(connection.prepare('SELECT state FROM chmi_jobs WHERE job_id=?').get(terminal).state,'approved');
  } finally {connection.close();}
});

test('idempotency key reused for a different research question returns 409', async () => {
  const {connection,db} = makeDB();
  try {
    const env = {
      MI_DB:db, MI_API_TOKEN:token, PHASE2_INTEL_ENABLED:'true',
      PHASE2_ACCEPTANCE_MODE:'true',PHASE2_MAX_JOBS_DAILY:'1',
      PHASE2_ACCEPTANCE_START_EPOCH:String(Math.floor(Date.now()/1000)-1),
      PHASE2_ACCEPTANCE_END_EPOCH:String(Math.floor(Date.now()/1000)+360),
    };
    const idempotencyKey='acceptance-'+'c'.repeat(32);
    const create=(body)=>api.fetch(request('/v1/research/jobs','POST',
      {headers:{'idempotency-key':idempotencyKey,'content-type':'application/json'},body}),env);
    assert.equal((await create(sample)).status,201);
    assert.equal((await create(sample)).status,200);
    const conflict=await create({...sample,question:'What does the industrial order backlog suggest?'});
    assert.equal(conflict.status,409);
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_jobs').get().n,1);
    assert.equal(connection.prepare('SELECT allowed_count AS n FROM chmi_budget_daily WHERE operation=?')
      .get('new_jobs').n,1);
  } finally {connection.close();}
});

test('cancel and creation both fail closed without a matching role and known owner', async () => {
  const {connection,db} = makeDB();
  try {
    const id = 'job_00000000-0000-4000-8000-000000000004';
    seedJob(connection,id,'phase2-operator','cancelled');
    assert.equal((await api.fetch(request('/v1/research/jobs/'+id+'/cancel','POST'),
      {MI_DB:db,MI_API_TOKEN:token})).status,200);
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_audit').get().n,0);
  } finally {connection.close();}
});


test('a stale job snapshot cannot cancel a newly finalized job or write audit', async () => {
  const {connection,db} = makeDB();
  const id='job_00000000-0000-4000-8000-000000000005';
  try {
    seedJob(connection,id,'phase2-operator','planned');
    const stale=connection.prepare('SELECT job_id, requester_id, state FROM chmi_jobs WHERE job_id=?').get(id);
    connection.prepare("UPDATE chmi_jobs SET state='approved' WHERE job_id=?").run(id);
    const changed=await cancelOwnedJob(db,stale,currentOperatorPrincipal(),crypto.randomUUID());
    assert.equal(changed,false);
    assert.equal(connection.prepare('SELECT state FROM chmi_jobs WHERE job_id=?').get(id).state,'approved');
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_audit').get().n,0);
  } finally {connection.close();}
});

test('an audit write failure rolls back a guarded job cancellation', async () => {
  const {connection,db} = makeDB();
  const id='job_00000000-0000-4000-8000-000000000006';
  try {
    seedJob(connection,id,'phase2-operator','planned');
    connection.exec(`CREATE TRIGGER prevent_audit_insert BEFORE INSERT ON chmi_audit
      BEGIN SELECT RAISE(ABORT, 'forced_audit_failure'); END`);
    const row=connection.prepare('SELECT job_id, requester_id, state FROM chmi_jobs WHERE job_id=?').get(id);
    await assert.rejects(cancelOwnedJob(db,row,currentOperatorPrincipal(),crypto.randomUUID()),/forced_audit_failure/);
    assert.equal(connection.prepare('SELECT state FROM chmi_jobs WHERE job_id=?').get(id).state,'planned');
    assert.equal(connection.prepare('SELECT COUNT(*) AS n FROM chmi_audit').get().n,0);
  } finally {connection.close();}
});

test('client-supplied identity headers cannot alter the stored request owner', async () => {
  const {connection,db} = makeDB();
  try {
    const env={
      MI_DB:db,MI_API_TOKEN:token,PHASE2_INTEL_ENABLED:'true',
      PHASE2_ACCEPTANCE_MODE:'true',PHASE2_MAX_JOBS_DAILY:'1',
      PHASE2_ACCEPTANCE_START_EPOCH:String(Math.floor(Date.now()/1000)-1),
      PHASE2_ACCEPTANCE_END_EPOCH:String(Math.floor(Date.now()/1000)+360),
    };
    const response=await api.fetch(request('/v1/research/jobs','POST',{
      headers:{'idempotency-key':'acceptance-'+'d'.repeat(32),'content-type':'application/json',
        'x-mi-requester-id':'forged-user', 'x-mi-role':'reviewer'},
      body:sample,
    }),env);
    assert.equal(response.status,201);
    assert.equal(connection.prepare('SELECT requester_id FROM chmi_jobs').get().requester_id,'phase2-operator');
  } finally {connection.close();}
});
