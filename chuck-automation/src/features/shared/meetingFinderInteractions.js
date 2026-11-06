// Read-only, requester-bound Slack meeting selection. No AI, SQL, or untrusted ID selection.
import { openSlackModal } from '../../integrations/slack/client.js';
import { readMeetingsForDate } from '../../data/db/qbo/meetingFinder.js';
import { buildFinderView } from './meetingFinderView.js';
import { meetingTimeLabel } from './meetingFinderCore.js';
import { readRuntimeValue, writeRuntimeValue } from '../../infrastructure/durableRuntimeState.js';
import { loadD1RecordsByIds } from '../qbo-d1/operationalReader.js';
import { findQfrRecord, buildCanonicalQfrRecord, renderCanonicalQfrRecord } from './records/canonical.js';

export const FINDER_ACTION = 'chuck_meeting_finder_select';
export const FINDER_CLIENT = 'chuck_meeting_finder_client';
export const FINDER_PROSPECT = 'chuck_meeting_finder_prospect';
export const FINDER_RECORD = 'chuck_meeting_finder_record';
export const FINDER_SUBMIT = 'chuck_meeting_finder_submit';
export const FINDER_DETAILS = 'chuck_meeting_finder_detail';
const TTL = 900;
const MAX_OPTIONS = 100;

const plain = text => ({type:'plain_text',text:String(text).slice(0,150)});
const unique = values => [...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b));
const stateKey = token => `meeting-finder:v2:${token}`;
const newToken = () => crypto.randomUUID();

export async function createMeetingFinderAction(context, date, requestedClient = '') {
  const token = newToken();
  const data = {date,requestedClient,requesterId:String(context.userId||context.actorId||''),channelId:String(context.channelId||''),workspaceId:String(context.teamId||context.workspaceId||''),createdAt:Date.now()};
  if (!data.requesterId || !data.channelId) return [];
  await writeRuntimeValue(context.env,stateKey(token),data,TTL);
  return [{type:'actions',elements:[{type:'button',action_id:FINDER_ACTION,text:plain('Select meeting'),value:token}]}];
}


function selection(payload,id){return String(payload?.view?.state?.values?.[id]?.[id]?.selected_option?.value||'');}
function actor(payload){return {userId:String(payload?.user?.id||''),channelId:String(payload?.channel?.id||payload?.container?.channel_id||''),workspaceId:String(payload?.team?.id||payload?.team?.team_id||'')};}
function valid(data,who){return Boolean(data&&Date.now()-data.createdAt<TTL*1000&&data.requesterId===who.userId&&(!who.channelId||data.channelId===who.channelId)&&(!who.workspaceId||!data.workspaceId||data.workspaceId===who.workspaceId));}
async function api(env,method,body){const response=await fetch(`https://slack.com/api/${method}`,{method:'POST',headers:{Authorization:`Bearer ${env.SLACK_BOT_TOKEN}`,'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await response.json();if(!response.ok||!data.ok)throw new Error(`${method}: ${data.error||response.status}`);return data;}
async function notify(env,data,text,blocks){await api(env,'chat.postMessage',{channel:data.channelId,text, ...(blocks?.length?{blocks}:{} )});}

export async function handleMeetingFinderInteraction(payload,env){
  const action = (payload?.actions||[]).find(a=>a.action_id===FINDER_ACTION||a.action_id===FINDER_CLIENT||a.action_id===FINDER_PROSPECT||a.action_id===FINDER_DETAILS);
  const isSubmission = payload?.type==='view_submission'&&payload?.view?.callback_id===FINDER_SUBMIT;
  if(!action&&!isSubmission)return false;
  const token = action?.action_id===FINDER_ACTION?String(action.value||''):(action?.action_id===FINDER_DETAILS?String(action.block_id||'').replace('chuck_meeting_finder_session_',''):String(payload?.view?.private_metadata||''));
  const data = token?await readRuntimeValue(env,stateKey(token)).catch(()=>null):null;
  if(!valid(data,actor(payload)))return true;
  if(action?.action_id===FINDER_DETAILS){
    const [id,kind]=String(action.value||'').split('|');
    if(!['summary','full','recording'].includes(kind))return true;
    const rows=await readMeetingsForDate(env,data.date);
    if(!rows.some(row=>String(row.id)===id))return true;
    const snapshot=await loadD1RecordsByIds(env,[id]);
    const record=findQfrRecord(snapshot,id);
    if(!record||record.kind!=='Meeting'||record.actualDate!==data.date)return true;
    if(kind==='full')await notify(env,data,renderCanonicalQfrRecord(buildCanonicalQfrRecord(record,snapshot)));
    else await notify(env,data,`*${kind==='summary'?'Call summary':'Recording'} · Response ID ${id}*\n${String(kind==='summary'?record.callSummary||'':record.callRecording||'').slice(0,24000)||'Not recorded in D1.'}`);
    return true;
  }
  const rows=await readMeetingsForDate(env,data.date);
  if(action?.action_id===FINDER_ACTION){
    const client=unique(rows.map(row=>String(row.account||'').trim())).includes(data.requestedClient)?data.requestedClient:'';
    await openSlackModal(env.SLACK_BOT_TOKEN,payload.trigger_id,buildFinderView(rows,token,client));
    return true;
  }
  if(action?.action_id===FINDER_CLIENT||action?.action_id===FINDER_PROSPECT){
    const client=action.action_id===FINDER_CLIENT?String(action.selected_option?.value||''):selection(payload,FINDER_CLIENT);
    const prospect=action.action_id===FINDER_PROSPECT?String(action.selected_option?.value||''):'';
    await api(env,'views.update',{view_id:payload.view.id,hash:payload.view.hash,view:buildFinderView(rows,token,client,prospect)});
    return true;
  }
  if(isSubmission){
    const client=selection(payload,FINDER_CLIENT),company=selection(payload,FINDER_PROSPECT),id=selection(payload,FINDER_RECORD);
    const hit=rows.find(row=>String(row.id)===id&&row.account===client&&row.company_name===company);
    if(!hit){await notify(env,data,'Meeting selection was incomplete or changed. Please reopen the finder.');return true;}
    const snapshot=await loadD1RecordsByIds(env,[id]);
    const record=findQfrRecord(snapshot,id);
    if(!record||record.kind!=='Meeting'||record.actualDate!==data.date){await notify(env,data,'Meeting no longer matches the selected date in D1. No Response ID was returned.');return true;}
    const details=[];
    for(const [kind,label] of [['summary','Call summary'],['full','Full meeting card'],['recording','Recording']]){
      details.push({type:'button',action_id:FINDER_DETAILS,text:plain(label),value:`${id}|${kind}`});
    }
    // Detail buttons are bound to the same requester via the parent session token in block_id.
    await notify(env,data,`*Meeting found · Response ID ${id}*\nClient: ${client}\nProspect: ${company}\nContact: ${hit.prospect_name||'NA'}\nDate: ${data.date} CT · ${meetingTimeLabel(hit)}`, [{type:'section',text:{type:'mrkdwn',text:`*Meeting found · Response ID ${id}*\n${client} <> ${company}\n${hit.prospect_name||'Contact NA'} · ${data.date} · ${meetingTimeLabel(hit)}`}},{type:'actions',block_id:`chuck_meeting_finder_session_${token}`,elements:details}]);
    return true;
  }
  return true;
}