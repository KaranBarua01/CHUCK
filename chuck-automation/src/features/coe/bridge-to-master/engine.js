import { normalizeContactEmail, splitAppearances } from '../data/contactIdentity.js';
import { createCoeDataJob, reserveCoeWriteBudget, reserveCoeReadBudget, updateCoeDataJob, failCoeDataJob } from '../data/jobStore.js';
import { sendCoeDataJobAuditDm } from '../data/auditDm.js';
import { deletePendingCoeDataAction } from '../data/authState.js';

// Bound one approved job, never the number of jobs or source rows per day.
export const MAX_SOURCE_ROWS_PER_JOB = 10000;
const SYNC_STATE_KEY = 'bridge_to_coe_master';
const BRIDGE_FIELDS=["bridge_id","workbook_name","company_name","industry","first_name","last_name","email_id","job_title","contact_phone","extension","company_phone","linkedin_url","company_domain_name","state","country","time_zone","client","tags","product","appearances"];
export const bridgePendingOnly=env=>String(env?.BRIDGE_MASTER_PENDING_ONLY_ENABLED||'')==='true';
const sourceSnapshot=row=>[Number(row.bridge_rowid),...BRIDGE_FIELDS.map(k=>row[k]??null)];
async function sourceFingerprint(rows){
  const bytes=new TextEncoder().encode(JSON.stringify(rows.map(sourceSnapshot)));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
}

export function buildBridgeBatches(totalRows,batchSize=1000){
  const total=Math.max(0,Number(totalRows||0));
  const size=Math.max(1,Math.min(1000,Number(batchSize||1000)));
  if(total>MAX_SOURCE_ROWS_PER_JOB) throw new Error('Bridge_To_COE_Master accepts at most 10,000 source rows per approved job.');
  const out=[];
  for(let left=total;left>0;left-=size) out.push(Math.min(size,left));
  return out;
}

