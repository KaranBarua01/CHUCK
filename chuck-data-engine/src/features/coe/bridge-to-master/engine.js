import { normalizeContactEmail, splitAppearances } from '../data/contactIdentity.js';
import { createCoeDataJob, reserveCoeWriteBudget, reserveCoeReadBudget, updateCoeDataJob, failCoeDataJob } from '../data/jobStore.js';
import { sendCoeDataJobAuditDm } from '../data/auditDm.js';
import { lookupDirectoryLeads, promoteDirectoryToMaster, emailDirectoryAvailable } from '../../../data/emailDirectory.js';

const DAILY_SOURCE_LIMIT = 10000;
const SYNC_STATE_KEY = 'bridge_to_coe_master';

export function buildBridgeBatches(totalRows,batchSize=1000){
  const total=Math.max(0,Number(totalRows||0));
  const size=Math.max(1,Math.min(1000,Number(batchSize||1000)));
  if(total>DAILY_SOURCE_LIMIT) throw new Error('Bridge_To_COE_Master accepts at most 10,000 source rows per daily run.');
  const out=[];
  for(let left=total;left>0;left-=size) out.push(Math.min(size,left));
  return out;
}

export async function previewBridgeToMaster(env,{workbookName='',limit=DAILY_SOURCE_LIMIT,now=new Date()}={}){
  if(clean(workbookName)) throw new Error('Bridge_To_COE_Master uses one global Bridge cursor. Workbook-scoped runs are disabled.');
  await assertNoActiveBridgeMasterJob(env);

  const bridge=requireCleaner(env);
  const state=await getSyncState(env);
  const daily=await getDailyBridgeUsage(env,now);
  const dailyRemaining=Math.max(0,DAILY_SOURCE_LIMIT-daily.used);
  if(dailyRemaining<=0) return emptyPreview({dailyUsed:daily.used,dailyRemaining:0,checkpointRowId:state.last_bridge_rowid});

  const requested=Math.min(DAILY_SOURCE_LIMIT,Math.max(1,Number(limit||DAILY_SOURCE_LIMIT)),dailyRemaining);
  let startRowId=Number(state.last_bridge_rowid||0);
  let cycleRestarted=false;
  let rows=await selectBridgeRows(bridge,{afterRowId:startRowId,limit:requested});

  if(!rows.length&&startRowId>0){
    if(daily.used>0) return emptyPreview({dailyUsed:daily.used,dailyRemaining,checkpointRowId:startRowId});
    startRowId=0;
    cycleRestarted=true;
    rows=await selectBridgeRows(bridge,{afterRowId:0,limit:requested});
  }

  const grouped=consolidateBridgeRows(rows);
  const emails=grouped.map(item=>item.email);
  const directoryEnabled=await emailDirectoryAvailable(env);
  const directory=directoryEnabled?await lookupDirectoryLeads(env,emails):null;
  const [masters,columns,na]=await Promise.all([
    directoryEnabled?loadMasterFromDirectory(env,directory):loadMasterLegacy(env,emails),
    masterColumns(requireInj(env)),
    directoryEnabled?countNaMatchesFromDirectory(directory):countNaMatchesLegacy(env,emails)
  ]);

  let newMaster=0;
  let appearanceUpdates=0;
  let unchanged=0;
  for(const group of grouped){
    const master=masters.get(group.email);
    if(!master){newMaster++;continue;}
    const tagChanged=columns.has('tags')&&mergeListValues(master.tags,group.row.tags).changed;
    const appearanceChanged=columns.has('appearances')&&mergeListValues(master.appearances,group.row.appearances).changed;
    if(tagChanged||appearanceChanged) appearanceUpdates++;
    else unchanged++;
  }

  const totalBatches=buildBridgeBatches(rows.length,batchSize(env)).length;
  const duplicateSourceRows=Math.max(0,rows.length-grouped.length);
  const estimatedWrites=newMaster+appearanceUpdates+duplicateSourceRows+na.email+na.call+na.qbo+Math.max(2,totalBatches+2);

  return{
    totalRows:rows.length,
    uniqueContacts:grouped.length,
    duplicateSourceRows,
    newMaster,
    appearanceUpdates,
    unchanged,
    naEmailMatches:na.email,
    naCallMatches:na.call,
    naQboMatches:na.qbo,
    estimatedWrites,
    estimatedReads:rows.length+(directoryEnabled?new Set([...directory.values()].map(value=>value.page)).size:emails.length)+masters.size+na.email+na.call+na.qbo,
    startRowId,
    maxRowId:rows.length?Number(rows.at(-1).bridge_rowid):startRowId,
    checkpointRowId:Number(state.last_bridge_rowid||0),
    cycleRestarted,
    dailyLimit:DAILY_SOURCE_LIMIT,
    dailyUsed:daily.used,
    dailyRemainingBefore:dailyRemaining,
    dailyRemainingAfter:Math.max(0,dailyRemaining-rows.length),
    totalBatches
  };
}

