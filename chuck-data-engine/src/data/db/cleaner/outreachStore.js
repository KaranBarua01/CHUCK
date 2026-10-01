import { normalizeContactEmail } from '../../../features/coe/data/contactIdentity.js';
import { createCoeDataJob, reserveCoeWriteBudget, reserveCoeReadBudget, updateCoeDataJob, completeCoeDataJob, failCoeDataJob } from '../../../features/coe/data/jobStore.js';
import { sendCoeDataJobAuditDm } from '../../../features/coe/data/auditDm.js';
import { lookupDirectoryLeads, addDirectoryLocationIds, emailDirectoryAvailable } from '../../emailDirectory.js';
import { setUndeliveredRemovalState, setUnusableRemovalState, removalGridAvailable } from '../../removalGrid.js';
import { isUnusableCallOutcome } from '../../../features/coe/outreach/callOutcomePolicy.js';

export async function previewOutreachUpdate(env, rows=[], mapping={}, type='email'){
  const emails=uniqueEmails(rows,mapping.email);
  const directoryEnabled=await emailDirectoryAvailable(env);
  const directory=directoryEnabled?await lookupDirectoryLeads(env,emails):null;
  const master=directoryEnabled?await loadMasterFromDirectory(env,directory):await loadMaster(env,emails);
  let invalidRows=0,matchedRows=0,changedRows=0,unchangedRows=0,unmatchedRows=0;
  for(const row of rows){
    const email=normalizeContactEmail(row?.[mapping.email]);
    if(!email){invalidRows++;continue;}
    const m=master.get(email);
    if(!m){unmatchedRows++;continue;}
    matchedRows++;
    const incoming=clean(row?.[mapping.status]);
    const stored=clean(type==='call'?m.call_outcome:m.email_delivery);
    if(type==='call' ? incoming===stored : norm(incoming)===norm(stored)) unchangedRows++;
    else changedRows++;
  }
  const validRows=Math.max(0,rows.length-invalidRows);
  const estimatedWrites=changedRows+(unmatchedRows*2)+(validRows*2)+2;
  const directoryReads=directoryEnabled?new Set([...directory.values()].map(x=>x.page)).size:0;
  return{totalRows:rows.length,validEmailRows:emails.length,invalidRows,matchedRows,changedRows,unchangedRows,unmatchedRows,estimatedWrites,estimatedReads:directoryEnabled?directoryReads+master.size:emails.length+master.size};
}

export async function applyEmailOutreachBatch(env,rows=[],mapping={}){
  const emails=uniqueEmails(rows,mapping.email);
  const directoryEnabled=await emailDirectoryAvailable(env);
  const removalEnabled=await removalGridAvailable(env);
  const directory=directoryEnabled
    ? await lookupDirectoryLeads(env,emails)
    : new Map(emails.map(email=>[email,{locations:{CM:[],CND:[],END:[],QND:[]}}]));
  const master=directoryEnabled?await loadMasterFromDirectory(env,directory):await loadMaster(env,emails);
  let updatedRows=0,unchangedRows=0,unmatchedRows=0,invalidRows=0,unusableWrites=0,directoryWrites=0,removalGridWrites=0;

  for(const row of rows){
    const email=normalizeContactEmail(row?.[mapping.email]);
    if(!email){invalidRows++;continue;}

    const status=clean(row?.[mapping.status]);
    const contactName=contactNameOf(row,mapping);
    const phone=clean(row?.[mapping.phone]);
    const ext=clean(row?.[mapping.extension]);
    const location=directory.get(email)||{locations:{CM:[],CND:[],END:[],QND:[]}};
    const m=master.get(email);

    if(m){
      if(norm(m.email_delivery)===norm(status)) unchangedRows++;
      else{
        await env.CHUCK_DATA_DB.prepare(`UPDATE COE_MASTER SET email_delivery=? WHERE id=? AND COALESCE(TRIM(email_delivery),'')<>?`).bind(status,m.id,status).run();
        updatedRows++;
        m.email_delivery=status;
      }
    }else{
      const naId=await upsertEmailNaByDirectory(env,{contactName,email,phone,ext,status,ids:location.locations.END});
      unmatchedRows++;
      if(naId&&!location.locations.END.includes(naId)){
        if(directoryEnabled){
          const changed=await addDirectoryLocationIds(env,email,'END',[naId]);
          directoryWrites+=Number(changed?.writes||0);
        }
        location.locations.END=[...new Set([...(location.locations.END||[]),naId])];
      }
    }

    const hardBounce=isHardBounce(status);
    if(hardBounce) unusableWrites+=await setUndelivered(env,{email,contactName,phone,ext,status});
    else unusableWrites+=await clearUndelivered(env,email);

    if(removalEnabled){
      const removal=await setUndeliveredRemovalState(env,email,{
        undelivered:hardBounce
      });
      removalGridWrites+=Number(removal?.writes||0);
    }
  }

  return{updatedRows,unchangedRows,unmatchedRows,invalidRows,unusableWrites,directoryWrites,removalGridWrites,processedRows:rows.length};
}

