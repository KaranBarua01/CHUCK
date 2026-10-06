import { openSlackModal as openSlackModalDefault, postSlackMessage as postSlackMessageDefault } from '../../../integrations/slack/client.js';
import { getPendingCoeDataAction, deletePendingCoeDataAction } from './authState.js';
import { dispatchAuthorizedCoeDataActionRemote } from '../../../infrastructure/dataEngineClient.js';
import { buildQueueReceiptText } from './jobPresentation.js';

export const COE_DATA_APPROVE_ACTION_ID = 'coe_data_auth_apply';
export const COE_DATA_CANCEL_ACTION_ID = 'coe_data_auth_cancel';
export const COE_DATA_AUTH_CALLBACK_ID = 'coe_data_auth_modal';

const PASSWORDLESS_COMMANDS = new Set(['DB_UPSERT', 'COE_REUSE', 'BRIDGE_TO_COE_MASTER']);

export function coeDataCommandRequiresPassword(command = '') {
  return !PASSWORDLESS_COMMANDS.has(clean(command).toUpperCase());
}

export function buildCoeDataApprovalBlocks(pendingId, { approveText = 'Apply', cancelText = 'Cancel', previewText = '' } = {}) {
  const blocks = [];
  const preview = clean(previewText);
  if (preview) {
    blocks.push({
      type:'section',
      text:{type:'mrkdwn',text:preview.slice(0,2900)}
    });
  }
  blocks.push({
    type:'actions',
    elements:[
      {type:'button',action_id:COE_DATA_APPROVE_ACTION_ID,text:{type:'plain_text',text:approveText},style:'primary',value:clean(pendingId)},
      {type:'button',action_id:COE_DATA_CANCEL_ACTION_ID,text:{type:'plain_text',text:cancelText},value:clean(pendingId)}
    ]
  });
  return blocks;
}

export async function handleCoeDataImmediateInteraction(payload, env, hooks = {}) {
  if (payload?.type === 'block_actions') {
    const action = (payload.actions || []).find(item => [COE_DATA_APPROVE_ACTION_ID,COE_DATA_CANCEL_ACTION_ID].includes(item?.action_id));
    if (!action) return {handled:false,responseBody:null};
    const userId = clean(payload?.user?.id);
    const pending = await getPendingCoeDataAction(env, action.value, userId);
    if (!pending) return {handled:true,responseBody:{ok:true}};
    if (action.action_id === COE_DATA_CANCEL_ACTION_ID) {
      await deletePendingCoeDataAction(env,pending.id);
      return {handled:true,responseBody:{ok:true}};
    }

    if (!coeDataCommandRequiresPassword(pending.command)) {
      const dispatch = hooks.dispatchAuthorizedCoeDataAction || await loadDispatcher();
      try {
        const result = await dispatch(env,pending);
        if (result?.queued === false) {
          await notifyDispatchFailure(env,pending,result?.reason || 'COE data job could not be queued.',hooks);
          return {handled:true,responseBody:{ok:true}};
        }
        await deletePendingCoeDataAction(env,pending.id).catch(()=>{});
        await notifyDispatchAccepted(env,pending,result,hooks);
      } catch (error) {
        console.warn('COE data direct dispatch failed; pending action retained:',error);
        await notifyDispatchFailure(env,pending,'COE data queue is temporarily unavailable. Nothing was committed; click Apply again later.',hooks);
      }
      return {handled:true,responseBody:{ok:true}};
    }

    const open = hooks.openSlackModal || openSlackModalDefault;
    await open(env?.SLACK_BOT_TOKEN,payload?.trigger_id,buildPasswordModal(pending));
    return {handled:true,responseBody:{ok:true}};
  }

  if (payload?.type === 'view_submission' && payload?.view?.callback_id === COE_DATA_AUTH_CALLBACK_ID) {
    const userId = clean(payload?.user?.id);
    const metadata = parseMetadata(payload?.view?.private_metadata);
    const pending = await getPendingCoeDataAction(env, metadata.pendingId, userId);
    if (!pending) return modalError('This COE data action expired. Start the command again.');

    if (!coeDataCommandRequiresPassword(pending.command)) {
      const dispatch = hooks.dispatchAuthorizedCoeDataAction || await loadDispatcher();
      try {
        const result = await dispatch(env,pending);
        if (result?.queued === false) return modalError(result?.reason || 'COE data job could not be queued.');
        await deletePendingCoeDataAction(env,pending.id).catch(()=>{});
        await notifyDispatchAccepted(env,pending,result,hooks);
      } catch (error) {
        console.warn('COE data direct modal compatibility dispatch failed:',error);
        return modalError('COE data queue is temporarily unavailable. Nothing was committed; submit again later.');
      }
      return {handled:true,responseBody:{response_action:'clear'}};
    }

    const expected = String(env?.CHUCK_ADMIN_PASSWORD || '');
    if (!expected) return modalError('Chuck COE authorization password is not configured.');
    const supplied = clean(payload?.view?.state?.values?.coe_data_password?.password?.value);
    if (!await secureEquals(supplied,expected)) return modalError('Incorrect authorization password.');
    const dispatch = hooks.dispatchAuthorizedCoeDataAction || await loadDispatcher();
    try {
      const result = await dispatch(env,pending);
      if (result?.queued === false) return modalError(result?.reason || 'COE data job could not be queued.');
      await deletePendingCoeDataAction(env,pending.id).catch(()=>{});
      await notifyDispatchAccepted(env,pending,result,hooks);
    } catch (error) {
      console.warn('COE data authorized dispatch failed; pending action retained:',error);
      return modalError('COE data queue is temporarily unavailable. Nothing was committed; submit again later.');
    }
    return {handled:true,responseBody:{response_action:'clear'}};
  }
  return {handled:false,responseBody:null};
}

