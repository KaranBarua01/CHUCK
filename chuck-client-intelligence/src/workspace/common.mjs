import {sha256} from '../connected/linker.mjs';

export const clone=value=>structuredClone(value);
export const fail=code=>{throw new Error('MI08_'+code);};
export const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
export const HASH=/^[a-f0-9]{64}$/;
export const ID=/^[A-Za-z0-9][A-Za-z0-9_.:-]{2,179}$/;
export const validId=value=>typeof value==='string'&&ID.test(value);
export function canonicalStringify(value){
 if(value===null||typeof value==='string'||typeof value==='boolean')return JSON.stringify(value);
 if(typeof value==='number'&&Number.isFinite(value))return JSON.stringify(value);
 if(Array.isArray(value))return '['+value.map(canonicalStringify).join(',')+']';
 if(object(value))return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonicalStringify(value[k])).join(',')+'}';
 fail('INVALID_CANONICAL_VALUE');
}
export const hashValue=value=>sha256(canonicalStringify(value));
export const equal=(a,b)=>canonicalStringify(a)===canonicalStringify(b);
export const key=value=>canonicalStringify(value);
export const unique=values=>[...new Map(values.map(v=>[key(v),v])).entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([,v])=>v);
export const sorted=values=>[...values].sort((a,b)=>key(a)<key(b)?-1:key(a)>key(b)?1:0);
export function freeze(value){if(object(value)||Array.isArray(value)){Object.values(value).forEach(freeze);Object.freeze(value);}return value;}
export function keys(value,required,optional=[]){
 return object(value)&&required.every(k=>Object.hasOwn(value,k))&&Object.keys(value).every(k=>required.includes(k)||optional.includes(k));
}
export const text=(value,max=220)=>typeof value==='string'&&value.trim().length>0&&value.length<=max;
export function validScope(scope){return keys(scope,['visibility'])&&scope.visibility==='company_internal'||keys(scope,['visibility','clientId'])&&scope.visibility==='client_private'&&scope.clientId==='bremer';}
export function validDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value))return false;
 const parsed=Date.parse(value);if(!Number.isFinite(parsed))return false;
 const [y,m,d]=value.slice(0,10).split('-').map(Number);
 return y>=1900&&y<=2200&&new Date(Date.UTC(y,m-1,d)).toISOString().slice(0,10)===value.slice(0,10);
}
export function assertContract(validator,value,label){const v=validator(value);if(!v.ok)fail(label+'_CONTRACT');}
