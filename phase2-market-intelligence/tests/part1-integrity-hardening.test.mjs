// Part 1 freeze candidate: source-only D1 integrity, concurrent request,
// and operational-budget regression coverage. No live D1 calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {webcrypto} from 'node:crypto';
import api from '../chph2-mi-api/src/index.js';
import {SYNTHETIC_REQUEST} from '../shared/acceptanceWindow.js';
import {reserveDaily} from '../shared/budget.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const migration = readFileSync(new URL('../db/migrations/0001_phase2_foundation.sql',import.meta.url),'utf8');
const token = 'test-only-do-not-ever-deploy-this-operator-token';
const base = 'https://phase2-unit-test.invalid';
const id1 = 'job_00000000-0000-4000-8000-000000000071';
const id2 = 'job_00000000-0000-4000-8000-000000000072';
const owner = 'phase2-operator';

function database() {
  const connection = new DatabaseSync(':memory:');
  connection.exec(migration);
  const stmt = (query,args=[]) => ({
    query, args,
    bind(...values) {return stmt(query,values);},
    async first(){return connection.prepare(query).get(...args)??null;},
    async all(){return {results:connection.prepare(query).all(...args)};},
    async run(){return {meta:{changes:connection.prepare(query).run(...args).changes}};},
  });
  const db={
    prepare: (query)=>stmt(query),
    // Serial, synchronous batch models atomic D1 transactions, not
    // independent network workers or production concurrency.
    async batch(statements) {
      connection.exec('BEGIN');
      try {
        const out=statements.map(s=>({meta:{changes:connection.prepare(s.query).run(...s.args).changes}}));
        connection.exec('COMMIT');
        return out;
      } catch(e) {
        connection.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return {connection,db};
}
function authenticated(path,options={}) {
  return new Request(base+path,{...options,headers:{
    authorization:'Bearer '+token,...options.headers,
  }});
}
const key=number=>'acceptance-'+number.repeat(32);
function create(keyValue=key('a'),body=SYNTHETIC_REQUEST,headers={}) {
  return authenticated('/v1/research/jobs',{method:'POST',
    headers:{'idempotency-key':keyValue,'content-type':'application/json',...headers},
    body:typeof body==='string'?body:JSON.stringify(body)});
}
function active(db) {
  const epoch=Math.floor(Date.now()/1000);
  return {
    MI_API_TOKEN:token,MI_DB:db,PHASE2_INTEL_ENABLED:'true',
    PHASE2_ACCEPTANCE_MODE:'true',PHASE2_MAX_JOBS_DAILY:'1',
    PHASE2_ACCEPTANCE_START_EPOCH:String(epoch-1),
    PHASE2_ACCEPTANCE_END_EPOCH:String(epoch+350),
  };
}
function seedJob(connection,jobId,state='planned',requester=owner) {
  connection.prepare(
    'INSERT INTO chmi_jobs (job_id,requester_id,idempotency_key,question,market,region,request_json,plan_json,state) '+
    'VALUES (?,?,?,?,?,?,?,?,?)'
  ).run(jobId,requester,'seed-'+jobId,SYNTHETIC_REQUEST.question,
      SYNTHETIC_REQUEST.market,SYNTHETIC_REQUEST.region,
      JSON.stringify(SYNTHETIC_REQUEST),JSON.stringify({sourceIds:[]}),state);
}
function num(connection,table){
  // This helper is called with only static test-table names.
  return connection.prepare('SELECT COUNT(*) AS n FROM '+table).get().n;
}

test('SQLite migration enforces foreign keys for every staged document and signal link',()=>{
  const {connection}=database();
  try {
    assert.equal(connection.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
    assert.throws(()=>connection.prepare(
      "INSERT INTO chmi_documents (document_id,source_id,canonical_url,url_hash,captured_at) "+
      "VALUES ('doc_orphan','source_missing','https://example.org','hash','2026-10-09')").run(),/FOREIGN KEY/);
    assert.throws(()=>connection.prepare(
      "INSERT INTO chmi_observations (observation_id,job_id,signal_type,direction,region,taxonomy_version) "+
      "VALUES ('obs_orphan','job_missing','demand','up','US','v1')").run(),/FOREIGN KEY/);
    assert.throws(()=>connection.prepare(
      "INSERT INTO chmi_observation_evidence (observation_id,evidence_id) "+
      "VALUES ('obs_missing','ev_missing')").run(),/FOREIGN KEY/);
    assert.throws(()=>connection.prepare(
      "INSERT INTO chmi_audit (event_id,job_id,actor_id,action) "+
      "VALUES('audit_orphan','job_missing','phase2-operator','job_planned')").run(),/FOREIGN KEY/);
    assert.equal(num(connection,'chmi_documents'),0);
    assert.equal(num(connection,'chmi_observations'),0);
    assert.equal(num(connection,'chmi_audit'),0);
  } finally {connection.close();}
});

test('valid signal provenance chain is constrained; duplicate evidence links and URLs fail',()=>{
  const {connection}=database();
  try{
    seedJob(connection,id1);
    connection.prepare("INSERT INTO chmi_sources (source_id,organization,hostname,source_class) "+
       "VALUES('source_test','Test Agency','example.org','official_statistics')").run();
    const doc=connection.prepare(
       'INSERT INTO chmi_documents (document_id,source_id,canonical_url,url_hash,captured_at) VALUES (?,?,?,?,?)');
    doc.run('doc_1','source_test','https://example.org/data','hash_1','2026-10-09');
    assert.throws(()=>doc.run('doc_2','source_test','https://example.org/data','hash_1','2026-10-09'),/UNIQUE/);
    connection.prepare(
       "INSERT INTO chmi_evidence (evidence_id,job_id,document_id,summary,claim_type,captured_at) "+
       "VALUES ('ev_1',?,?,?,'demand','2026-10-09')"
    ).run(id1,'doc_1','Sample evidence for schema validation.');
    assert.throws(()=>connection.prepare(
       "INSERT INTO chmi_evidence (evidence_id,job_id,document_id,summary,claim_type,captured_at) "+
       "VALUES('ev_2',?, 'doc_missing', 'Bad evidence', 'demand', '2026-10-09')"
    ).run(id1),/FOREIGN KEY/);
    connection.prepare(
       "INSERT INTO chmi_observations (observation_id,job_id,signal_type,direction,region,taxonomy_version) "+
       "VALUES('obs_1',?,'demand','up','US','v1')"
    ).run(id1);
    const link=connection.prepare(
      "INSERT INTO chmi_observation_evidence (observation_id,evidence_id) VALUES('obs_1','ev_1')");
    link.run();
    assert.throws(()=>link.run(),/UNIQUE/);
    assert.equal(num(connection,'chmi_documents'),1);
    assert.equal(num(connection,'chmi_evidence'),1);
    assert.equal(num(connection,'chmi_observation_evidence'),1);
  }finally{connection.close();}
});

test('D1 check constraints reject invalid job, source and budget mutations',()=>{
  const {connection}=database();
  try{
    seedJob(connection,id1);
    assert.throws(()=>connection.prepare("UPDATE chmi_jobs SET state='unreviewed' WHERE job_id=?").run(id1),/CHECK/);
    assert.throws(()=>connection.prepare('UPDATE chmi_jobs SET cancel_requested=5 WHERE job_id=?').run(id1),/CHECK/);
    assert.throws(()=>connection.prepare("INSERT INTO chmi_sources (source_id,organization,hostname,source_class,enabled) "+
      "VALUES ('source_bad','Test','example.org','news',2)").run(),/CHECK/);
    assert.throws(()=>connection.prepare("INSERT INTO chmi_budget_daily "+
      "(day_utc,operation,attempted_count,allowed_count,estimated_units) "+
      "VALUES('2026-10-09','new_jobs',1,-1,0)").run(),/CHECK/);
    assert.equal(connection.prepare('SELECT state FROM chmi_jobs WHERE job_id=?').get(id1).state,'planned');
  }finally{connection.close();}
});

test('simultaneous cancellation attempts never create duplicate audit events in serialized D1 model',async()=>{
  const {connection,db}=database();
  try{
    seedJob(connection,id1);
    const url='/v1/research/jobs/'+id1+'/cancel';
    const env={MI_API_TOKEN:token,MI_DB:db};
    const [a,b]=await Promise.all([
      api.fetch(authenticated(url,{method:'POST'}),env),
      api.fetch(authenticated(url,{method:'POST'}),env),
    ]);
    assert.deepEqual([a.status,b.status],[200,200]);
    assert.equal((await a.json()).job.state,'cancelled');
    assert.equal((await b.json()).job.state,'cancelled');
    assert.equal(connection.prepare('SELECT cancel_requested FROM chmi_jobs').get().cancel_requested,1);
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM chmi_audit WHERE action='job_cancel_requested'").get().n,1);
  }finally{connection.close();}
});

test('simultaneous same-key creates never create two jobs or duplicate planning audits',async()=>{
  const {connection,db}=database();
  try{
    const env=active(db);
    const [a,b]=await Promise.all([
      api.fetch(create(key('a')),env),
      api.fetch(create(key('a')),env),
    ]);
    assert.ok([200,201,429].includes(a.status));
    assert.ok([200,201,429].includes(b.status));
    assert.ok([a.status,b.status].includes(201));
    assert.equal(num(connection,'chmi_jobs'),1);
    assert.equal(connection.prepare("SELECT COUNT(*) AS n FROM chmi_audit WHERE action='job_planned'").get().n,1);
    assert.equal(connection.prepare("SELECT allowed_count AS n FROM chmi_budget_daily WHERE operation='new_jobs'").get().n,1);
  }finally{connection.close();}
});

test('malformed, oversized, forged and nonsynthetic requests cannot spend quota',async()=>{
  const {connection,db}=database();
  try{
    const env=active(db);
    const cases=[
      create(key('a'),'{bad json'),
      create(key('b'),{...SYNTHETIC_REQUEST,market:'Unapproved Market'}),
      create(key('c'),JSON.stringify(SYNTHETIC_REQUEST)+' '.repeat(8193)),
      create('ordinary-request-123',SYNTHETIC_REQUEST),
    ];
    for(const req of cases){
      const response=await api.fetch(req,env);
      assert.equal(response.status,400);
    }
    const forged=await api.fetch(create(key('d'),SYNTHETIC_REQUEST,
      {'x-mi-requester-id':'another-user','x-mi-role':'reviewer'}),env);
    assert.equal(forged.status,201);
    assert.equal(connection.prepare('SELECT requester_id FROM chmi_jobs').get().requester_id,owner);
    assert.equal(num(connection,'chmi_jobs'),1);
    assert.equal(connection.prepare("SELECT allowed_count AS n FROM chmi_budget_daily WHERE operation='new_jobs'").get().n,1);
  }finally{connection.close();}
});

test('invalid daily budgets fail closed before database writes; hard daily cap persists',async()=>{
  const {connection,db}=database();
  try {
    let writes=0;
    const failDB={prepare(){writes++;throw Error('should never access db');}};
    for(const limit of [-1,0,1.5,NaN,1001,Infinity]){
      assert.equal(await reserveDaily(failDB,'new_jobs',limit),false);
    }
    for(const operation of ['AI','new_jobs; DROP TABLE chmi_jobs',null,undefined,42]){
      assert.equal(await reserveDaily(failDB,operation,1),false);
    }
    assert.equal(writes,0);
    assert.equal(await reserveDaily(db,'new_jobs',2),true);
    assert.equal(await reserveDaily(db,'new_jobs',2),true);
    assert.equal(await reserveDaily(db,'new_jobs',2),false);
    const row=connection.prepare("SELECT allowed_count,estimated_units FROM chmi_budget_daily WHERE operation='new_jobs'").get();
    assert.equal(row.allowed_count,2);
    assert.equal(row.estimated_units,0);
  }finally{connection.close();}
});

test('creation disabled, authentication invalid, expiry reached: zero D1 side effects',async()=>{
  const {connection,db}=database();
  try {
    const env=active(db);
    const attempts=[
      {...env,PHASE2_ACCEPTANCE_MODE:'false'},
      {...env,PHASE2_INTEL_ENABLED:'false'},
      {...env,PHASE2_ACCEPTANCE_END_EPOCH:String(Math.floor(Date.now()/1000)-1)},
      {...env,PHASE2_MAX_JOBS_DAILY:'5'},
    ];
    for(const e of attempts) {
      const response=await api.fetch(create(key('e')),e);
      assert.equal(response.status,503);
    }
    const bad=await api.fetch(new Request(base+'/v1/research/jobs',{
      method:'POST',headers:{authorization:'Bearer incorrect', 'idempotency-key':key('a')},
      body:JSON.stringify(SYNTHETIC_REQUEST)}),env);
    assert.equal(bad.status,403);
    assert.equal(num(connection,'chmi_jobs'),0);
    assert.equal(num(connection,'chmi_audit'),0);
    assert.equal(num(connection,'chmi_budget_daily'),0);
  }finally{connection.close();}
});

test('foreign-owned jobs remain invisible across GET, evidence, audit and cancellation routes',async()=>{
  const {connection,db}=database();
  try{
    seedJob(connection,id2,'planned','foreign-owner');
    const env={MI_API_TOKEN:token,MI_DB:db};
    for(const [suffix,method] of [['','GET'],['/evidence','GET'],['/audit','GET'],['/cancel','POST']]){
      const response=await api.fetch(authenticated('/v1/research/jobs/'+id2+suffix,{method,headers:{
        'x-mi-role':'operator','x-mi-requester-id':'foreign-owner',
      }}),env);
      assert.equal(response.status,404);
    }
    assert.equal(num(connection,'chmi_audit'),0);
    assert.equal(connection.prepare('SELECT state FROM chmi_jobs').get().state,'planned');
  }finally{connection.close();}
});