export async function processBridgeMasterBatch(env,job={},options={}){
  const bridge=requireCleaner(env);
  const masterDb=requireInj(env);
  const limit=Math.max(1,Math.min(1000,Number(options.limit||batchSize(env))));
  const maxRowId=Number(job.maxRowId||options.maxRowId||0);
  const afterRowId=Number(job.afterRowId??job.startRowId??options.afterRowId??0);

  if(!maxRowId||maxRowId<=afterRowId){
    return{processedRows:0,uniqueContacts:0,insertedRows:0,updatedRows:0,skippedRows:0,remaining:false,lastRowId:afterRowId};
  }

  const rows=await selectBridgeRows(bridge,{afterRowId,maxRowId,limit});
  if(!rows.length){
    return{processedRows:0,uniqueContacts:0,insertedRows:0,updatedRows:0,skippedRows:0,remaining:false,lastRowId:afterRowId};
  }

  const grouped=consolidateBridgeRows(rows);
  const emails=grouped.map(item=>item.email);
  const directoryEnabled=await emailDirectoryAvailable(env);
  const directory=directoryEnabled?await lookupDirectoryLeads(env,emails):null;
  const [masters,columns,naMap]=await Promise.all([
    directoryEnabled?loadMasterFromDirectory(env,directory):loadMasterLegacy(env,emails),
    masterColumns(masterDb),
    directoryEnabled?loadNaMapFromDirectory(env,directory):loadNaMapLegacy(env,emails)
  ]);

  let insertedRows=0;
  let updatedRows=0;
  let skippedRows=0;
  const reconcileUnusable=options.reconcileUnusable||defaultReconcileUnusable;

  for(const group of grouped){
    const email=group.email;
    const row=group.row;
    const na=naMap.get(email)||emptyNa();
    let master=masters.get(email)||null;
    let wasInserted=false;

    if(master){
      const patch={};
      if(columns.has('tags')){
        const tags=mergeListValues(master.tags,row.tags);
        if(tags.changed) patch.tags=tags.value;
      }
      if(columns.has('appearances')){
        const appearances=mergeListValues(master.appearances,row.appearances);
        if(appearances.changed) patch.appearances=appearances.value;
      }
      if(na.emailDelivery&&columns.has('email_delivery')&&clean(master.email_delivery)!==na.emailDelivery){
        patch.email_delivery=na.emailDelivery;
      }
      if(na.callOutcome&&columns.has('call_outcome')&&clean(master.call_outcome)!==na.callOutcome){
        patch.call_outcome=na.callOutcome;
      }
      if(na.qboIds.length&&columns.has('qbo')&&clean(master.qbo).toLowerCase()!=='yes'){
        patch.qbo='Yes';
      }

      const keys=Object.keys(patch);
      if(keys.length){
        const setClause=keys.map(key=>key+'=?').join(',');
        await masterDb.prepare('UPDATE COE_MASTER SET '+setClause+' WHERE LOWER(TRIM(email_id))=?')
          .bind(...keys.map(key=>patch[key]),email).run();
        master={...master,...patch};
        masters.set(email,master);
        updatedRows++;
      }else{
        skippedRows++;
      }
    }else{
      const record=mapBridgeToMaster(row,na);
      const selected=Object.keys(record).filter(key=>columns.has(key));
      if(!selected.includes('email_id')) throw new Error('COE_MASTER schema does not expose email_id.');
      const placeholders=selected.map(()=>'?').join(',');
      const insertResult=await masterDb.prepare('INSERT INTO COE_MASTER('+selected.join(',')+') VALUES('+placeholders+')')
        .bind(...selected.map(key=>record[key])).run();
      const masterId=Number(insertResult?.meta?.last_row_id||0);
      if(!masterId) throw new Error('COE_MASTER insert did not return a record ID.');
      master={id:masterId,...record};
      masters.set(email,master);
      insertedRows++;
      wasInserted=true;
    }

    await reconcileUnusable(env,{
      email,
      emailDelivery:na.emailDelivery,
      callOutcome:na.callOutcome,
      bridgeRow:row,
      masterRow:master
    });

    if(na.emailIds.length) await deleteIds(masterDb,'Email_NA_DB',na.emailIds,'id');
    if(na.callIds.length) await deleteIds(masterDb,'Contact_NA_DB',na.callIds,'id');
    if(na.qboIds.length) await deleteIds(masterDb,'QBO_NA_DB',na.qboIds,'na_id');

    if(directoryEnabled&&(wasInserted||na.emailIds.length||na.callIds.length||na.qboIds.length)){
      await promoteDirectoryToMaster(env,email,master.id);
    }
  }

  const lastRowId=Number(rows.at(-1).bridge_rowid||afterRowId);
  const remaining=await countRemaining(bridge,{afterRowId:lastRowId,maxRowId});
  return{
    processedRows:rows.length,
    uniqueContacts:grouped.length,
    insertedRows,
    updatedRows,
    skippedRows,
    remaining:remaining>0,
    remainingRows:remaining,
    lastRowId
  };
}

