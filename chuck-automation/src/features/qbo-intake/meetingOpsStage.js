// CHUCK OPS operational journey: read/write exclusively qbo_activity.
// Legacy OPS SQL remains isolated for old Node tests; never bundled to production.
import {listTwoTableUpcomingOps,listTwoTableOverdueFollowups,readTwoTableOpsTimeline,recordTwoTableOpsEvent,updateTwoTableOpsStage,planTwoTableOpsFollowup,completeTwoTableOpsFollowup} from './twoTableOpsStage.js';
const compat=env=>typeof CHUCK_QBO_CANONICAL_BUILD==='undefined' && String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true';
const validDate=x=>{
 if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(x))throw new Error('Expected YYYY-MM-DD CT date');
 const d=new Date(x+'T12:00:00.000Z');
 if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==x)throw new Error('Invalid CT date');
 return d;
};
export function upcomingOpsCtWindow(startCtDate,days=7){
 const d=validDate(startCtDate);
 if(!Number.isInteger(days)||days<1||days>31)throw new Error('Invalid date window');
 const end=new Date(d.getTime()+(days-1)*86400000);
 return {start:startCtDate,end:end.toISOString().slice(0,10)};
}
export function currentOpsCtDate(date=new Date()){
 const p=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
 const get=t=>p.find(x=>x.type===t)?.value;
 return get('year')+'-'+get('month')+'-'+get('day');
}
export async function listUpcomingMeetingOps(env,{startCtDate=currentOpsCtDate(),days=7,limit=100,approvedOnly=true}={}){
 if(compat(env))return (await import('./meetingOpsStage.compat.js')).listUpcomingMeetingOps(env,{startCtDate,days,limit,approvedOnly});
 upcomingOpsCtWindow(startCtDate,days);
 return listTwoTableUpcomingOps(env,{startCtDate,days,limit,approvedOnly});
}
export async function listOverdueMeetingFollowups(env,options={}){
 if(compat(env))return (await import('./meetingOpsStage.compat.js')).listOverdueMeetingFollowups(env,options);
 return listTwoTableOverdueFollowups(env,options);
}
export async function readMeetingOpsTimeline(env,meetingId,options={}){
 if(compat(env))return (await import('./meetingOpsStage.compat.js')).readMeetingOpsTimeline(env,meetingId,options);
 return readTwoTableOpsTimeline(env,meetingId,options);
}
export async function recordMeetingOpsEvent(env,options){
 if(compat(env))return (await import('./meetingOpsStage.compat.js')).recordMeetingOpsEvent(env,options);
 return recordTwoTableOpsEvent(env,options);
}
export async function updateMeetingOpsStage(env,options){
 if(compat(env))return (await import('./meetingOpsStage.compat.js')).updateMeetingOpsStage(env,options);
 return updateTwoTableOpsStage(env,options);
}
export async function planMeetingFollowup(env,options){
 if(compat(env))return (await import('./meetingOpsStage.compat.js')).planMeetingFollowup(env,options);
 return planTwoTableOpsFollowup(env,options);
}
export async function completeMeetingFollowup(env,options){
 if(compat(env))return (await import('./meetingOpsStage.compat.js')).completeMeetingFollowup(env,options);
 return completeTwoTableOpsFollowup(env,options);
}