export async function previewBridgeToMaster(env,{workbookName='',limit=MAX_SOURCE_ROWS_PER_JOB,now=new Date()}={}){
  if(clean(workbookName)) throw new Error('Bridge_To_COE_Master uses one global Bridge cursor. Workbook-scoped runs are disabled.');
  await assertNoActiveBridgeMasterJob(env);

  const bridge=requireCleaner(env);
  const state=await getSyncState(env);
  const daily=await getDailyBridgeUsage(env,now);
  // Daily usage is informational and prevents repeated full Bridge cycles on the same UTC day.
  // The next cursor window remains available even after previous jobs have processed 10,000+ rows.
  const rawLimit=Number(limit);
  const requested=Number.isFinite(rawLimit)&&rawLimit>0?Math.min(MAX_SOURCE_ROWS_PER_JOB,Math.max(1,Math.trunc(rawLimit))):MAX_SOURCE_ROWS_PER_JOB;
  const pendingOnly=bridgePendingOnly(env);
  let startRowId=pendingOnly?0:Number(state.last_bridge_rowid||0);
  let cycleRestarted=false;
  let rows=await selectBridgeRows(bridge,{afterRowId:startRowId,limit:requested,pendingOnly});

  if(!pendingOnly&&!rows.length&&startRowId>0){
    if(daily.used>0) return emptyPreview({dailyUsed:daily.used,checkpointRowId:startRowId});
    startRowId=0;
    cycleRestarted=true;
    rows=await selectBridgeRows(bridge,{afterRowId:0,limit:requested});
  }

  const grouped=consolidateBridgeRows(rows);
  const emails=grouped.map(item=>item.email);
  const [masters,columns,na]=await Promise.all([
    loadMaster(env,emails),
    masterColumns(requireInj(env)),
    countNaMatches(env,emails)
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
  const estimatedWrites=newMaster+appearanceUpdates+duplicateSourceRows+na.email+na.call+Math.max(2,totalBatches+2)+(pendingOnly?2*rows.length+3*(na.email+na.call):0);

  return{
    totalRows:rows.length,
    uniqueContacts:grouped.length,
    duplicateSourceRows,
    newMaster,
    appearanceUpdates,
    unchanged,
    naEmailMatches:na.email,
    naCallMatches:na.call,
    estimatedWrites,
    estimatedReads:rows.length+emails.length+masters.size+na.email+na.call+(pendingOnly?100*(na.email+na.call):0),
    pendingOnly,
    pendingFingerprint:pendingOnly?await sourceFingerprint(rows):null,
    startRowId,
    maxRowId:rows.length?Number(rows.at(-1).bridge_rowid):startRowId,
    checkpointRowId:Number(state.last_bridge_rowid||0),
    cycleRestarted,
    sourceRowsPerJobLimit:MAX_SOURCE_ROWS_PER_JOB,
    dailyLimit:null,
    dailyUsed:daily.used,
    dailyRemainingBefore:null,
    dailyRemainingAfter:null,
    totalBatches
  };
}

export async function prepareBridgeMasterBatch(env,job={},options={}){
  const bridge=requireCleaner(env);
  const masterDb=requireInj(env);
  const limit=Math.max(1,Math.min(1000,Number(options.limit||batchSize(env))));
  const maxRowId=Number(job.maxRowId||options.maxRowId||0);
  const afterRowId=Number(job.afterRowId??job.startRowId??options.afterRowId??0);

  if(!maxRowId||maxRowId<=afterRowId){
    return{rows:[],afterRowId,maxRowId,limit,estimatedWrites:0,estimatedReads:0};
  }

  const pendingOnly=bridgePendingOnly(env);
  const rows=await selectBridgeRows(bridge,{afterRowId,maxRowId,limit,pendingOnly});
  if(!rows.length){
    return{rows:[],afterRowId,maxRowId,limit,estimatedWrites:0,estimatedReads:0};
  }

  const grouped=consolidateBridgeRows(rows);
  const emails=grouped.map(item=>item.email);
  const [masters,columns,naMap]=await Promise.all([
    loadMaster(env,emails),
    masterColumns(masterDb),
    loadNaMap(env,emails)
  ]);

  // Reserve estimated resources before applying changes. Actual D1 billing
  // also includes index maintenance, grid reads and retry overhead.
  let writes=4+(pendingOnly?2*rows.length:0),reads=rows.length+emails.length+masters.size+(pendingOnly?rows.length:0);
  for(const group of grouped){
    const master=masters.get(group.email),na=naMap.get(group.email)||emptyNa();
    const changed=!master||
      (columns.has('tags')&&mergeListValues(master.tags,group.row.tags).changed)||
      (columns.has('appearances')&&mergeListValues(master.appearances,group.row.appearances).changed)||
      (na.emailDelivery&&columns.has('email_delivery')&&clean(master.email_delivery)!==na.emailDelivery)||
      (na.callOutcome&&columns.has('call_outcome')&&clean(master.call_outcome)!==na.callOutcome);
    if(changed)writes++;
    const pending=na.emailIds.length+na.callIds.length;
    if(pending){writes+=pending+3;reads+=pending+100;}
  }
  return {rows,grouped,masters,columns,naMap,afterRowId,maxRowId,limit,pendingOnly,estimatedWrites:writes,estimatedReads:reads};
}

export async function processBridgeMasterBatch(env,job={},options={}){
  const bridge=requireCleaner(env),masterDb=requireInj(env);
  const plan=options.prepared||await prepareBridgeMasterBatch(env,job,options);
  const {rows,grouped,masters,columns,naMap,afterRowId,maxRowId,limit,pendingOnly}=plan;
  if(!rows.length)return{processedRows:0,uniqueContacts:0,insertedRows:0,updatedRows:0,skippedRows:0,remaining:false,lastRowId:afterRowId};
  let insertedRows=0;
  let updatedRows=0;
  let skippedRows=0;
  const reconcileUnusable=options.reconcileUnusable||defaultReconcileUnusable;
  const writes=[],pending=[];

  for(const group of grouped){
    const email=group.email;
    const row=group.row;
    const na=naMap.get(email)||emptyNa();
    let master=masters.get(email)||null;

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

      const keys=Object.keys(patch);
      if(keys.length){
        const setClause=keys.map(key=>key+'=?').join(',');
        writes.push(masterDb.prepare('UPDATE COE_MASTER SET '+setClause+' WHERE LOWER(TRIM(email_id))=?')
          .bind(...keys.map(key=>patch[key]),email));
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
      writes.push(masterDb.prepare('INSERT INTO COE_MASTER('+selected.join(',')+') VALUES('+placeholders+')')
        .bind(...selected.map(key=>record[key])));
      master={...record};
      masters.set(email,master);
      insertedRows++;
    }

    if(na.emailIds.length||na.callIds.length||options.reconcileUnusable)pending.push({email,row,master,na});
  }
  // D1 batches execute sequential SQL within one remote database request.
  // No blanket parallel writes; preserve existing single-consumer ordering.
  await executeWrites(masterDb,writes);
  for(const {email,row,master,na} of pending){
    await reconcileUnusable(env,{email,emailDelivery:na.emailDelivery,callOutcome:na.callOutcome,bridgeRow:row,masterRow:master});
    // Do not delete pending source outcomes when grid reconciliation fails.
    if(na.emailIds.length) await deleteIds(masterDb,'Email_NA_DB',na.emailIds);
    if(na.callIds.length) await deleteIds(masterDb,'Contact_NA_DB',na.callIds);
  }

  // Mark only valid rows with an unchanged source snapshot, after all Master
  // writes, required removal-grid reconciliation and NA deletion succeed.
  // Invalid addresses and concurrent modifications remain pending.
  const markedRows=pendingOnly?await markBridgeRowsProcessed(bridge,rows.filter(row=>normalizeContactEmail(row.email_id))):0;
  const lastRowId=Number(rows.at(-1).bridge_rowid||afterRowId);
  const remaining=options.fastRemaining?(rows.length>=limit&&lastRowId<maxRowId?1:0):await countRemaining(bridge,{afterRowId:lastRowId,maxRowId,pendingOnly});
  return{
    processedRows:rows.length,
    markedRows,
    uniqueContacts:grouped.length,
    insertedRows,
    updatedRows,
    skippedRows,
    remaining:remaining>0,
    remainingRows:remaining,
    lastRowId
  };
}

async function markBridgeRowsProcessed(db,rows){
  let marked=0;
  const comparisons=BRIDGE_FIELDS.map((name,i)=>'bc."'+name+'" IS json_extract(j.value,\'$['+(i+1)+']\')').join(' AND ');
  const sql="UPDATE bridge_contacts SET processed=1 WHERE processed=0 AND rowid IN (SELECT bc.rowid FROM json_each(?) j JOIN bridge_contacts bc ON bc.rowid=CAST(json_extract(j.value,'$[0]') AS INTEGER) WHERE "+comparisons+")";
  // Single JSON parameter per statement, bounded payload, indexed rowid joins.
  let payload=[],bytes=0;
  const flush=async()=>{
    if(!payload.length)return;
    const result=await db.prepare(sql).bind(JSON.stringify(payload)).run();
    marked+=Number(result?.meta?.changes||0);payload=[];bytes=0;
  };
  for(const row of rows){
    const snapshot=sourceSnapshot(row),size=JSON.stringify(snapshot).length*3+1;
    if(payload.length>=100||bytes+size>80000)await flush();
    payload.push(snapshot);bytes+=size;
  }
  await flush();
  return marked;
}

async function executeWrites(db,statements){
  for(const group of chunks(statements,50)){
    if(typeof db.batch==='function')await db.batch(group);
    else for(const statement of group)await statement.run();
  }
}

export async function handleAuthorizedBridgeToMasterJob(message,env){
  const payload=message.payload||{};
  const preview=message.preview||{};
  const metadata=message.metadata||{};
  const jobId=metadata.jobId||'#COE_Data_Upsert_'+new Date().toISOString().slice(0,10)+'_bridge';

  if(clean(payload.workbookName)) throw permanent('Workbook-scoped Bridge_To_COE_Master runs are disabled in checkpoint mode.');
  await assertNoActiveBridgeMasterJob(env,jobId);

  const total=Number(preview.totalRows||0);
  if(!Number.isSafeInteger(total)||total<0||total>MAX_SOURCE_ROWS_PER_JOB){
    throw permanent('Bridge_To_COE_Master preview exceeds the safe per-job source window. Request a new preview.');
  }
  const pendingOnly=bridgePendingOnly(env);
  if(pendingOnly){
    const start=Number(preview.startRowId),end=Number(preview.maxRowId);
    if(preview.pendingOnly!==true||start!==0||!Number.isSafeInteger(end)||end<0||!preview.pendingFingerprint){
      throw permanent('Bridge pending-only mode changed. Request a fresh preview.');
    }
    const selected=total?await selectBridgeRows(requireCleaner(env),{afterRowId:0,maxRowId:end,limit:total+1,pendingOnly:true}):[];
    if(selected.length!==total||await sourceFingerprint(selected)!==preview.pendingFingerprint){
      throw permanent('Bridge preview is stale; pending source records changed. Request a fresh preview.');
    }
  }else if(total){
    const state=await getSyncState(env);
    const checkpoint=Number(state.last_bridge_rowid||0);
    const start=Number(preview.startRowId),end=Number(preview.maxRowId);
    if(Number(preview.checkpointRowId)!==checkpoint||
       !Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||
       (preview.cycleRestarted?start!==0:start!==checkpoint)){
      throw permanent('Bridge_To_COE_Master preview is stale or invalid. Request a fresh preview from the current cursor.');
    }
    // Preserve the existing once-per-UTC-day full-cycle restart behavior.
    if(preview.cycleRestarted&&(await getDailyBridgeUsage(env,new Date(),jobId)).used>0){
      throw permanent('Bridge_To_COE_Master already used the daily full-cycle restart opportunity. Request a fresh preview.');
    }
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
    coeDataJobId:jobId,
    pendingOnly,
    userId:message.userId,
    pendingId:message.pendingId,
    startRowId:Number(preview.startRowId||0),
    afterRowId:Number(preview.startRowId||0),
    maxRowId:Number(preview.maxRowId||0),
    totalRows:preview.totalRows||0,
    cycleRestarted:Boolean(preview.cycleRestarted)
  });

  await updateCoeDataJob(env,jobId,{status:'PROCESSING'});
  await deletePendingCoeDataAction(env,message.pendingId).catch(()=>{});
  return{queued:true,jobId};
}

export async function handleBridgeMasterBatchMessage(message,env){
  try{
    if(bridgePendingOnly(env)){
      const current=await getJob(env,message.jobId);
      if(!current||!['AUTHORIZED','PROCESSING'].includes(current.status))return {ignored:true,status:current?.status||'MISSING'};
      if(message.pendingOnly!==true)throw permanent('Old Bridge queue message; request a fresh preview.');
    }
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
      await updateSyncState(env,{lastBridgeRowId:bridgePendingOnly(env)?Math.max(Number((await getSyncState(env)).last_bridge_rowid||0),Number(message.maxRowId||result.lastRowId||0)):Number(message.maxRowId||result.lastRowId||0)});
      await sendCoeDataJobAuditDm(env,await getJob(env,message.jobId)).catch(()=>{});
    }

    return result;
  }catch(error){
    if(!bridgePendingOnly(env))await failCoeDataJob(env,message.jobId,error).catch(()=>{});
    // Pending-mode queue retains PROCESSING during transient retries; the
    // existing queue's terminal failure handler uses coeDataJobId.
    throw error;
  }
}

