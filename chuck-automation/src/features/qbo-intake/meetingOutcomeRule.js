// The one meeting attendance rule (Karan, 22 Dec 2026). SDR, ATL and TL credit:
// Show means the prospect attended. Prospect present with the client absent is
// still a Show for the SDR, flagged as a client no-show that needs a rebooking.
// The two recorded attendance answers stay exactly as the PM entered them.
const yes=v=>v===true||v===1||v==='1'||v==='YES';
const no=v=>v===false||v===0||v==='0'||v==='NO';

export function meetingAttendanceOutcome(prospectShowed,clientShowed){
  const prospect=yes(prospectShowed),client=yes(clientShowed);
  return {verdict:prospect?'Show':'No Show',clientNoShow:prospect&&!client,
    isShow:prospect?1:0,isNoShow:prospect?0:1};
}
export const meetingAttendanceVerdict=(prospectShowed,clientShowed)=>
  meetingAttendanceOutcome(prospectShowed,clientShowed).verdict;
export function meetingAttendanceLabel(prospectShowed,clientShowed){
  const o=meetingAttendanceOutcome(prospectShowed,clientShowed);
  return o.clientNoShow?'Show (client absent): rebooking needed':o.verdict;
}
// A recorded client no-show on the current attempt is the only Show that may be
// rebooked; a validated reschedule then opens a new attempt under the same Response ID.
export function isClientNoShowAttempt(activity,attemptKey=null){
  if(!activity||!yes(activity.pm_prospect_showed)||!no(activity.pm_client_showed))return false;
  return attemptKey===null||activity.pm_attempt_key===attemptKey;
}
