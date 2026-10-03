import {reply} from '../../actions/slack/reply.js';import {createPendingCoeDataAction} from './data/authState.js';import {buildCoeDataApprovalBlocks} from './data/interactions.js';import {previewBridgeToMasterRemote,makeCoeDataJobId} from '../../infrastructure/dataEngineClient.js';

export default{id:'bridge-to-coe-master',label:'Bridge to COE Master',priority:2950,agentAccess:'deny',exposeErrors:true,match(c){return isStart(c.text);},async run(c){
  const workbook=parseWorkbookScope(c.text);
  if(workbook) throw new Error('Bridge_To_COE_Master now runs from the global Bridge cursor. Do not add a workbook scope.');
  const jobId=makeCoeDataJobId();
  const remote=await previewBridgeToMasterRemote(c.env,{limit:10000,jobId});
  const preview=remote.preview||{};
  const pending=await createPendingCoeDataAction(c.env,c,{command:'BRIDGE_TO_COE_MASTER',payload:{workbookName:''},preview,metadata:{jobId}});
  const previewText=[
    '*Bridge_To_COE_Master preview*',
    'Status: *PREVIEW — NOT APPLIED*',
    `Job: *${jobId}*`,
    'Scope: *next eligible Bridge rows from the global cursor*',
    `Daily allowance: *${preview.dailyUsed||0}/${preview.dailyLimit||10000} already used* | *${preview.dailyRemainingBefore??10000} available before this run*`,
    `Source rows selected: *${preview.totalRows||0}*`,
    `Unique normalized emails: *${preview.uniqueContacts??preview.totalRows??0}*`,
    `Duplicate source rows consolidated: *${preview.duplicateSourceRows||0}*`,
    `New Master contacts: *${preview.newMaster||0}*`,
    `Existing Master updates: *${preview.appearanceUpdates||0}*`,
    `No Master change: *${preview.unchanged||0}*`,
    `NA reconciliation: Email ${preview.naEmailMatches||0} | Call ${preview.naCallMatches||0} | QBO ${preview.naQboMatches||0}`,
    `Processing slices: *${preview.totalBatches||0}* (max ${preview.sliceRows||100} source rows each)`,
    `Estimated writes: *${preview.estimatedWrites||0}*`,
    '',
    'Bridge rows are retained. Click Apply to start the job, or Cancel.'
  ].join('\n');
  await reply(c,previewText,{blocks:buildCoeDataApprovalBlocks(pending.id,{previewText})});
}};

function isStart(text){return /^\s*bridge[_\s-]*to[_\s-]*coe[_\s-]*master\b/i.test(String(text||''));}
function parseWorkbookScope(text){const s=String(text||'').trim();const m=s.match(/^\s*bridge[_\s-]*to[_\s-]*coe[_\s-]*master\s*(?::|-)?\s*(.*)$/i);return String(m?.[1]||'').trim();}
