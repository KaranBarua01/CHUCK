import {validObject,userId} from './http.js';
const projectName=/^[a-z0-9][a-z0-9-]{0,63}$/;
const hexHash=/^[a-f0-9]{64}$/;
const tokenPattern=/^[a-f0-9]{64}$/;
const safeEqual=(a,b)=>{let d=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)d|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return d===0;};
export async function tokenHash(token){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function authorize(request,env){
  const auth=request.headers.get('authorization')||'';
  if(!auth.startsWith('Bearer ')||!tokenPattern.test(auth.slice(7)))return null;
  let cfg;
  try{cfg=JSON.parse(env?.CHUCK_DEVELOPER_MESSAGING_GRANTS||'null');}catch{return null;}
  if(!validObject(cfg)||cfg.version!==1||!Array.isArray(cfg.grants)||cfg.grants.length>100)return null;
  const hash=await tokenHash(auth.slice(7));
  const matches=cfg.grants.filter(g=>validObject(g)&&typeof g.token_sha256==='string'&&hexHash.test(g.token_sha256)&&safeEqual(g.token_sha256,hash));
  if(matches.length!==1)return null;
  const g=matches[0];
  if(!projectName.test(g.project||'')||!userId.test(g.slack_member_id||'')||g.enabled!==true)return null;
  return g;
}
