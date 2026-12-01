// Requester-bound Slack meeting actions. Only data from a verified QFR/D1
// snapshot may leave the worker. Detailed records are delivered by private DM.
import { openSlackDM, openSlackModal, postSlackMessage } from '../../integrations/slack/client.js';
import { readMeetingsForDateSnapshot } from '../../data/db/qbo/meetingFinder.js';
import { buildFinderView, plain, FINDER_CLIENT, FINDER_PROSPECT, FINDER_RECORD, FINDER_SUBMIT, FINDER_DATE_CHANGE, FINDER_DATE_PICK } from './meetingFinderView.js';
import { formatMeetingIdentityCard, MEETING_TIME_ZONE } from './meetingFinderCore.js';
import { todayKeyInZone, parseDateKey } from '../../core/dateTime.js';
import { readRuntimeValue, writeRuntimeValue, claimRuntimeKey } from '../../infrastructure/durableRuntimeState.js';
import { loadD1RecordsByIds } from '../qbo-d1/operationalReader.js';
import { findQfrRecord, buildCanonicalQfrRecord, renderCanonicalQfrRecord } from './records/canonical.js';
import {qboCompanyRolloutEnabled,qboMeetingFinderInvocationAllowed}
  from '../qbo-intake/commandAccess.js';

export const FINDER_ACTION = 'chuck_meeting_finder_select';
export const FINDER_PICK = 'chuck_meeting_finder_pick';
export const FINDER_DETAILS = 'chuck_meeting_finder_detail';
const TTL_SECONDS = 900;
const MAX_SESSION_ROWS = 100;
const stateKey = token => `meeting-finder:v3:${token}`;
const detailKinds = new Set(['summary','full','recording','card']);
const now = () => Date.now();

const unique = values => [...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b));
const trim = v => String(v ?? '').trim();
const actionItem = payload => (payload?.actions || []).find(a => [FINDER_ACTION, FINDER_PICK, FINDER_DETAILS, FINDER_CLIENT, FINDER_PROSPECT, FINDER_DATE_CHANGE, FINDER_DATE_PICK].includes(a?.action_id));
const selection = (payload, id) => trim(payload?.view?.state?.values?.[id]?.[id]?.selected_option?.value);
// Accept both old button payloads and new static_select payloads.
const actionValue = action => trim(action?.selected_option?.value || action?.value);
const tokenFrom = (payload, action) => {
  if (action?.action_id === FINDER_ACTION || action?.action_id === FINDER_PICK || action?.action_id === FINDER_DETAILS) return actionValue(action).split('|')[0];
  return trim(payload?.view?.private_metadata);
};

export function isMeetingFinderInteraction(payload) {
  return Boolean(actionItem(payload) || (payload?.type === 'view_submission' && payload?.view?.callback_id === FINDER_SUBMIT));
}

export function validMeetingFinderSession(data, payload, timestamp = now()) {
  if (!data || !payload?.user?.id || data.requesterId !== trim(payload.user.id)) return false;
  if (!Number.isFinite(data.createdAt) || timestamp - data.createdAt > TTL_SECONDS * 1000 || timestamp < data.createdAt) return false;
  const team = trim(payload?.team?.id || payload?.team?.team_id);
  if (team && data.teamId && data.teamId !== team) return false;
  const channel = trim(payload?.channel?.id || payload?.container?.channel_id);
  if (channel && data.channelId && data.channelId !== channel) return false;
  return true;
}

