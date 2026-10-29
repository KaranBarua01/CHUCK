import {canonicalJson} from './workspaceJobManifest.js';
import {guardStorage} from './workspaceDispatchAuthorization.js';

export const APPROVED_DISPATCH_ROOT='workspace/v1/operations/approved-work-dispatch/client_private/bremer/';
const contexts=new WeakMap(),HASH=/^[a-f0-9]{64}$/,DISPATCH=/^dispatch_[a-f0-9]{40}$/;

// Process-local ownership cannot be supplied through a browser or queue body.
export function approvedDispatchOptions(options,context){
 const bound={...options};contexts.set(bound,{...context});return bound;
}

export async function guardApprovedWorkTarget(env,actor,target,targetId,options){
 const base=env,context=contexts.get(options),assert=()=>assertReservation(base,actor,target,targetId,context);
 await assert();return guardStorage(base,assert);
}

async function assertReservation(env,actor,target,targetId,context){
 const bucket=env?.CHUCK_CB_ARCHIVE;if(!bucket?.get)throw Error('WORKSPACE_BUCKET_UNAVAILABLE');
 const object=await bucket.get(APPROVED_DISPATCH_ROOT+'reservations/'+target+'/'+targetId+'.json');
 if(!object)return;
 const {signature,...reservation}=await object.json();
 if(Object.keys(reservation).sort().join('|')!=='dispatchId|schema|target|targetId|updatedAt'||
  reservation.schema!=='CHUCK_MI09_APPROVED_DISPATCH_RESERVATION/v1'||reservation.target!==target||
  reservation.targetId!==targetId||!DISPATCH.test(String(reservation.dispatchId))||
  typeof reservation.updatedAt!=='string'||!Number.isFinite(Date.parse(reservation.updatedAt))||
  !await authentic(env,reservation,signature))throw Error('MI09_DISPATCH_INTEGRITY_FAILURE');
 const saved=await bucket.get(APPROVED_DISPATCH_ROOT+reservation.dispatchId+'/head.json');
 if(!saved)throw Error('MI09_DISPATCH_IN_PROGRESS');
 const {signature:headSignature,...head}=await saved.json();
 // The HMAC covers the entire head, including its immutable history. Dispatch
 // execution separately validates every history hash before issuing this context.
 if(head.schema!=='CHUCK_MI09_APPROVED_DISPATCH_HEAD/v1'||head.dispatchId!==reservation.dispatchId||
  head.meta?.target!==target||head.meta?.targetId!==targetId||!await authentic(env,head,headSignature))
  throw Error('MI09_DISPATCH_INTEGRITY_FAILURE');
 if(head.state?.status==='completed')return;
 if(head.state?.status==='running'&&context?.dispatchId===reservation.dispatchId&&
  context.target===target&&context.targetId===targetId&&context.actorId===actor.userId&&head.meta.actorId===actor.userId)return;
 throw Error('MI09_DISPATCH_IN_PROGRESS');
}

export async function signApprovedDispatch(env,value){
 const secret=env?.CHUCK_LYNX_WRITE_TOKEN;if(typeof secret!=='string'||secret.length<32)throw Error('MI09_SIGNING_UNAVAILABLE');
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const bytes=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('CHUCK_MI09_APPROVED_DISPATCH/v1\n'+canonicalJson(value)));
 return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
}
async function authentic(env,value,signature){
 if(!HASH.test(String(signature)))return false;
 const expected=await signApprovedDispatch(env,value);let difference=0;
 for(let i=0;i<expected.length;i++)difference|=expected.charCodeAt(i)^signature.charCodeAt(i);
 return difference===0;
}