export function buildPasswordModal(pending) {
  return {
    type:'modal',callback_id:COE_DATA_AUTH_CALLBACK_ID,
    private_metadata:JSON.stringify({pendingId:clean(pending?.id)}),
    title:{type:'plain_text',text:'Outreach Data Approval'},
    submit:{type:'plain_text',text:'Commit'},
    close:{type:'plain_text',text:'Cancel'},
    blocks:[
      {type:'section',text:{type:'mrkdwn',text:`*${clean(pending?.command)||'Outreach Update'}* preview is ready. Enter the shared authorization password to update Outreach data.`}},
      {type:'input',block_id:'coe_data_password',label:{type:'plain_text',text:'Authorization password'},element:{type:'plain_text_input',action_id:'password',placeholder:{type:'plain_text',text:'Enter CHUCK_ADMIN_PASSWORD'}}}
    ]
  };
}

async function notifyDispatchAccepted(env,pending,result,hooks={}) {
  const channelId=clean(pending?.channelId);
  if(!channelId) return;
  try {
    const post=hooks.postSlackMessage||postSlackMessageDefault;
    const rows=Number(pending?.preview?.totalRows ?? pending?.preview?.callRows ?? pending?.payload?.totalRows ?? 0);
    const text=buildQueueReceiptText(result,{
      title:'COE Data Job accepted',
      command:clean(pending?.command),
      rows
    });
    await post(env?.SLACK_BOT_TOKEN,channelId,text,pending?.threadTs?{threadTs:clean(pending.threadTs)}:{});
  } catch (error) {
    console.warn('COE data queue acknowledgement failed:',error);
  }
}

async function notifyDispatchFailure(env,pending,message,hooks={}) {
  const channelId=clean(pending?.channelId);
  if(!channelId) return;
  try {
    const post=hooks.postSlackMessage||postSlackMessageDefault;
    await post(env?.SLACK_BOT_TOKEN,channelId,String(message||'COE data job could not be queued.').slice(0,600),pending?.threadTs?{threadTs:clean(pending.threadTs)}:{});
  } catch (error) {
    console.warn('COE data dispatch failure notification failed:',error);
  }
}

async function loadDispatcher(){ return dispatchAuthorizedCoeDataActionRemote; }
function modalError(message){return{handled:true,responseBody:{response_action:'errors',errors:{coe_data_password:String(message||'Authentication failed.').slice(0,150)}}};}
function parseMetadata(value){try{return{pendingId:clean(JSON.parse(String(value||'{}'))?.pendingId)}}catch{return{pendingId:''}}}
async function secureEquals(left,right){const enc=new TextEncoder();const[a,b]=await Promise.all([crypto.subtle.digest('SHA-256',enc.encode(String(left||''))),crypto.subtle.digest('SHA-256',enc.encode(String(right||'')))]);const x=new Uint8Array(a),y=new Uint8Array(b);let d=x.length^y.length;for(let i=0;i<Math.max(x.length,y.length);i++)d|=(x[i]||0)^(y[i]||0);return d===0;}
function clean(value){return String(value??'').trim();}
