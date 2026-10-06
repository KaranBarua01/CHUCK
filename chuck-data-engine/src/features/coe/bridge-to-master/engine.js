import { normalizeContactEmail, splitAppearances, serializeAppearances } from '../data/contactIdentity.js';
import { createCoeDataJob, reserveCoeWriteBudget, reserveCoeReadBudget, updateCoeDataJob, failCoeDataJob } from '../data/jobStore.js';
import { sendCoeDataJobAuditDm } from '../data/auditDm.js';
import { lookupDirectoryLeads, promoteDirectoryToMasterBulk } from '../../../data/emailDirectory.js';

const DAILY_SOURCE_LIMIT = 10000;
const BRIDGE_SLICE_ROWS = 100;
const BRIDGE_MANIFEST_VERSION = 1;
const SYNC_STATE_KEY = 'bridge_to_coe_master';
const BRIDGE_PHASE_PREPARE = 'PREPARE';
const BRIDGE_PHASE_MASTER = 'MASTER';
const BRIDGE_PHASE_DIRECTORY = 'DIRECTORY';
const BRIDGE_PHASE_FINALIZE = 'FINALIZE';

export function buildBridgeBatches(totalRows,batchSize=BRIDGE_SLICE_ROWS){
  const total=Math.max(0,Number(totalRows||0));
  const size=Math.max(1,Math.min(BRIDGE_SLICE_ROWS,Number(batchSize||BRIDGE_SLICE_ROWS)));
  if(total>DAILY_SOURCE_LIMIT) throw new Error('Bridge_To_COE_Master accepts at most 10,000 source rows per daily run.');
  const out=[];
  for(let left=total;left>0;left-=size) out.push(Math.min(size,left));
  return out;
}

export async function previewBridgeToMaster(env,{workbookName='',limit=DAILY_SOURCE_LIMIT,jobId='',now=new Date()}={}){
  if(clean(workbookName)) throw new Error('Bridge_To_COE_Master uses one global Bridge cursor. Workbook-scoped runs are disabled.');
  const manifestJobId=clean(jobId);
  if(!manifestJobId) throw new Error('Bridge_To_COE_Master preview requires a jobId so the selected source rows can be snapshotted once.');

  const bridge=requireCleaner(env);
  await ensureBridgeManifestTables(bridge);
  await ensureSyncStateTable(bridge);
  await assertBridgeLookupIndexes(env);
  await assertNoActiveBridgeMasterJob(env);
  const state=await getSyncState(env);
  const daily=await getDailyBridgeUsage(env,now);
  const dailyRemaining=Math.max(0,DAILY_SOURCE_LIMIT-daily.used);
  if(dailyRemaining<=0) return emptyPreview({dailyUsed:daily.used,dailyRemaining:0,checkpointRowId:state.last_bridge_rowid});

  const requested=Math.min(DAILY_SOURCE_LIMIT,Math.max(1,Number(limit||DAILY_SOURCE_LIMIT)),dailyRemaining);
  const startRowId=0;
  const cycleRestarted=false;
  const rows=await selectBridgeRows(bridge,{afterRowId:0,limit:requested});
  if(!rows.length){
    return emptyPreview({dailyUsed:daily.used,dailyRemaining,checkpointRowId:state.last_bridge_rowid});
  }

  const grouped=consolidateBridgeRows(rows);
  const emails=grouped.map(item=>item.email);
  const directory=await loadBridgeDirectory(env,emails);
  const [masters,columns,naMap]=await Promise.all([
    loadMasterFromDirectory(env,directory),
    masterColumns(requireInj(env)),
    loadNaMapFromDirectory(env,directory)
  ]);
  const na=countNaMatchesFromMap(naMap);

  let newMaster=0;
  let appearanceUpdates=0;
  let unchanged=0;
  for(const group of grouped){
    const master=masters.get(group.email);
    if(!master){newMaster++;continue;}
    const appearanceChanged=columns.has('appearances')&&mergeListValues(master.appearances,group.row.appearances).changed;
    if(appearanceChanged) appearanceUpdates++;
    else unchanged++;
  }

  const sliceRows=bridgeSliceSize(env);
  const totalBatches=buildBridgeBatches(rows.length,sliceRows).length;
  const duplicateSourceRows=Math.max(0,rows.length-grouped.length);
  const maxRowId=rows.length?Number(rows.at(-1).bridge_rowid):startRowId;
  await persistBridgeManifest(bridge,{
    jobId:manifestJobId,
    rows,
    startRowId,
    maxRowId,
    sliceRows,
    now
  });
  const manifestWriteUnits=totalBatches+1;
  const manifestCleanupWriteUnits=totalBatches+1;
  const estimatedWrites=newMaster+appearanceUpdates+duplicateSourceRows+na.email+na.call+na.qbo+manifestWriteUnits+manifestCleanupWriteUnits+4;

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
    estimatedReads:rows.length+(Math.ceil(Math.max(1,emails.length)/lookupChunk(env))*4)+masters.size+na.email+na.call+na.qbo+totalBatches+6,
    startRowId,
    maxRowId,
    checkpointRowId:Number(state.last_bridge_rowid||0),
    cycleRestarted,
    dailyLimit:DAILY_SOURCE_LIMIT,
    dailyUsed:daily.used,
    dailyRemainingBefore:dailyRemaining,
    dailyRemainingAfter:Math.max(0,dailyRemaining-rows.length),
    totalBatches,
    sliceRows,
    manifestVersion:BRIDGE_MANIFEST_VERSION
  };
}

