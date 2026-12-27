// Ops Meeting Update: attendee outcomes belong to a selected existing meeting.
// The datepicker changes the picker scope, never the canonical meeting schedule.
import {closedMeetingDisposition} from './meetingCancellation.js';
import {escapeSlack} from './approvalViews.js';
import {slackOptionLabel,safeSlackOptions} from './meetingModalSafety.js';
import {formatQboConvertedMeeting,QBO_TIME_ZONES} from './meetingTime.js';

export const OPS_PICK_CALLBACK='chuck_ops_meeting_pick_v1';
export const OPS_OUTCOME_CALLBACK='chuck_ops_meeting_outcome_v1';
const pt=value=>({type:'plain_text',text:String(value).slice(0,150)});
const md=value=>({type:'mrkdwn',text:String(value).slice(0,2950)});
const section=value=>({type:'section',text:md(value)});
const field=(id,label,element,optional=false)=>({
  type:'input',block_id:id,label:pt(label),element:{...element,action_id:id},optional
});
const yesNo=[
  {text:pt('Yes'),value:'YES'},
  {text:pt('No'),value:'NO'}
];
const ratingOptions=Array.from({length:10},(_,i)=>String(i+1))
  .map(value=>({text:pt(value),value}));
function modal(callback,token,title,blocks,submit='Continue'){
  return {type:'modal',callback_id:callback,private_metadata:token,
    title:pt(title),submit:pt(submit),close:pt('Cancel'),blocks};
}
export function buildOpsMeetingLoadingView(token){
  return {type:'modal',callback_id:OPS_PICK_CALLBACK,private_metadata:token,
    title:pt('Ops meeting update'),close:pt('Close'),
    blocks:[section('Loading scheduled meetings for today in Central Time...')]};
}
export const buildOpsOutcomeLoadingView=token=>({type:'modal',callback_id:OPS_OUTCOME_CALLBACK,private_metadata:token,
  title:pt('Meeting outcome'),close:pt('Close'),blocks:[section('Loading this meeting...')]});