export async function handleAuthorizedBridgeToMasterJob(message,env){
  const payload=message.payload||{};
  const preview=message.preview||{};
  const metadata=message.metadata||{};
  const jobId=metadata.jobId||'#COE_Data_Upsert_'+new Date().toISOString().slice(0,10)+'_bridge';

  if(clean(payload.workbookName)) throw permanent('Workbook-scoped Bridge_To_COE_Master runs are disabled in checkpoint mode.');
  await assertNoActiveBridgeMasterJob(env,jobId);

  const daily=await getDailyBridgeUsage(env,new Date(),jobId);
  const available=Math.max(0,DAILY_SOURCE_LIMIT-daily.used);
  if(Number(preview.totalRows||0)>available){
    throw permanent('Bridge_To_COE_Master daily 10,000-row allowance would be exceeded.');
  }

  await createCoeDataJob(env,{
    job_id:jobId,
    command:'BRIDGE_TO_COE_MASTER',
    requester_slack_id:message.userId,
    workbook_name:'',
    total_rows:preview.totalRows||0,
    matched_rows:(preview.appearanceUpdates||0)+(preview.unchanged||0),
    inserted_rows:0,
    updated_rows:0,
    estimated_write_units:preview.estimatedWrites||0,
    estimated_read_units:preview.estimatedReads||0,
    total_batches:preview.totalBatches||0,
    status:'AUTHORIZED'
  });

  const budget=await reserveCoeWriteBudget(env,{jobId,estimatedWrites:preview.estimatedWrites||0});
  if(!budget.allowed){
    await failCoeDataJob(env,jobId,'COE daily write budget would exceed the hard limit.');
    throw permanent('COE daily write budget would exceed the hard limit.');
  }

  const readBudget=await reserveCoeReadBudget(env,{jobId,estimatedReads:preview.estimatedReads||0});
  if(!readBudget.allowed){
    await failCoeDataJob(env,jobId,'COE daily read budget would exceed the 4M engineering ceiling.');
    throw permanent('COE daily read budget would exceed the 4M engineering ceiling.');
  }

  if(!Number(preview.totalRows||0)){
    await updateCoeDataJob(env,jobId,{status:'COMPLETED',completed_at:new Date().toISOString()});
    return{queued:false,jobId,empty:true};
  }

  await env.COE_CLEANER_PIPELINE.send({
    type:'BRIDGE_MASTER_BATCH',
    jobId,
    userId:message.userId,
    pendingId:message.pendingId,
    startRowId:Number(preview.startRowId||0),
    afterRowId:Number(preview.startRowId||0),
    maxRowId:Number(preview.maxRowId||0),
    totalRows:preview.totalRows||0,
    cycleRestarted:Boolean(preview.cycleRestarted)
  });

  await updateCoeDataJob(env,jobId,{status:'PROCESSING'});
  return{queued:true,jobId};
}

