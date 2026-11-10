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
  if (!value || value.length>220 || value.split(/\s+/).length>30 || /[\r\n]/.test(value)) return false;
  if (/^(?:help|qfr|full record|meetings? today|hello|hi|reset|new question|how|why|what|who|where|compare|report|account team|line card)\b/i.test(value)) return false;
  // Exact Response IDs and pasted option labels can select from a pending,
  // requester-scoped meeting list. They never authorize an arbitrary record.
  if (/^response\s*id\s*[:#=\-]?\s*\d{1,12}$/i.test(value)) return true;
  if (/^\[?\d{1,12}\]?$/.test(value) || /^\[\d{1,12}\]\s+.+$/u.test(value)) return true;
  if (/<>/.test(value) && /\p{L}/u.test(value)) return true;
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

function meetingIdentityMatches(description,row) {
  const wanted=normalizedName(description);
  const identity=normalizedName([row.account,row.company_name,row.prospect_name].join(' '));
  return Boolean(identity && wanted && (wanted===identity || wanted.startsWith(identity+' ')));
}

export function resolveMeetingFinderPendingReply(text,pending) {
  const rows=Array.isArray(pending?.rows)?pending.rows:[];
  const raw=String(text||'').trim();
  const value=normalizedName(raw).replace(/^the /,'').replace(/ one$/,'');
  if (!value || !rows.length) return {status:'invalid'};
  if (['cancel','never mind','none'].includes(value)) return {status:'cancelled'};
  const resolveHits=hits=>hits.length===1?{status:'selected',row:hits[0]}
    : hits.length>1?{status:'ambiguous',count:hits.length}:{status:'invalid'};

  // Explicit identity from the displayed choices: "Response ID 893",
  // "[893]", or the full copied "[893] Client <> Company · Contact" line.
  const explicit=raw.match(/^response\s*id\s*[:#=\-]?\s*(\d{1,12})$/i)
    || raw.match(/^\[(\d{1,12})\](?:\s+(.+))?$/u);
  if (explicit) {
    const hits=rows.filter(row=>String(row.id)===explicit[1]);
    const suffix=String(explicit[2]||'').trim();
    return resolveHits(suffix?hits.filter(row=>meetingIdentityMatches(suffix,row)):hits);
  }

  // Bare numbers preserve numbered choices, but also allow exact IDs (893).
  // If a number could mean two different rows, require explicit "Response ID".
  if (/^\d{1,12}$/.test(raw)) {
    const idx=Number(raw);
    const ordinal=idx>=1 && idx<=rows.length?rows[idx-1]:null;
    const byId=rows.filter(row=>String(row.id)===raw);
    if (ordinal && byId.length===1 && ordinal.id!==byId[0].id) return {status:'ambiguous',count:2};
    return ordinal?{status:'selected',row:ordinal}:resolveHits(byId);
  }
  const names={first:1,second:2,third:3,last:rows.length};
  const idx=(value in names)?names[value]:Number(value.match(/^(\d{1,2})(?:st|nd|rd|th)?$/)?.[1]||0);
  if(idx>0) return idx<=rows.length?{status:'selected',row:rows[idx-1]}:{status:'invalid'};

  // Exact pasted account / company / contact tuple beats broad name matching.
  const identities=rows.filter(row=>meetingIdentityMatches(raw,row));
  if (identities.length) return resolveHits(identities);
  const includesPhrase=(text,query)=>(' '+normalizedName(text)+' ').includes(' '+query+' ');
  return resolveHits(rows.filter(row=>includesPhrase(row.prospect_name,value)||includesPhrase(row.company_name,value)));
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

// Cache interpretations (never IDs or data) for repeated requests from one user.
// The directory fingerprint prevents reusing an AI parse after mappings change.
const SEMANTIC_CACHE_SECONDS = 600;
function semanticCacheIdentity(context, knownClients, model) {
  if (!context?.userId || !context?.channelId) return null;
  const input = normalizedName(context.text);
  if (!input) return null;
  const directory = knownClients.map(normalizedName).sort().join('|');
  const scope = [context.teamId || '', context.channelId, context.userId, input, directory, model].join('\u001f');
  let hash = 2166136261;
  for (let i = 0; i < scope.length; i++) {
    hash ^= scope.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return { key: 'meeting-finder:semantic:v1:' + (hash >>> 0).toString(36),
    input, directory, model };
}

export async function interpretMeetingFinderFallback(context, knownClients, classify = classifySemanticTurnWithAI) {
  const config = getQfrConfig(context.env);
  if (!config.aiEnabled || !context.env?.AI) return null;

  const directory = Array.isArray(knownClients) ? knownClients : [];
  const identity = semanticCacheIdentity(context, directory, String(config.aiModel || ''));
  const cached = identity ? await readRuntimeValue(context.env, identity.key).catch(() => null) : null;
  if (cached && cached.input === identity.input &&
      cached.directory === identity.directory && cached.model === identity.model) {
    console.log(JSON.stringify({event:'meeting_finder_semantic_fallback',status:'cache_hit'}));
    return cached.result || null;
  }

  const started = Date.now();
  try {
    // Exactly one bounded Workers AI classification attempt per cache miss.
    // AI can only rephrase user-supplied entities; D1 must verify the result.
    const semantic = await classify({
      text: context.text,
      rawText: context.text,
      snapshot: {accounts:directory,people:[]},
      memory: {},
      env: context.env,
      model: config.aiModel
    });
    const confidence = Number(semantic?.confidence || 0);
    const intent = String(semantic?.partial?.intent || '');
    const entityText = entityOnlyFromUser(semantic?.partial?.followUpEntityText || '', context.text);
    const result = intent === 'meeting_search' && confidence >= 0.65 && entityText
      ? {query:entityText,source:'existing-conversation-engine',confidence}
      : null;
    if (identity) await writeRuntimeValue(context.env, identity.key, {...identity,result},SEMANTIC_CACHE_SECONDS).catch(() => false);
    console.log(JSON.stringify({event:'meeting_finder_semantic_fallback',status:'complete',
      intent,confidence,latency_ms:Date.now()-started}));
    return result;
  } catch(error) {
    console.warn('Meeting finder semantic fallback unavailable',String(error?.message||error).slice(0,180));
    return null;
  }
}
