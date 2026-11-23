// CHUCK QBO approvals: Slack view builders. No QFR/OS writes.
import {qboIdLabel} from './rid.js';
import {qboMeetingTimeLines,QBO_TIME_ZONES} from './meetingTime.js';
export const QBO_APPROVE_ACTION='chuck_qbo_approve_v1';
export const QBO_REJECT_ACTION='chuck_qbo_reject_v1';
export const QBO_RATE_ACTION='chuck_qbo_rate_v1';
export const QBO_DECISION_CALLBACK='chuck_qbo_decision_v1';
export const QBO_RATE_CALLBACK='chuck_qbo_rate_modal_v1';

const pt=s=>({type:'plain_text',text:String(s).slice(0,150)});
const mrkdwn=s=>({type:'mrkdwn',text:String(s).slice(0,2850)});
export const escapeSlack=v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const rowText=(label,value)=>'*'+label+':* '+escapeSlack(value||'Not provided');
const person=id=>/^U[A-Z0-9]{6,}$/.test(String(id||''))?'<@'+id+'>':'Unavailable';
const ratingOptions=['1','2','3','4','5'].map(x=>({text:pt(x),value:x}));
export const CLIENT_INVITED_OPTIONS=[
  {text:pt('Yes'),value:'YES'},
  {text:pt('No'),value:'NO'},
  {text:pt('PM Will Decide'),value:'PM_WILL_DECIDE'}
];
export const clientInvitationLabel=value=>({
  YES:'Yes',NO:'No',PM_WILL_DECIDE:'No — awaiting PM decision'
}[String(value||'')]||'Not recorded');
export function buildQboCard(row,{approval=false,decision='PENDING',mentionSdr=!approval,sdrDisplayName='',clientInvited=''}={}){
  const meeting=row.qbo_type==='Meeting';
  const status=decision==='APPROVED'?'Approved':decision==='REJECTED'?'Rejected':
    meeting?'Awaiting ATL/TL approval':'No approval required';
  const title=meeting?(approval?'Meeting QBO — Approval Required':'New Meeting QBO'):
    (row.qbo_type+' QBO — Recorded');
  const lines=[
    '*'+title+'*',
    rowText(qboIdLabel(row.response_id),row.response_id),
    '*SDR:* '+(mentionSdr?person(row.sdr_member_id):
      escapeSlack(String(sdrDisplayName||row.sdr_member_id||'Unavailable').trim().replace(/^@+/,''))),
    '*ATL:* '+person(row.atl_member_id),
    '*TL:* '+person(row.tl_member_id),
    rowText('Client',row.account),
    rowText('Company',row.company_name),
    rowText('Prospect',row.prospect_name),
    rowText('Email',row.prospect_email),
    rowText('Source',row.source)
  ];
  if(meeting){
    lines.push(rowText('Meeting date',row.actual_date),
      rowText('Meeting time',row.meeting_time+' '+(QBO_TIME_ZONES[row.time_zone]||row.time_zone||'')),
      ...qboMeetingTimeLines(row),
      rowText('SDR rating',row.sdr_rating?row.sdr_rating+'/5':'Not provided'));
    if(decision==='APPROVED'&&clientInvited)
      lines.push(rowText('Client Invited',clientInvitationLabel(clientInvited)));
    if(row.call_summary)lines.push('*Call summary:*\n'+escapeSlack(row.call_summary).slice(0,1850));
    // Audio stays private to the QBO approval thread (and, once approved,
    // the Ops thread). ATL-channel cards must not promise an audio attachment.
    if(approval)lines.push(row.call_recording_file_id||row.call_recording_url
      ? '_Recording attachment or link is in the thread._'
      : '_No recording was supplied._');
  }else{
    lines.push(rowText('QBO received',row.booked_date));
    if(row.call_summary)lines.push(row.qbo_type==='RFQ'?'*RFQ details:*':'*Notes:*',
      escapeSlack(row.call_summary).slice(0,1200));
  }
  lines.push('*Status:* '+status,'*OS:* Awaiting confirmed Vik update');
  const blocks=[{type:'section',text:mrkdwn(lines.join('\n').slice(0,2800))}];
  if(meeting&&decision==='PENDING'){
    blocks.push({type:'actions',elements:[
      ...(approval?[
        {type:'button',action_id:QBO_APPROVE_ACTION,text:pt('Approve'),style:'primary',value:row.response_id},
        {type:'button',action_id:QBO_REJECT_ACTION,text:pt('Reject'),style:'danger',value:row.response_id}
      ]:[
        {type:'button',action_id:QBO_RATE_ACTION,text:pt('Provide rating'),value:row.response_id}
      ])
    ]});
  }
  return {text:lines.join('\n').slice(0,2800),blocks};
}
export function buildQboReviewModal(row,action,currentRating=null){
  if(!['APPROVED','REJECTED','RATED'].includes(action))
    throw new Error('Unsupported QBO review action');
  const isRejected=action==='REJECTED';
  const isRating=action==='RATED';
  const initial=ratingOptions.find(item=>item.value===String(currentRating??''));
  const inputs=(isRejected?[
    {type:'input',block_id:'reason',label:pt('Reason for rejection'),
     element:{type:'plain_text_input',action_id:'reason',multiline:true,max_length:1000,
      placeholder:pt('Explain what needs correction')}}
  ]:[
    {type:'input',block_id:'rating',label:pt('TL Rating (1–5)'),
     element:{type:'static_select',action_id:'rating',options:ratingOptions,
      placeholder:pt('Select a rating'),...(initial?{initial_option:initial}:{})}}
  ]);
  // Client invitation is a distinct human decision, not a calendar action.
  // Rating-only and rejection modals must not request this field.
  if(!isRejected&&!isRating){
    inputs.push({
      type:'input',block_id:'client_invited',label:pt('Client Invited'),
      element:{type:'static_select',action_id:'client_invited',
        options:CLIENT_INVITED_OPTIONS,
        placeholder:pt('Yes, No, or PM Will Decide')}
    });
    // Source of truth for explicit SDR follow-up due time. Both fields optional
    // together; the server rejects partial, expired, or invalid deadlines.
    // IST matches the SDR operations team; store a normalized UTC instant.
    inputs.push({
      type:'input',optional:true,block_id:'sdr_followup_date',
      label:pt('Next SDR follow-up date (IST)'),
      element:{type:'datepicker',action_id:'sdr_followup_date',
        placeholder:pt('Select follow-up date')}
    },{
      type:'input',optional:true,block_id:'sdr_followup_time',
      label:pt('Next SDR follow-up time (IST)'),
      element:{type:'timepicker',action_id:'sdr_followup_time',
        placeholder:pt('Select follow-up time')}
    });
  }
  return {
    type:'modal',callback_id:isRating?QBO_RATE_CALLBACK:QBO_DECISION_CALLBACK,
    private_metadata:JSON.stringify({response_id:row.response_id,action}),
    title:pt(isRating?'Rate Meeting':isRejected?'Reject Meeting':'Approve Meeting'),
    submit:pt(isRating?'Save Rating':isRejected?'Reject':'Approve'),
    close:pt('Cancel'),
    blocks:[
      {type:'section',text:mrkdwn('*'+escapeSlack(row.response_id)+'* — '+
        escapeSlack(row.company_name)+'\nClient: '+escapeSlack(row.account)+
        '\nAny active SDR ATL or TL may rate, approve, or reject this Meeting.')},
      ...inputs
    ]
  };
}
export function parseQboReviewModal(payload){
  let meta;
  try{meta=JSON.parse(payload?.view?.private_metadata||'{}')}catch{meta={}}
  const state=payload?.view?.state?.values||{};
  const rating=Number(state.rating?.rating?.selected_option?.value||0);
  const reason=String(state.reason?.reason?.value||'').trim();
  const clientInvited=String(state.client_invited?.client_invited?.selected_option?.value||'').trim();
  const sdrFollowupDate=String(state.sdr_followup_date?.sdr_followup_date?.selected_date||'').trim();
  const sdrFollowupTime=String(state.sdr_followup_time?.sdr_followup_time?.selected_time||'').trim();
  return {response_id:String(meta.response_id||'').trim(),
    action:String(meta.action||''),rating,reason,clientInvited,
    sdrFollowupDate,sdrFollowupTime};
}

// A follow-up is a prospective operational task, never derived from the
// meeting date. Only a verified ATL/TL-selected IST date + time is accepted.
export function validateApprovalSdrFollowup(date,time,nowMs=Date.now()){
  if(!date&&!time)return {dueAtUtc:null,error:null};
  if(!date||!time)return {dueAtUtc:null,error:'Select both a follow-up date and time, or leave both empty.'};
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    return {dueAtUtc:null,error:'Select a valid SDR follow-up date and time in IST.'};
  const day=new Date(date+'T00:00:00Z');
  if(!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==date)
    return {dueAtUtc:null,error:'Invalid SDR follow-up calendar date.'};
  const ms=Date.parse(date+'T'+time+':00+05:30');
  if(!Number.isFinite(ms)||ms<=nowMs)
    return {dueAtUtc:null,error:'SDR follow-up must be scheduled for a future date and time (IST).'};
  return {dueAtUtc:new Date(ms).toISOString(),error:null};
}