export async function processBridgeMasterBatch(env,job={},options={}){
  const masterDb=requireInj(env);
  await assertBridgeLookupIndexes(env);
  const suppliedRows=Array.isArray(options.rows)?options.rows:null;
  let rows=suppliedRows;
  let lastRowId=Number(job.afterRowId??job.startRowId??options.afterRowId??0);
  let remaining=false;

  if(!rows){
    const bridge=requireCleaner(env);
    const limit=Math.max(1,Math.min(BRIDGE_SLICE_ROWS,Number(options.limit||bridgeSliceSize(env))));
    const maxRowId=Number(job.maxRowId||options.maxRowId||0);
    const afterRowId=Number(job.afterRowId??job.startRowId??options.afterRowId??0);
    if(!maxRowId||maxRowId<=afterRowId){
      return{processedRows:0,uniqueContacts:0,insertedRows:0,updatedRows:0,skippedRows:0,remaining:false,lastRowId:afterRowId};
    }
    rows=await selectBridgeRows(bridge,{afterRowId,maxRowId,limit});
    if(!rows.length){
      return{processedRows:0,uniqueContacts:0,insertedRows:0,updatedRows:0,skippedRows:0,remaining:false,lastRowId:afterRowId};
    }
    lastRowId=Number(rows.at(-1).bridge_rowid||afterRowId);
    remaining=rows.length>=limit&&lastRowId<maxRowId;
  }else if(rows.length){
    lastRowId=Number(rows.at(-1)?.bridge_rowid||lastRowId);
    remaining=Boolean(options.remaining);
  }

  const grouped=consolidateBridgeRows(rows);
  const emails=grouped.map(item=>item.email);
  const directory=await loadBridgeDirectory(env,emails);
  const [masters,columns,naMap]=await Promise.all([
    loadMasterFromDirectory(env,directory),
    masterColumns(masterDb),
    loadNaMapFromDirectory(env,directory)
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
        const masterId=Number(master.id||0);
        if(!masterId) throw permanent('Bridge directory resolved an existing Master lead without a valid COE_MASTER ID for '+email+'.');
        const setClause=keys.map(key=>key+'=?').join(',');
        const updateResult=await masterDb.prepare('UPDATE COE_MASTER SET '+setClause+' WHERE id=?')
          .bind(...keys.map(key=>patch[key]),masterId).run();
        if(Number(updateResult?.meta?.changes||0)!==1){
          throw permanent('Bridge directory target COE_MASTER id '+masterId+' disappeared before update for '+email+'.');
        }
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

      const inserted=await insertMasterWithRetryRecovery(masterDb,{selected,record,email});
      master=inserted.master;
      masters.set(email,master);
      if(inserted.inserted) insertedRows++;
      wasInserted=true;

      // Direct indexed Master lookup is now the retry authority. The packed
      // directory is synchronized in one bulk compatibility pass below.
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

  }

  await promoteDirectoryToMasterBulk(env,grouped.map(group=>({
    email:group.email,
    masterId:Number(masters.get(group.email)?.id||0)
  })));

  return{
    processedRows:rows.length,
    uniqueContacts:grouped.length,
    insertedRows,
    updatedRows,
    skippedRows,
    remaining:Boolean(remaining),
    remainingRows:Boolean(remaining)?null:0,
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
    await deleteBridgeManifest(env,jobId).catch(()=>{});
    await updateCoeDataJob(env,jobId,{status:'COMPLETED',completed_at:new Date().toISOString()});
    return{queued:false,jobId,empty:true};
  }

  const manifest=await loadBridgeManifestHeader(env,jobId);
  if(!manifest) throw permanent('Bridge preview manifest '+jobId+' is missing. Run Bridge_To_COE_Master preview again.');
  if(Number(manifest.source_rows||0)!==Number(preview.totalRows||0)){
    throw permanent('Bridge preview manifest row count no longer matches the authorized preview.');
  }

  await env.COE_CLEANER_PIPELINE.send({
    type:'BRIDGE_MASTER_BATCH',
    jobId,
    userId:message.userId,
    pendingId:message.pendingId,
    chunkIndex:0,
    totalChunks:Number(manifest.total_chunks||preview.totalBatches||0),
    totalRows:Number(manifest.source_rows||preview.totalRows||0),
    maxRowId:Number(manifest.max_rowid||preview.maxRowId||0),
    cycleRestarted:Boolean(preview.cycleRestarted)
  });

  await updateCoeDataJob(env,jobId,{status:'PROCESSING'});
  return{queued:true,jobId};
}

export async function handleBridgeMasterBatchMessage(message,env){
  const startedAt=Date.now();
  const jobId=clean(message.jobId);
  const chunkIndex=Math.max(0,Number(message.chunkIndex||0));
  const requestedPhase=normalizeBridgePhase(message.phase||BRIDGE_PHASE_PREPARE);

  try{
    await ensureBridgePhaseStateTable(requireCleaner(env));

    const jobBefore=await getJob(env,jobId);
    if(!jobBefore) throw permanent('Bridge job '+jobId+' does not exist.');
    if(String(jobBefore.status||'').toUpperCase()==='COMPLETED'){
      return{duplicate:true,completed:true,chunkIndex,phase:requestedPhase};
    }

    const completedBefore=Math.max(0,Number(jobBefore.completed_batches||0));
    if(chunkIndex<completedBefore){
      if(completedBefore<Number(jobBefore.total_batches||message.totalChunks||0)){
        await enqueueBridgeManifestChunk(env,message,completedBefore,BRIDGE_PHASE_PREPARE);
      }
      return{duplicate:true,chunkIndex,phase:requestedPhase,completedBatches:completedBefore};
    }
    if(chunkIndex>completedBefore){
      const error=new Error('Bridge manifest chunk '+chunkIndex+' arrived before expected chunk '+completedBefore+'.');
      error.retryable=true;
      throw error;
    }

    const saved=await loadBridgePhaseState(env,jobId,chunkIndex);
    const redirect=bridgePhaseRedirect(requestedPhase,saved?.phase||'');
    if(redirect){
      await enqueueBridgeManifestChunk(env,message,chunkIndex,redirect);
      console.log(JSON.stringify({
        event:'bridge_phase_redirect',
        job_id:jobId,
        slice:chunkIndex+1,
        requested_phase:requestedPhase,
        saved_phase:saved?.phase||'',
        next_phase:redirect
      }));
      return{redirected:true,chunkIndex,phase:redirect};
    }

    let result;
    if(requestedPhase===BRIDGE_PHASE_PREPARE){
      result=await runBridgePreparePhase(message,env,{jobId,chunkIndex,startedAt});
    }else if(requestedPhase===BRIDGE_PHASE_MASTER){
      result=await runBridgeMasterPhase(message,env,{jobId,chunkIndex,startedAt,saved});
    }else if(requestedPhase===BRIDGE_PHASE_DIRECTORY){
      result=await runBridgeDirectoryPhase(message,env,{jobId,chunkIndex,startedAt,saved});
    }else{
      result=await runBridgeFinalizePhase(message,env,{jobId,chunkIndex,startedAt,saved,jobBefore});
    }
    return result;
  }catch(error){
    if(error?.permanent===true){
      await failCoeDataJob(env,jobId,error).catch(()=>{});
    }
    throw error;
  }
}

async function runBridgePreparePhase(message,env,{jobId,chunkIndex,startedAt}={}){
  const chunk=await loadBridgeManifestChunk(env,jobId,chunkIndex);
  if(!chunk) throw permanent('Bridge manifest chunk '+chunkIndex+' for '+jobId+' is missing.');

  logBridgePhase('start',{jobId,chunkIndex,totalChunks:Number(chunk.total_chunks||message.totalChunks||0),phase:BRIDGE_PHASE_PREPARE,sourceRows:chunk.rows.length});

  await assertBridgeLookupIndexes(env);
  const grouped=consolidateBridgeRows(chunk.rows);
  const emails=grouped.map(item=>item.email);
  const directory=await loadBridgeDirectory(env,emails);
  const [masters,columns,naMap]=await Promise.all([
    loadMasterFromDirectory(env,directory),
    masterColumns(requireInj(env)),
    loadNaMapFromDirectory(env,directory)
  ]);

  const items=grouped.map(group=>{
    const na=naMap.get(group.email)||emptyNa();
    return{
      email:group.email,
      row:group.row,
      sourceRows:group.sourceRows,
      master:masters.get(group.email)||null,
      hadMaster:masters.has(group.email),
      na
    };
  });

  const state={
    jobId,
    chunkIndex,
    totalChunks:Number(chunk.total_chunks||message.totalChunks||0),
    sourceRows:chunk.rows.length,
    uniqueContacts:items.length,
    startRowId:Number(chunk.start_rowid||0),
    endRowId:Number(chunk.end_rowid||0),
    bridgeIds:chunk.rows.map(row=>clean(row.bridge_id)).filter(Boolean),
    columns:[...columns],
    items,
    insertedRows:0,
    updatedRows:0,
    skippedRows:0
  };
  await saveBridgePhaseState(env,jobId,chunkIndex,'PREPARED',state);
  await enqueueBridgeManifestChunk(env,message,chunkIndex,BRIDGE_PHASE_MASTER);

  logBridgePhase('complete',{jobId,chunkIndex,totalChunks:state.totalChunks,phase:BRIDGE_PHASE_PREPARE,sourceRows:state.sourceRows,elapsedMs:Date.now()-startedAt});
  return{phase:BRIDGE_PHASE_PREPARE,chunkIndex,prepared:true,sourceRows:state.sourceRows,uniqueContacts:state.uniqueContacts};
}

async function runBridgeMasterPhase(message,env,{jobId,chunkIndex,startedAt,saved}={}){
  const state=saved?.phase==='PREPARED'?saved.payload:await requireBridgePhasePayload(env,jobId,chunkIndex,'PREPARED');
  if(!state) throw retryableBridgePhase('Bridge MASTER phase is waiting for PREPARE state.');
  logBridgePhase('start',{jobId,chunkIndex,totalChunks:Number(state.totalChunks||message.totalChunks||0),phase:BRIDGE_PHASE_MASTER,sourceRows:Number(state.sourceRows||0)});

  const db=requireInj(env);
  const columns=new Set(Array.isArray(state.columns)?state.columns:[]);
  let insertedRows=0,updatedRows=0,skippedRows=0;

  for(const item of state.items||[]){
    const email=clean(item.email);
    const row=item.row||{};
    const na=item.na||emptyNa();
    let master=item.master||null;

    if(master){
      const patch={};
      if(columns.has('appearances')){
        const appearances=mergeListValues(master.appearances,row.appearances);
        if(appearances.changed) patch.appearances=appearances.value;
      }
      if(na.emailDelivery&&columns.has('email_delivery')&&clean(master.email_delivery)!==na.emailDelivery) patch.email_delivery=na.emailDelivery;
      if(na.callOutcome&&columns.has('call_outcome')&&clean(master.call_outcome)!==na.callOutcome) patch.call_outcome=na.callOutcome;
      if((na.qboIds||[]).length&&columns.has('qbo')&&clean(master.qbo).toLowerCase()!=='yes') patch.qbo='Yes';

      const keys=Object.keys(patch);
      if(keys.length){
        const masterId=Number(master.id||0);
        if(!masterId) throw permanent('Prepared Bridge Master lead has no valid COE_MASTER ID for '+email+'.');
        const setClause=keys.map(key=>key+'=?').join(',');
        const updateResult=await db.prepare('UPDATE COE_MASTER SET '+setClause+' WHERE id=?')
          .bind(...keys.map(key=>patch[key]),masterId).run();
        if(Number(updateResult?.meta?.changes||0)!==1){
          throw permanent('Prepared Bridge target COE_MASTER id '+masterId+' disappeared before update for '+email+'.');
        }
        master={...master,...patch};
        updatedRows++;
      }else{
        skippedRows++;
      }
    }else{
      const record=mapBridgeToMaster(row,na);
      const selected=Object.keys(record).filter(key=>columns.has(key));
      if(!selected.includes('email_id')) throw new Error('COE_MASTER schema does not expose email_id.');
      const inserted=await insertMasterWithRetryRecovery(db,{selected,record,email});
      master=inserted.master;
      if(item.hadMaster===false) insertedRows++;
    }

    item.master=master;
  }

  state.insertedRows=insertedRows;
  state.updatedRows=updatedRows;
  state.skippedRows=skippedRows;
  await saveBridgePhaseState(env,jobId,chunkIndex,'MASTER_DONE',state);
  await enqueueBridgeManifestChunk(env,message,chunkIndex,BRIDGE_PHASE_DIRECTORY);

  logBridgePhase('complete',{jobId,chunkIndex,totalChunks:Number(state.totalChunks||0),phase:BRIDGE_PHASE_MASTER,sourceRows:Number(state.sourceRows||0),inserted:insertedRows,updated:updatedRows,skipped:skippedRows,elapsedMs:Date.now()-startedAt});
  return{phase:BRIDGE_PHASE_MASTER,chunkIndex,insertedRows,updatedRows,skippedRows};
}

async function runBridgeDirectoryPhase(message,env,{jobId,chunkIndex,startedAt,saved}={}){
  const state=saved?.phase==='MASTER_DONE'?saved.payload:await requireBridgePhasePayload(env,jobId,chunkIndex,'MASTER_DONE');
  if(!state) throw retryableBridgePhase('Bridge DIRECTORY phase is waiting for MASTER state.');
  logBridgePhase('start',{jobId,chunkIndex,totalChunks:Number(state.totalChunks||message.totalChunks||0),phase:BRIDGE_PHASE_DIRECTORY,sourceRows:Number(state.sourceRows||0)});

  const promotions=(state.items||[]).map(item=>{
    const masterId=Number(item?.master?.id||0);
    if(!masterId) throw permanent('Bridge DIRECTORY phase has no COE_MASTER ID for '+clean(item.email)+'.');
    return{email:item.email,masterId};
  });
  const directoryResult=await promoteDirectoryToMasterBulk(env,promotions);
  const touched=Number(directoryResult.contacts||0);

  state.directoryContacts=touched;
  state.directoryWrites=Number(directoryResult.writes||0);
  state.directoryPages=Number(directoryResult.pages||0);
  await saveBridgePhaseState(env,jobId,chunkIndex,'DIRECTORY_DONE',state);
  await enqueueBridgeManifestChunk(env,message,chunkIndex,BRIDGE_PHASE_FINALIZE);

  logBridgePhase('complete',{jobId,chunkIndex,totalChunks:Number(state.totalChunks||0),phase:BRIDGE_PHASE_DIRECTORY,sourceRows:Number(state.sourceRows||0),directory_contacts:touched,directory_pages:Number(directoryResult.pages||0),directory_writes:Number(directoryResult.writes||0),elapsedMs:Date.now()-startedAt});
  return{phase:BRIDGE_PHASE_DIRECTORY,chunkIndex,directoryContacts:touched};
}

async function runBridgeFinalizePhase(message,env,{jobId,chunkIndex,startedAt,saved,jobBefore}={}){
  const state=saved?.phase==='DIRECTORY_DONE'?saved.payload:await requireBridgePhasePayload(env,jobId,chunkIndex,'DIRECTORY_DONE');
  if(!state) throw retryableBridgePhase('Bridge FINALIZE phase is waiting for DIRECTORY state.');
  logBridgePhase('start',{jobId,chunkIndex,totalChunks:Number(state.totalChunks||message.totalChunks||0),phase:BRIDGE_PHASE_FINALIZE,sourceRows:Number(state.sourceRows||0)});

  const db=requireInj(env);
  for(const item of state.items||[]){
    const na=item.na||emptyNa();
    const master=item.master||null;
    await defaultReconcileUnusable(env,{
      email:item.email,
      emailDelivery:na.emailDelivery,
      callOutcome:na.callOutcome,
      bridgeRow:item.row||{},
      masterRow:master
    });
    if((na.emailIds||[]).length) await deleteIds(db,'Email_NA_DB',na.emailIds,'id');
    if((na.callIds||[]).length) await deleteIds(db,'Contact_NA_DB',na.callIds,'id');
    if((na.qboIds||[]).length) await deleteIds(db,'QBO_NA_DB',na.qboIds,'na_id');
  }

  const completedBatches=chunkIndex+1;
  const totalChunks=Number(state.totalChunks||message.totalChunks||0);
  const hasMore=completedBatches<totalChunks;

  const bridgeIds=[...new Set((state.bridgeIds||[]).map(clean).filter(Boolean))];
  if(bridgeIds.length!==Number(state.sourceRows||0)){
    throw permanent('Bridge FINALIZE phase cannot safely delete source rows because the manifest bridge_id set is incomplete.');
  }
  await deleteBridgeIds(env,bridgeIds);

  // Retained as a progress heartbeat for stale-job detection. Selection no longer
  // depends on this cursor because successful Bridge rows are physically deleted.
  await updateSyncState(env,{lastBridgeRowId:Number(state.endRowId||0)});

  const patch={
    inserted_rows:Number(jobBefore.inserted_rows||0)+Number(state.insertedRows||0),
    updated_rows:Number(jobBefore.updated_rows||0)+Number(state.updatedRows||0),
    skipped_rows:Number(jobBefore.skipped_rows||0)+Number(state.skippedRows||0),
    completed_batches:completedBatches,
    status:hasMore?'PROCESSING':'COMPLETED',
    completed_at:hasMore?'':new Date().toISOString()
  };
  await updateCoeDataJob(env,jobId,patch);

  await deleteBridgePhaseState(env,jobId,chunkIndex).catch(error=>console.warn('Bridge phase-state cleanup warning:',error));

  if(hasMore){
    await enqueueBridgeManifestChunk(env,message,completedBatches,BRIDGE_PHASE_PREPARE);
  }else{
    await sendCoeDataJobAuditDm(env,await getJob(env,jobId)).catch(()=>{});
    await deleteBridgeManifest(env,jobId).catch(error=>console.warn('Bridge manifest cleanup warning:',error));
  }

  logBridgePhase('complete',{jobId,chunkIndex,totalChunks,phase:BRIDGE_PHASE_FINALIZE,sourceRows:Number(state.sourceRows||0),inserted:Number(state.insertedRows||0),updated:Number(state.updatedRows||0),skipped:Number(state.skippedRows||0),elapsedMs:Date.now()-startedAt});
  return{
    phase:BRIDGE_PHASE_FINALIZE,
    chunkIndex,
    totalChunks,
    processedRows:Number(state.sourceRows||0),
    uniqueContacts:Number(state.uniqueContacts||0),
    insertedRows:Number(state.insertedRows||0),
    updatedRows:Number(state.updatedRows||0),
    skippedRows:Number(state.skippedRows||0),
    completed:!hasMore
  };
}

async function ensureBridgePhaseStateTable(db){
  await db.prepare('CREATE TABLE IF NOT EXISTS coe_bridge_phase_state (job_id TEXT NOT NULL,chunk_index INTEGER NOT NULL,phase TEXT NOT NULL,payload TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(job_id,chunk_index))').run();
}

async function loadBridgePhaseState(env,jobId,chunkIndex){
  const row=await requireCleaner(env).prepare('SELECT phase,payload,updated_at FROM coe_bridge_phase_state WHERE job_id=? AND chunk_index=?')
    .bind(clean(jobId),Math.max(0,Number(chunkIndex||0))).first();
  if(!row) return null;
  let payload;
  try{payload=JSON.parse(String(row.payload||'{}'));}catch{throw permanent('Bridge phase payload is corrupted for '+jobId+' chunk '+chunkIndex+'.');}
  return{phase:clean(row.phase).toUpperCase(),payload,updated_at:row.updated_at};
}

async function saveBridgePhaseState(env,jobId,chunkIndex,phase,payload){
  const now=new Date().toISOString();
  await requireCleaner(env).prepare('INSERT INTO coe_bridge_phase_state(job_id,chunk_index,phase,payload,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(job_id,chunk_index) DO UPDATE SET phase=excluded.phase,payload=excluded.payload,updated_at=excluded.updated_at')
    .bind(clean(jobId),Math.max(0,Number(chunkIndex||0)),clean(phase).toUpperCase(),JSON.stringify(payload||{}),now).run();
}

async function deleteBridgePhaseState(env,jobId,chunkIndex){
  await requireCleaner(env).prepare('DELETE FROM coe_bridge_phase_state WHERE job_id=? AND chunk_index=?')
    .bind(clean(jobId),Math.max(0,Number(chunkIndex||0))).run();
}

async function requireBridgePhasePayload(env,jobId,chunkIndex,phase){
  const saved=await loadBridgePhaseState(env,jobId,chunkIndex);
  if(!saved||saved.phase!==phase) return null;
  return saved.payload;
}

function normalizeBridgePhase(value){
  const phase=clean(value).toUpperCase();
  if([BRIDGE_PHASE_PREPARE,BRIDGE_PHASE_MASTER,BRIDGE_PHASE_DIRECTORY,BRIDGE_PHASE_FINALIZE].includes(phase)) return phase;
  return BRIDGE_PHASE_PREPARE;
}

function bridgePhaseRedirect(requested,savedPhase){
  const saved=clean(savedPhase).toUpperCase();
  if(!saved) return requested===BRIDGE_PHASE_PREPARE?'':BRIDGE_PHASE_PREPARE;
  if(saved==='PREPARED') return requested===BRIDGE_PHASE_MASTER?'':BRIDGE_PHASE_MASTER;
  if(saved==='MASTER_DONE') return requested===BRIDGE_PHASE_DIRECTORY?'':BRIDGE_PHASE_DIRECTORY;
  if(saved==='DIRECTORY_DONE') return requested===BRIDGE_PHASE_FINALIZE?'':BRIDGE_PHASE_FINALIZE;
  return '';
}

function retryableBridgePhase(message){
  const error=new Error(message);
  error.retryable=true;
  return error;
}

function logBridgePhase(status,{jobId,chunkIndex,totalChunks,phase,sourceRows=0,elapsedMs,inserted,updated,skipped,directory_contacts,directory_pages,directory_writes}={}){
  const payload={
    event:'bridge_phase',
    status,
    job_id:jobId,
    slice:Number(chunkIndex||0)+1,
    total_slices:Number(totalChunks||0),
    phase,
    source_rows:Number(sourceRows||0)
  };
  if(Number.isFinite(Number(elapsedMs))) payload.elapsed_ms=Number(elapsedMs);
  if(Number.isFinite(Number(inserted))) payload.inserted=Number(inserted);
  if(Number.isFinite(Number(updated))) payload.updated=Number(updated);
  if(Number.isFinite(Number(skipped))) payload.skipped=Number(skipped);
  if(Number.isFinite(Number(directory_contacts))) payload.directory_contacts=Number(directory_contacts);
  if(Number.isFinite(Number(directory_pages))) payload.directory_pages=Number(directory_pages);
  if(Number.isFinite(Number(directory_writes))) payload.directory_writes=Number(directory_writes);
  console.log(JSON.stringify(payload));
}

async function persistBridgeManifest(db,{jobId,rows,startRowId,maxRowId,sliceRows=BRIDGE_SLICE_ROWS,now=new Date()}={}){
  const id=clean(jobId);
  if(!id) throw new Error('Bridge manifest jobId is required.');
  await db.prepare('DELETE FROM coe_bridge_run_manifest_chunks WHERE job_id=?').bind(id).run();
  await db.prepare('DELETE FROM coe_bridge_run_manifest WHERE job_id=?').bind(id).run();

  const rowChunks=chunks(rows,Math.max(1,Math.min(BRIDGE_SLICE_ROWS,Number(sliceRows||BRIDGE_SLICE_ROWS))));
  const createdAt=now.toISOString();
  await db.prepare('INSERT INTO coe_bridge_run_manifest(job_id,manifest_version,source_rows,total_chunks,start_rowid,max_rowid,created_at) VALUES(?,?,?,?,?,?,?)')
    .bind(id,BRIDGE_MANIFEST_VERSION,rows.length,rowChunks.length,Number(startRowId||0),Number(maxRowId||0),createdAt).run();

  const statements=rowChunks.map((part,index)=>{
    const start=Number(part[0]?.bridge_rowid||0);
    const end=Number(part.at(-1)?.bridge_rowid||start);
    return db.prepare('INSERT INTO coe_bridge_run_manifest_chunks(job_id,chunk_index,total_chunks,source_rows,start_rowid,end_rowid,payload,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .bind(id,index,rowChunks.length,part.length,start,end,JSON.stringify(part),createdAt);
  });
  for(const group of chunks(statements,5)){
    if(typeof db.batch==='function') await db.batch(group);
    else for(const statement of group) await statement.run();
  }
  return{jobId:id,totalChunks:rowChunks.length,sourceRows:rows.length};
}

async function ensureBridgeManifestTables(db){
  await db.prepare('CREATE TABLE IF NOT EXISTS coe_bridge_run_manifest (job_id TEXT PRIMARY KEY,manifest_version INTEGER NOT NULL DEFAULT 1,source_rows INTEGER NOT NULL,total_chunks INTEGER NOT NULL,start_rowid INTEGER NOT NULL,max_rowid INTEGER NOT NULL,created_at TEXT NOT NULL)').run();
  await db.prepare('CREATE TABLE IF NOT EXISTS coe_bridge_run_manifest_chunks (job_id TEXT NOT NULL,chunk_index INTEGER NOT NULL,total_chunks INTEGER NOT NULL,source_rows INTEGER NOT NULL,start_rowid INTEGER NOT NULL,end_rowid INTEGER NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(job_id,chunk_index))').run();
}

async function loadBridgeManifestHeader(env,jobId){
  return requireCleaner(env).prepare('SELECT job_id,manifest_version,source_rows,total_chunks,start_rowid,max_rowid,created_at FROM coe_bridge_run_manifest WHERE job_id=?')
    .bind(clean(jobId)).first();
}

async function loadBridgeManifestChunk(env,jobId,chunkIndex){
  const row=await requireCleaner(env).prepare('SELECT chunk_index,total_chunks,source_rows,start_rowid,end_rowid,payload FROM coe_bridge_run_manifest_chunks WHERE job_id=? AND chunk_index=?')
    .bind(clean(jobId),Math.max(0,Number(chunkIndex||0))).first();
  if(!row) return null;
  let rows;
  try{rows=JSON.parse(String(row.payload||'[]'));}catch{throw permanent('Bridge manifest payload is corrupted for '+jobId+' chunk '+chunkIndex+'.');}
  if(!Array.isArray(rows)||rows.length!==Number(row.source_rows||0)){
    throw permanent('Bridge manifest row count is invalid for '+jobId+' chunk '+chunkIndex+'.');
  }
  return{...row,rows};
}

async function deleteBridgeManifest(env,jobId){
  const db=requireCleaner(env);
  const id=clean(jobId);
  if(!id) return;
  await db.prepare('DELETE FROM coe_bridge_run_manifest_chunks WHERE job_id=?').bind(id).run();
  await db.prepare('DELETE FROM coe_bridge_run_manifest WHERE job_id=?').bind(id).run();
  try{
    await db.prepare('DELETE FROM coe_bridge_phase_state WHERE job_id=?').bind(id).run();
  }catch(error){
    if(!isMissingTable(error,'coe_bridge_phase_state')) throw error;
  }
}

async function enqueueBridgeManifestChunk(env,message,chunkIndex,phase=BRIDGE_PHASE_PREPARE){
  await env.COE_CLEANER_PIPELINE.send({
    ...message,
    type:'BRIDGE_MASTER_BATCH',
    chunkIndex:Math.max(0,Number(chunkIndex||0)),
    phase:normalizeBridgePhase(phase)
  });
}

async function insertMasterWithRetryRecovery(db,{selected,record,email}={}){
  const placeholders=selected.map(()=>'?').join(',');
  try{
    const insertResult=await db.prepare('INSERT INTO COE_MASTER('+selected.join(',')+') VALUES('+placeholders+')')
      .bind(...selected.map(key=>record[key])).run();
    const masterId=Number(insertResult?.meta?.last_row_id||0);
    if(!masterId) throw new Error('COE_MASTER insert did not return a record ID.');
    return{inserted:true,recovered:false,master:{id:masterId,...record}};
  }catch(error){
    if(!isUniqueConstraint(error)) throw error;

    // Retry-recovery only: a previous attempt may have committed the INSERT and
    // then lost the network before the directory was updated. Resolve through
    // the same normalized identity enforced by ux_coe_master_email_norm.
    const existing=await db.prepare('SELECT * FROM COE_MASTER WHERE LOWER(TRIM(email_id))=? LIMIT 1').bind(email).first();
    if(!existing||normalizeContactEmail(existing.email_id)!==email) throw error;
    const masterId=Number(existing.id||0);
    if(!masterId) throw error;
    return{inserted:false,recovered:true,master:existing};
  }
}

function isUniqueConstraint(error){
  const message=String(error?.message||error||'').toLowerCase();
  return message.includes('unique')||message.includes('constraint');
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
  return{value:serializeAppearances(values),changed};
}

async function assertBridgeLookupIndexes(env){
  const db=requireInj(env);
  const expected=[
    'idx_coe_master_email_norm',
    'ux_coe_master_email_norm',
    'idx_email_na_email_norm',
    'idx_contact_na_email_norm',
    'idx_qbo_na_email_norm'
  ];
  const placeholders=expected.map(()=>'?').join(',');
  const out=await db.prepare("SELECT name FROM sqlite_schema WHERE type='index' AND name IN ("+placeholders+")")
    .bind(...expected).all();
  const found=new Set(rowsOf(out).map(row=>clean(row.name)));
  const missing=expected.filter(name=>!found.has(name));
  if(missing.length){
    throw permanent('Bridge Master schema is missing required indexes: '+missing.join(', ')+'. The normalized-email unique index is mandatory before running Bridge_To_COE_Master.');
  }
  const columns=await masterColumns(db);
  if(!columns.has('appearances')){
    throw permanent('Bridge Master schema is missing the COE_MASTER.appearances column. Apply the Master appearance migration before running Bridge_To_COE_Master.');
  }
  return true;
}

async function loadBridgeDirectory(env,emails=[]){
  const normalized=[...new Set((emails||[]).map(normalizeContactEmail).filter(Boolean))];
  if(!normalized.length) return new Map();

  const directory=await lookupDirectoryLeads(env,normalized);
  if(directory.size!==normalized.length){
    throw permanent('email_directory_grid is unavailable or incomplete for Bridge routing. Bridge stopped before Master/NA changes.');
  }
  for(const email of normalized){
    if(!directory.has(email)){
      throw permanent('email_directory_grid did not return routing state for '+email+'. Bridge stopped before Master/NA changes.');
    }
  }
  return directory;
}

async function loadMasterByEmails(env,emails=[]){
  const db=requireInj(env);
  const normalized=[...new Set((emails||[]).map(normalizeContactEmail).filter(Boolean))];
  const requested=new Set(normalized);
  const map=new Map();

  for(const chunk of chunks(normalized,lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=chunk.map(()=>'?').join(',');
    const out=await db.prepare('SELECT * FROM COE_MASTER WHERE LOWER(TRIM(email_id)) IN ('+placeholders+')')
      .bind(...chunk).all();
    for(const row of rowsOf(out)){
      const email=normalizeContactEmail(row.email_id);
      if(!requested.has(email)) continue;
      if(map.has(email)&&Number(map.get(email)?.id||0)!==Number(row.id||0)){
        throw permanent('COE_MASTER contains multiple rows for '+email+'. Bridge stopped before choosing an ambiguous Master record.');
      }
      map.set(email,row);
    }
  }
  return map;
}

async function loadNaMapByEmails(env,emails=[]){
  const db=requireInj(env);
  const normalized=[...new Set((emails||[]).map(normalizeContactEmail).filter(Boolean))];
  const map=new Map(normalized.map(email=>[email,emptyNa()]));

  for(const chunk of chunks(normalized,lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=chunk.map(()=>'?').join(',');

    const [emailOut,callOut,qboOut]=await Promise.all([
      db.prepare('SELECT id,"Email Address" AS email,"Email Delivery" AS status FROM Email_NA_DB WHERE LOWER(TRIM("Email Address")) IN ('+placeholders+') ORDER BY id')
        .bind(...chunk).all(),
      db.prepare('SELECT id,"Email Address" AS email,"Call Outcome" AS status FROM Contact_NA_DB WHERE LOWER(TRIM("Email Address")) IN ('+placeholders+') ORDER BY id')
        .bind(...chunk).all(),
      db.prepare('SELECT na_id,prospect_email FROM QBO_NA_DB WHERE LOWER(TRIM(prospect_email)) IN ('+placeholders+') ORDER BY na_id')
        .bind(...chunk).all()
    ]);

    for(const row of rowsOf(emailOut)){
      const email=normalizeContactEmail(row.email);
      const item=map.get(email);
      if(!item) continue;
      const id=Number(row.id||0);
      if(id>0) item.emailIds.push(id);
      if(clean(row.status)) item.emailDelivery=clean(row.status);
    }
    for(const row of rowsOf(callOut)){
      const email=normalizeContactEmail(row.email);
      const item=map.get(email);
      if(!item) continue;
      const id=Number(row.id||0);
      if(id>0) item.callIds.push(id);
      if(clean(row.status)) item.callOutcome=clean(row.status);
    }
    for(const row of rowsOf(qboOut)){
      const email=normalizeContactEmail(row.prospect_email);
      const item=map.get(email);
      if(!item) continue;
      const id=Number(row.na_id||0);
      if(id>0) item.qboIds.push(id);
    }
  }

  for(const item of map.values()){
    item.emailIds=[...new Set(item.emailIds)].sort((a,b)=>a-b);
    item.callIds=[...new Set(item.callIds)].sort((a,b)=>a-b);
    item.qboIds=[...new Set(item.qboIds)].sort((a,b)=>a-b);
  }
  return map;
}

async function deleteBridgeIds(env,ids=[]){
  const db=requireCleaner(env);
  const unique=[...new Set((ids||[]).map(clean).filter(Boolean))];
  for(const chunk of chunks(unique,80)){
    const placeholders=chunk.map(()=>'?').join(',');
    await db.prepare('DELETE FROM bridge_contacts WHERE bridge_id IN ('+placeholders+')').bind(...chunk).run();
  }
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
    const masterIds=[...(item?.locations?.CM||[])].map(Number).filter(Number.isFinite);
    if(!masterIds.length) continue;

    let matched=null;
    for(const id of masterIds){
      const row=byId.get(Number(id));
      if(row&&normalizeContactEmail(row.email_id)===email){matched=row;break;}
    }
    if(!matched){
      throw permanent('email_directory_grid has a stale CM location for '+email+'. Bridge stopped instead of falling back to a COE_MASTER email scan.');
    }
    map.set(email,matched);
  }
  return map;
}

async function loadNaMapFromDirectory(env,directory){
  const db=requireInj(env);
  const map=new Map();
  const emailIds=[];
  const callIds=[];
  const qboIds=[];

  for(const [email,item] of directory){
    const entry={
      emailDelivery:'',
      callOutcome:'',
      emailIds:[...(item?.locations?.END||[])].map(Number).filter(Number.isFinite),
      callIds:[...(item?.locations?.CND||[])].map(Number).filter(Number.isFinite),
      qboIds:[...(item?.locations?.QND||[])].map(Number).filter(Number.isFinite)
    };
    map.set(email,entry);
    emailIds.push(...entry.emailIds);
    callIds.push(...entry.callIds);
    qboIds.push(...entry.qboIds);
  }

  const emailRows=new Map();
  for(const chunk of chunks([...new Set(emailIds)],lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=chunk.map(()=>'?').join(',');
    const out=await db.prepare('SELECT id,"Email Address" AS email,"Email Delivery" AS status FROM Email_NA_DB WHERE id IN ('+placeholders+')').bind(...chunk).all();
    for(const row of rowsOf(out)) emailRows.set(Number(row.id),row);
  }

  const callRows=new Map();
  for(const chunk of chunks([...new Set(callIds)],lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=chunk.map(()=>'?').join(',');
    const out=await db.prepare('SELECT id,"Email Address" AS email,"Call Outcome" AS status FROM Contact_NA_DB WHERE id IN ('+placeholders+')').bind(...chunk).all();
    for(const row of rowsOf(out)) callRows.set(Number(row.id),row);
  }

  const qboRows=new Map();
  for(const chunk of chunks([...new Set(qboIds)],lookupChunk(env))){
    if(!chunk.length) continue;
    const placeholders=chunk.map(()=>'?').join(',');
    const out=await db.prepare('SELECT na_id,prospect_email FROM QBO_NA_DB WHERE na_id IN ('+placeholders+')').bind(...chunk).all();
    for(const row of rowsOf(out)) qboRows.set(Number(row.na_id),row);
  }

  for(const [email,item] of map){
    for(const id of item.emailIds){
      const row=emailRows.get(Number(id));
      if(!row||normalizeContactEmail(row.email)!==email){
        throw permanent('email_directory_grid has a stale END location for '+email+'. Bridge stopped before modifying Email_NA_DB.');
      }
      if(clean(row.status)) item.emailDelivery=clean(row.status);
    }
    for(const id of item.callIds){
      const row=callRows.get(Number(id));
      if(!row||normalizeContactEmail(row.email)!==email){
        throw permanent('email_directory_grid has a stale CND location for '+email+'. Bridge stopped before modifying Contact_NA_DB.');
      }
      if(clean(row.status)) item.callOutcome=clean(row.status);
    }
    for(const id of item.qboIds){
      const row=qboRows.get(Number(id));
      if(!row||normalizeContactEmail(row.prospect_email)!==email){
        throw permanent('email_directory_grid has a stale QND location for '+email+'. Bridge stopped before modifying QBO_NA_DB.');
      }
    }
  }
  return map;
}

function countNaMatchesFromMap(map){
  let email=0,call=0,qbo=0;
  for(const item of map.values()){
    email+=(item?.emailIds||[]).length;
    call+=(item?.callIds||[]).length;
    qbo+=(item?.qboIds||[]).length;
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
    appearances:serializeAppearances(splitAppearances(row.appearances)),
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
  const sql=`
    SELECT COALESCE(SUM(
      CASE
        WHEN status='COMPLETED' THEN total_rows
        WHEN status IN ('QUEUED','AUTHORIZED','PROCESSING') THEN total_rows
        WHEN status='FAILED' AND total_batches>0 THEN CAST((total_rows*completed_batches)/total_batches AS INTEGER)
        ELSE 0
      END
    ),0) AS used
    FROM coe_data_jobs
    WHERE command='BRIDGE_TO_COE_MASTER' AND substr(created_at,1,10)=? AND job_id<>?
  `;
  const row=await db.prepare(sql).bind(day,clean(excludeJobId)).first();
  return{day,used:Math.max(0,Number(row?.used||0))};
}

async function assertNoActiveBridgeMasterJob(env,excludeJobId=''){
  const db=requireCleaner(env);
  const staleMs=bridgeActiveStaleMs(env);
  for(let guard=0;guard<10;guard++){
    const row=await db.prepare(`
      SELECT
        job_id,status,total_rows,completed_batches,total_batches,created_at,
        (julianday('now')-julianday(created_at))*86400000.0 AS created_age_ms,
        (
          SELECT (julianday('now')-julianday(updated_at))*86400000.0
          FROM coe_bridge_master_sync_state
          WHERE state_key=?
        ) AS checkpoint_age_ms
      FROM coe_data_jobs
      WHERE command='BRIDGE_TO_COE_MASTER'
        AND status IN ('QUEUED','AUTHORIZED','PROCESSING')
        AND job_id<>?
      ORDER BY created_at
      LIMIT 1
    `).bind(SYNC_STATE_KEY,clean(excludeJobId)).first();
    if(!row?.job_id) return;

    const createdAge=Number(row.created_age_ms);
    const checkpointAge=Number(row.checkpoint_age_ms);
    let activityAge=Number.isFinite(createdAge)?createdAge:Number.POSITIVE_INFINITY;
    if(Number.isFinite(checkpointAge)&&checkpointAge>=0) activityAge=Math.min(activityAge,checkpointAge);

    if(activityAge>staleMs){
      const manifest=await loadBridgeManifestHeader(env,row.job_id).catch(()=>null);
      if(!manifest&&Number(row.completed_batches||0)>0){
        await recoverLegacyBridgeCheckpoint(env,row);
      }
      const reason='STALE_BRIDGE_JOB: no Bridge progress within '+Math.round(staleMs/60000)+' minutes.';
      await failCoeDataJob(env,row.job_id,reason);
      await deleteBridgeManifest(env,row.job_id).catch(()=>{});
      console.warn(JSON.stringify({
        event:'bridge_stale_job_released',
        job_id:row.job_id,
        completed_batches:Number(row.completed_batches||0),
        total_batches:Number(row.total_batches||0),
        activity_age_ms:Math.round(activityAge)
      }));
      continue;
    }

    throw new Error('Bridge_To_COE_Master job '+row.job_id+' is already running. Wait for it to finish before starting another.');
  }
  throw new Error('Bridge_To_COE_Master could not clear stale active jobs safely.');
}

async function recoverLegacyBridgeCheckpoint(env,job){
  const completedBatches=Math.max(0,Number(job?.completed_batches||0));
  const totalBatches=Math.max(0,Number(job?.total_batches||0));
  const totalRows=Math.max(0,Number(job?.total_rows||0));
  if(!completedBatches||!totalBatches||!totalRows) return{recovered:false,rows:0};

  const completedRows=Math.min(totalRows,Math.floor((totalRows*completedBatches)/totalBatches));
  if(!completedRows) return{recovered:false,rows:0};

  const state=await getSyncState(env);
  const rows=await selectBridgeRows(requireCleaner(env),{
    afterRowId:Number(state.last_bridge_rowid||0),
    limit:completedRows
  });
  if(rows.length!==completedRows){
    throw permanent('Cannot safely recover stale legacy Bridge job '+clean(job.job_id)+': expected '+completedRows+' completed source rows but resolved '+rows.length+'.');
  }

  const lastRowId=Number(rows.at(-1)?.bridge_rowid||0);
  if(!lastRowId) throw permanent('Cannot safely recover stale legacy Bridge job '+clean(job.job_id)+': completed row boundary is missing.');
  await updateSyncState(env,{lastBridgeRowId:lastRowId});
  console.warn(JSON.stringify({
    event:'bridge_legacy_checkpoint_recovered',
    job_id:clean(job.job_id),
    completed_rows:completedRows,
    last_bridge_rowid:lastRowId
  }));
  return{recovered:true,rows:completedRows,lastRowId};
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
    totalBatches:0,
    sliceRows:BRIDGE_SLICE_ROWS,
    manifestVersion:BRIDGE_MANIFEST_VERSION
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

function bridgeSliceSize(env){
  const value=Number.parseInt(String(env?.COE_BRIDGE_SLICE_ROWS||BRIDGE_SLICE_ROWS),10);
  return Number.isFinite(value)&&value>0?Math.min(BRIDGE_SLICE_ROWS,value):BRIDGE_SLICE_ROWS;
}

function bridgeActiveStaleMs(env){
  const minutes=Number.parseInt(String(env?.COE_BRIDGE_STALE_MINUTES||30),10);
  return Math.max(10,Number.isFinite(minutes)?minutes:30)*60*1000;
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