export async function handleBridgeMasterBatchMessage(message,env){
  try{
    const result=await processBridgeMasterBatch(env,message,{limit:batchSize(env)});
    const job=await getJob(env,message.jobId);
    const completedBatches=Number(job?.completed_batches||0)+(result.processedRows?1:0);

    await updateCoeDataJob(env,message.jobId,{
      inserted_rows:Number(job?.inserted_rows||0)+result.insertedRows,
      updated_rows:Number(job?.updated_rows||0)+result.updatedRows,
      skipped_rows:Number(job?.skipped_rows||0)+result.skippedRows,
      completed_batches:completedBatches,
      status:result.remaining?'PROCESSING':'COMPLETED',
      completed_at:result.remaining?'':new Date().toISOString()
    });

    if(result.remaining){
      await env.COE_CLEANER_PIPELINE.send({
        ...message,
        type:'BRIDGE_MASTER_BATCH',
        afterRowId:result.lastRowId
      });
    }else{
      await updateSyncState(env,{lastBridgeRowId:Number(message.maxRowId||result.lastRowId||0)});
      await sendCoeDataJobAuditDm(env,await getJob(env,message.jobId)).catch(()=>{});
    }

    return result;
  }catch(error){
    await failCoeDataJob(env,message.jobId,error).catch(()=>{});
    throw error;
  }
}

async function defaultReconcileUnusable(env,state){
  if(!state.emailDelivery&&!state.callOutcome) return;
  try{
    const mod=await import('../../../data/db/cleaner/outreachStore.js');
    if(typeof mod.reconcileUnusableForMaster==='function') await mod.reconcileUnusableForMaster(env,state);
  }catch(error){
    console.warn('Bridge->Master unusable reconciliation warning:',error);
  }
}

async function selectBridgeRows(db,{afterRowId=0,maxRowId=Number.MAX_SAFE_INTEGER,limit=1000}={}){
  const sql="SELECT rowid AS bridge_rowid,* FROM bridge_contacts WHERE rowid>? AND rowid<=? AND email_id IS NOT NULL AND TRIM(email_id)<>'' AND LOWER(TRIM(email_id)) NOT IN ('not found','n/a','na','none','null','unknown','not available') AND email_id LIKE '%@%.%' ORDER BY rowid LIMIT ?";
  const out=await db.prepare(sql)
    .bind(Number(afterRowId||0),Number(maxRowId||Number.MAX_SAFE_INTEGER),Math.max(1,Number(limit||1000))).all();
  return rowsOf(out);
}

function consolidateBridgeRows(rows){
  const map=new Map();
  for(const source of rows){
    const email=normalizeContactEmail(source.email_id);
    if(!email) continue;
    if(!map.has(email)){
      map.set(email,{email,row:{...source,email_id:email},sourceRows:1});
      continue;
    }
    const item=map.get(email);
    item.sourceRows++;
    item.row.tags=mergeListValues(item.row.tags,source.tags).value;
    item.row.appearances=mergeListValues(item.row.appearances,source.appearances).value;
  }
  return [...map.values()];
}

function mergeListValues(current,incoming){
  const values=splitAppearances(current);
  const seen=new Set(values.map(value=>value.toLowerCase()));
  let changed=false;
  for(const value of splitAppearances(incoming)){
    const key=value.toLowerCase();
    if(seen.has(key)) continue;
    seen.add(key);
    values.push(value);
    changed=true;
  }
  return{value:values.join(', '),changed};
}

