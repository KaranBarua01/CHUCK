/**
 * SI-501: strict, dependency-free validator for trusted declarative rulebooks.
 * No dynamic functions, JS snippets, regex evaluation or arbitrary field paths.
 * This is the admission gate for future centrally-approved rule configurations.
 */
export const RULEBOOK_SCHEMA='CHUCK_STRATEGIC_RULEBOOK/v1';
export const TRUTH_VALUES=Object.freeze(['true','false','unknown']);
const KEY=/^[a-z][a-z0-9_]{1,63}$/;
const SEMVER=/^\d+\.\d+\.\d+$/;
const ROLES=new Set(['case','buyer','supplier','product']);
const POLARITIES=new Set(['positive','negative','neutral']);
const CATEGORIES=new Set(['opportunity','risk','dependency','qualification']);
const OPERATORS=new Set(['exists','eq','ne','gt','gte','lt','lte','in','between']);
const RESERVED=new Set(['constructor','prototype','__proto__']);
const record=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&
  (Object.getPrototypeOf(o)===Object.prototype||Object.getPrototypeOf(o)===null);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const validKey=s=>typeof s==='string'&&KEY.test(s)&&!RESERVED.has(s);
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const scalar=x=>typeof x==='boolean'||finite(x)||
  typeof x==='string'&&x.length>0&&x.length<=600;