export async function applyCallOutreachBatch(env,rows=[],mapping={}){
  const emails=uniqueEmails(rows,mapping.email);
  const directoryEnabled=await emailDirectoryAvailable(env);
  const removalEnabled=await removalGridAvailable(env);
  const directory=directoryEnabled
    ? await lookupDirectoryLeads(env,emails)
    : new Map(emails.map(email=>[email,{locations:{CM:[],CND:[],END:[],QND:[]}}]));
  const master=directoryEnabled?await loadMasterFromDirectory(env,directory):await loadMaster(env,emails);

  let updatedRows=0,unchangedRows=0,unmatchedRows=0,invalidRows=0;
  let unusableWrites=0,directoryWrites=0,removalGridWrites=0;
  let unusableRows=0,usableRows=0;

  for(const row of rows){
    const email=normalizeContactEmail(row?.[mapping.email]);
    if(!email){invalidRows++;continue;}

    const status=clean(row?.[mapping.status]);
    const contactName=contactNameOf(row,mapping);
    const phone=clean(row?.[mapping.phone]);
    const ext=clean(row?.[mapping.extension]);
    const location=directory.get(email)||{locations:{CM:[],CND:[],END:[],QND:[]}};
    const m=master.get(email);

    if(m){
      if(clean(m.call_outcome)===status) unchangedRows++;
      else{
        await env.CHUCK_DATA_DB.prepare(
          `UPDATE COE_MASTER SET call_outcome=? WHERE id=? AND COALESCE(TRIM(call_outcome),'')<>?`
        ).bind(status,m.id,status).run();
        updatedRows++;
        m.call_outcome=status;
      }
    }else{
      const naId=directoryEnabled
        ? await upsertContactNaByDirectory(env,{contactName,email,phone,ext,status,ids:location.locations.CND})
        : await upsertContactNa(env,{contactName,email,phone,ext,status});
      unmatchedRows++;

      if(directoryEnabled&&naId&&!location.locations.CND.includes(naId)){
        const changed=await addDirectoryLocationIds(env,email,'CND',[naId]);
        directoryWrites+=Number(changed?.writes||0);
        location.locations.CND=[...new Set([...(location.locations.CND||[]),naId])];
      }
    }

    const unusable=isUnusableCallOutcome(status);
    if(unusable){
      unusableRows++;
      unusableWrites+=await setWrongNumber(env,{email,contactName,phone,ext,status});
    }else{
      usableRows++;
      unusableWrites+=await clearWrongNumber(env,email,phone);
    }

    if(removalEnabled){
      const removal=await setUnusableRemovalState(env,email,{unusable});
      removalGridWrites+=Number(removal?.writes||0);
    }
  }

  return{
    updatedRows,unchangedRows,unmatchedRows,invalidRows,
    unusableWrites,directoryWrites,removalGridWrites,
    unusableRows,usableRows,processedRows:rows.length
  };
}