async function makeSession(context, snapshot, candidateRows, { requestedClient = '' } = {}) {
  const requesterId = trim(context?.userId || context?.actorId);
  const channelId = trim(context?.channelId);
  if (!requesterId || !channelId || !snapshot?.runId) return null;
  if (!candidateRows.length || candidateRows.length > MAX_SESSION_ROWS) return null;
  const token = crypto.randomUUID();
  const session = {
    requesterId, channelId, teamId: trim(context?.teamId),
    date: trim(snapshot.date || candidateRows[0].actual_date),
    runId: trim(snapshot.runId),
    requestedClient,
    rows: candidateRows.map(row => ({
      id: trim(row.id), account: trim(row.account), company_name: trim(row.company_name),
      prospect_name: trim(row.prospect_name), meeting_datetime_ct: trim(row.meeting_datetime_ct),
      meeting_time: trim(row.meeting_time), time_zone: trim(row.time_zone)
    })),
    createdAt: now()
  };
  const saved = await writeRuntimeValue(context.env, stateKey(token), session, TTL_SECONDS);
  return saved ? { token, session } : null;
}

export function finderDetailBlocks(token, id) {
  return [{
    type: 'actions',
    elements: [{
      type: 'static_select',
      action_id: FINDER_DETAILS,
      placeholder: plain('Choose detail', 75),
      options: [
        { text: plain('Call summary', 75), value:`${token}|${id}|summary` },
        { text: plain('Full meeting card', 75), value:`${token}|${id}|full` },
        { text: plain('Recording', 75), value:`${token}|${id}|recording` }
      ]
    }]
  }];
}

// When blocks are supplied, Slack uses top-level text for notifications.
// Render the verified meeting identity in visible section blocks too.
export function finderMessageBlocks(text, controls = []) {
  if (!Array.isArray(controls) || !controls.length) return [];
  const sections = [];
  let remaining = String(text || '');
  while (remaining.length) {
    let end = Math.min(remaining.length, 2900);
    if (end < remaining.length) {
      const breakAt = remaining.lastIndexOf('\n', end);
      if (breakAt > 0) end = breakAt + 1;
    }
    const content = remaining.slice(0, end).trim();
    if (content) sections.push({ type:'section', text:{ type:'mrkdwn', text:content } });
    remaining = remaining.slice(end);
  }
  return [...sections, ...controls];
}

export async function createMeetingFinderResultActions(context, snapshot, row) {
  try {
    const created = await makeSession(context, snapshot, [row], {requestedClient:trim(row.account)});
    return created ? finderDetailBlocks(created.token, trim(row.id)) : [];
  } catch (error) {
    console.warn('Meeting action session unavailable', String(error?.message || error).slice(0, 200));
    return [];
  }
}

export async function createMeetingFinderAction(context, date, requestedClient = '', scopedRows = [], runId = '') {
  try {
    const rows = scopedRows.filter(row => !requestedClient || trim(row.account) === requestedClient);
    const created = await makeSession(context, {date,runId}, rows, {requestedClient});
    if (!created) return [];
    return [{
      type:'actions', elements:[{type:'button',action_id:FINDER_ACTION,
        text:plain('Select meeting', 75), value:created.token}]
    }];
  } catch (error) {
    console.warn('Meeting selector session unavailable', String(error?.message || error).slice(0, 200));
    return [];
  }
}

export async function createMeetingFinderChoiceActions(context, snapshot, candidates) {
  try {
    const created = await makeSession(context, snapshot, candidates);
    if (!created) return [];
    const { token } = created;
    if (candidates.length <= 4) return [{
      type: 'actions',
      elements: [{
        type:'static_select',
        action_id:FINDER_PICK,
        placeholder:plain('Choose meeting', 75),
        options:candidates.map((row, n) => ({
          text:plain(`${n+1}. ${row.company_name || 'Prospect NA'} · ${row.prospect_name || 'Contact NA'} · ID ${row.id}`,75),
          value:`${token}|${row.id}|card`
        }))
      }]
    }];
    return [{
      type:'actions', elements:[{ type:'button',action_id:FINDER_ACTION,
        text:plain('Select meeting',75), value:token }]
    }];
  } catch (error) {
    console.warn('Meeting choice session unavailable', String(error?.message || error).slice(0,200));
    return [];
  }
}

async function readSession(env, token, payload) {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return null;
  const session = await readRuntimeValue(env,stateKey(token)).catch(()=>null);
  return validMeetingFinderSession(session,payload) ? session : null;
}

