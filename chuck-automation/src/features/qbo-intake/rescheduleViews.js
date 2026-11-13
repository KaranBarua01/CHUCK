// Slack-native /reschedule views. The requester sees only authorized meetings.
import {normalizeQboClock,QBO_TIME_ZONES} from './meetingTime.js';
import {escapeSlack} from './approvalViews.js';

export const RS_PICK='chuck_reschedule_pick_v1';
export const RS_EDIT='chuck_reschedule_edit_v1';
export const RS_IDENTITY_APPROVE='chuck_reschedule_identity_approve_v1';
export const RS_IDENTITY_REJECT='chuck_reschedule_identity_reject_v1';

const pt=s=>({type:'plain_text',text:String(s).slice(0,150)});
const section=s=>({type:'section',text:{type:'mrkdwn',text:String(s).slice(0,2900)}});
const input=(id,label,element,optional=false)=>({
  type:'input',block_id:id,label:pt(label),element:{...element,action_id:id},optional
});
const field=(id,label,initial='',optional=false)=>
  input(id,label,{type:'plain_text_input',max_length:254,...(initial?{initial_value:String(initial).slice(0,254)}:{})},optional);
const dateInput=(id,label,date)=>input(id,label,{type:'datepicker',
  ...(date?{initial_date:date}:{})});
const zones=Object.entries(QBO_TIME_ZONES).map(([value,label])=>({text:pt(label),value}));
const ampm=['AM','PM'].map(value=>({text:pt(value),value}));
const selected=id=>({type:'static_select',options:id});
const content=(callback,token,title,blocks,submit='Continue')=>({
  type:'modal',callback_id:callback,private_metadata:token,
  title:pt(title),submit:pt(submit),close:pt('Cancel'),blocks
});
export function buildRescheduleLoadingView(token){
  return {type:'modal',callback_id:RS_PICK,private_metadata:token,title:pt('Reschedule meeting'),
    close:pt('Close'),blocks:[section('Loading your authorized meetings...')]};
}
export function buildReschedulePicker(token,date,rows=[],message=''){
  const list=rows.slice(0,95),many=rows.length>95;
  const blocks=[
    section('*Choose an existing meeting.* Today is shown by default in Central Time. Change date and press Continue to see another day, or use the original Response ID and prospect email to find an older meeting.'),
    ...(message?[section('*'+escapeSlack(message)+'*')]:[]),
    dateInput('search_date','Meeting date (Central Time)',date)
  ];
  if(list.length&&!many)blocks.push(input('selected_meeting','My meetings on this date',{
    type:'static_select',placeholder:pt('Choose a meeting'),
    options:list.map(row=>({value:row.response_id,text:pt(
      String(row.company_name||'Company').slice(0,34)+' · '+
      String(row.prospect_name||'Prospect').slice(0,24)+' · '+
      String(row.response_id).slice(0,20)+(row.origin==='QFR'?' (QFR)':' (CHUCK)'))}))
  },true));
  else blocks.push(section(many?'Too many meetings for a single dropdown. Use Response ID and email.':
    'No meetings on this date. Try another day or manual lookup.'));
  blocks.push(field('manual_response_id','Original Response ID (manual lookup)','',true),
    field('manual_email','Current prospect email (manual lookup)','',true));
  return content(RS_PICK,token,'Reschedule meeting',blocks,'Continue');
}
export function parseReschedulePicker(payload){
  const v=payload?.view?.state?.values||{};
  const cell=id=>v?.[id]?.[id];
  return {date:String(cell('search_date')?.selected_date||''),
    responseId:String(cell('selected_meeting')?.selected_option?.value||'').trim(),
    manualId:String(cell('manual_response_id')?.value||'').trim(),
    manualEmail:String(cell('manual_email')?.value||'').trim()};
}
export function buildRescheduleEditor(token,row){
  const old=normalizeQboClock(row.meeting_time);
  const part=old.match(/^(\d{1,2}:\d{2}) (AM|PM)$/);
  if(!part)throw Error('Existing meeting time is not valid');
  const zone=zones.find(item=>item.value===row.time_zone);
  if(!zone)throw Error('Existing meeting zone is unavailable');
  return content(RS_EDIT,token,'Edit meeting',[
    section('*Response ID:* '+escapeSlack(row.response_id)+
      '\n*Company:* '+escapeSlack(row.company_name)+
      '\n*Current prospect:* '+escapeSlack(row.prospect_name)+
      '\nSchedule changes apply immediately. Name/email changes require a separate ATL/TL approval.'),
    dateInput('actual_date','New meeting date (prospect local)',row.actual_date),
    input('meeting_time','Meeting time (h:mm)',{type:'plain_text_input',max_length:5,
      initial_value:part[1],placeholder:pt('2:30')}),
    input('meeting_ampm','AM / PM',{...selected(ampm),
      initial_option:ampm.find(x=>x.value===part[2])}),
    input('time_zone','Prospect time zone',{...selected(zones),initial_option:zone}),
    field('prospect_name','Prospect name',row.prospect_name),
    field('prospect_email','Prospect email',row.prospect_email)
  ],'Submit changes');
}
export function parseRescheduleEditor(payload){
  const v=payload?.view?.state?.values||{};
  const cell=id=>v?.[id]?.[id];
  return {date:String(cell('actual_date')?.selected_date||''),
    clock:String(cell('meeting_time')?.value||'').trim(),
    ampm:String(cell('meeting_ampm')?.selected_option?.value||'').trim(),
    zone:String(cell('time_zone')?.selected_option?.value||'').trim(),
    prospectName:String(cell('prospect_name')?.value||'').trim(),
    prospectEmail:String(cell('prospect_email')?.value||'').trim()};
}
export function identityReviewBlocks(responseId,requestId){
  return [{type:'actions',elements:[
    {type:'button',action_id:RS_IDENTITY_APPROVE,text:pt('Approve identity changes'),
      style:'primary',value:responseId+'|'+requestId},
    {type:'button',action_id:RS_IDENTITY_REJECT,text:pt('Reject identity changes'),
      style:'danger',value:responseId+'|'+requestId}
  ]}];
}

/** Workbook-owned numeric QBOs: searchable and visible without inventing a
 * CHUCK intake approval, or silently overwriting QFR in D1. */
export function buildLegacyRescheduleInfoView(token,row){
  const details=[
    '*Response ID:* '+escapeSlack(row.response_id)+' (QFR)',
    '*Client:* '+escapeSlack(row.account||'Not recorded'),
    '*Prospect company:* '+escapeSlack(row.company_name||'Not recorded'),
    '*Prospect:* '+escapeSlack(row.prospect_name||'Not recorded'),
    '*Current meeting:* '+escapeSlack(
      [row.actual_date||'',row.meeting_time||'',row.time_zone||''].filter(Boolean).join(' ')||'Not recorded'),
    '*Current verdict:* '+escapeSlack(row.verdict||'Not recorded')
  ];
  return {type:'modal',callback_id:'chuck_reschedule_legacy_readonly_v1',
    private_metadata:token,title:pt('QFR meeting details'),close:pt('Close'),
    blocks:[section(details.join('\n')),section(
      '*Read-only QFR record.* Changes to this numeric-ID meeting still require the original QFR workflow until synchronized writeback and immutable audit are implemented. No meeting was rescheduled.')
    ]};
}
