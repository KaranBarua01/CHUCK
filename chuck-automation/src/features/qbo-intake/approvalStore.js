// Canonical QBO decisions, ratings and Slack outbox delivery.
// Historical non-strict unit fixtures are archived, never imported by production.
import * as direct from './twoTableApprovalStore.js';
const invoke=(name,env,args)=>{
 if(typeof CHUCK_QBO_CANONICAL_BUILD==='undefined'&&
    String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true')
  return import('./approvalStore.compat.js').then(m=>m[name](env,...args));
 return direct[name](env,...args);
};
export const getQboIntake=(env,...args)=>invoke('getQboIntake',env,args);
export const getQboRating=(env,...args)=>invoke('getQboRating',env,args);
export const rateQboMeeting=(env,...args)=>invoke('rateQboMeeting',env,args);
export const decideQboMeeting=(env,...args)=>invoke('decideQboMeeting',env,args);
export const getDelivery=(env,...args)=>invoke('getDelivery',env,args);
export const claimDelivery=(env,...args)=>invoke('claimDelivery',env,args);
export const completeDelivery=(env,...args)=>invoke('completeDelivery',env,args);

export const checkpointDelivery=(env,...args)=>direct.checkpointDelivery(env,...args);
// Decision Pending exists only on the canonical two-table store.
export const requestDecisionPending=(env,...args)=>direct.requestDecisionPending(env,...args);
export const recordSdrUpdate=(env,...args)=>direct.recordSdrUpdate(env,...args);
export const getDecisionPendingHistory=(env,...args)=>direct.getDecisionPendingHistory(env,...args);
export const reconcileDelivery=(env,...args)=>direct.reconcileDelivery(env,...args);
