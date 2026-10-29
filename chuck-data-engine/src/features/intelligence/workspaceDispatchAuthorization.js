/** Separate current server-owned operational approval. Missing policy denies. */
import {sha256,canonicalJson} from './workspaceJobManifest.js';
const SUBJECT=/^U_[a-f0-9]{32}$/,PERMISSIONS=['source.review','assessment.run','dispatch.approve','dispatch.execute','dispatch.control'];
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===[...keys].sort().join('|');
export async function authorizeDispatch(env,userId,permission,{now=new Date(),pin=null}={}){
 return authorize(env,userId,permission,{now,pin,assessment:true});
}
export async function authorizeWorkDispatch(env,userId,permission,{now=new Date(),pin=null}={}){
 return authorize(env,userId,permission,{now,pin,assessment:false});
}
async function authorize(env,userId,permission,{now,pin,assessment}){
 const raw=env?.MI09C_DISPATCH_POLICY_JSON;if(typeof raw!=='string'||raw.length>16384)throw Error('MI09C_DISPATCH_POLICY_DENIED');
 let p;try{p=JSON.parse(raw);}catch{throw Error('MI09C_DISPATCH_POLICY_DENIED');}
 const date=new Date(now),validTime=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
 if(!exact(p,['schema','revision','approvedBy','approvedAt','expiresAt','actors'])||p.schema!=='CHUCK_MI09C3_DISPATCH_POLICY/v1'||!/^[a-z][a-z0-9._-]{2,63}$/.test(p.revision)||!SUBJECT.test(p.approvedBy)||!validTime(p.approvedAt)||!validTime(p.expiresAt)||Date.parse(p.approvedAt)>date.getTime()||Date.parse(p.expiresAt)<=date.getTime()||!Array.isArray(p.actors)||p.actors.length>50||new Set(p.actors.map(a=>a?.userId)).size!==p.actors.length)throw Error('MI09C_DISPATCH_POLICY_DENIED');
 for(const a of p.actors)if(!exact(a,['userId','scopeKey','permissions'])||!SUBJECT.test(a.userId)||a.scopeKey!=='client_private:bremer'||!Array.isArray(a.permissions)||new Set(a.permissions).size!==a.permissions.length||a.permissions.some(v=>!PERMISSIONS.includes(v)))throw Error('MI09C_DISPATCH_POLICY_DENIED');
 const entry=p.actors.find(a=>a.userId===userId),hash=await sha256(canonicalJson(p));
 if(!entry||!['source.review',...(assessment?['assessment.run']:[]),permission].every(v=>entry.permissions.includes(v))||pin&&(pin.policyHash!==hash||pin.policyRevision!==p.revision||Date.parse(pin.expiresAt)<=date.getTime()))throw Error('MI09C_DISPATCH_POLICY_DENIED');
 const actor={userId,grants:[{scopeKey:entry.scopeKey,permissions:['read','source.review']}],policyVersion:'mi-08/v1'};
 if(assessment)actor.assessmentGrants=[{scopeKey:entry.scopeKey,permissions:['read','assessment.run']}];
 return {policyHash:hash,policyRevision:p.revision,expiresAt:new Date(Math.min(Date.parse(p.expiresAt),date.getTime()+86400000)).toISOString(),actor};
}

/** Guard the actual downstream writes, including graph/MI08 live pointers. */
export function guardDispatchStorage(env,assertAuthorized){
 return guardStorage(env,assertAuthorized);
}
export function guardStorage(env,assertAuthorized){
 const bucket=env.CHUCK_CB_ARCHIVE;
 return {...env,CHUCK_CB_ARCHIVE:new Proxy(bucket,{get(target,key){const value=Reflect.get(target,key,target);if(typeof value!=='function')return value;if(key==='put'||key==='delete')return async(...args)=>{await assertAuthorized();return value.apply(target,args);};return value.bind(target);}})};
}
