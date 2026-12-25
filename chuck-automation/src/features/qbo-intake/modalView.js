// CHUCK QBO intake — two-stage, type-specific Slack modal.
import {normalizeQboClock,calculateQboMeetingTime,qboMeetingDateIssue} from './meetingTime.js';
// This is pending intake only. QFR/Vik logging and approvals are separate workflows.
export const QBO_INTAKE_CALLBACK = 'chuck_qbo_intake_submit_v1';
export const QBO_PICK_CALLBACK = 'chuck_qbo_intake_pick_v2';
export const QBO_BACK_ACTION = 'chuck_qbo_intake_back_v2';
export const QBO_MORE_ACTION = 'chuck_qbo_intake_optional_v2';
export const QBO_INTAKE_TTL_SECONDS = 7200;

const QBO_TYPES = ['Meeting','NDA','RFQ'];
const SOURCES = ['Call','Email','Other'];
const TIME_ZONES = [
  {label:'Eastern Time (ET)',value:'America/New_York'},
  {label:'Central Time (CT)',value:'America/Chicago'},
  {label:'Mountain Time (MT)',value:'America/Denver'},
  {label:'Pacific Time (PT)',value:'America/Los_Angeles'},
  {label:'Arizona Time (no DST)',value:'America/Phoenix'},
  {label:'India Standard Time (IST)',value:'Asia/Kolkata'}
];
const plain = text => ({type:'plain_text',text:String(text).slice(0,150)});
const option = item => typeof item === 'string'
  ? {text:plain(item),value:item}
  : {text:plain(item.label),value:item.value};
const input = (id,label,element,optional=false,hint='') => ({
  type:'input',block_id:id,label:plain(label),optional,
  ...(hint?{hint:plain(hint)}:{}),
  element:{...element,action_id:id}
});
const textField=(id,label,{optional=false,multiline=false,max=3000,initial='',hint=''}={})=>
  input(id,label,{type:'plain_text_input',multiline,max_length:max,
    ...(initial?{initial_value:String(initial).slice(0,max)}:{})},optional,hint);
const choice=(id,label,items,{optional=false,initial='',hint=''}={})=>{
  const options=items.map(option);
  const selected=options.find(item=>item.value===initial);
  return input(id,label,{
    type:'static_select',options,placeholder:plain('Select '+label.toLowerCase()),
    ...(selected?{initial_option:selected}:{})
  },optional,hint);
};
const date=(id,label,{optional=false,initial='',hint=''}={})=>input(id,label,{
  type:'datepicker',placeholder:plain('Select date'),
  ...(/^\d{4}-\d{2}-\d{2}$/.test(initial)?{initial_date:initial}:{})
},optional,hint);
// Explicit 12-hour input: never ask SDRs to interpret 24-hour time.
const time=(id,label,initial='')=>textField(id,label,{max:5,
  initial:String(initial||'').replace(/\s*(?:AM|PM)$/i,''),
  hint:'12-hour format, for example 2:30. Select AM or PM below.'});
const period=(initial='')=>choice('meeting_ampm','AM / PM',['AM','PM'],
  {initial:String(initial||'').toUpperCase()});
const section=text=>({type:'section',text:{type:'mrkdwn',text}});

export function buildQboIntakeLoadingView(token,message='Loading authorized clients and team assignments...'){
  return {type:'modal',callback_id:QBO_PICK_CALLBACK,private_metadata:token,
    title:plain('Submit QBO'),close:plain('Close'),
    blocks:[section(message.slice(0,2500))]};
}

// Step 1. Keep it short: the type selection determines which inputs follow.
export function buildQboIntakeView(token,accounts,selection={},message=''){
  if(!Array.isArray(accounts)||!accounts.length||accounts.length>100)
    return buildQboIntakeLoadingView(token,'No valid active client list is available. Contact the QBO administrator.');
  return {
    type:'modal',callback_id:QBO_PICK_CALLBACK,private_metadata:token,
    title:plain('Submit QBO'),submit:plain('Next'),close:plain('Cancel'),
    notify_on_close:false,
    blocks:[
      section(message?'*'+message+'*': '*What kind of QBO are you submitting?*\nYour SDR, ATL and TL are filled automatically.'),
      choice('account','Client Account',accounts,{initial:selection.account||''}),
      choice('qbo_type','QBO Type',QBO_TYPES,{initial:selection.qbo_type||''})
    ]
  };
}

