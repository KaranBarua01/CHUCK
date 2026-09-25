import {readRuntimeValue,writeRuntimeValue,deleteRuntimeValue} from '../../../infrastructure/durableRuntimeState.js';const TTL=1800;const P='coe-outreach:';const key=(c,u)=>c&&u?`${P}${c}:${u}`:'';
export async function getOutreachSession(x,env){const k=key(x?.channelId||x?.channel,x?.userId||x?.user);return k?await readRuntimeValue(env,k):null;}
export async function saveOutreachSession(c,s){const k=key(c.channelId,c.userId);if(!k)throw new Error('Outreach session requires channel/user.');const v={...s,mode:'outreach_update',channelId:c.channelId,userId:c.userId,updatedAt:new Date().toISOString()};await writeRuntimeValue(c.env,k,v,TTL);return v;}
export async function startOutreachSession(c){return saveOutreachSession(c,{stage:'waiting_type',startedAt:new Date().toISOString()});}
export async function clearOutreachSession(c){const k=key(c.channelId,c.userId);if(k)await deleteRuntimeValue(c.env,k);}
export async function hasActiveOutreachSessionForEvent(e,env){if(e?.type!=='message'||!e?.channel||!e?.user)return false;return Boolean((await getOutreachSession(e,env))?.mode==='outreach_update');}