export function buildOpsMeetingPicker(token,date,meetings=[],message=''){
  const list=meetings.filter(r=>String(r.response_id??'').trim()&&String(r.response_id).length<=150).slice(0,95),tooMany=meetings.length>95;
  const blocks=[
    section('*Choose the meeting to update.* Showing the selected day in Central Time (CT). Changing this date filters the list; it does not reschedule any meeting.'),
    ...(message?[section('*'+escapeSlack(message)+'*')]:[]),
    field('lookup_date','Meeting date (Central Time)',{
      type:'datepicker',initial_date:date
    })
  ];
  if(list.length){
    blocks.push(field('selected_meeting','Meeting to update',{
      type:'static_select',placeholder:pt('Select existing meeting'),
      options:safeSlackOptions(list.map(row=>({
        value:String(row.response_id),
        text:slackOptionLabel([String(row.response_id||'').slice(0,18)+' ('+(row.origin==='QFR'?'QFR':'CHUCK')+')',
          String(row.account||'Client').slice(0,28),
          String(row.company_name||'OEM').slice(0,32),closedMeetingDisposition(row)].filter(Boolean).join(' · '))})))
    },true));
    if(tooMany)blocks.push(section('Only the first 95 meetings are displayed. Choose another date or narrow the selection before entering an outcome.'));
  }else blocks.push(section('_No approved meetings were found on this date. Choose another Central Time date._'));
  blocks.push(field('manual_response_id','Response ID (optional direct lookup)',{
    type:'plain_text_input',max_length:18,placeholder:pt('A5 or 997')
  },true));
  return modal(OPS_PICK_CALLBACK,token,'Select meeting',blocks,'Continue');
}
export function parseOpsMeetingPick(payload){
  const v=payload?.view?.state?.values||{};
  return {
    date:String(v.lookup_date?.lookup_date?.selected_date||'').trim(),
    responseId:String(v.selected_meeting?.selected_meeting?.selected_option?.value||'').trim(),
    manualId:String(v.manual_response_id?.manual_response_id?.value||'').trim()
  };
}
function choose(id,label,options,value='',optional=false,hint=''){
  const selected=options.find(o=>o.value===value);
  const box=field(id,label,{type:'static_select',options,
    placeholder:pt('Select '+label.toLowerCase()),...(selected?{initial_option:selected}:{})},optional);
  if(hint)box.hint=pt(hint);
  return box;
}
export function buildOpsMeetingOutcomeView(token,row,prior={},history=[]){
  const priorData=prior&&typeof prior==='object'?prior:{};
  const ct=String(row.meeting_datetime_ct||'');
  const ist=String(row.meeting_datetime_ist||'');
  const head=[
    '*Client:* '+escapeSlack(row.account),
    '*Response ID:* '+escapeSlack(row.response_id),
    '*OEM / Prospect:* '+escapeSlack(row.company_name)+' / '+escapeSlack(row.prospect_name),
    '*Meeting date:* '+escapeSlack(row.actual_date)+' ('+
      escapeSlack(QBO_TIME_ZONES[row.time_zone]||row.time_zone||'Prospect time zone')+')',
    '*Original time:* '+escapeSlack(row.meeting_time),
    ...(ct?['*PM team:* '+escapeSlack(formatQboConvertedMeeting(ct,'CT'))]:[]),
    ...(ist?['*India team:* '+escapeSlack(formatQboConvertedMeeting(ist,'IST'))]:[])
  ];
  const closed=closedMeetingDisposition(row);
  if(closed)return {type:'modal',callback_id:OPS_OUTCOME_CALLBACK,private_metadata:token,title:pt('Meeting status'),close:pt('Close'),blocks:[section(head.join('\n')),section('*Meeting status: '+closed+'*\nPM attendance update required: No. The original booking and history are retained.')]};
  const blocks=[section(head.join('\n'))];
  blocks.push(choose('meeting_disposition','Update type',[{text:pt('Record attendance'),value:'ATTENDANCE'},{text:pt('Cancelled meeting'),value:'CANCELLED'},{text:pt('Reschedule meeting'),value:'RESCHEDULE'}],'ATTENDANCE',true,'Cancelled or Reschedule: no attendance, rating or notes required.'));
  blocks.push(section('_For a confirmed cancellation, select Cancelled meeting and save. For a new date and time, select Reschedule meeting and save to open the reschedule form (allowed unless both prospect and client attended). Leave the attendance fields blank._'));
  if(priorData.event_id)blocks.push(section(
    '_An outcome was already recorded for this meeting attempt. A new submission is an audited correction._'));
  if(history.length){
    blocks.push(section('*Outcome history for this meeting attempt*\n'+
      history.slice(0,8).map(entry=>{
        const when=String(entry.recorded_at_utc||'').replace('T',' ').slice(0,16);
        const verdict=escapeSlack(entry.verdict||'Unknown');
        const by=escapeSlack(entry.recorded_by_member_id||'Unknown');
        const rate=entry.ops_rating==null?'N/A':String(entry.ops_rating)+'/10';
        return '• '+when+' UTC — '+verdict+' · Rating '+rate+' · <@'+by+'>';
      }).join('\n')));
  }
  blocks.push(
    choose('prospect_showed','Prospect showed?',yesNo,
      priorData.prospect_showed===true?'YES':priorData.prospect_showed===false?'NO':'',true),
    choose('client_showed','Client showed?',yesNo,
      priorData.client_showed===true?'YES':priorData.client_showed===false?'NO':'',true),
    choose('rating','Rating (1–10)',ratingOptions,
      Number.isInteger(priorData.rating)?String(priorData.rating):'',true,
      'Required if the prospect showed. This is separate from ATL/TL QBO ratings.'),
    field('notes','Notes',{type:'plain_text_input',multiline:true,max_length:2000,
      ...(priorData.notes?{initial_value:String(priorData.notes).slice(0,2000)}:{})},true)
  );
  return modal(OPS_OUTCOME_CALLBACK,token,'Meeting outcome',blocks,'Save outcome');
}
export function parseOpsMeetingOutcome(payload){
  const v=payload?.view?.state?.values||{};
  return {
    ...(v.meeting_disposition?.meeting_disposition?.selected_option?.value==='CANCELLED'?{cancelled:true}:{}),
    ...(v.meeting_disposition?.meeting_disposition?.selected_option?.value==='RESCHEDULE'?{reschedule:true}:{}),
    prospectShowed:String(v.prospect_showed?.prospect_showed?.selected_option?.value||''),
    clientShowed:String(v.client_showed?.client_showed?.selected_option?.value||''),
    rating:String(v.rating?.rating?.selected_option?.value||''),
    notes:String(v.notes?.notes?.value||'').trim()
  };
}
export function validateOpsMeetingOutcome(value){
  const errors={};
  if(!['YES','NO'].includes(value?.prospectShowed))
    errors.prospect_showed='Select whether the prospect attended.';
  if(!['YES','NO'].includes(value?.clientShowed))
    errors.client_showed='Select whether the client attended.';
  const rating=String(value?.rating||'');
  if(value?.prospectShowed==='YES'&&!rating)
    errors.rating='Rating is required when the prospect showed.';
  else if(rating&&!/^(10|[1-9])$/.test(rating))
    errors.rating='Choose a rating from 1 to 10.';
  if(String(value?.notes||'').length>2000)errors.notes='Notes cannot exceed 2000 characters.';
  return errors;
}

// Legacy QFR records are selectable and inspectable, but the workbook remains
// their source of truth. This view MUST NOT offer a save control until QFR
// writeback and retry-safe, immutable numeric-ID audit are implemented.
export function buildOpsLegacyInfoView(token,row){
  const lines=[
    '*Response ID:* '+escapeSlack(row.response_id)+' (QFR)',
    '*Client:* '+escapeSlack(row.account||'Not recorded'),
    '*Prospect company:* '+escapeSlack(row.company_name||'Not recorded'),
    '*Prospect:* '+escapeSlack(row.prospect_name||'Not recorded'),
    '*Meeting date:* '+escapeSlack(row.actual_date||'Not recorded'),
    '*Meeting time:* '+escapeSlack(row.meeting_time||'Not recorded'),
    '*Current verdict:* '+escapeSlack(row.verdict||'Not recorded')
  ];
  return {type:'modal',callback_id:'chuck_ops_legacy_readonly_v1',private_metadata:token,
    title:pt('QFR meeting details'),close:pt('Close'),
    blocks:[section(lines.join('\n')),section(
      '*Read-only QFR record.* CHUCK can find this meeting. Outcome editing remains in the original QFR workflow until its workbook writeback and audit are connected. Nothing has been changed.')
    ]};
}
