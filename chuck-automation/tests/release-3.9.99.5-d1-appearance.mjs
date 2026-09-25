import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

function wrapDb(sql){function wrap(stmt,p=[]){return{bind(...n){return wrap(stmt,n)},async run(){const o=stmt.run(...p);return{success:true,meta:{changes:Number(o.changes||0)}}},async all(){return{results:stmt.all(...p)}},async first(){return stmt.get(...p)||null}}}return{prepare(q){return wrap(sql.prepare(q))},async batch(stmts){const out=[];sql.exec('BEGIN');try{for(const s of stmts)out.push(await s.run());sql.exec('COMMIT');return out}catch(e){sql.exec('ROLLBACK');throw e}},_sql:sql}}

const m=await import('../src/data/db/cleaner/d1Pipeline.js');
assert.equal(m.normalizeContactEmail(' Not Found '),'');
assert.equal(m.isUsableContactEmail('Not Found'),false);

const fs = await import('node:fs/promises');
const src = await fs.readFile(new URL('../src/data/db/cleaner/d1Pipeline.js', import.meta.url), 'utf8');
assert.doesNotMatch(src,/const merged = mergeDuplicateRows\(duplicates\)/);
assert.match(src,/existing contact fields are authoritative/);
console.log('3.9.99.5 D1 appearance PASS');