async function loadMasterLegacy(env,emails){
  const db=requireInj(env),map=new Map();
  for(const chunk of chunks(emails,lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=chunk.map(()=>'?').join(',');
    const out=await db.prepare('SELECT * FROM COE_MASTER WHERE LOWER(TRIM(email_id)) IN ('+placeholders+')').bind(...chunk).all();
    for(const row of rowsOf(out)){
      const email=normalizeContactEmail(row.email_id);
      if(email&&!map.has(email)) map.set(email,row);
    }
  }
  return map;
}

async function loadNaMapLegacy(env,emails){
  const db=requireInj(env),map=new Map();
  for(const email of emails) map.set(email,emptyNa());
  for(const chunk of chunks(emails,lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=chunk.map(()=>'?').join(',');
    const emailOut=await db.prepare('SELECT id,LOWER(TRIM("Email Address")) AS email,"Email Delivery" AS status FROM Email_NA_DB WHERE LOWER(TRIM("Email Address")) IN ('+placeholders+') ORDER BY id').bind(...chunk).all();
    for(const row of rowsOf(emailOut)){const email=normalizeContactEmail(row.email);if(!email)continue;const item=map.get(email)||emptyNa();item.emailIds.push(row.id);if(clean(row.status))item.emailDelivery=clean(row.status);map.set(email,item);}
    const callOut=await db.prepare('SELECT id,LOWER(TRIM("Email Address")) AS email,"Call Outcome" AS status FROM Contact_NA_DB WHERE LOWER(TRIM("Email Address")) IN ('+placeholders+') ORDER BY id').bind(...chunk).all();
    for(const row of rowsOf(callOut)){const email=normalizeContactEmail(row.email);if(!email)continue;const item=map.get(email)||emptyNa();item.callIds.push(row.id);if(clean(row.status))item.callOutcome=clean(row.status);map.set(email,item);}
  }
  return map;
}

async function countNaMatchesLegacy(env,emails){
  const map=await loadNaMapLegacy(env,emails);
  let email=0,call=0;
  for(const item of map.values()){email+=item.emailIds.length;call+=item.callIds.length;}
  return{email,call,qbo:0};
}

async function loadMasterFromDirectory(env,directory){
  const db=requireInj(env);
  const ids=[...new Set([...directory.values()].flatMap(item=>item?.locations?.CM||[]).map(Number).filter(Number.isFinite))];
  const byId=new Map();
  for(const chunk of chunks(ids,lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=chunk.map(()=>'?').join(',');
    const out=await db.prepare('SELECT * FROM COE_MASTER WHERE id IN ('+placeholders+')').bind(...chunk).all();
    for(const row of rowsOf(out)) byId.set(Number(row.id),row);
  }
  const map=new Map();
  for(const [email,item] of directory){
    for(const id of item?.locations?.CM||[]){
      const row=byId.get(Number(id));
      if(row){map.set(email,row);break;}
    }
  }
  return map;
}

async function loadNaMapFromDirectory(env,directory){
  const db=requireInj(env);
  const map=new Map();
  const emailIds=[];
  const callIds=[];

  for(const [email,item] of directory){
    map.set(email,{
      emailDelivery:'',
      callOutcome:'',
      emailIds:[...(item?.locations?.END||[])],
      callIds:[...(item?.locations?.CND||[])],
      qboIds:[...(item?.locations?.QND||[])]
    });
    emailIds.push(...(item?.locations?.END||[]));
    callIds.push(...(item?.locations?.CND||[]));
  }

  const emailStatus=new Map();
  for(const chunk of chunks([...new Set(emailIds)],lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=chunk.map(()=>'?').join(',');
    const out=await db.prepare('SELECT id,"Email Delivery" AS status FROM Email_NA_DB WHERE id IN ('+placeholders+')').bind(...chunk).all();
    for(const row of rowsOf(out)) emailStatus.set(Number(row.id),clean(row.status));
  }

  const callStatus=new Map();
  for(const chunk of chunks([...new Set(callIds)],lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=chunk.map(()=>'?').join(',');
    const out=await db.prepare('SELECT id,"Call Outcome" AS status FROM Contact_NA_DB WHERE id IN ('+placeholders+')').bind(...chunk).all();
    for(const row of rowsOf(out)) callStatus.set(Number(row.id),clean(row.status));
  }

  for(const item of map.values()){
    for(const id of item.emailIds){const status=emailStatus.get(Number(id));if(status)item.emailDelivery=status;}
    for(const id of item.callIds){const status=callStatus.get(Number(id));if(status)item.callOutcome=status;}
  }
  return map;
}

async function countNaMatchesFromDirectory(directory){
  let email=0,call=0,qbo=0;
  for(const item of directory.values()){
    email+=(item?.locations?.END||[]).length;
    call+=(item?.locations?.CND||[]).length;
    qbo+=(item?.locations?.QND||[]).length;
  }
  return{email,call,qbo};
}

function emptyNa(){
  return{emailDelivery:'',callOutcome:'',emailIds:[],callIds:[],qboIds:[]};
}

async function masterColumns(db){
  const out=await db.prepare("PRAGMA table_info('COE_MASTER')").all();
  return new Set(rowsOf(out).map(row=>String(row.name||'').trim()).filter(Boolean));
}

function mapBridgeToMaster(row,na){
  return{
    company_name:clean(row.company_name),
    industry:clean(row.industry),
    first_name:clean(row.first_name),
    last_name:clean(row.last_name),
    email_id:normalizeContactEmail(row.email_id),
    job_title:clean(row.job_title),
    contact_phone:clean(row.contact_phone),
    extension:clean(row.extension),
    company_phone:clean(row.company_phone),
    linkedin_url:clean(row.linkedin_url),
    company_domain:clean(row.company_domain_name),
    company_domain_name:clean(row.company_domain_name),
    state:clean(row.state),
    country:clean(row.country),
    time_zone:clean(row.time_zone),
    client:clean(row.client),
    tags:clean(row.tags),
    product:clean(row.product),
    appearances:clean(row.appearances),
    qbo:na.qboIds.length?'Yes':'',
    email_delivery:clean(na.emailDelivery),
    call_outcome:clean(na.callOutcome)
  };
}

async function deleteIds(db,table,ids,idColumn='id'){
  if(!['id','na_id'].includes(idColumn)) throw new Error('Unsafe ID column.');
  for(const chunk of chunks(ids,80)){
    const placeholders=chunk.map(()=>'?').join(',');
    await db.prepare('DELETE FROM '+table+' WHERE '+idColumn+' IN ('+placeholders+')').bind(...chunk).run();
  }
}

async function countRemaining(db,{afterRowId,maxRowId}){
  const sql="SELECT COUNT(*) AS c FROM bridge_contacts WHERE rowid>? AND rowid<=? AND email_id IS NOT NULL AND TRIM(email_id)<>'' AND LOWER(TRIM(email_id)) NOT IN ('not found','n/a','na','none','null','unknown','not available') AND email_id LIKE '%@%.%'";
  const row=await db.prepare(sql).bind(Number(afterRowId||0),Number(maxRowId||0)).first();
  return Number(row?.c||0);
}

async function getSyncState(env){
  const db=requireCleaner(env);
  try{
    const row=await db.prepare('SELECT last_bridge_rowid,updated_at FROM coe_bridge_master_sync_state WHERE state_key=?')
      .bind(SYNC_STATE_KEY).first();
    return row||{last_bridge_rowid:0,updated_at:''};
  }catch(error){
    if(!isMissingTable(error,'coe_bridge_master_sync_state')) throw error;
    await ensureSyncStateTable(db);
    return{last_bridge_rowid:0,updated_at:''};
  }
}

async function updateSyncState(env,{lastBridgeRowId}={}){
  const db=requireCleaner(env);
  const now=new Date().toISOString();
  const sql='INSERT INTO coe_bridge_master_sync_state(state_key,last_bridge_rowid,updated_at) VALUES(?,?,?) ON CONFLICT(state_key) DO UPDATE SET last_bridge_rowid=excluded.last_bridge_rowid,updated_at=excluded.updated_at';
  try{
    await db.prepare(sql).bind(SYNC_STATE_KEY,Math.max(0,Number(lastBridgeRowId||0)),now).run();
  }catch(error){
    if(!isMissingTable(error,'coe_bridge_master_sync_state')) throw error;
    await ensureSyncStateTable(db);
    await db.prepare(sql).bind(SYNC_STATE_KEY,Math.max(0,Number(lastBridgeRowId||0)),now).run();
  }
}

async function ensureSyncStateTable(db){
  await db.prepare('CREATE TABLE IF NOT EXISTS coe_bridge_master_sync_state (state_key TEXT PRIMARY KEY,last_bridge_rowid INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL)').run();
  await db.prepare('INSERT INTO coe_bridge_master_sync_state(state_key,last_bridge_rowid,updated_at) VALUES(?,?,?) ON CONFLICT(state_key) DO NOTHING')
    .bind(SYNC_STATE_KEY,0,new Date().toISOString()).run();
}

function isMissingTable(error,table){
  const message=String(error?.message||error||'').toLowerCase();
  return message.includes('no such table')&&message.includes(String(table||'').toLowerCase());
}

async function getDailyBridgeUsage(env,now=new Date(),excludeJobId=''){
  const day=now.toISOString().slice(0,10);
  const db=requireCleaner(env);
  const sql="SELECT COALESCE(SUM(total_rows),0) AS used FROM coe_data_jobs WHERE command='BRIDGE_TO_COE_MASTER' AND substr(created_at,1,10)=? AND status<>'CANCELLED' AND job_id<>?";
  const row=await db.prepare(sql).bind(day,clean(excludeJobId)).first();
  return{day,used:Math.max(0,Number(row?.used||0))};
}

async function assertNoActiveBridgeMasterJob(env,excludeJobId=''){
  const sql="SELECT job_id FROM coe_data_jobs WHERE command='BRIDGE_TO_COE_MASTER' AND status IN ('AUTHORIZED','PROCESSING') AND job_id<>? LIMIT 1";
  const row=await requireCleaner(env).prepare(sql).bind(clean(excludeJobId)).first();
  if(row?.job_id) throw new Error('Bridge_To_COE_Master job '+row.job_id+' is already running. Wait for it to finish before starting another.');
}

function emptyPreview({dailyUsed=0,dailyRemaining=0,checkpointRowId=0}={}){
  const cursor=Number(checkpointRowId||0);
  return{
    totalRows:0,
    uniqueContacts:0,
    duplicateSourceRows:0,
    newMaster:0,
    appearanceUpdates:0,
    unchanged:0,
    naEmailMatches:0,
    naCallMatches:0,
    naQboMatches:0,
    estimatedWrites:0,
    estimatedReads:0,
    startRowId:cursor,
    maxRowId:cursor,
    checkpointRowId:cursor,
    cycleRestarted:false,
    dailyLimit:DAILY_SOURCE_LIMIT,
    dailyUsed,
    dailyRemainingBefore:dailyRemaining,
    dailyRemainingAfter:dailyRemaining,
    totalBatches:0
  };
}

async function getJob(env,id){
  return env.COE_CLEANER_DB.prepare('SELECT * FROM coe_data_jobs WHERE job_id=?').bind(id).first();
}

function requireCleaner(env){
  if(!env?.COE_CLEANER_DB) throw new Error('COE_CLEANER_DB is required.');
  return env.COE_CLEANER_DB;
}

function requireInj(env){
  if(!env?.CHUCK_DATA_DB) throw new Error('CHUCK_DATA_DB is required.');
  return env.CHUCK_DATA_DB;
}

function rowsOf(value){
  return Array.isArray(value)?value:(value?.results||[]);
}

function chunks(values,size){
  const out=[];
  for(let index=0;index<values.length;index+=size) out.push(values.slice(index,index+size));
  return out;
}

function clean(value){
  return String(value??'').trim();
}

function batchSize(env){
  const value=Number.parseInt(String(env?.COE_DATA_BATCH_SIZE||1000),10);
  return Number.isFinite(value)&&value>0?Math.min(1000,value):1000;
}

function lookupChunk(env){
  const value=Number.parseInt(String(env?.COE_DATA_LOOKUP_CHUNK||80),10);
  return Number.isFinite(value)&&value>0&&value<=90?value:80;
}

function permanent(message){
  const error=new Error(message);
  error.permanent=true;
  return error;
}