export function modalSubmissionResponse(payload, session, token) {
  const rows = Array.isArray(session?.rows) ? session.rows : [];
  if (session?.loading || session?.error) return {response_action:'update',view:buildFinderView([],token,'','','',{date:session?.date,loading:session?.loading,error:session?.error||'Meeting data is unavailable. Choose a date or reopen this form.'})};
  const client = selection(payload,FINDER_CLIENT);
  const prospect = selection(payload,FINDER_PROSPECT);
  const id = selection(payload,FINDER_RECORD);
  const clients = unique(rows.map(row=>row.account));
  if (!clients.includes(client)) return {response_action:'errors', errors:{[FINDER_CLIENT]:'Select a valid client.'}};
  const companies = unique(rows.filter(row=>row.account===client).map(row=>row.company_name));
  if (!companies.includes(prospect)) return {response_action:'update',view:buildFinderView(rows,token,client)};
  if (!rows.some(row=>row.id===id && row.account===client && row.company_name===prospect)) {
    return {response_action:'update',view:buildFinderView(rows,token,client,prospect)};
  }
  return { selectedId:id };
}

function actionIdentity(payload, action) {
  const value = actionValue(action).split('|');
  return { token:value[0], id:value[1], kind:value[2], actionTs:trim(action?.action_ts || payload?.action_ts || payload?.container?.message_ts) };
}

