/**
 * One-time localhost-only schema applier. Never deployed.
 * CHUCK_DATA_DB remote binding is the *only* database connection.
 * Accepts only three fixed actions, no SQL input.
 */
import {SAGI_SCHEMA_OBJECT_NAMES,SAGI_SCHEMA_STATEMENTS,SAGI_EXPECTED_TABLE_COLUMNS}
 from './features/sagi/storage/schema.js';

const objectNames=SAGI_SCHEMA_OBJECT_NAMES;
const result=(x,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}});
async function read(db,sql,params=[]){
 if(!/^\s*SELECT\b/i.test(sql))throw Error('Only fixed SELECT statements');
 return (await db.prepare(sql).bind(...params).all()).results||[];
}
function same(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<40||b.length<40)return false;
 let diff=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);
 return diff===0;
}
async function objects(db){
 const placeholders=objectNames.map(()=>'?').join(',');
 const found=await read(db,'SELECT name,type FROM sqlite_master WHERE name IN ('+placeholders+')',objectNames);
 return found.map(x=>({name:x.name,type:x.type})).sort((a,b)=>a.name.localeCompare(b.name));
}
async function verify(db){
 const found=await objects(db),names=new Set(found.map(x=>x.name));
 const missing=objectNames.filter(x=>!names.has(x));
 const badTypes=found.filter(x=>x.type !== (x.name.startsWith('idx_')?'index':'table'));
 const columns={},rows={};
 for(const [table,expected] of Object.entries(SAGI_EXPECTED_TABLE_COLUMNS)){
  const actual=(await read(db,'SELECT name FROM pragma_table_info(?)',[table])).map(x=>x.name);
  columns[table]={matches:JSON.stringify(actual)===JSON.stringify(expected),count:actual.length};
  if(actual.length) {
   rows[table]=Number((await read(db,'SELECT COUNT(*) AS n FROM '+table))[0]?.n||0);
  } else rows[table]=null;
 }
 return {ok:missing.length===0&&badTypes.length===0&&Object.values(columns).every(x=>x.matches),
  names:found.map(x=>x.name),missing,badTypes,columns,rows};
}
export default {
 async fetch(request,env){
  if(request.method!=='POST'||new URL(request.url).pathname!=='/internal-sagi-schema'||
     !same(request.headers.get('x-sagi-schema-token'),env.SAGI_SCHEMA_TOKEN))
    return result({ok:false},404);
  let action;
  try{
   const raw=await request.text();
   if(raw.length>90)throw Error('Invalid payload length');
   const payload=JSON.parse(raw);
   if(!payload||typeof payload!=='object'||Array.isArray(payload)||
      Object.keys(payload).length!==1||!['preflight','apply','verify'].includes(payload.action))
     throw Error('Invalid action');
   action=payload.action;
  }catch{return result({ok:false,error:'Bad request'},400);}
  const db=env.CHUCK_DATA_DB;
  if(!db?.prepare||!db?.batch)return result({ok:false,error:'D1 unavailable'},503);
  try{
   if(action==='verify')return result(await verify(db));
   const existing=await objects(db);
   if(action==='preflight'){
     return result({ok:true,state:existing.length===0?'empty':'existing',
       expectedObjects:objectNames.length,existingObjectNames:existing.map(x=>x.name),
       verification:existing.length?await verify(db):null});
   }
   if(existing.length){
     const v=await verify(db);
     if(!v.ok)return result({ok:false,error:'Conflicting or partial SAGI schema',verification:v},409);
     return result({ok:true,state:'already-present',verification:v});
   }
   await db.batch(SAGI_SCHEMA_STATEMENTS.map(sql=>db.prepare(sql)));
   const v=await verify(db);
   if(!v.ok)return result({ok:false,error:'SAGI schema verification failed',verification:v},503);
   return result({ok:true,state:'created',verification:v});
  }catch(e){return result({ok:false,error:'SAGI schema change failed',detail:String(e).slice(0,280)},503);}
 }
};
