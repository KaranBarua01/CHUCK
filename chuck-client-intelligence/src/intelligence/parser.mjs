/**
 * CI-201: fail-closed adapter for already-authorized, assembled Circleback
 * source messages. Does NOT fetch Slack or R2: Step 3 owns source retrieval.
 * Never forward caller-provided approvedClients from message JSON.
 */
import {normalizeOrg,validateRegistry,DEFAULT_REGISTRY} from './registry.mjs';

const HEX=/^[a-f0-9]{64}$/;
const TS=/^\d{9,13}\.\d{1,9}$/;
const CLIENT=/^[a-z][a-z0-9_]{1,63}$/;
const TRUSTED_CIRCLEBACK_USER='U0B4Q20EP71';
const TRUSTED_CIRCLEBACK_BOT='B0B5ZPWUCBS';
const DEFAULT_CHANNEL='C0BMTE5G97D';
const MAX_UNITS=1000;
const MAX_TEXT=2_000_000;
const DEFAULT_CLIENTS=Object.freeze({bremer:['Bremer','Brimer','Bremer Manufacturing']});

function fail(name){throw new Error('CHUCK_INTELLIGENCE_'+name);}
function plain(o){return !!o&&typeof o==='object'&&!Array.isArray(o);}
function compareTs(a,b){
  const [x,xf='']=a.split('.'),[y,yf='']=b.split('.');
  if(x!==y)return x.length===y.length?(x<y?-1:1):(x.length<y.length?-1:1);
  const p=xf.padEnd(9,'0'),q=yf.padEnd(9,'0');
  return p===q?0:(p<q?-1:1);
}
function unescapeTitle(t){
  return String(t||'').replace(/&lt;/gi,'<').replace(/&gt;/gi,'>')
    .replace(/&amp;/gi,'&').replace(/\*/g,'').trim().replace(/\s+/g,' ');
}
function parseTitle(title){
  const t=unescapeTitle(title);
  if(!t||t.length>300)fail('INVALID_TITLE');
  const split=t.split(/\s*<>\s*/);
  if(split.length!==2||!split[0].trim()||!split[1].trim())fail('INVALID_MEETING_HEADER');
  const clientName=split[0].trim();
  const second=split[1].trim();
  const type=second.match(/\s+-\s+(introduction|intro|account review|status update|project review|catch up|campaign strategy|strategy|follow up)$/i);
  const counterpart=type?second.slice(0,type.index).trim():second;
  if(!counterpart||counterpart.length>200)fail('INVALID_COUNTERPART');
  const typePart=type?type[1].toLowerCase():'unknown';
  const scheduledType=/intro/.test(typePart)?'prospect_introduction':
    /account review/.test(typePart)?'client_account_review':
    /status update|project review|catch up/.test(typePart)?'client_status_update':
    /campaign|strategy/.test(typePart)?'campaign_strategy':'unknown';
  return {title:t,clientName,counterpart,scheduledType};
}
function indexLines(text){
  // JavaScript strings and the Step 1 schema use UTF-16 offsets.
  // Splitting on LF preserves original CRLF lengths (including the CR).
  const parts=text.split('\n'), lines=[];
  let cursor=0;
  for(let i=0;i<parts.length;i++){
    const line=parts[i];
    lines.push({lineNumber:i,raw:line,startOffset:cursor,endOffset:cursor+line.length});
    cursor+=line.length+(i+1<parts.length?1:0);
  }
  return lines;
}
export function prepareMeetingInput(input,options={}){
  if(!plain(input)||!plain(input.meeting)||!plain(input.source))fail('INVALID_INPUT');
  if(input.source.system!=='circleback_slack_summary')fail('UNSUPPORTED_SOURCE');
  const approved=options.approvedClients??DEFAULT_CLIENTS;
  if(!plain(approved)||!CLIENT.test(input.clientId||'')||
     !Array.isArray(approved[input.clientId])||!approved[input.clientId].length)fail('CLIENT_NOT_APPROVED');
  const header=parseTitle(input.meeting.title);
  if(!approved[input.clientId].some(alias=>normalizeOrg(alias)===normalizeOrg(header.clientName)))
    fail('CLIENT_HEADER_MISMATCH');
  const channel=options.channelId??DEFAULT_CHANNEL;
  if(input.source.channelId!==channel || !TS.test(input.source.rootTs||''))fail('SOURCE_SCOPE_REJECTED');
  if(!input.source.workspaceId || !/^[A-Z0-9]{4,40}$/.test(input.source.workspaceId))
    fail('INVALID_WORKSPACE');
  if(typeof input.meeting.id!=='string'||input.meeting.id.length<2||input.meeting.id.length>160)
    fail('INVALID_MEETING_ID');
  if(!HEX.test(input.source.sourceHash||'') || !Number.isSafeInteger(input.source.sourceVersion) ||
     input.source.sourceVersion<1)fail('INVALID_SOURCE_VERSION');
  if(!Array.isArray(input.source.units)||!input.source.units.length||
     input.source.units.length>MAX_UNITS)fail('INVALID_SOURCE_UNITS');
  let total=0;const ids=new Set();
  const units=input.source.units.map(unit=>{
    if(!plain(unit)||!TS.test(unit.unitId||'')||ids.has(unit.unitId)||
       !HEX.test(unit.contentHash||'')||!Number.isSafeInteger(unit.version)||
       unit.version<1||typeof unit.text!=='string')fail('INVALID_SOURCE_UNIT');
    if(unit.threadTs && unit.threadTs!==input.source.rootTs)fail('CROSS_THREAD_UNIT');
    ids.add(unit.unitId); total+=unit.text.length;
    if(total>MAX_TEXT)fail('SOURCE_TOO_LARGE');
    return {...unit,lines:indexLines(unit.text)};
  }).sort((a,b)=>compareTs(a.unitId,b.unitId));
  const root=units.find(x=>x.unitId===input.source.rootTs);
  if(!root)fail('MISSING_ROOT_MESSAGE');
  if(root.userId!==TRUSTED_CIRCLEBACK_USER && root.botId!==TRUSTED_CIRCLEBACK_BOT)
    fail('UNTRUSTED_ROOT_SENDER');
  const registry=validateRegistry(options.registry??DEFAULT_REGISTRY);
  const processedAt=options.processedAt??new Date().toISOString();
  if(!Number.isFinite(Date.parse(processedAt))||!/\d{4}-\d{2}-\d{2}T/.test(processedAt))
    fail('INVALID_PROCESSING_DATE');
  const policyVersion=options.policyVersion??'approved-client-v1';
  if(typeof policyVersion!=='string'||!policyVersion||policyVersion.length>80)fail('INVALID_POLICY');
  return {input,units,header,registry,processedAt,policyVersion};
}
export function normalizeLine(line){
  return String(line||'').replace(/\r$/,'').replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g,'@$1')
    .replace(/<https?:\/\/[^>|]+\|([^>]+)>/g,'$1')
    .replace(/^[\s]*[•*-]\s+/,'').replace(/\*/g,'').trim();
}
export function detectKind(raw,section){
  const t=raw.trim().replace(/\r$/,'');
  if(!t)return 'blank';
  if(/^\*[^*\n]{2,150}\*$/.test(t)||/^(?:overview|action items|technical requirements|follow-ups?|meeting notes|next steps)$/i.test(t))return 'heading';
  if(/^[•*-]\s+/.test(t))return 'bullet';
  if(/^action items$/i.test(section)||/^\s*<@[A-Z0-9]+/.test(raw))return 'action';
  return 'paragraph';
}
export function defaultApprovedClients(){return DEFAULT_CLIENTS;}