export async function reconcileUnusableForMaster(env,{email,emailDelivery,callOutcome,bridgeRow={}}={}){
  const normalizedEmail=normalizeContactEmail(email);
  if(!normalizedEmail)return{emailWrites:0,callWrites:0};
  const contactName=[clean(bridgeRow.first_name),clean(bridgeRow.last_name)].filter(Boolean).join(' ');
  const phone=clean(bridgeRow.contact_phone);
  const ext=clean(bridgeRow.extension);
  let emailWrites=0,callWrites=0;
  if(clean(emailDelivery)){
    emailWrites=isHardBounce(emailDelivery)
      ? await setUndelivered(env,{email:normalizedEmail,contactName,phone,ext,status:emailDelivery})
      : await clearUndelivered(env,normalizedEmail);
  }
  if(clean(callOutcome)){
    const unusable=isUnusableCallOutcome(callOutcome);
    callWrites=unusable
      ? await setWrongNumber(env,{email:normalizedEmail,contactName,phone,ext,status:callOutcome})
      : await clearWrongNumber(env,normalizedEmail,phone);

    if(await removalGridAvailable(env)){
      const removal=await setUnusableRemovalState(env,normalizedEmail,{unusable});
      callWrites+=Number(removal?.writes||0);
    }
  }
  return{emailWrites,callWrites};
}

export async function handleAuthorizedOutreachJob(message,env){
  const p=message.payload||{},preview=message.preview||{},meta=message.metadata||{};const jobId=meta.jobId||`#COE_Data_Upsert_${new Date().toISOString().slice(0,10)}_outreach`;
  await createCoeDataJob(env,{job_id:jobId,command:'OUTREACH_UPDATE',requester_slack_id:message.userId,source_file:p.fileRef?.name||'',total_rows:preview.totalRows||p.totalRows||0,matched_rows:preview.matchedRows||0,updated_rows:preview.changedRows||0,skipped_rows:(preview.unchangedRows||0)+(preview.invalidRows||0),estimated_write_units:preview.estimatedWrites||0,estimated_read_units:preview.estimatedReads||0,total_batches:Math.ceil((preview.totalRows||0)/batchSize(env)),status:'AUTHORIZED'});
  const budget=await reserveCoeWriteBudget(env,{jobId,estimatedWrites:preview.estimatedWrites||0});if(!budget.allowed){await failCoeDataJob(env,jobId,'COE daily write budget would exceed the hard limit.');throw permanent('COE daily write budget would exceed the hard limit.');}const readBudget=await reserveCoeReadBudget(env,{jobId,estimatedReads:preview.estimatedReads||0});if(!readBudget.allowed){await failCoeDataJob(env,jobId,'COE daily read budget would exceed the 4M engineering ceiling.');throw permanent('COE daily read budget would exceed the 4M engineering ceiling.');}
  await env.COE_CLEANER_PIPELINE.send({type:'OUTREACH_BATCH',jobId,pendingId:message.pendingId,userId:message.userId,payload:p,startOffset:0,totalRows:preview.totalRows||p.totalRows||0});await updateCoeDataJob(env,jobId,{status:'PROCESSING'});return{queued:true,jobId};
}

