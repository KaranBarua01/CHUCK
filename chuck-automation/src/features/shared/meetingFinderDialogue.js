// Meeting-specific clarification state and bounded reuse of Chuck's existing
// semantic Conversation Engine. AI never creates SQL or an authoritative ID.
import { readRuntimeValue, writeRuntimeValue, deleteRuntimeValue } from '../../infrastructure/durableRuntimeState.js';
import { classifySemanticTurnWithAI } from '../../conversation/engine.js';
import { getQfrConfig } from '../../config.js';
import { normalizedName } from './meetingFinderCore.js';

const TTL_SECONDS = 900;
const MAX_CANDIDATES = 80;

function key(context) {
  const team = String(context?.teamId || '');
  const channel = String(context?.channelId || '');
  const user = String(context?.userId || context?.actorId || '');
  const thread = String(context?.threadTs || '');
  return `meeting-finder:pending:v2:${team}:${channel}:${user}:${thread}`;
}

export function isMeetingFinderClarificationReply(text) {
  const value=String(text||'').trim();
  if (!value || value.length>120 || value.split(/\s+/).length>6) return false;
  if (/^(?:help|qfr|response|full record|meetings? today|hello|hi|reset|new question|how|why|what|who|where|compare|report|account team|line card)\b/i.test(value)) return false;
  if (/^(?:cancel|never mind|none|the\s+)?(?:\d{1,2}(?:st|nd|rd|th)?(?:\s+one)?|first(?:\s+one)?|second(?:\s+one)?|third(?:\s+one)?|last(?:\s+one)?|none|cancel|never mind)$/i.test(value)) return true;
  return /^[\p{L}\p{N}][\p{L}\p{N}\s'.&-]{0,119}$/u.test(value);
}

export async function loadMeetingFinderPending(context) {
  if (!context?.userId || !context?.channelId) return null;
  const value=await readRuntimeValue(context.env,key(context)).catch(()=>null);
  if (!value || !Array.isArray(value.rows) || value.rows.length>MAX_CANDIDATES) return null;
  if (Date.now()-Number(value.createdAt||0)>TTL_SECONDS*1000) return null;
  return value;
}

export async function saveMeetingFinderPending(context, current, rows, source='multiple') {
  if (!context?.userId || !context?.channelId || !current?.runId) return false;
  if (!Array.isArray(rows)||!rows.length||rows.length>MAX_CANDIDATES) return false;
  const state={
    date:String(current.date || rows[0].actual_date || ''),
    runId:String(current.runId),
    createdAt:Date.now(),
    source,
    rows:rows.map(row=>({
      id:String(row.id),account:String(row.account||''),
      company_name:String(row.company_name||''),prospect_name:String(row.prospect_name||'')
    }))
  };
  return writeRuntimeValue(context.env,key(context),state,TTL_SECONDS);
}

export async function clearMeetingFinderPending(context) {
  return deleteRuntimeValue(context.env,key(context)).catch(()=>false);
}

export function resolveMeetingFinderPendingReply(text,pending) {
  const rows=pending?.rows||[];
  const value=normalizedName(text).replace(/^the /,'').replace(/ one$/,'');
  if (!value) return {status:'invalid'};
  if (['cancel','never mind','none'].includes(value)) return {status:'cancelled'};
  const names={first:1,second:2,third:3,last:rows.length};
  const idx=(value in names)?names[value]:Number(value.match(/^(\d{1,2})(?:st|nd|rd|th)?$/)?.[1]||0);
  if(idx>0) return idx<=rows.length?{status:'selected',row:rows[idx-1]}:{status:'invalid'};
  const includesPhrase=(text,query)=>(' '+normalizedName(text)+' ').includes(' '+query+' ');
  const hits=rows.filter(row=>includesPhrase(row.prospect_name,value)||includesPhrase(row.company_name,value));
  if(hits.length===1)return {status:'selected',row:hits[0]};
  if(hits.length>1)return {status:'ambiguous',count:hits.length};
  return {status:'invalid'};
}

export function isNovelMeetingLocator(text) {
  const value=normalizedName(text);
  if (!value || value.length>230) return false;
  if (/\b(?:how many|trend|compare|report|qbo|rfq|nda|confirmed|confirmation|attendance|availability|slot)\b/.test(value)) return false;
  return /\b(?:appointment|scheduled call|scheduled meeting|prospect call|meeting record|call record|call notes|meeting with|meeting involving)\b/.test(value) ||
    (/\b(?:pull up|bring up|locate|retrieve)\b/.test(value) && /\b(?:meeting|appointment|recording|call summary)\b/.test(value));
}

function entityOnlyFromUser(extracted,original) {
  const candidate=normalizedName(extracted);
  const source=normalizedName(original);
  if (!candidate || candidate.length>160) return '';
  const terms=candidate.split(' ').filter(Boolean);
  if (!terms.every(word=>(' '+source+' ').includes(' '+word+' '))) return '';
  return candidate;
}

export async function interpretMeetingFinderFallback(context, knownClients, classify = classifySemanticTurnWithAI) {
  const config=getQfrConfig(context.env);
  if (!config.aiEnabled || !context.env?.AI) return null;
  const started=Date.now();
  try {
    const semantic=await classify({
      text:context.text,
      rawText:context.text,
      snapshot:{accounts:knownClients,people:[]},
      memory:{},
      env:context.env,
      model:config.aiModel
    });
    const confidence=Number(semantic?.confidence||0);
    const intent=String(semantic?.partial?.intent||'');
    const entityText=entityOnlyFromUser(semantic?.partial?.followUpEntityText||'',context.text);
    console.log(JSON.stringify({event:'meeting_finder_semantic_fallback',status:'complete',intent,confidence,latency_ms:Date.now()-started}));
    return intent==='meeting_search' && confidence>=0.65 && entityText
      ? {query:entityText,source:'existing-conversation-engine',confidence}
      : null;
  } catch(error) {
    console.warn('Meeting finder semantic fallback unavailable',String(error?.message||error).slice(0,180));
    return null;
  }
}