async function slackApi(env, method, body) {
  const response = await fetch(`https://slack.com/api/${method}`, {
    method:'POST',
    headers:{Authorization:`Bearer ${env.SLACK_BOT_TOKEN}`,'Content-Type':'application/json'},
    body:JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(`${method}: ${result.error || response.status}`);
  return result;
}

async function notifyRequester(env, session, text, blocks = []) {
  const channel = await openSlackDM(env.SLACK_BOT_TOKEN,session.requesterId);
  await postSlackMessage(env.SLACK_BOT_TOKEN,channel,text,{...(blocks.length?{blocks}:{})});
}

// The requester explicitly invoked Find Meeting in this Slack channel.
// Publish the verified identity-only card there; sensitive details still go
// through notifyRequester() to Chuck's private DM.
async function notifyOriginChannel(env, session, text, blocks = []) {
  const channel = trim(session?.channelId);
  if (!channel) throw new Error('Meeting Finder origin channel is unavailable');
  await postSlackMessage(env.SLACK_BOT_TOKEN,channel,text,{...(blocks.length?{blocks}:{})});
}

function schedule(ctx, promise) {
  if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(promise);
  else promise.catch(error=>console.error('Finder action failed',String(error?.message||error).slice(0,200)));
}

export async function sendFinderResult(env, session, id, kind = 'card', dedupeKey = '') {
  if (!detailKinds.has(kind)) return;
  const chosen = (session.rows||[]).find(row=>row.id===id);
  if (!chosen) return;
  if (dedupeKey) {
    const claim = await claimRuntimeKey(env,`finder-action:${dedupeKey}`,TTL_SECONDS);
    if (!claim) throw new Error('Finder idempotency store unavailable');
    if (claim.duplicate) return;
  }
  let current, record, snapshot;
  try {
    current = await readMeetingsForDateSnapshot(env, session.date);
    if (current.runId !== session.runId) throw new Error('The verified source snapshot changed');
    const fresh = current.rows.find(row=>trim(row.id)===id &&
      trim(row.account)===chosen.account && trim(row.company_name)===chosen.company_name);
    if (!fresh) throw new Error('The meeting is not in the current date and account scope');
    snapshot = await loadD1RecordsByIds(env,[id]);
    record = findQfrRecord(snapshot,id);
    const ownedRow=trim(record?.refreshRunId)==='CHUCK_SLACK'&&
      String(env?.CHUCK_QBO_PRODUCTION_WRITE_ENABLED||'').toLowerCase()==='true';
    if (!record || record.kind!=='Meeting' ||
        (trim(record.cstDateTime).slice(0,10)||trim(record.actualDate))!==session.date ||
        !(current.d1Primary||trim(record.refreshRunId)===session.runId||ownedRow))
      throw new Error('Response ID failed exact D1 revalidation');
  } catch (error) {
    console.warn('Finder rejected stale record', {id,reason:String(error?.message||error).slice(0,150)});
    const notify = kind === 'card' ? notifyOriginChannel : notifyRequester;
    await notify(env,session,`Meeting ${id} could not be revalidated against the current D1 records. Please run a new lookup.`);
    return;
  }
  const label = formatMeetingIdentityCard(chosen);
  if (kind==='card') {
    const blocks = finderDetailBlocks(sessionTokenHint(session),id);
    // Sessions are identified from the caller's authenticated token, not this object.
    await notifyOriginChannel(env,session,label,finderMessageBlocks(label,blocks));
    return;
  }
  if (kind==='full') {
    const rendered = renderCanonicalQfrRecord(buildCanonicalQfrRecord(record,snapshot),{includeMachinePayload:false});
    const clipped=Array.from(rendered).slice(0,18000).join('');
    const fullSuffix = rendered.length > 18000 ? '\n[Large record truncated. Ask CHUCK in this DM for full record '+id+'.]' : '';
    await notifyRequester(env,session,`*Full meeting card · Response ID ${id}*\n${clipped}${fullSuffix}`);
    return;
  }
  const value = kind==='summary' ? trim(record.callSummary) : trim(record.callRecording);
  const heading = kind==='summary'?'Call summary':'Recording reference';
  const clipped=Array.from(value).slice(0,18000).join('');
  await notifyRequester(env,session,`*${heading} · Response ID ${id}*\n${clipped||'Not recorded in QFR/D1.'}${value.length>18000?'\n[Truncated.]':''}`);
}

function sessionTokenHint(session) { return trim(session.token); }

async function updateFinderModal(env,payload,action,session,token) {
  const rows=session.rows||[];
  const client = action.action_id===FINDER_CLIENT
    ? trim(action?.selected_option?.value) : selection(payload,FINDER_CLIENT);
  const prospect = action.action_id===FINDER_PROSPECT
    ? trim(action?.selected_option?.value) : '';
  const view = buildFinderView(rows,token,client,prospect,'',{date:session.date,loading:session.loading,error:session.error});
  await slackApi(env,'views.update',{view_id:payload?.view?.id,hash:payload?.view?.hash,view});
}

// One Slash Command session starts on the current calendar day in America/Chicago.
// Opening a new modal never inherits a date chosen in a previous session.
function remainingSessionSeconds(session) {
  return Math.max(1, Math.ceil((TTL_SECONDS * 1000 - (now() - Number(session.createdAt || 0))) / 1000));
}

function safeSessionRows(rows) {
  if (rows.length > MAX_SESSION_ROWS) throw new Error('TOO_MANY_MEETINGS');
  return rows.map(row => ({
    id:trim(row.id),account:trim(row.account),company_name:trim(row.company_name),
    prospect_name:trim(row.prospect_name),meeting_datetime_ct:trim(row.meeting_datetime_ct),
    meeting_time:trim(row.meeting_time),time_zone:trim(row.time_zone)
  }));
}

async function finishFinderDateLoad(env, token, date, nonce, viewId) {
  let rows = [], runId = '', error = '';
  try {
    const snapshot = await readMeetingsForDateSnapshot(env,date);
    rows = safeSessionRows(snapshot.rows);
    runId = trim(snapshot.runId);
  } catch (failure) {
    console.warn('Meeting finder date verification unavailable', {
      date, reason:trim(failure?.code || failure?.message).slice(0,120)
    });
    error = failure?.message === 'TOO_MANY_MEETINGS'
      ? 'This date has more meetings than the safe dropdown limit. Use a narrower lookup.'
      : 'The QFR/D1 snapshot could not be verified for this date. No unverified meetings are shown.';
  }
  const latest = await readRuntimeValue(env,stateKey(token));
  // Ignore an older database request that finishes after another date was chosen.
  if (!latest || latest.nonce !== nonce || latest.date !== date ||
      now() - Number(latest.createdAt||0) >= TTL_SECONDS * 1000) return;
  const updated = {...latest, rows, runId, loading:false, error, requestedClient:''};
  const stored = await writeRuntimeValue(env,stateKey(token),updated,remainingSessionSeconds(updated));
  if (!stored) throw new Error('Unable to persist verified meeting dropdown');
  const view = buildFinderView(updated.rows,token,'','','',{date,loading:false,error});
  await slackApi(env,'views.update',{view_id:viewId,view});
}

async function switchFinderDate(env,payload,session,token,date,ctx) {
  const nonce = crypto.randomUUID();
  const pending = {...session,date,rows:[],runId:'',requestedClient:'',loading:true,error:'',nonce};
  const saved = await writeRuntimeValue(env,stateKey(token),pending,remainingSessionSeconds(pending));
  if (!saved) throw new Error('Meeting date change unavailable');
  const viewId = trim(payload?.view?.id);
  if (!viewId) throw new Error('Missing Slack modal view ID for date change');
  schedule(ctx,(async()=>{
    // Replace stale dropdowns with the loading state before reading another date.
    await slackApi(env,'views.update',{
      view_id:viewId,hash:payload?.view?.hash,
      view:buildFinderView([],token,'','','',{date,loading:true})
    }).catch(error=>console.warn('Meeting date loading view update failed',trim(error?.message).slice(0,120)));
    await finishFinderDateLoad(env,token,date,nonce,viewId);
  })());
}

export async function openFindMeetingSlashCommand(params, env, ctx) {
  if (trim(params?.get('command')) !== '/find-meeting') return {ok:false,error:'Unknown Slack command.'};
  const requesterId = trim(params.get('user_id'));
  const channelId = trim(params.get('channel_id'));
  const teamId = trim(params.get('team_id'));
  const triggerId = trim(params.get('trigger_id'));
  if (!requesterId || !channelId || !triggerId) return {ok:false,error:'Missing Slack command identity.'};
  if(qboCompanyRolloutEnabled(env)){
    if(!qboMeetingFinderInvocationAllowed(env,channelId))
      return {ok:false,error:'Use /find-meeting only in #meeting-confirmations or #ops-meetings.'};
    // /find-meeting is read-only. A signed Slack command originating in one
    // of the two explicitly approved channels is sufficient for lookup;
    // guests and employees without an org_people role may use it there.
    // Session-bound actions and private detail delivery remain unchanged.
  }
  const date = todayKeyInZone(MEETING_TIME_ZONE,now());
  const token = crypto.randomUUID();
  const nonce = crypto.randomUUID();
  const session = {
    requesterId,channelId,teamId,date,runId:'',rows:[],requestedClient:'',
    createdAt:now(),loading:true,error:'',nonce
  };
  const saved = await writeRuntimeValue(env,stateKey(token),session,TTL_SECONDS);
  if (!saved) return {ok:false,error:'Meeting Finder storage is temporarily unavailable.'};
  // Slack trigger_id is short-lived. Open the modal immediately, not after D1 reads.
  const opened = await openSlackModal(env.SLACK_BOT_TOKEN,triggerId,
    buildFinderView([],token,'','','',{date,loading:true}));
  const viewId = trim(opened?.view?.id);
  if (!viewId) throw new Error('Slack did not return the new modal ID');
  schedule(ctx,finishFinderDateLoad(env,token,date,nonce,viewId));
  return {ok:true};
}

// Called directly by /slack/interactions AFTER signature verification.
// Modal open stays in the immediate HTTP path; long D1 reads run after ack.
export async function handleMeetingFinderImmediateInteraction(payload,env,ctx) {
  if (!isMeetingFinderInteraction(payload)) return {handled:false};
  const action=actionItem(payload),token=tokenFrom(payload,action);
  const session=await readSession(env,token,payload);
  if (!session) {
    if (payload?.type === 'view_submission') {
      // Keep the modal open long enough to explain expiration; never expose rows.
      return {handled:true,responseBody:{
        response_action:'update',
        view:{type:'modal',callback_id:FINDER_SUBMIT,private_metadata:token,
          title:plain('Meeting expired',24),close:plain('Close',24),
          blocks:[{type:'section',text:{type:'mrkdwn',
            text:'This selection has expired or is not authorized. Close this window and request a new meeting lookup.'}}]}
      }};
    }
    return {handled:true,responseBody:{ok:true}};
  }
  // Recheck the original approved channel for every interaction, not the
  // employee's org role. Other command permissions are not affected.
  if(qboCompanyRolloutEnabled(env)&&
      !qboMeetingFinderInvocationAllowed(env,session.channelId))
    return {handled:true,responseBody:payload?.type==='view_submission'
      ?{response_action:'clear'}:{ok:true}};
  session.token=token;

  if (action?.action_id===FINDER_ACTION) {
    // No D1 query before views.open: the original response cached scoped rows.
    const view=buildFinderView(session.rows,token,session.requestedClient||'','','',{date:session.date,loading:session.loading,error:session.error});
    await openSlackModal(env.SLACK_BOT_TOKEN,payload.trigger_id,view);
    return {handled:true,responseBody:{ok:true}};
  }

  if (action?.action_id === FINDER_DATE_CHANGE) {
    const view = buildFinderView(session.rows,token,
      selection(payload,FINDER_CLIENT),selection(payload,FINDER_PROSPECT),'',
      {date:session.date,datePickerVisible:true,loading:session.loading,error:session.error});
    schedule(ctx,slackApi(env,'views.update',{
      view_id:payload?.view?.id,hash:payload?.view?.hash,view
    }));
    return {handled:true,responseBody:{ok:true}};
  }

  if (action?.action_id === FINDER_DATE_PICK) {
    const selectedDate = trim(action?.selected_date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDate) || !parseDateKey(selectedDate)) {
      return {handled:true,responseBody:{ok:true}};
    }
    await switchFinderDate(env,payload,session,token,selectedDate,ctx);
    return {handled:true,responseBody:{ok:true}};
  }

  if (action?.action_id===FINDER_CLIENT||action?.action_id===FINDER_PROSPECT) {
    schedule(ctx,updateFinderModal(env,payload,action,session,token));
    return {handled:true,responseBody:{ok:true}};
  }

  if (payload?.type==='view_submission'&&payload?.view?.callback_id===FINDER_SUBMIT) {
    const state=modalSubmissionResponse(payload,session,token);
    if (!state.selectedId) return {handled:true,responseBody:state};
    const key=`submit:${token}:${trim(payload?.view?.id)}:${trim(payload?.view?.hash)}`;
    schedule(ctx,sendFinderResult(env,session,state.selectedId,'card',key));
    return {handled:true,responseBody:{}};
  }

  if (action?.action_id===FINDER_PICK||action?.action_id===FINDER_DETAILS) {
    const {id,kind,actionTs}=actionIdentity(payload,action);
    if (!session.rows.some(row=>row.id===id)||!detailKinds.has(kind)) return {handled:true,responseBody:{ok:true}};
    const key=`action:${token}:${id}:${kind}:${actionTs}`;
    schedule(ctx,sendFinderResult(env,session,id,kind,key));
    return {handled:true,responseBody:{ok:true}};
  }
  return {handled:true,responseBody:{ok:true}};
}

// Compatibility for tests/direct routing without a request context.
export async function handleMeetingFinderInteraction(payload,env,ctx) {
  const result=await handleMeetingFinderImmediateInteraction(payload,env,ctx);
  return result.handled;
}
