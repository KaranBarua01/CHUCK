// The one meeting attendance rule (Karan, 22 Dec 2026): Show means the prospect
// attended, everywhere, whether or not the client joined; a Show with the client
// absent is labelled 'Show (needs rescheduling)'. The two recorded attendance
// answers stay exactly as the PM entered them.
const yes=v=>v===true||v===1||v==='1'||v==='YES';
const no=v=>v===false||v===0||v==='0'||v==='NO';

export function meetingAttendanceOutcome(prospectShowed,clientShowed){
  const prospect=yes(prospectShowed),client=yes(clientShowed);
  return {verdict:prospect?'Show':'No Show',clientNoShow:prospect&&!client,
    isShow:prospect?1:0,isNoShow:prospect?0:1};
}
export const meetingAttendanceVerdict=(prospectShowed,clientShowed)=>
  meetingAttendanceOutcome(prospectShowed,clientShowed).verdict;
export const NEEDS_RESCHEDULING_LABEL='Show (needs rescheduling)';
// Display only: the meeting counts as a Show; the PM team reschedules via Viktor and email.
export function meetingAttendanceLabel(prospectShowed,clientShowed){
  const o=meetingAttendanceOutcome(prospectShowed,clientShowed);
  return o.clientNoShow?NEEDS_RESCHEDULING_LABEL:o.verdict;
}
// A Show whose current attempt had the client absent may still be rescheduled by the
// SDR; a validated reschedule opens a new attempt under the same Response ID.
export function isClientNoShowAttempt(activity,attemptKey=null){
  if(!activity||!yes(activity.pm_prospect_showed)||!no(activity.pm_client_showed))return false;
  return attemptKey===null||activity.pm_attempt_key===attemptKey;
}