// Step 2. Only render questions relevant to the chosen QBO type.
// Existing D1 field names are retained so Pedro's future QBO logging can consume them.
export function buildQboIntakeDetailView(token,selection,draft={},options={}){
  const qboType=selection?.qbo_type;
  if(!QBO_TYPES.includes(qboType)||!selection?.account)throw new Error('Choose a client and QBO type first.');
  const meeting=qboType==='Meeting';
  const title=meeting?'Meeting details':qboType+' details';
  const blocks=[
    section('*'+title+'*\n*Client:* '+String(selection.account).replace(/[<>&]/g,'')+
      '  |  *QBO:* '+qboType+'\nYour reporting team is assigned automatically.'),
    {type:'actions',block_id:'qbo_intake_navigation',elements:[
      {type:'button',action_id:QBO_BACK_ACTION,text:plain('Change account or QBO type'),value:'back'}
    ]},
    section('*Prospect*'),
    textField('company_name','Company Name',{max:250,initial:draft.company_name}),
    textField('prospect_name','Prospect Name',{max:250,initial:draft.prospect_name}),
    textField('prospect_email','Prospect Email',{max:254,initial:draft.prospect_email}),
    textField('job_title','Job Title',{optional:true,max:200,initial:draft.job_title}),
    textField('phone_number','Phone Number',{optional:true,max:80,initial:draft.phone_number}),
    section('*QBO details*'),
    date('booked_date',meeting?'Date Meeting Was Booked':qboType+' Received Date',
      {initial:draft.booked_date}),
    choice('source','Source',SOURCES,{initial:draft.source})
  ];
  if(meeting){
    blocks.push(
      date('actual_date','Scheduled Meeting Date',{initial:draft.actual_date}),
      time('meeting_time','Meeting Time (h:mm)',draft.meeting_time),
      period(draft.meeting_ampm||String(draft.meeting_time||'').match(/\b(AM|PM)$/i)?.[1]||''),
      choice('time_zone','Prospect Time Zone',TIME_ZONES,{initial:draft.time_zone}),
      textField('call_summary','Call Summary',{
        multiline:true,max:3000,initial:draft.call_summary,
        hint:'What does the prospect need, what was discussed, and what happens next?'
      }),
      section('*Meeting recording and link*\nAttach the recording and provide its link when available. Both are retained separately.'),
      textField('call_recording_url','Recording Link',{optional:true,max:2048,
        initial:draft.call_recording_url,hint:'Add the recording URL as well as the uploaded file when available.'}),
      input('call_recording','Upload Meeting Recording',
        {type:'file_input',filetypes:['mp3','wav','m4a','mp4','ogg'],max_files:1},true),
      choice('sdr_rating','SDR Rating (1–5)',['1','2','3','4','5'],
        {optional:true,initial:draft.sdr_rating?String(draft.sdr_rating):''})
    );
    blocks.push({type:'actions',block_id:'qbo_optional_navigation',elements:[
      {type:'button',action_id:QBO_MORE_ACTION,
        text:plain(options.showOptional?'Hide optional technical details':'Add optional technical details'),
        value:options.showOptional?'hide':'show'}
    ]});
    if(options.showOptional)blocks.push(
      section('*Optional opportunity details — only if known*'),
      textField('commodity_offered','Commodity / Service Offered',{optional:true,max:250,
        initial:draft.commodity_offered}),
      textField('material','Material',{optional:true,max:250,initial:draft.material}),
      textField('volume','Volume / Quantity',{optional:true,max:250,initial:draft.volume}),
      textField('specific_part','Specific Part',{optional:true,max:250,initial:draft.specific_part})
    );
  }else{
    blocks.push(
      textField('call_summary',qboType==='RFQ'?'RFQ Description / Reference':'Additional Notes',
        {optional:true,multiline:true,max:3000,initial:draft.call_summary,
          hint:qboType==='RFQ'?'A short description or reference number is enough.':'Optional: anything the team needs to know.'})
    );
  }
  blocks.push(section(meeting
    ? '_This Meeting will await ATL/TL approval. OS and official QFR logging are separate._'
    : '_NDA and RFQ do not require approval. OS and official QFR logging are separate._'));
  return {
    type:'modal',callback_id:QBO_INTAKE_CALLBACK,private_metadata:token,
    title:plain('Submit QBO'),submit:plain('Save QBO'),close:plain('Cancel'),
    notify_on_close:false,blocks
  };
}

