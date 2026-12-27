// Slack Block Kit for meeting outcome reminders. Pure builders: every message is
// rendered from current database state, never from a previous Slack message.
import {escapeSlack} from './approvalViews.js';
import {safeSlackOptions,slackOptionLabel} from './meetingModalSafety.js';

export const OUTCOME_UPDATE_ACTION='chuck_outcome_update_v1';
export const OUTCOME_NOTIFY_ACTION='chuck_outcome_notify_am_v1';
export const OUTCOME_VIEW_ACTION='chuck_outcome_view_pending_v1';
export const OUTCOME_PAGE_ACTION='chuck_outcome_pending_page_v1';
export const OUTCOME_ASSIGN_CALLBACK='chuck_outcome_assign_am_v1';
export const OUTCOME_INFO_CALLBACK='chuck_outcome_info_v1';
// Slack allows 50 blocks in a message and 100 in a modal. A full page of two-block
// rows (80) leaves room for the title, one heading per AM and the page controls.
export const MESSAGE_BLOCK_LIMIT=50;
export const PENDING_PAGE_SIZE=40;

const clean=v=>String(v??'').trim();
const pt=text=>({type:'plain_text',text:String(text).slice(0,150),emoji:true});
const md=text=>({type:'mrkdwn',text});
const section=(text,extra={})=>({type:'section',text:md(text),...extra});
const context=text=>({type:'context',elements:[md(text)]});
// Customer text: one line, no mrkdwn or mention syntax, bounded.
const customer=v=>escapeSlack((clean(v)||'Not recorded').replace(/[\r\n\t]+/g,' ').replace(/[*`~]/g,'').slice(0,80));
const plainCustomer=v=>(clean(v)||'Not recorded').replace(/[\r\n\t]+/g,' ').slice(0,80);
const id=v=>clean(v).replace(/[^A-Za-z0-9-]/g,'').slice(0,24);
export const mention=memberId=>/^[UW][A-Z0-9]{8,16}$/.test(clean(memberId))?'<@'+clean(memberId)+'>':'';
export const meetingLine=row=>'*'+customer(row.account)+'* × *'+customer(row.company_name)+'* · `'+id(row.response_id)+'`';
const labelLine=row=>plainCustomer(row.account)+' × '+plainCustomer(row.company_name)+' ('+id(row.response_id)+')';
// Notification fallback text is parsed as mrkdwn by Slack, so it is escaped too.
const plainLine=row=>customer(row.account)+' × '+customer(row.company_name)+' ('+id(row.response_id)+')';
export const dayLabel=date=>new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}).format(new Date(date+'T12:00:00Z'));

/** Button context: Response ID plus the attempt reference. Both are re-verified on click. */
export const buttonValue=item=>id(item.row.response_id)+'|'+item.ref;
export function parseButtonValue(value){
  const m=/^([A-Za-z0-9-]{1,24})\|([0-9a-f]{16})$/.exec(clean(value));
  return m?{responseId:m[1],ref:m[2]}:null;
}
const updateButton=item=>({type:'button',action_id:OUTCOME_UPDATE_ACTION,style:'primary',text:pt('Update Outcome'),
  value:buttonValue(item),accessibility_label:('Update outcome for '+labelLine(item.row)).slice(0,75)});
const notifyButton=item=>({type:'button',action_id:OUTCOME_NOTIFY_ACTION,text:pt('Notify AM'),
  value:buttonValue(item),accessibility_label:('Assign an AM for '+labelLine(item.row)).slice(0,75)});
const actions=(item,notify)=>({type:'actions',elements:[updateButton(item),...(notify?[notifyButton(item)]:[])]});

/** One reminder message. `state`: PENDING, UPDATED, RESCHEDULED or CLOSED. */
export function buildIndividualReminder(item,{state='PENDING',notifyAm=true}={}){
  const {row,owner,ref}=item,block_id='outcome-reminder:'+ref;
  if(state!=='PENDING'){
    const label={UPDATED:['✅','Updated'],RESCHEDULED:['ℹ️','Rescheduled'],CLOSED:['ℹ️','No longer active']}[state];
    return {text:label[0]+' '+plainLine(row)+': '+label[1],
      blocks:[section(label[0]+' '+meetingLine(row)+' · '+label[1],{block_id})]};
  }
  const who=mention(owner.memberId);
  const line=owner.assigned?'🟠 '+who+', please update '+meetingLine(row):
    '🟠 '+(who?who+', no AM assigned for ':'No AM assigned for ')+meetingLine(row);
  return {text:owner.assigned?'Please update the outcome for '+plainLine(row):'No AM assigned for '+plainLine(row),
    blocks:[section(line,{block_id}),actions(item,!owner.assigned&&notifyAm)]};
}

export function groupByOwner(items){
  const sorted=[...items].sort((a,b)=>a.window.start-b.window.start||clean(a.row.response_id).localeCompare(clean(b.row.response_id)));
  const groups=new Map();
  for(const item of sorted){
    const key=item.owner.assigned?item.owner.memberId:'';
    if(!groups.has(key))groups.set(key,{assigned:item.owner.assigned,memberId:item.owner.memberId,name:item.owner.name,items:[]});
    groups.get(key).items.push(item);
  }
  // Assigned people first, in meeting order; the unassigned section closes the list.
  return [...groups.values()].sort((a,b)=>Number(b.assigned)-Number(a.assigned));
}
const groupHeading=g=>g.assigned?mention(g.memberId)+' · '+g.items.length+' Pending':
  (mention(g.memberId)||'*No AM*')+' — '+g.items.length+' Unassigned';
const itemBlocks=(item,notifyAm)=>!item.owner.assigned&&notifyAm?
  [section(meetingLine(item.row)),actions(item,true)]:
  [section(meetingLine(item.row),{accessory:updateButton(item)})];
const plural=n=>n+' Meeting Outcome'+(n===1?'':'s')+' Pending';

/** The one pre-EOD message. Every pending meeting is listed or reachable via View All Pending. */
export function buildConsolidatedReminder(items,{date,ref,notifyAm=true}){
  const block_id='outcome-reminder:'+ref;
  if(!items.length){
    const done='All meeting outcomes updated | '+dayLabel(date);
    return {text:'✅ '+done,blocks:[section('✅ *All meeting outcomes updated* | '+dayLabel(date),{block_id})]};
  }
  const title='🔴 *'+plural(items.length)+'* | '+dayLabel(date);
  const cost=groupByOwner(items).reduce((n,g)=>n+1+g.items.reduce((m,i)=>m+itemBlocks(i,notifyAm).length,0),1);
  const budget=cost<=MESSAGE_BLOCK_LIMIT?MESSAGE_BLOCK_LIMIT:MESSAGE_BLOCK_LIMIT-2;
  const blocks=[section(title,{block_id})];
  let shown=0,full=false;
  for(const group of groupByOwner(items)){
    if(full)break;
    const first=itemBlocks(group.items[0],notifyAm);
    if(blocks.length+1+first.length>budget)break;
    blocks.push(section(groupHeading(group)));
    for(const item of group.items){
      const next=itemBlocks(item,notifyAm);
      if(blocks.length+next.length>budget){full=true;break;}
      blocks.push(...next);shown++;
    }
  }
  if(shown<items.length)blocks.push(context((items.length-shown)+' more pending'),
    {type:'actions',elements:[{type:'button',action_id:OUTCOME_VIEW_ACTION,text:pt('View All Pending'),value:date}]});
  return {text:'🔴 '+plural(items.length)+' | '+dayLabel(date)+': '+
    items.slice(0,10).map(i=>plainLine(i.row)).join('; ')+(items.length>10?'; and '+(items.length-10)+' more':''),blocks};
}

/** Added under the unchanged Ops EOD report. */
export function buildEodPendingAttachment(items,date){
  if(!items.length)return null;
  const people=groupByOwner(items).map(g=>(mention(g.memberId)||'No AM')+' ('+g.items.length+(g.assigned?'':' unassigned')+')');
  const text='⚠️ *'+items.length+' outcome'+(items.length===1?'':'s')+' pending* · '+people.join(' · ');
  return {fallback:items.length+' meeting outcomes pending',blocks:[section(text.slice(0,2900)),
    {type:'actions',elements:[{type:'button',action_id:OUTCOME_VIEW_ACTION,text:pt('View Pending'),value:date}]}]};
}

const modal=(title,blocks,extra={})=>({type:'modal',callback_id:OUTCOME_INFO_CALLBACK,title:pt(title.slice(0,24)),close:pt('Close'),blocks,...extra});
export const buildInfoModal=(title,message)=>modal(title,[section(escapeSlack(message))]);
export function buildPendingModal(items,date,page=0,{notifyAm=true}={}){
  if(!items.length)return modal('Pending outcomes',[section('✅ *All meeting outcomes updated* | '+dayLabel(date))]);
  const pages=Math.ceil(items.length/PENDING_PAGE_SIZE),current=Math.min(Math.max(0,page),pages-1);
  const ordered=groupByOwner(items).flatMap(g=>g.items.map(item=>({item,group:g})));
  const blocks=[section('🔴 *'+plural(items.length)+'* | '+dayLabel(date))];
  let last=null;
  for(const {item,group} of ordered.slice(current*PENDING_PAGE_SIZE,(current+1)*PENDING_PAGE_SIZE)){
    if(group!==last){blocks.push(section(groupHeading(group)));last=group;}
    blocks.push(...itemBlocks(item,notifyAm));
  }
  if(pages>1)blocks.push(context('Page '+(current+1)+' of '+pages),{type:'actions',elements:[
    ...(current>0?[{type:'button',action_id:OUTCOME_PAGE_ACTION+'_prev',text:pt('Previous'),value:date+'|'+(current-1)}]:[]),
    ...(current<pages-1?[{type:'button',action_id:OUTCOME_PAGE_ACTION+'_next',text:pt('Next'),value:date+'|'+(current+1)}]:[])]});
  return modal('Pending outcomes',blocks);
}

// Slack limits modal titles to 24 characters, so the full title is the first line.
export function buildAssignModal(token,row,options){
  return {type:'modal',callback_id:OUTCOME_ASSIGN_CALLBACK,private_metadata:token,
    title:pt('Assign Meeting'),submit:pt('Assign & Notify'),close:pt('Cancel'),blocks:[
      section('*Assign Meeting Responsibility*\n*Meeting:* '+meetingLine(row).replace(/ · `.*$/,'')+'\n*Response ID:* `'+id(row.response_id)+'`'),
      {type:'input',block_id:'assigned_am',label:pt('Select Account Manager'),element:{type:'static_select',action_id:'assigned_am',
        placeholder:pt('Select AM'),options:safeSlackOptions(options.map(p=>({value:p.member_id,text:slackOptionLabel(p.name)})))}}]};
}
export const parseAssignModal=payload=>clean(payload?.view?.state?.values?.assigned_am?.assigned_am?.selected_option?.value);

export function buildAssignmentDm(item,{assigneeId,actorId}){
  return {text:'You were assigned '+plainLine(item.row),blocks:[
    section('🔵 '+mention(assigneeId)+', '+mention(actorId)+' assigned you '+meetingLine(item.row),{block_id:'outcome-assign:'+item.ref}),
    actions(item,false)]};
}
export function buildResolvedDm(item,label){
  return {text:plainLine(item.row)+': '+label,blocks:[section((label==='Updated'?'✅ ':'ℹ️ ')+meetingLine(item.row)+' · '+label)]};
}
export const assignmentConfirmation=(row,name)=>'✅ '+escapeSlack(name)+' assigned to '+meetingLine(row);
