import { reply } from '../../actions/slack/reply.js';
import { downloadSlackFile } from '../../integrations/slack/client.js';
import { clearBridgeUpsertSession, getBridgeUpsertSession, saveBridgeUpsertSession, startBridgeUpsertSession } from './cleaner/bridgeUpsertSession.js';
import { pickSlackFileReference } from './cleaner/session.js';
import { createPendingCoeDataAction } from './data/authState.js';
import { buildCoeDataApprovalBlocks } from './data/interactions.js';
import { makeCoeDataJobId } from './data/jobStore.js';
import { previewDbUpsert } from '../../data/db/cleaner/coeDataQueue.js';

export default {id:'db-upsert',label:'DB Upsert',priority:2920,agentAccess:'deny',exposeErrors:true,
  async match(context){if(isStart(context.text)||isCancel(context.text))return true;const s=await getBridgeUpsertSession(context,context.env);return Boolean(s?.mode==='bridge_upsert');},
  async run(context){
    if(isCancel(context.text)){await clearBridgeUpsertSession(context);await reply(context,'DB_Upsert cancelled.');return;}
    if(isStart(context.text)){await startBridgeUpsertSession(context);const file=firstDataFile(context.event?.files);if(!file){await reply(context,['DB_Upsert activated.','Upload an already-cleaned `.xlsx` or `.csv` containing `CALL_DATA`.','I will analyze it first. Nothing is written until preview + password authorization.'].join('\n'));return;}await processFile(context,file);return;}
    const s=await getBridgeUpsertSession(context,context.env);if(!s)return;if(s.stage==='processing'){await reply(context,'DB_Upsert is already analyzing the file.');return;}const file=firstDataFile(context.event?.files);if(!file){await reply(context,'Upload the already-cleaned `.xlsx` or `.csv` containing `CALL_DATA`, or send `Cancel DB_Upsert`.');return;}await processFile(context,file);
  }};

async function processFile(context,slackFile){const fileRef=pickSlackFileReference(slackFile);const current=await getBridgeUpsertSession(context,context.env)||{mode:'bridge_upsert'};await saveBridgeUpsertSession(context,{...current,stage:'processing',file:fileRef});try{const downloaded=await downloadSlackFile(context.env.SLACK_BOT_TOKEN,fileRef);const {readCleanedCallData}=await import('./cleaner/workbook.js');const parsed=readCleanedCallData({fileData:downloaded.fileData,fileName:downloaded.fileName||fileRef.name});const preview=await previewDbUpsert(context.env,parsed);const jobId=makeCoeDataJobId('DB_UPSERT');const pending=await createPendingCoeDataAction(context.env,context,{command:'DB_UPSERT',payload:{fileRef,workbookName:parsed.workbookFileName,totalRows:parsed.callRows.length},preview,metadata:{jobId}});await reply(context,["DB_Upsert preview — nothing has been written.",`Job: *${jobId}*`,`Workbook: *${parsed.workbookFileName}*`,`Rows: *${preview.totalRows}*`,`Usable email identities: *${preview.usableEmailRows}*`,`New Bridge contacts: *${preview.newContacts}*`,`Appearance updates: *${preview.appearanceUpdates}*`,`No change: *${preview.unchanged}*`,`Missing/unusable email identities: *${preview.invalidEmailRows}*`,`Estimated writes: *${preview.estimatedWrites}*`,'','Authenticate to commit, or cancel.'].join('\n'),{blocks:buildCoeDataApprovalBlocks(pending.id)});await clearBridgeUpsertSession(context);}catch(error){await saveBridgeUpsertSession(context,{...current,stage:'waiting_for_file',file:null});throw error;}}

function firstDataFile(files){if(!Array.isArray(files))return null;return files.find(file=>{const n=String(file?.name||'').toLowerCase();const t=String(file?.filetype||'').toLowerCase();return n.endsWith('.xlsx')||n.endsWith('.csv')||t==='xlsx'||t==='csv';})||null;}
function normalize(t){return String(t||'').trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ');}
function isStart(t){return['db upsert','dbupsert','bridge upsert','bridgeupsert'].includes(normalize(t));}
function isCancel(t){return['cancel db upsert','db upsert cancel','cancel dbupsert','cancel bridge upsert','bridge upsert cancel','cancel bridgeupsert'].includes(normalize(t));}