const text=(s,max=600)=>typeof s==='string'&&s.trim().length>0&&s.length<=max;
function reject(errors,path,reason){if(errors.length<50)errors.push(path+': '+reason);}
function exact(o,required,allowed,path,errors){
 if(!record(o)){reject(errors,path,'must be a plain object');return false;}
 const keys=Object.keys(o);
 for(const key of required)if(!own(o,key))reject(errors,path+'.'+key,'missing');
 for(const key of keys)if(!allowed.includes(key))reject(errors,path+'.'+key,'unknown field');
 return true;
}
function list(items,max,path,errors){
 if(!Array.isArray(items)||items.length>max){reject(errors,path,'invalid or oversized array');return false;}
 return true;
}
function condition(node,path,errors,depth,counter){
 if(++counter.n>1024){reject(errors,path,'condition budget exceeded');return;}
 if(depth>8){reject(errors,path,'maximum nesting depth exceeded');return;}
 if(!record(node)){reject(errors,path,'condition must be an object');return;}
 const keys=Object.keys(node);
 if(keys.length!==1||!['all','any','not','claim','edge','identity'].includes(keys[0])){
  reject(errors,path,'must have exactly one supported condition operator');return;
 }
 const op=keys[0],v=node[op];
 if(op==='not'){condition(v,path+'.not',errors,depth+1,counter);return;}
 if(op==='all'||op==='any'){
  if(!list(v,12,path+'.'+op,errors)||!v.length){
   reject(errors,path,'non-empty group required');return;
  }
  v.forEach((x,i)=>condition(x,path+'.'+op+'['+i+']',errors,depth+1,counter));
  return;
 }
 if(op==='identity'){
  if(!exact(v,['role','resolution'],['role','resolution'],path+'.identity',errors))return;
  if(!ROLES.has(v.role)||v.role==='case'||v.resolution!=='resolved')
   reject(errors,path,'unsupported identity lookup');
  return;
 }
 if(op==='edge'){
  if(!exact(v,['predicate','from','to'],
    ['predicate','from','to','polarity'],path+'.edge',errors))return;
  if(!validKey(v.predicate)||!ROLES.has(v.from)||!ROLES.has(v.to))
   reject(errors,path,'unsupported graph selector');
  if(own(v,'polarity')&&!POLARITIES.has(v.polarity))
   reject(errors,path,'invalid edge polarity');
  return;
 }
 if(!exact(v,['predicate','subject','operator'],
  ['predicate','subject','operator','polarity','expected','unit','attribute'],
  path+'.claim',errors))return;
 if(!validKey(v.predicate)||!ROLES.has(v.subject)||!OPERATORS.has(v.operator))
  reject(errors,path,'unsupported claim selector');
 if(own(v,'polarity')&&!POLARITIES.has(v.polarity))
  reject(errors,path,'invalid claim polarity');
 if(own(v,'attribute')&&!validKey(v.attribute))
  reject(errors,path,'invalid attribute');
 if(v.operator==='exists'){
  if(own(v,'expected')||own(v,'unit'))reject(errors,path,'exists must not have expected/unit');
  return;
 }
 if(!own(v,'expected')){reject(errors,path,'comparison requires expected');return;}
 if(v.operator==='between'){
  if(!record(v.expected)||Object.keys(v.expected).sort().join(',')!=='max,min'||
   !finite(v.expected.min)||!finite(v.expected.max)||v.expected.min>v.expected.max)
   reject(errors,path,'between requires finite ordered min/max');
 }else if(v.operator==='in'){
  if(!list(v.expected,32,path+'.expected',errors)||!v.expected.length||
   !v.expected.every(scalar)||new Set(v.expected.map(x=>JSON.stringify(x))).size!==v.expected.length||
   new Set(v.expected.map(x=>typeof x)).size!==1)
   reject(errors,path,'in requires unique homogeneous scalar values');
 }else if(!scalar(v.expected))reject(errors,path,'comparison requires scalar');
 const numeric=['gt','gte','lt','lte','between'].includes(v.operator)||
  (['eq','ne'].includes(v.operator)&&typeof v.expected==='number')||
  (v.operator==='in'&&Array.isArray(v.expected)&&typeof v.expected[0]==='number');
 if(numeric){
  if(!['between','in'].includes(v.operator)&&!finite(v.expected))
   reject(errors,path,'numeric comparator requires finite number');
  if(!text(v.unit,100))reject(errors,path,'numeric comparison requires explicit unit');
 }else if(own(v,'unit'))reject(errors,path,'unit is only for numeric comparisons');
 if(['gt','gte','lt','lte'].includes(v.operator)&&!finite(v.expected))
  reject(errors,path,'ordered comparison requires a number');
}
export function validateStrategicRulebook(book){
 const errors=[];
 if(!exact(book,['schema','version','client_id','status','rules'],
 ['schema','version','client_id','status','rules'],'$',errors))return {ok:false,errors};
 if(book.schema!==RULEBOOK_SCHEMA||book.client_id!=='bremer'||book.status!=='reviewed')
  reject(errors,'$','unapproved scope or rulebook schema');
 if(typeof book.version!=='string'||!SEMVER.test(book.version))
  reject(errors,'$.version','invalid semantic version');
 if(!list(book.rules,128,'$.rules',errors)||!book.rules.length)
  reject(errors,'$.rules','at least one rule required');
 else {
  const ids=new Set(),counter={n:0};
  for(let i=0;i<book.rules.length;i++){
   const r=book.rules[i],path='$.rules['+i+']';
   if(!exact(r,['id','version','category','scope','purpose','result_code','when','blockers','indicators','unresolved'],
    ['id','version','category','scope','purpose','result_code','when','blockers','indicators','unresolved'],
    path,errors))continue;
   if(!validKey(r.id)||ids.has(r.id))reject(errors,path+'.id','invalid or duplicate rule ID');
   else ids.add(r.id);
   if(typeof r.version!=='string'||!SEMVER.test(r.version))
    reject(errors,path+'.version','invalid rule version');
   if(!CATEGORIES.has(r.category)||r.scope!=='business_case'||!validKey(r.result_code)||
     !text(r.purpose))reject(errors,path,'invalid category, scope, result or purpose');
   condition(r.when,path+'.when',errors,0,counter);
   for(const field of ['blockers','indicators']){
    if(!list(r[field],16,path+'.'+field,errors))continue;
    const local=new Set();
    r[field].forEach((x,j)=>{
     const p=path+'.'+field+'['+j+']';
     if(!exact(x,['id','when'],['id','when'],p,errors))return;
     if(!validKey(x.id)||local.has(x.id))reject(errors,p+'.id','invalid or duplicate ID');
     local.add(x.id);
     condition(x.when,p+'.when',errors,0,counter);
    });
   }
   if(list(r.unresolved,24,path+'.unresolved',errors)){
    const codes=new Set();
    r.unresolved.forEach((x,j)=>{
     const p=path+'.unresolved['+j+']';
     if(!exact(x,['code','description'],['code','description'],p,errors))return;
     if(!validKey(x.code)||codes.has(x.code)||!text(x.description))
      reject(errors,p,'invalid unresolved code/description');
     codes.add(x.code);
    });
   }
  }
 }
 return {ok:errors.length===0,errors};
}
export function assertStrategicRulebook(book){
 const checked=validateStrategicRulebook(book);
 if(!checked.ok)throw Error('STRATEGIC_RULEBOOK_INVALID: '+checked.errors.join('; '));
 return book;
}
