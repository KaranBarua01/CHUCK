import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../scripts/pm-roles-one-shot-dev.js';

const identities=[
  ['U0B07Q1JREX','Pedro Palacios','Pedro.P@insidejobsales.com'],
  ['U0BFWF3T0H5','Baruch Beltran','baruch.b@insidejobsales.com'],
  ['U0C3ZASSW81','Sergio Lopez Valero','Sergio.V@insidejobsales.com']
];
function fake(initial=[]){
  let people=new Map(initial.map(r=>[r.member_id,{...r}]));
  let audits=new Map();
  let batches=0;
  const db={
    prepare(sql){
      const statement={
        sql,params:[],
        bind(...params){this.params=params;return this;},
        async all(){
          if(sql.includes("FROM org_people WHERE 0"))return {results:[]};
          if(sql.includes("FROM mapping_audit_log WHERE 0"))return {results:[]};
          if(sql.includes("FROM org_people WHERE member_id IN"))
            return {results:[...people.values()].filter(r=>this.params.includes(r.member_id))};
          if(sql.includes("FROM org_people WHERE LOWER(TRIM(email)) IN"))
            return {results:[...people.values()]
              .filter(r=>this.params.includes(String(r.email||'').trim().toLowerCase()))
              .map(r=>({member_id:r.member_id,email:r.email.toLowerCase()}))};
          if(sql.includes("FROM sqlite_master"))return {results:[
            {name:'org_people'},{name:'mapping_audit_log'}]};
          if(sql.includes('FROM mapping_audit_log WHERE change_id IN'))
            return {results:[...audits.values()].filter(row=>this.params.includes(row.change_id))};
          throw Error('Unexpected query '+sql.slice(0,90));
        },
        async first(){
          if(sql.startsWith('SELECT change_id FROM mapping_audit_log'))
            return audits.get(this.params[0])&&this.params[2]===audits.get(this.params[0]).entity_key?
              audits.get(this.params[0]):null;
          throw Error('Unexpected first');
        }
      };
      return statement;
    },
    async batch(statements){
      batches++;
      const persons=new Map([...people].map(([k,v])=>[k,{...v}]));
      const log=new Map(audits);
      for(const stmt of statements){
        if(stmt.sql.startsWith('INSERT INTO org_people')){
          const [id,name,email,team,role,created,updated,actor]=stmt.params;
          if(persons.has(id))throw Error('Duplicate ID');
          persons.set(id,{member_id:id,name,email,team,role,manager_member_id:null,active:1,
            created_at:created,updated_at:updated,updated_by_member_id:actor});
        }else if(stmt.sql.startsWith('INSERT INTO mapping_audit_log')){
          const [id,type,key,action,field,before,after,actor,date]=stmt.params;
          if(log.has(id))throw Error('Duplicate audit ID');
          log.set(id,{change_id:id,entity_type:type,entity_key:key,action,field_name:field,
            old_value:before,new_value:after,changed_by_member_id:actor,changed_at:date});
        }else throw Error('Unexpected mutation');
      }
      people=persons;audits=log;
      return statements.map(()=>({success:true}));
    }
  };
  return {env:{CHUCK_DATA_DB:db,PM_ASSIGN_TOKEN:'x'.repeat(64)},
    get people(){return people},get audits(){return audits},
    get batches(){return batches}};
}
async function invoke(env,path,token='x'.repeat(64)){
  const req=new Request('http://127.0.0.1:8893/'+path,{
    method:'POST',headers:{'x-pm-assign-token':token}});
  const res=await worker.fetch(req,env);
  const content=await res.text();
  let json={};
  try{json=JSON.parse(content)}catch{}
  return {http:res.status,json};
}
test('Preview reads live-style role state without writing',async()=>{
  const f=fake();const result=await invoke(f.env,'preview');
  assert.equal(result.http,200);assert.equal(result.json.preview.ready,true);
  assert.equal(result.json.preview.new_records,3);
  assert.equal(f.batches,0);assert.equal(f.people.size,0);
});
test('Fixed three PMs register atomically with audit and are idempotent',async()=>{
  const f=fake();const result=await invoke(f.env,'apply');
  assert.equal(result.http,200);
  assert.equal(result.json.updated,3);
  assert.equal(result.json.after.audit_entries,3);
  assert.equal(f.batches,1);
  assert.equal(f.audits.size,3);
  for(const [id,name,email] of identities){
    const row=f.people.get(id);
    assert.equal(row.role,'PM');assert.equal(row.team,'APM');
    assert.equal(row.active,1);assert.equal(row.email,email);
    assert.equal(row.name,name);
    assert.equal(row.manager_member_id,null);
    assert.ok(f.audits.has('ORG_PM_REGISTRATION_20261113_'+id));
  }
  const retry=await invoke(f.env,'apply');
  assert.equal(retry.json.updated,0);
  assert.equal(f.batches,1);
});
test('An existing SDR, ATL or other role blocks all additions without overwriting',async()=>{
  const f=fake([{member_id:identities[0][0],name:'Pedro',email:identities[0][2],
    role:'SDR',team:'SDR',manager_member_id:null,active:1}]);
  const before=await invoke(f.env,'preview');
  assert.equal(before.json.preview.ready,false);
  assert.equal(before.json.preview.rows[0].status,'CONFLICT_OTHER_ROLE');
  const result=await invoke(f.env,'apply');
  assert.equal(result.http,409);assert.equal(f.batches,0);
  assert.equal(f.people.size,1);assert.equal(f.audits.size,0);
});
test('Inactive or managed PM and duplicate-email identity fail closed',async()=>{
  const inactive=fake([{member_id:identities[0][0],name:'Pedro',email:identities[0][2],
    role:'PM',team:'APM',manager_member_id:null,active:0}]);
  assert.equal((await invoke(inactive.env,'apply')).http,409);
  assert.equal(inactive.batches,0);
  const duplicate=fake([{member_id:'U_NOT_PEDRO',email:identities[0][2],
    name:'Another Pedro',role:'SDR',team:'SDR',manager_member_id:'U_MANAGER',active:1}]);
  const p=await invoke(duplicate.env,'preview');
  assert.equal(p.json.preview.rows[0].status,'CONFLICT_DUPLICATE_EMAIL');
  assert.equal((await invoke(duplicate.env,'apply')).http,409);
  assert.equal(duplicate.batches,0);
});
test('Already-active matching PM remains unchanged and two absent records insert',async()=>{
  const [id,name,email]=identities[0];
  const existing={member_id:id,name,email,role:'PM',team:'APM',active:1,manager_member_id:null};
  const f=fake([existing]);
  const result=await invoke(f.env,'apply');
  assert.equal(result.http,200);assert.equal(result.json.updated,2);
  assert.deepEqual(f.people.get(id),existing);assert.equal(f.audits.size,2);
});
test('Secret token and fixed local endpoints are required',async()=>{
  const f=fake();
  assert.equal((await invoke(f.env,'apply','bad')).http,404);
  assert.equal((await invoke(f.env,'unexpected')).http,404);
  assert.equal(f.people.size,0);assert.equal(f.batches,0);
});
