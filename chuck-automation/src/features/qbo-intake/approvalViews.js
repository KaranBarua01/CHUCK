// CHUCK QBO approvals: Slack view builders. No QFR/OS writes.
import {qboIdLabel} from './rid.js';
import {qboMeetingTimeLines,QBO_TIME_ZONES} from './meetingTime.js';
export const QBO_APPROVE_ACTION='chuck_qbo_approve_v1';
export const QBO_REJECT_ACTION='chuck_qbo_reject_v1';
export const QBO_RATE_ACTION='chuck_qbo_rate_v1';
export const QBO_DECISION_CALLBACK='chuck_qbo_decision_v1';
export const QBO_RATE_CALLBACK='chuck_qbo_rate_modal_v1';
export const QBO_DECISION_PENDING_ACTION='chuck_qbo_decision_pending_v1';
export const QBO_DECISION_PENDING_CALLBACK='chuck_qbo_decision_pending_modal_v1';
export const QBO_SDR_UPDATE_ACTION='chuck_qbo_sdr_update_v1';
export const QBO_SDR_UPDATE_CALLBACK='chuck_qbo_sdr_update_modal_v1';
export const QBO_DECISION_PENDING_STATUS='Decision Pending';
// Reviewer notes (Reject reason, Decision Pending request) allow 250 words.
// The character cap only bounds storage; the word count is the user-facing rule.
export const QBO_NOTE_MAX_WORDS=250;
export const QBO_NOTE_MAX_CHARS=2500;
export const QBO_SDR_UPDATE_MAX_CHARS=3000;
export const QBO_RECORDING_FILETYPES=['mp3','wav','m4a','mp4','ogg'];
export const wordCount=text=>String(text??'').trim().split(/\s+/).filter(Boolean).length;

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
    lines.push(rowText('Booked Date',row.booked_date),
      rowText('Meeting date',row.actual_date),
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
        {type:'button',action_id:QBO_REJECT_ACTION,text:pt('Reject'),style:'danger',value:row.response_id},
        {type:'button',action_id:QBO_DECISION_PENDING_ACTION,text:pt('Decision Pending'),value:row.response_id}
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
     hint:pt('Up to '+QBO_NOTE_MAX_WORDS+' words.'),
     element:{type:'plain_text_input',action_id:'reason',multiline:true,max_length:QBO_NOTE_MAX_CHARS,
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
    // The ATL approves the Meeting; the SDR SOP scheduler owns follow-ups.
    // Read-only guidance avoids asking the reviewer to invent operational dates.
    inputs.push({type:'context',elements:[mrkdwn(
      'SDR follow-ups are scheduled automatically under the Meeting SOP '+
      '(two-day / one-day and two-hour / one-hour reminders where applicable). '+
      'The SDR records actual contact results with *Inform Team*.'
    )]});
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

const meetingHeader=row=>mrkdwn('*'+escapeSlack(row.response_id)+'* — '+
  escapeSlack(row.company_name)+'\nClient: '+escapeSlack(row.account));
export function buildDecisionPendingModal(row){
  return {
    type:'modal',callback_id:QBO_DECISION_PENDING_CALLBACK,
    private_metadata:JSON.stringify({response_id:row.response_id}),
    title:pt('Decision Pending'),submit:pt('Send to SDR'),close:pt('Cancel'),
    blocks:[
      {type:'section',text:meetingHeader(row)},
      {type:'input',block_id:'note',label:pt('What does the SDR need to add?'),
       hint:pt('Up to '+QBO_NOTE_MAX_WORDS+' words. This goes to the SDR in the Meeting thread.'),
       element:{type:'plain_text_input',action_id:'note',multiline:true,max_length:QBO_NOTE_MAX_CHARS,
        placeholder:pt('Describe the missing information')}},
      {type:'context',elements:[mrkdwn('The Meeting stays undecided. You can still Approve or Reject it at any time.')]}
    ]
  };
}
export function parseDecisionPendingModal(payload){
  let meta;
  try{meta=JSON.parse(payload?.view?.private_metadata||'{}')}catch{meta={}}
  const state=payload?.view?.state?.values||{};
  return {response_id:String(meta.response_id||'').trim(),
    note:String(state.note?.note?.value||'').trim()};
}
const updateButton=row=>({type:'actions',elements:[
  {type:'button',action_id:QBO_SDR_UPDATE_ACTION,text:pt('Update'),style:'primary',value:row.response_id}
]});
// One request message per Decision Pending round, posted in a card thread or DM.
export function buildDecisionPendingMessage(row,request,{sdrLabel='',withButton=true}={}){
  const lines=['*Decision Pending — more information needed*',
    '*'+qboIdLabel(row.response_id)+':* '+escapeSlack(row.response_id),
    rowText('Client',row.account),rowText('Company',row.company_name),
    '*Requested by:* '+person(request.actor_member_id)+
      (request.reviewer_role?' ('+escapeSlack(request.reviewer_role)+')':''),
    '*SDR:* '+(sdrLabel||person(row.sdr_member_id)),
    '*What is needed:*\n'+escapeSlack(request.note),
    '_Click *Update* to reply with more information and, optionally, a new recording._'];
  const text=lines.join('\n').slice(0,3900);
  return {text,blocks:[{type:'section',text:mrkdwn(text.slice(0,2850))},...(withButton?[updateButton(row)]:[])]};
}
export function buildSdrUpdateModal(row,request){
  return {
    type:'modal',callback_id:QBO_SDR_UPDATE_CALLBACK,
    private_metadata:JSON.stringify({response_id:row.response_id}),
    title:pt('Update Meeting QBO'),submit:pt('Send Update'),close:pt('Cancel'),
    blocks:[
      {type:'section',text:meetingHeader(row)},
      ...(request?.note?[{type:'section',text:mrkdwn('*Reviewer asked:*\n'+escapeSlack(request.note).slice(0,2700))}]:[]),
      {type:'input',block_id:'details',label:pt('More information'),
       element:{type:'plain_text_input',action_id:'details',multiline:true,max_length:QBO_SDR_UPDATE_MAX_CHARS,
        placeholder:pt('Add the information the reviewer asked for')}},
      {type:'input',block_id:'recording',optional:true,label:pt('New recording (optional)'),
       hint:pt('Saved as QBO_'+row.response_id+'_1, _2 and so on. The original recording is kept.'),
       element:{type:'file_input',action_id:'recording',filetypes:QBO_RECORDING_FILETYPES,max_files:1}}
    ]
  };
}
export function parseSdrUpdateModal(payload){
  let meta;
  try{meta=JSON.parse(payload?.view?.private_metadata||'{}')}catch{meta={}}
  const state=payload?.view?.state?.values||{};
  const files=state.recording?.recording?.files;
  const first=Array.isArray(files)&&files.length===1?files[0]:null;
  const fileId=first==null?'':String(typeof first==='string'?first:first.id||'').trim();
  return {response_id:String(meta.response_id||'').trim(),
    details:String(state.details?.details?.value||'').trim(),
    recordingFileId:fileId,
    recordingInvalid:Array.isArray(files)&&files.length>1,
    recordingName:String(first?.name||'').trim()};
}
// phase SDR: the SDR has not replied (SDR and the SDR's ATL are tagged).
// phase ATL: the SDR replied but no decision yet (only the ATL is tagged).
export function buildDecisionPendingReminder(row,{phase,hours,atlId,sdrLabel=''}){
  const atl=person(atlId);
  const lines=['*Reminder — Decision Pending ('+hours+'h)*',
    '*'+qboIdLabel(row.response_id)+':* '+escapeSlack(row.response_id)+' · '+escapeSlack(row.company_name||'')];
  if(phase==='SDR')lines.push((sdrLabel||person(row.sdr_member_id))+
    ' has not replied yet. Please click *Update* on the request above and add the information asked for.',
    '*SDR ATL:* '+atl);
  else lines.push(atl+' the SDR has replied. Please Approve, Reject, or use Decision Pending again.');
  return lines.join('\n');
}
export function buildSdrUpdateMessage(row,update,{sdrLabel='',reviewerMention=''}={}){
  const lines=['*SDR Update #'+update.update_no+'*',
    '*'+qboIdLabel(row.response_id)+':* '+escapeSlack(row.response_id),
    '*SDR:* '+(sdrLabel||person(row.sdr_member_id)),
    '*More information:*\n'+escapeSlack(update.details)];
  if(update.recording_name)lines.push('*New recording:* '+escapeSlack(update.recording_name)+
    (update.recording_shared_here?' (attached in this thread)':' (shared with reviewers)'));
  else lines.push('_No new recording._');
  if(reviewerMention)lines.push(reviewerMention+' the SDR has replied. Approve, Reject or use Decision Pending again.');
  return lines.join('\n').slice(0,3900);
}

// Legacy date/time validator retained for older open Slack modal payloads; new
// approval modals do not request follow-up dates. Approved Meeting SOP tasks
// are generated from verified QBO schedule data in sdrMeetingConfirmation.js.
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