async function defaultReconcileUnusable(env,state){
  if(!state.emailDelivery&&!state.callOutcome)return;
  const mod=await import('../../../data/db/cleaner/outreachStore.js');
  if(typeof mod.reconcileUnusableForMaster!=='function')throw new Error('Bridge Master removal reconciliation unavailable.');
  await mod.reconcileUnusableForMaster(env,state);
}

async function selectBridgeRows(db,{afterRowId=0,maxRowId=Number.MAX_SAFE_INTEGER,limit=1000,pendingOnly=false}={}){
  const sql="SELECT rowid AS bridge_rowid,* FROM bridge_contacts WHERE "+(pendingOnly?"processed=0 AND ":"")+"rowid>? AND rowid<=? AND email_id IS NOT NULL AND TRIM(email_id)<>'' AND LOWER(TRIM(email_id)) NOT IN ('not found','n/a','na','none','null','unknown','not available') AND email_id LIKE '%@%.%' ORDER BY rowid LIMIT ?";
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

async function loadMaster(env,emails){
  const db=requireInj(env);
  const map=new Map();
  for(const chunk of chunks(emails,bridgePendingOnly(env)?500:lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=bridgePendingOnly(env)?'SELECT value FROM json_each(?)':chunk.map(()=>'?').join(',');
    const params=bridgePendingOnly(env)?[JSON.stringify(chunk)]:chunk;
    const out=await db.prepare('SELECT * FROM COE_MASTER WHERE LOWER(TRIM(email_id)) IN ('+placeholders+')')
      .bind(...params).all();
    for(const row of rowsOf(out)){
      const email=normalizeContactEmail(row.email_id);
      if(email&&!map.has(email)) map.set(email,row);
    }
  }
  return map;
}

async function loadNaMap(env,emails){
  const db=requireInj(env);
  const map=new Map();
  for(const email of emails) map.set(email,emptyNa());

  for(const chunk of chunks(emails,bridgePendingOnly(env)?500:lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=bridgePendingOnly(env)?'SELECT value FROM json_each(?)':chunk.map(()=>'?').join(',');
    const params=bridgePendingOnly(env)?[JSON.stringify(chunk)]:chunk;

    const emailSql='SELECT id,LOWER(TRIM("Email Address")) AS email,"Email Delivery" AS status FROM Email_NA_DB WHERE LOWER(TRIM("Email Address")) IN ('+placeholders+') ORDER BY id';
    const emailOut=await db.prepare(emailSql).bind(...params).all();
    for(const row of rowsOf(emailOut)){
      const email=normalizeContactEmail(row.email);
      if(!email) continue;
      const item=map.get(email)||emptyNa();
      item.emailIds.push(row.id);
      if(clean(row.status)) item.emailDelivery=clean(row.status);
      map.set(email,item);
    }

    const callSql='SELECT id,LOWER(TRIM("Email Address")) AS email,"Call Outcome" AS status FROM Contact_NA_DB WHERE LOWER(TRIM("Email Address")) IN ('+placeholders+') ORDER BY id';
    const callOut=await db.prepare(callSql).bind(...params).all();
    for(const row of rowsOf(callOut)){
      const email=normalizeContactEmail(row.email);
      if(!email) continue;
      const item=map.get(email)||emptyNa();
      item.callIds.push(row.id);
      if(clean(row.status)) item.callOutcome=clean(row.status);
      map.set(email,item);
    }
  }

  return map;
}

async function countNaMatches(env,emails){
  const map=await loadNaMap(env,emails);
  let email=0;
  let call=0;
  for(const item of map.values()){
    email+=item.emailIds.length;
    call+=item.callIds.length;
  }
  return{email,call};
}

function emptyNa(){
  return{emailDelivery:'',callOutcome:'',emailIds:[],callIds:[]};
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
    email_delivery:clean(na.emailDelivery),
    call_outcome:clean(na.callOutcome)
  };
}

async function deleteIds(db,table,ids){
  for(const chunk of chunks(ids,80)){
    const placeholders=chunk.map(()=>'?').join(',');
    await db.prepare('DELETE FROM '+table+' WHERE id IN ('+placeholders+')').bind(...chunk).run();
  }
}

async function countRemaining(db,{afterRowId,maxRowId,pendingOnly=false}){
  const sql="SELECT COUNT(*) AS c FROM bridge_contacts WHERE "+(pendingOnly?"processed=0 AND ":"")+"rowid>? AND rowid<=? AND email_id IS NOT NULL AND TRIM(email_id)<>'' AND LOWER(TRIM(email_id)) NOT IN ('not found','n/a','na','none','null','unknown','not available') AND email_id LIKE '%@%.%'";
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

function emptyPreview({dailyUsed=0,checkpointRowId=0}={}){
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
    estimatedWrites:0,
    estimatedReads:0,
    startRowId:cursor,
    maxRowId:cursor,
    checkpointRowId:cursor,
    cycleRestarted:false,
    sourceRowsPerJobLimit:MAX_SOURCE_ROWS_PER_JOB,
    dailyLimit:null,
    dailyUsed,
    dailyRemainingBefore:null,
    dailyRemainingAfter:null,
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