export function parseQboSelection(values={}){
  const selected=id=>String(values?.[id]?.[id]?.selected_option?.value||'').trim();
  return {account:selected('account'),qbo_type:selected('qbo_type')};
}
export function validateQboSelection(choice,activeAccounts){
  const errors={};
  if(!Array.isArray(activeAccounts)||!activeAccounts.includes(choice.account))
    errors.account='Select an active client.';
  if(!QBO_TYPES.includes(choice.qbo_type))errors.qbo_type='Choose a valid QBO type.';
  return errors;
}
export function parseQboIntakeValues(values={}){
  const selected = id => String(values?.[id]?.[id]?.selected_option?.value||'').trim();
  const value = id => String(values?.[id]?.[id]?.value||'').trim();
  const day = id => String(values?.[id]?.[id]?.selected_date||'').trim();
  const clock = id => String(values?.[id]?.[id]?.selected_time||'').trim();
  // Slack file_input view.state.values carries an array of file objects
  // (e.g. [{id:'F...',name:'call.wav',size:123}]), not just string IDs.
  // Preserve support for previous string-only test payloads. Do not stringify
  // an object: String({id:'F...'}) becomes '[object Object]' and falsely rejects
  // an otherwise valid file upload.
  const files=values?.call_recording?.call_recording?.files;
  const first=Array.isArray(files)?files[0]:null;
  const fileId=files==null||Array.isArray(files)&&files.length===0?''
    :!Array.isArray(files)||files.length!==1?'INVALID_FILE_REFERENCE'
    :typeof first==='string'?first.trim()
    :first&&typeof first==='object'&&typeof first.id==='string'&&first.id.trim()
      ?first.id.trim():'INVALID_FILE_REFERENCE';
  return {
    ...parseQboSelection(values),
    company_name:value('company_name'),prospect_name:value('prospect_name'),
    prospect_email:value('prospect_email'),job_title:value('job_title'),
    phone_number:value('phone_number'),booked_date:day('booked_date'),
    source:selected('source'),
    actual_date:day('actual_date'),
    meeting_time:clock('meeting_time') || (value('meeting_time')
      ? value('meeting_time')+(selected('meeting_ampm')?' '+selected('meeting_ampm'):''):''),
    meeting_ampm:selected('meeting_ampm'),
    time_zone:selected('time_zone'),material:value('material'),
    volume:value('volume'),commodity_offered:value('commodity_offered'),
    specific_part:value('specific_part'),urgency:'',
    call_summary:value('call_summary'),call_recording_file_id:fileId,
    call_recording_url:value('call_recording_url'),
    sdr_rating:selected('sdr_rating')?Number(selected('sdr_rating')):null
  };
}
export function validateQboIntakeValues(values,activeAccounts){
  const errors=validateQboSelection(values,activeAccounts);
  for(const key of ['company_name','prospect_name','prospect_email'])
    if(!values[key])errors[key]='This field is required.';
  if(values.prospect_email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.prospect_email))
    errors.prospect_email='Enter a valid email address.';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(values.booked_date))
    errors.booked_date='Select a valid QBO date.';
  if(!SOURCES.includes(values.source))errors.source='Select the source.';
  if(values.qbo_type==='Meeting'){
    if(!values.call_summary)errors.call_summary='Summarize the conversation and next steps.';
    if(!/^\d{4}-\d{2}-\d{2}$/.test(values.actual_date))
      errors.actual_date='Scheduled meeting date is required.';
    else{
      const issue=qboMeetingDateIssue(values.actual_date,{bookedDate:values.booked_date});
      if(issue)errors.actual_date=issue;
    }
    try{
      const time=normalizeQboClock(values.meeting_time);
      if(!time)throw Error('Missing time');
      if(!errors.actual_date&&!errors.time_zone)
        calculateQboMeetingTime(values.actual_date,time,values.time_zone);
    }catch(error){errors.meeting_time=String(error?.message||'Enter meeting time and AM/PM.');}
    if(!TIME_ZONES.some(t=>t.value===values.time_zone))
      errors.time_zone='Select a supported time zone.';
    if(values.call_recording_file_id&&!/^F[A-Z0-9]{6,}$/.test(values.call_recording_file_id))
      errors.call_recording='File upload reference could not be verified. Retry the upload.';
    if(values.call_recording_url){
      try{
        const url=new URL(values.call_recording_url);
        if(!['https:','http:'].includes(url.protocol))throw new Error('Unsupported URL');
      }catch{errors.call_recording_url='Enter a valid http(s) recording link.';}
    }
    if(values.sdr_rating!==null&&(!Number.isInteger(values.sdr_rating)||values.sdr_rating<1||values.sdr_rating>5))
      errors.sdr_rating='Rating must be from 1 to 5.';
  }
  return errors;
}
