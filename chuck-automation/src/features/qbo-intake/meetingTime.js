// US-prospect wall-clock -> one instant -> CT and IST. A derived value is not
// authoritative until the original local time resolves to exactly one instant.
// Reject DST gaps/overlaps rather than silently moving or guessing.
import {parseClockText,parseDateKey,zonedDateTimeToEpoch,formatMinutes} from '../../core/dateTime.js';

export const QBO_TIME_ZONES=Object.freeze({
  'America/New_York':'Eastern Time (ET)',
  'America/Chicago':'Central Time (CT)',
  'America/Denver':'Mountain Time (MT)',
  'America/Los_Angeles':'Pacific Time (PT)',
  'America/Phoenix':'Arizona Time',
  'Asia/Kolkata':'India Standard Time (IST)'
});

const clean=v=>String(v??'').trim();
function parts(epoch,zone){
  const vals={};
  for(const p of new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(epoch)))
    if(p.type!=='literal')vals[p.type]=p.value;
  return vals;
}
function local(epoch,zone){
  const p=parts(epoch,zone);
  return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+':00';
}
function clock(epoch,zone){
  const p=parts(epoch,zone),h=Number(p.hour);
  return (h%12||12)+':'+p.minute+' '+(h>=12?'PM':'AM');
}
// Plausibility of a NEW meeting date at entry (Slack form, Slack reschedule, LYNX
// reschedule). Existing stored dates are never checked or corrected here.
// Wrong-year typos (e.g. 2027 or 2028 instead of 2026) were accepted before.
export const QBO_MAX_MEETING_DAYS_AHEAD=183;
const QBO_EARLIEST_MEETING_DATE='2024-01-01';
const ctDateKey=epoch=>{const p=parts(epoch,'America/Chicago');return p.year+'-'+p.month+'-'+p.day;};
const shiftDateKey=(key,days)=>{const d=new Date(key+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
export function qboMeetingDateIssue(date,{bookedDate='',now=Date.now()}={}){
  const day=clean(date),booked=clean(bookedDate);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return '';
  if(day>shiftDateKey(ctDateKey(now),QBO_MAX_MEETING_DAYS_AHEAD))
    return 'That meeting date is more than 6 months ahead. Check the year.';
  if(day<QBO_EARLIEST_MEETING_DATE)return 'That meeting date is too far in the past. Check the year.';
  if(/^\d{4}-\d{2}-\d{2}$/.test(booked)&&day<booked)
    return 'The meeting date is before the QBO booked date. Check both dates.';
  return '';
}
export function normalizeQboClock(raw,ampm=''){
  const text=clean(raw).toUpperCase();
  const period=clean(ampm).toUpperCase();
  if(period){
    if(!['AM','PM'].includes(period))throw Error('Select AM or PM.');
    const m=/^(1[0-2]|[1-9]):([0-5][0-9])$/.exec(text);
    if(!m)throw Error('Enter a meeting time such as 2:30.');
    return Number(m[1])+':'+m[2]+' '+period;
  }
  // Legacy Slack timepicker values and already-normalized stored values.
  if(/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(text)){
    const minutes=parseClockText(text);
    return formatMinutes(minutes);
  }
  const m=/^(1[0-2]|[1-9]):([0-5][0-9]) (AM|PM)$/.exec(text);
  if(!m)throw Error('Enter time as h:mm AM/PM.');
  return Number(m[1])+':'+m[2]+' '+m[3];
}
export function calculateQboMeetingTime(date,time,zone){
  if(!parseDateKey(date))throw Error('Select a valid meeting date.');
  if(!Object.hasOwn(QBO_TIME_ZONES,clean(zone)))throw Error('Select a supported prospect time zone.');
  const clockText=normalizeQboClock(time);
  const mins=parseClockText(clockText);
  const candidate=zonedDateTimeToEpoch(date,mins,zone);
  if(!Number.isFinite(candidate))throw Error('Meeting time could not be converted.');
  const target=date+'T'+String(Math.floor(mins/60)).padStart(2,'0')+':'+String(mins%60).padStart(2,'0')+':00';
  const matches=new Set();
  // All US DST transitions here are at most two hours. Search around the
  // resolved candidate; both sides of an overlap must be considered.
  for(let offset=-180;offset<=180;offset+=30){
    const n=candidate+offset*60000;
    if(local(n,zone)===target)matches.add(n);
  }
  if(matches.size!==1)throw Error(matches.size?'This time occurs twice due to daylight saving. Choose another time or confirm the offset.':'This time does not exist due to daylight saving. Choose another time.');
  const epoch=[...matches][0];
  return {source_date:date,source_time:clockText,source_timezone:zone,
    epoch_ms:epoch,utc_iso:new Date(epoch).toISOString(),
    meeting_datetime_ct:local(epoch,'America/Chicago'),
    meeting_datetime_ist:local(epoch,'Asia/Kolkata'),
    slot_ct:clock(epoch,'America/Chicago')};
}
export function formatQboConvertedMeeting(value,label){
  const m=/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(clean(value));
  if(!m)return '';
  const hour=Number(m[2]);
  return m[1]+' '+(hour%12||12)+':'+m[3]+' '+(hour>=12?'PM':'AM')+' '+label;
}
export function qboMeetingTimeLines(row){
  if(!row?.actual_date||!row?.meeting_time||!row?.time_zone)return [];
  try{
    const converted=calculateQboMeetingTime(row.actual_date,row.meeting_time,row.time_zone);
    return ['*PM team (CT):* '+formatQboConvertedMeeting(converted.meeting_datetime_ct,'CT'),
      '*India team (IST):* '+formatQboConvertedMeeting(converted.meeting_datetime_ist,'IST')];
  }catch{return ['_Meeting time conversion needs verification._'];}
}