export async function handleOutreachBatchMessage(message,env){
  const p=message.payload||{};const {downloadSlackFile}=await import('../../../integrations/slack/client.js');const downloaded=await downloadSlackFile(env.SLACK_BOT_TOKEN,p.fileRef);const {readOutreachRows}=await import('../../../features/coe/outreachUpdate.js');const parsed=readOutreachRows({fileData:downloaded.fileData,fileName:downloaded.fileName||p.fileRef?.name});const size=batchSize(env),start=Math.max(0,Number(message.startOffset||0)),slice=parsed.rows.slice(start,start+size);const result=p.type==='call'?await applyCallOutreachBatch(env,slice,p.mapping):await applyEmailOutreachBatch(env,slice,p.mapping);const job=await getJob(env,message.jobId);const completed=Math.min(parsed.rows.length,start+slice.length),batchNo=Math.ceil(completed/size);await updateCoeDataJob(env,message.jobId,{updated_rows:Number(job?.updated_rows||0)+result.updatedRows,skipped_rows:Number(job?.skipped_rows||0)+result.unchangedRows+result.invalidRows,inserted_rows:Number(job?.inserted_rows||0)+result.unmatchedRows,completed_batches:batchNo,status:completed>=parsed.rows.length?'COMPLETED':'PROCESSING',completed_at:completed>=parsed.rows.length?new Date().toISOString():''});if(completed<parsed.rows.length){await env.COE_CLEANER_PIPELINE.send({...message,type:'OUTREACH_BATCH',startOffset:completed});}else{const final=await getJob(env,message.jobId);await sendCoeDataJobAuditDm(env,final).catch(()=>{});}return{...result,start,completed};
}

