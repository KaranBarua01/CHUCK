// Slack-native Meeting OPS follow-up pilot views.
// All times submitted via Slack datetimepicker are Unix epoch seconds => UTC.
import {escapeSlack} from './approvalViews.js';

export const OPS_FOLLOWUP_PLAN_CALLBACK='chuck_ops_followup_plan_v1';
export const OPS_FOLLOWUP_DONE_CALLBACK='chuck_ops_followup_done_v1';
export const OPS_FOLLOWUP_HISTORY_CALLBACK='chuck_ops_followup_history_v1';
export const OPS_PICK_ACTIONS=Object.freeze({
  OUTCOME:'OUTCOME',PLAN:'FOLLOWUP_PLAN',DONE:'FOLLOWUP_DONE',HISTORY:'HISTORY'
});
const text=v=>({type:'plain_text',text:String(v).slice(0,150)});
const section=v=>({type:'section',text:{type:'mrkdwn',text:String(v).slice(0,2950)}});
const input=(id,label,element,optional=false)=>({
  type:'input',block_id:id,label:text(label),optional,
  element:{...element,action_id:id}
});
const option=(label,value)=>({text:text(label),value});
const picker=(id,label,options,selected,optional=false)=>{
  const current=options.find(x=>x.value===selected);
  return input(id,label,{type:'static_select',
    options,placeholder:text('Choose '+label.toLowerCase()),
    ...(current?{initial_option:current}:{})},optional);
};
function modal(callback,token,title,blocks,submit){
  return {type:'modal',callback_id:callback,private_metadata:token,
    title:text(title),close:text('Cancel'),...(submit?{submit:text(submit)}:{}),
    blocks};
}
function info(row){
  return '*Client:* '+escapeSlack(row.account||'Unknown')+
    '\n*Company:* '+escapeSlack(row.company_name||'Unknown')+
    '\n*Meeting:* '+escapeSlack(row.response_id||row.id||'')+
    '\n*Current schedule:* '+escapeSlack(row.meeting_datetime_ct||row.actual_date||'Not recorded')+' CT';
}
export function opsFollowupOptions(){
  return [
    option('Record meeting outcome',OPS_PICK_ACTIONS.OUTCOME),
    option('Schedule follow-up call',OPS_PICK_ACTIONS.PLAN),
    option('Record follow-up result',OPS_PICK_ACTIONS.DONE),
    option('View meeting history',OPS_PICK_ACTIONS.HISTORY)
  ];
}
export function buildOpsFollowupPlanView(token,row){
  const nextHour=Math.trunc((Date.now()+3600000)/1000);
  const method=[option('Call','CALL'),option('Email','EMAIL'),
    option('Slack','SLACK'),option('Other','OTHER')];
  const targets=[option('Prospect','PROSPECT'),option('Client','CLIENT'),
    option('Both','BOTH'),option('Other','OTHER')];
  return modal(OPS_FOLLOWUP_PLAN_CALLBACK,token,'Schedule follow-up',[
    section(info(row)),
    section('_The follow-up is stored in OPS only. It does not reschedule the meeting or update QFR._'),
    input('followup_due','Date and time (your Slack timezone)',{
      type:'datetimepicker',initial_date_time:nextHour
    }),
    picker('followup_target','Contact',targets,'PROSPECT'),
    picker('followup_method','Contact method',method,'CALL'),
    input('followup_notes','Notes (optional)',{
      type:'plain_text_input',multiline:true,max_length:2000
    },true)
  ],'Schedule');
}
export function parseOpsFollowupPlan(payload){
  const v=payload?.view?.state?.values||{};
  const seconds=Number(v.followup_due?.followup_due?.selected_date_time);
  return {
    dueAtUtc:Number.isFinite(seconds)&&seconds>0&&Number.isFinite(Date.parse(
      new Date(seconds*1000).toString()))?
      new Date(seconds*1000).toISOString():'',
    contactTarget:String(v.followup_target?.followup_target?.selected_option?.value||'PROSPECT'),
    contactMethod:String(v.followup_method?.followup_method?.selected_option?.value||'CALL'),
    notes:String(v.followup_notes?.followup_notes?.value||'').trim()
  };
}
export function validateOpsFollowupPlan(form,atMs=Date.now()){
  const issues={},due=Date.parse(form?.dueAtUtc||'');
  if(!Number.isFinite(due)||due<=atMs+30000)
    issues.followup_due='Select a future follow-up date and time.';
  else if(due>atMs+90*86400000)
    issues.followup_due='Follow-up must be within the next 90 days.';
  if(!['PROSPECT','CLIENT','BOTH','OTHER'].includes(form?.contactTarget))
    issues.followup_target='Choose who to contact.';
  if(!['CALL','EMAIL','SLACK','OTHER'].includes(form?.contactMethod))
    issues.followup_method='Choose a contact method.';
  if(String(form?.notes||'').length>2000)
    issues.followup_notes='Notes exceed 2000 characters.';
  return issues;
}
export function buildOpsFollowupDoneView(token,row,tasks=[]){
  if(!tasks.length)return modal(OPS_FOLLOWUP_HISTORY_CALLBACK,token,'No pending follow-ups',[
    section(info(row)),section('_No pending follow-up tasks exist for this meeting. Schedule one first._')
  ],null);
  const selected=tasks.slice(0,80).map(task=>{
    const label=[String(task.due_at_utc||'').slice(0,16).replace('T',' ')+' UTC',
      task.contact_target||'Prospect',task.contact_method||'Call'].join(' · ');
    return option(label.slice(0,145),String(task.task_id));
  });
  const results=[
    option('Confirmed','CONFIRMED'),option('No answer','NO_ANSWER'),
    option('Callback requested','CALLBACK_REQUESTED'),
    option('Reschedule requested','RESCHEDULE_REQUESTED'),
    option('Declined','DECLINED'),option('Information shared','INFORMATION_SHARED'),
    option('Other','OTHER')
  ];
  return modal(OPS_FOLLOWUP_DONE_CALLBACK,token,'Record follow-up',[
    section(info(row)),
    section('_This records the call activity only; it does not change the official meeting outcome._'),
    picker('followup_task','Pending follow-up',selected,''),
    picker('followup_result','Call result',results,''),
    input('followup_notes','What happened? (optional)',{
      type:'plain_text_input',multiline:true,max_length:2000
    },true)
  ],'Record result');
}
export function parseOpsFollowupDone(payload){
  const v=payload?.view?.state?.values||{};
  return {
    taskId:String(v.followup_task?.followup_task?.selected_option?.value||''),
    callResult:String(v.followup_result?.followup_result?.selected_option?.value||''),
    notes:String(v.followup_notes?.followup_notes?.value||'').trim()
  };
}
export function validateOpsFollowupDone(form){
  const issues={};
  if(!form?.taskId)issues.followup_task='Choose a pending follow-up.';
  if(!['CONFIRMED','NO_ANSWER','CALLBACK_REQUESTED','RESCHEDULE_REQUESTED',
    'DECLINED','INFORMATION_SHARED','OTHER'].includes(form?.callResult))
    issues.followup_result='Choose the call result.';
  if(String(form?.notes||'').length>2000)issues.followup_notes='Notes exceed 2000 characters.';
  return issues;
}
export function buildOpsMeetingHistoryView(token,row,history=[]){
  const body=history.length?history.slice(0,20).map(x=>{
    const timestamp=String(x.happened_at_utc||'').slice(0,16).replace('T',' ')+' UTC';
    const kind=escapeSlack(x.event_type||'Change');
    const status=escapeSlack(x.event_status||'');
    const who=x.actor_member_id?' · by <@'+escapeSlack(x.actor_member_id)+'>':'';
    return '• '+timestamp+' — '+kind+' ['+status+']'+who;
  }).join('\n'):'_No recorded OPS activity yet._';
  return modal(OPS_FOLLOWUP_HISTORY_CALLBACK,token,'Meeting history',[
    section(info(row)),section('*Recent activity*\n'+body),
    section('_QFR meeting schedules and outcomes remain authoritative in their source systems._')
  ],null);
}
