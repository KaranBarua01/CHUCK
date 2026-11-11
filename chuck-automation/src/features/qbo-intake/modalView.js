// QBO intake Slack modal. This feature is OFF unless explicitly enabled.
export const QBO_INTAKE_CALLBACK = 'chuck_qbo_intake_submit_v1';
export const QBO_INTAKE_TTL_SECONDS = 7200;
const plain = text => ({type:'plain_text',text:String(text).slice(0,150)});
const option = (text,value=text) => ({text:plain(text),value:String(value).slice(0,150)});
const input = (id,label,element,optional=false) => ({
  type:'input',block_id:id,label:plain(label),optional,element:{...element,action_id:id}
});
const textField=(id,label,{optional=false,multiline=false,max=3000}={})=>
  input(id,label,{type:'plain_text_input',multiline,max_length:max},optional);
const choice=(id,label,items,{optional=false}={})=>
  input(id,label,{type:'static_select',options:items.map(v=>option(v)),placeholder:plain('Select '+label.toLowerCase())},optional);
const date=(id,label,optional=false)=>input(id,label,{type:'datepicker',placeholder:plain('Select date')},optional);
export function buildQboIntakeLoadingView(token, message='Loading authorized clients and team assignments...') {
  return {type:'modal',callback_id:QBO_INTAKE_CALLBACK,private_metadata:token,
    title:plain('Submit QBO'),close:plain('Close'),
    blocks:[{type:'section',text:{type:'mrkdwn',text:message.slice(0,2500)}}]};
}
export function buildQboIntakeView(token,accounts) {
  if (!Array.isArray(accounts)||!accounts.length||accounts.length>100)
    return buildQboIntakeLoadingView(token,'No valid active client list is available. Contact the QBO administrator.');
  return {
    type:'modal',callback_id:QBO_INTAKE_CALLBACK,private_metadata:token,
    title:plain('Submit QBO'),submit:plain('Submit'),close:plain('Cancel'),
    notify_on_close:false,
    blocks:[
      {type:'section',text:{type:'mrkdwn',text:'*CHUCK QBO Intake* — SDR and reporting managers are resolved from your Slack identity. Submissions are saved as *Pending* and are not yet added to QFR reporting.'}},
      choice('account','Account',accounts),
      choice('qbo_type','QBO Type',['Meeting','NDA','RFQ']),
      textField('company_name','Company Name',{max:250}),
      textField('prospect_name','Prospect Name',{max:250}),
      textField('prospect_email','Prospect Email',{max:254}),
      textField('job_title','Job Title',{max:200}),
      textField('phone_number','Phone Number',{optional:true,max:80}),
      date('booked_date','Booked Date (QBO Received)'),
      date('actual_date','Actual Meeting Date',true),
      input('meeting_time','Meeting Time',{type:'timepicker',placeholder:plain('Meeting time')},true),
      choice('time_zone','Time Zone',['America/New_York','America/Chicago','America/Denver','America/Los_Angeles','America/Phoenix','Asia/Kolkata','Other'],{optional:true}),
      textField('material','Material',{optional:true,max:250}),
      textField('volume','Volume',{optional:true,max:250}),
      textField('commodity_offered','Commodity Offered',{optional:true,max:250}),
      textField('specific_part','Specific Part',{optional:true,max:250}),
      choice('urgency','Urgency',['Immediate','High','Medium','Low','Not Disclosed'],{optional:true}),
      textField('call_summary','Call Summary',{multiline:true,max:3000}),
      input('call_recording','Call Recording (max 100 MB)',{type:'file_input',filetypes:['mp3','wav','m4a','mp4','ogg'],max_files:1},true),
      choice('sdr_rating','SDR Rating',['1','2','3','4','5','6','7','8','9','10'],{optional:true})
    ]
  };
}
export function parseQboIntakeValues(values={}) {
  const selected = id => String(values?.[id]?.[id]?.selected_option?.value||'').trim();
  const value = id => String(values?.[id]?.[id]?.value||'').trim();
  const day = id => String(values?.[id]?.[id]?.selected_date||'').trim();
  const time = id => String(values?.[id]?.[id]?.selected_time||'').trim();
  const files=values?.call_recording?.call_recording?.files||[];
  const fileId=Array.isArray(files)?String(files[0]||'').trim():'';
  return {
    account:selected('account'),qbo_type:selected('qbo_type'),
    company_name:value('company_name'),prospect_name:value('prospect_name'),
    prospect_email:value('prospect_email'),job_title:value('job_title'),
    phone_number:value('phone_number'),booked_date:day('booked_date'),
    actual_date:day('actual_date'),meeting_time:time('meeting_time'),
    time_zone:selected('time_zone'),material:value('material'),
    volume:value('volume'),commodity_offered:value('commodity_offered'),
    specific_part:value('specific_part'),urgency:selected('urgency'),
    call_summary:value('call_summary'),call_recording_file_id:fileId,
    sdr_rating:selected('sdr_rating')?Number(selected('sdr_rating')):null
  };
}
export function validateQboIntakeValues(values,activeAccounts) {
  const errors={};
  if(!activeAccounts.includes(values.account))errors.account='Select an active client.';
  if(!['Meeting','NDA','RFQ'].includes(values.qbo_type))errors.qbo_type='Choose a valid QBO type.';
  for(const key of ['company_name','prospect_name','prospect_email','job_title','call_summary'])
    if(!values[key])errors[key]='This field is required.';
  if(values.prospect_email && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(values.prospect_email))
    errors.prospect_email='Enter a valid email address.';
  if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(values.booked_date))errors.booked_date='Select a valid booking date.';
  if(values.qbo_type==='Meeting'){
    if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(values.actual_date))errors.actual_date='Meeting date is required.';
    if(!/^\\d{2}:\\d{2}$/.test(values.meeting_time))errors.meeting_time='Meeting time is required.';
    if(!values.time_zone || values.time_zone==='Other')errors.time_zone='Select a supported time zone.';
  }
  if(values.call_recording_file_id && !/^F[A-Z0-9]{6,}$/.test(values.call_recording_file_id))
    errors.call_recording='File upload reference could not be verified. Retry the upload.';
  if(values.sdr_rating!==null && (!Number.isInteger(values.sdr_rating)||values.sdr_rating<1||values.sdr_rating>10))
    errors.sdr_rating='Rating must be from 1 to 10.';
  return errors;
}
