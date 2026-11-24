import {reply} from '../../actions/slack/reply.js';import {createPendingCoeDataAction} from './data/authState.js';import {buildCoeDataApprovalBlocks} from './data/interactions.js';import {previewBridgeToMasterRemote,makeCoeDataJobId} from '../../infrastructure/dataEngineClient.js';

export default{id:'bridge-to-coe-master',label:'Bridge to COE Master',priority:2950,agentAccess:'deny',exposeErrors:true,match(c){return isStart(c.text);},async run(c){
  const workbook=parseWorkbookScope(c.text);
  if(workbook) throw new Error('Bridge_To_COE_Master runs globally against pending Bridge contacts. Do not add a workbook scope.');
  const remote=await previewBridgeToMasterRemote(c.env,{limit:10000});
  const preview=remote.preview||{};
  const jobId=makeCoeDataJobId();
  const pending=await createPendingCoeDataAction(c.env,c,{command:'BRIDGE_TO_COE_MASTER',payload:{workbookName:''},preview,metadata:{jobId}});
  await reply(c,[
    'Bridge_To_COE_Master preview — nothing has been written.',
    `Job: *${jobId}*`,
    preview.pendingOnly?'Scope: *pending Bridge contacts (processed = 0)*':'Scope: *next eligible Bridge rows from the global cursor*',
    preview.sourceRowsPerJobLimit?`Today: *${preview.dailyUsed||0} source rows in recorded jobs* | No daily source-row quota | Max *${preview.sourceRowsPerJobLimit}* per approved job`:`Daily allowance: *${preview.dailyUsed||0}/${preview.dailyLimit||10000} already used* | *${preview.dailyRemainingBefore??10000} available before this run*`,
    `Source rows selected: *${preview.totalRows||0}*`,
    `Unique normalized emails: *${preview.uniqueContacts??preview.totalRows??0}*`,
    `Duplicate source rows consolidated: *${preview.duplicateSourceRows||0}*`,
    `New Master contacts: *${preview.newMaster||0}*`,
    `Existing Master updates: *${preview.appearanceUpdates||0}*`,
    `No Master change: *${preview.unchanged||0}*`,
    `NA reconciliation: Email ${preview.naEmailMatches||0} | Call ${preview.naCallMatches||0}`,
    `Processing batches: *${preview.totalBatches||0}* (max 1,000 source rows each)`,
    `Estimated writes: *${preview.estimatedWrites||0}*`,
    '',
    preview.pendingOnly?'Bridge rows are retained and marked processed only after successful synchronization. Apply or cancel. Request another preview to continue; daily resource budgets still apply.':'Bridge rows are retained. Apply or cancel. After completion, request another preview to continue from the saved cursor. Existing daily read/write budgets still apply.'
  ].join('\n'),{blocks:buildCoeDataApprovalBlocks(pending.id)});
}};

function isStart(text){return /^\s*bridge[_\s-]*to[_\s-]*coe[_\s-]*master\b/i.test(String(text||''));}
function parseWorkbookScope(text){const s=String(text||'').trim();const m=s.match(/^\s*bridge[_\s-]*to[_\s-]*coe[_\s-]*master\s*(?::|-)?\s*(.*)$/i);return String(m?.[1]||'').trim();}
