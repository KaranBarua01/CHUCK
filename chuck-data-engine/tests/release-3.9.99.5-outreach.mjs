import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';

register('./support/xlsx-stub-loader.mjs', import.meta.url);

function db(sql){
  function w(st,p=[]){
    return{
      bind(...n){return w(st,n)},
      async run(){
        const o=st.run(...p);
        return{meta:{changes:Number(o.changes||0),last_row_id:Number(o.lastInsertRowid||0)}};
      },
      async all(){return{results:st.all(...p)}},
      async first(){return st.get(...p)||null}
    };
  }
  return{
    prepare(q){return w(sql.prepare(q))},
    async batch(a){const o=[];for(const s of a)o.push(await s.run());return o},
    _sql:sql
  };
}

const {detectOutreachMapping}=await import('../src/features/coe/outreach/mapping.js');
const removal=await import('../src/data/removalGrid.js');

const emailMap=detectOutreachMapping(['Contact Name','Email Address','Email Delivery'],'email');
assert.equal(emailMap.unresolved.length,0);
assert.equal(emailMap.mapping.email,1);
assert.equal(emailMap.mapping.status,2);

const callMap=detectOutreachMapping(['First Name','Last Name','Email Address','Contact Phone','Extension','Call Disposition'],'call');
assert.equal(callMap.unresolved.length,0);
assert.equal(callMap.mapping.status,5);

const h=Array.from({length:64},(_,i)=>`"H${String(i).padStart(2,'0')}" TEXT`).join(',');
const inj=new DatabaseSync(':memory:');
inj.exec(`
  CREATE TABLE COE_MASTER(
    id INTEGER PRIMARY KEY,
    email_id TEXT,
    email_delivery TEXT,
    call_outcome TEXT
  );
  CREATE TABLE Email_NA_DB(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    "Contact Name" TEXT,
    "Email Address" TEXT,
    "Contact Phone" TEXT,
    "Extension" TEXT,
    "Email Delivery" TEXT,
    created_at TEXT
  );
  CREATE TABLE Contact_NA_DB(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    "Contact Name" TEXT,
    "Email Address" TEXT,
    "Contact Phone" TEXT,
    "Extension" TEXT,
    "Call Outcome" TEXT,
    created_at TEXT
  );
  CREATE TABLE cleaner_removal_grid(
    category TEXT NOT NULL,
    shard INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    ${h},
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(category,shard)
  );
  INSERT INTO COE_MASTER(email_id,email_delivery,call_outcome)
  VALUES('a@example.com','Delivered','Connected'),('b@example.com','Hard Bounce','');
`);

for(const category of ['Meeting','NDA','RFQ','Unusable_Only','Undelivered_Only','Unusable_Undelivered']){
  inj.prepare('INSERT INTO cleaner_removal_grid(category,shard,version) VALUES(?,?,?)').run(category,0,1);
}

const env={CHUCK_DATA_DB:db(inj)};
const store=await import('../src/data/db/cleaner/outreachStore.js');

async function membership(email){
  const route=await removal.hashRemovalEmail(email);
  return inj.prepare(
    `SELECT category,"${route.column}" AS cell
     FROM cleaner_removal_grid
     WHERE category IN ('Unusable_Only','Undelivered_Only','Unusable_Undelivered')`
  ).all()
    .filter(row=>String(row.cell||'').split(';').includes(route.hashKey))
    .map(row=>row.category)
    .sort();
}

let r=await store.applyEmailOutreachBatch(env,[['A','a@example.com','Delivered']],emailMap.mapping);
assert.equal(r.updatedRows,0);
assert.equal(inj.prepare(`SELECT email_delivery FROM COE_MASTER WHERE email_id='a@example.com'`).get().email_delivery,'Delivered');

r=await store.applyEmailOutreachBatch(env,[['A','a@example.com','Hard Bounce']],emailMap.mapping);
assert.equal(r.updatedRows,1);
assert.equal(inj.prepare(`SELECT email_delivery FROM COE_MASTER WHERE email_id='a@example.com'`).get().email_delivery,'Hard Bounce');
assert.deepEqual(await membership('a@example.com'),['Undelivered_Only']);

r=await store.applyEmailOutreachBatch(env,[['B','b@example.com','Delivered']],emailMap.mapping);
assert.equal(inj.prepare(`SELECT email_delivery FROM COE_MASTER WHERE email_id='b@example.com'`).get().email_delivery,'Delivered');
assert.deepEqual(await membership('b@example.com'),[]);

r=await store.applyEmailOutreachBatch(env,[['X','missing@example.com','Hard Bounce']],emailMap.mapping);
assert.equal(inj.prepare(`SELECT "Email Delivery" s FROM Email_NA_DB WHERE "Email Address"='missing@example.com'`).get().s,'Hard Bounce');
assert.deepEqual(await membership('missing@example.com'),['Undelivered_Only']);

r=await store.applyEmailOutreachBatch(env,[['No','not found','Hard Bounce']],emailMap.mapping);
assert.equal(r.invalidRows,1);

console.log('3.9.99.5 outreach PASS');