async function getJob(env,id){return env.COE_CLEANER_DB.prepare(`SELECT * FROM coe_data_jobs WHERE job_id=?`).bind(id).first();}
async function loadMasterFromDirectory(env,directory){const db=requireInj(env),out=new Map(),ids=[];for(const location of directory.values())ids.push(...(location?.locations?.CM||[]));const unique=[...new Set(ids)];const byId=new Map();for(const chunk of chunks(unique,80)){if(!chunk.length)continue;const r=await db.prepare(`SELECT id,email_id,email_delivery,call_outcome FROM COE_MASTER WHERE id IN (${chunk.map(()=>'?').join(',')})`).bind(...chunk).all();for(const row of rowsOf(r))byId.set(Number(row.id),row);}for(const [email,location] of directory){for(const id of location?.locations?.CM||[]){const row=byId.get(Number(id));if(row&&normalizeContactEmail(row.email_id)===email){out.set(email,row);break;}}}return out;}
async function loadMaster(env,emails){const db=requireInj(env),out=new Map();for(const chunk of chunks(emails,80)){if(!chunk.length)continue;const r=await db.prepare(`SELECT id,email_id,email_delivery,call_outcome FROM COE_MASTER WHERE LOWER(TRIM(email_id)) IN (${chunk.map(()=>'?').join(',')})`).bind(...chunk).all();for(const row of rowsOf(r)){const e=normalizeContactEmail(row.email_id);if(e&&!out.has(e))out.set(e,row);}}return out;}
async function setUndelivered(env,{email,contactName,phone,ext,status}){
  const db=requireCleaner(env);
  const found=await db.prepare(`SELECT "Contact Name" AS contact_name,"Contact Phone" AS contact_phone,"Extension" AS extension,"Email Delivery" AS email_delivery FROM Unusable_Contacts WHERE LOWER(TRIM("Email Address"))=? LIMIT 1`).bind(email).first();
  if(found){
    if(norm(found.email_delivery)===norm(status)&&clean(found.contact_name)===clean(contactName)&&clean(found.contact_phone)===clean(phone)&&clean(found.extension)===clean(ext))return 0;
    await db.prepare(`UPDATE Unusable_Contacts SET "Contact Name"=?,"Contact Phone"=?,"Extension"=?,"Email Delivery"=? WHERE LOWER(TRIM("Email Address"))=?`).bind(contactName,phone,ext,status,email).run();
    return 1;
  }
  await db.prepare(`INSERT INTO Unusable_Contacts("Contact Name","Email Address","Contact Phone","Extension","Email Delivery","Call Outcome") VALUES(?,?,?,?,?,?)`).bind(contactName,email,phone,ext,status,'').run();
  return 1;
}
async function clearUndelivered(env,email){
  const db=requireCleaner(env);
  const found=await db.prepare(`SELECT "Email Delivery" AS email_delivery,"Call Outcome" AS call_outcome FROM Unusable_Contacts WHERE LOWER(TRIM("Email Address"))=? LIMIT 1`).bind(email).first();
  if(!found)return 0;
  if(clean(found.call_outcome)){
    if(!clean(found.email_delivery))return 0;
    await db.prepare(`UPDATE Unusable_Contacts SET "Email Delivery"='' WHERE LOWER(TRIM("Email Address"))=?`).bind(email).run();
    return 1;
  }
  await db.prepare(`DELETE FROM Unusable_Contacts WHERE LOWER(TRIM("Email Address"))=?`).bind(email).run();
  return 1;
}
async function setWrongNumber(env,{email,contactName,phone,ext,status}){
  const db=requireCleaner(env);
  const found=await db.prepare(`SELECT "Contact Name" AS contact_name,"Contact Phone" AS contact_phone,"Extension" AS extension,"Call Outcome" AS call_outcome FROM Unusable_Contacts WHERE LOWER(TRIM("Email Address"))=? LIMIT 1`).bind(email).first();
  if(found){
    if(norm(found.call_outcome)===norm(status)&&clean(found.contact_name)===clean(contactName)&&clean(found.contact_phone)===clean(phone)&&clean(found.extension)===clean(ext))return 0;
    await db.prepare(`UPDATE Unusable_Contacts SET "Contact Name"=?,"Contact Phone"=?,"Extension"=?,"Call Outcome"=? WHERE LOWER(TRIM("Email Address"))=?`).bind(contactName,phone,ext,status,email).run();
    return 1;
  }
  await db.prepare(`INSERT INTO Unusable_Contacts("Contact Name","Email Address","Contact Phone","Extension","Email Delivery","Call Outcome") VALUES(?,?,?,?,?,?)`).bind(contactName,email,phone,ext,'',status).run();
  return 1;
}
async function clearWrongNumber(env,email,phone){
  const db=requireCleaner(env);
  const found=await db.prepare(`SELECT "Email Delivery" AS email_delivery,"Call Outcome" AS call_outcome FROM Unusable_Contacts WHERE LOWER(TRIM("Email Address"))=? LIMIT 1`).bind(email).first();
  if(!found)return 0;
  if(clean(found.email_delivery)){
    if(!clean(found.call_outcome))return 0;
    await db.prepare(`UPDATE Unusable_Contacts SET "Call Outcome"='' WHERE LOWER(TRIM("Email Address"))=?`).bind(email).run();
    return 1;
  }
  await db.prepare(`DELETE FROM Unusable_Contacts WHERE LOWER(TRIM("Email Address"))=?`).bind(email).run();
  return 1;
}
async function upsertEmailNaByDirectory(env,{contactName,email,phone,ext,status,ids=[]}){const db=requireInj(env);const known=[...new Set((ids||[]).map(Number).filter(Number.isFinite))].sort((a,b)=>b-a);for(const id of known){const row=await db.prepare(`SELECT id,"Email Address" AS email FROM Email_NA_DB WHERE id=? LIMIT 1`).bind(id).first();if(normalizeContactEmail(row?.email)!==email)continue;await db.prepare(`UPDATE Email_NA_DB SET "Contact Name"=?,"Contact Phone"=?,"Extension"=?,"Email Delivery"=? WHERE id=?`).bind(contactName,phone,ext,status,id).run();return id;}const result=await db.prepare(`INSERT INTO Email_NA_DB("Contact Name","Email Address","Contact Phone","Extension","Email Delivery",created_at) VALUES(?,?,?,?,?,?)`).bind(contactName,email,phone,ext,status,new Date().toISOString()).run();return Number(result?.meta?.last_row_id||0)||Number((await db.prepare(`SELECT id FROM Email_NA_DB WHERE "Email Address"=? ORDER BY id DESC LIMIT 1`).bind(email).first())?.id||0);}
async function upsertEmailNa(env,{contactName,email,phone,ext,status}){return upsertEmailNaByDirectory(env,{contactName,email,phone,ext,status,ids:[]});}
async function upsertContactNaByDirectory(env,{contactName,email,phone,ext,status,ids=[]}){const db=requireInj(env);const known=[...new Set((ids||[]).map(Number).filter(Number.isFinite))].sort((a,b)=>b-a);for(const id of known){const row=await db.prepare(`SELECT id,"Email Address" AS email FROM Contact_NA_DB WHERE id=? LIMIT 1`).bind(id).first();if(normalizeContactEmail(row?.email)!==email)continue;await db.prepare(`UPDATE Contact_NA_DB SET "Contact Name"=?,"Contact Phone"=?,"Extension"=?,"Call Outcome"=? WHERE id=?`).bind(contactName,phone,ext,status,id).run();return id;}const result=await db.prepare(`INSERT INTO Contact_NA_DB("Contact Name","Email Address","Contact Phone","Extension","Call Outcome",created_at) VALUES(?,?,?,?,?,?)`).bind(contactName,email,phone,ext,status,new Date().toISOString()).run();return Number(result?.meta?.last_row_id||0)||Number((await db.prepare(`SELECT id FROM Contact_NA_DB WHERE "Email Address"=? ORDER BY id DESC LIMIT 1`).bind(email).first())?.id||0);}
async function upsertContactNa(env,{contactName,email,phone,ext,status}){const db=requireInj(env);const f=await db.prepare(`SELECT id FROM Contact_NA_DB WHERE LOWER(TRIM("Email Address"))=? ORDER BY id DESC LIMIT 1`).bind(email).first();if(f){await db.prepare(`UPDATE Contact_NA_DB SET "Contact Name"=?,"Contact Phone"=?,"Extension"=?,"Call Outcome"=? WHERE id=?`).bind(contactName,phone,ext,status,f.id).run();return Number(f.id||0);}const result=await db.prepare(`INSERT INTO Contact_NA_DB("Contact Name","Email Address","Contact Phone","Extension","Call Outcome",created_at) VALUES(?,?,?,?,?,?)`).bind(contactName,email,phone,ext,status,new Date().toISOString()).run();return Number(result?.meta?.last_row_id||0)||Number((await db.prepare(`SELECT id FROM Contact_NA_DB WHERE LOWER(TRIM("Email Address"))=? ORDER BY id DESC LIMIT 1`).bind(email).first())?.id||0);}
function contactNameOf(row,m){const direct=m.contactName>=0?clean(row[m.contactName]):'';if(direct)return direct;return[ m.firstName>=0?clean(row[m.firstName]):'',m.lastName>=0?clean(row[m.lastName]):''].filter(Boolean).join(' ');}
function isHardBounce(v){return norm(v)==='hard bounce';}
function uniqueEmails(rows,i){return[...new Set((rows||[]).map(r=>normalizeContactEmail(r?.[i])).filter(Boolean))];}
function chunks(a,n){const o=[];for(let i=0;i<a.length;i+=n)o.push(a.slice(i,i+n));return o;}function rowsOf(r){return Array.isArray(r)?r:(r?.results||[]);}function clean(v){return String(v??'').trim();}function norm(v){return clean(v).toLowerCase();}function requireInj(env){if(!env?.CHUCK_DATA_DB)throw new Error('CHUCK_DATA_DB is required.');return env.CHUCK_DATA_DB;}function requireCleaner(env){if(!env?.COE_CLEANER_DB)throw new Error('COE_CLEANER_DB is required.');return env.COE_CLEANER_DB;}function batchSize(env){const n=Number.parseInt(String(env?.COE_DATA_BATCH_SIZE||1000),10);return Number.isFinite(n)&&n>0?n:1000;}function permanent(msg){const e=new Error(msg);e.permanent=true;return e;}
