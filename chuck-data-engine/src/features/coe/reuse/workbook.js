import { read, utils } from 'xlsx';
import { readCleanedCallData, parseWorkbook, serializeCleanerArtifacts } from '../cleaner/workbook.js';
import { EMAIL_DATA_HEADERS } from '../cleaner/engine.js';
import { isUsableContactEmail, findHeaderColumn } from '../data/contactIdentity.js';

export function readReusableData({fileData,fileName='reuse.xlsx'}={}){
  const call=readCleanedCallData({fileData,fileName});
  let emailHeaders=[...EMAIL_DATA_HEADERS], emailRows=[];
  if(/\.xlsx$/i.test(fileName)){
    try{const wb=parseWorkbook(fileData,fileName);const name=wb.SheetNames.find(n=>norm(n)==='email data');if(name){const rows=utils.sheet_to_json(wb.Sheets[name],{header:1,raw:true,defval:'',blankrows:false});if(Array.isArray(rows)&&rows.length){emailHeaders=(rows[0]||[]).map(v=>String(v??'').trim());emailRows=rows.slice(1).filter(r=>Array.isArray(r)&&r.some(v=>String(v??'').trim()));}}}catch{}
  }
  if(!emailRows.length) ({emailHeaders,emailRows}=deriveEmailData(call.callHeaders,call.callRows));
  return {...call,emailHeaders,emailRows};
}

export function deriveEmailData(callHeaders=[],callRows=[]){
  const idx={company:findHeaderColumn(callHeaders,['Company Name']),first:findHeaderColumn(callHeaders,['First Name']),last:findHeaderColumn(callHeaders,['Last Name']),email:findHeaderColumn(callHeaders,['Email ID','Email Address']),title:findHeaderColumn(callHeaders,['Job Title']),website:findHeaderColumn(callHeaders,['Company Domain Name','Company Website']),campaign:findHeaderColumn(callHeaders,['Campaign']),product:findHeaderColumn(callHeaders,['Product'])};
  const seen=new Set(), rows=[];
  for(const row of callRows||[]){const email=idx.email>=0?String(row[idx.email]??'').trim():'';if(!isUsableContactEmail(email))continue;const key=email.toLowerCase();if(seen.has(key))continue;seen.add(key);rows.push([val(row,idx.company),val(row,idx.first),val(row,idx.last),email,val(row,idx.title),val(row,idx.website),val(row,idx.campaign),val(row,idx.product)]);}
  return {emailHeaders:[...EMAIL_DATA_HEADERS],emailRows:rows};
}

export function buildReuseOutput({parsed,client,campaign,now=new Date()}={}){
  if(!parsed?.callHeaders?.length)throw new Error('Reusable CALL_DATA is required.');
  if(!String(client||'').trim())throw new Error('Client is required for COE_Reuse.');
  if(!String(campaign||'').trim())throw new Error('Campaign is required for COE_Reuse.');
  const ct=ctParts(now); const week=Math.ceil(ct.day/7); const month=ct.monthName; const year=String(ct.year); const tag=`${clean(client)}_${year}_${month}_${week}_${clean(campaign)}`;
  const headers=[...parsed.callHeaders];
  const indexes={date:findHeaderColumn(headers,['Date']),campaign:findHeaderColumn(headers,['Campaign']),week:findHeaderColumn(headers,['Week Number']),month:findHeaderColumn(headers,['Month']),year:findHeaderColumn(headers,['Year']),client:findHeaderColumn(headers,['Client']),tags:findHeaderColumn(headers,['Tags'])};
  const callRows=(parsed.callRows||[]).map(row=>{const n=[...row];set(n,indexes.date,excelSerial(ct.year,ct.month,ct.day));set(n,indexes.campaign,clean(campaign));set(n,indexes.week,String(week));set(n,indexes.month,month);set(n,indexes.year,year);set(n,indexes.client,clean(client));set(n,indexes.tags,tag);return n;});
  const emailHeaders=[...(parsed.emailHeaders||EMAIL_DATA_HEADERS)]; const eCampaign=findHeaderColumn(emailHeaders,['Campaign']);
  let emailRows=(parsed.emailRows||[]).map(row=>{const n=[...row];set(n,eCampaign,clean(campaign));return n;});
  if(!emailRows.length)({emailRows}=deriveEmailData(headers,callRows));
  const result={callHeaders:headers,callRows,emailHeaders,emailRows,fileTag:tag,settings:{client:clean(client),campaign:clean(campaign),runDateText:`${ct.month}/${ct.day}/${ct.year}`,weekNumber:week,month,year},stats:{callRows:callRows.length,emailRows:emailRows.length}};
  return serializeCleanerArtifacts(result);
}

export async function handleAuthorizedReuseJob(message,env){
  const p=message.payload||{}, preview=message.preview||{}, metadata=message.metadata||{};
  const {createCoeDataJob,reserveCoeWriteBudget,reserveCoeReadBudget,updateCoeDataJob,completeCoeDataJob,failCoeDataJob}=await import('../data/jobStore.js');
  const {queueCleanedWorkbookDatabaseImport}=await import('../../../data/db/cleaner/d1Pipeline.js');
  const {sendApprovedNewSheetNotification}=await import('../cleaner/notification.js');
  const {sendCoeDataJobAuditDm}=await import('../data/auditDm.js');
  const jobId=metadata.jobId||`#COE_Data_Upsert_${new Date().toISOString().slice(0,10)}_reuse`;
  await createCoeDataJob(env,{job_id:jobId,command:'COE_REUSE',requester_slack_id:message.userId,source_file:p.sourceFileName||'',workbook_name:p.csvFileRef?.name||'',total_rows:preview.callRows||0,inserted_rows:preview.bridgeNew||0,updated_rows:preview.bridgeAppearanceUpdates||0,skipped_rows:preview.bridgeUnchanged||0,estimated_write_units:preview.estimatedWrites||0,estimated_read_units:preview.estimatedReads||0,status:'AUTHORIZED'});
  const budget=await reserveCoeWriteBudget(env,{jobId,estimatedWrites:preview.estimatedWrites||0});if(!budget.allowed){await failCoeDataJob(env,jobId,'COE daily write budget would exceed the hard limit.');throw new Error('COE daily write budget would exceed the hard limit.');}const readBudget=await reserveCoeReadBudget(env,{jobId,estimatedReads:preview.estimatedReads||0});if(!readBudget.allowed){await failCoeDataJob(env,jobId,'COE daily read budget would exceed the 4M engineering ceiling.');throw new Error('COE daily read budget would exceed the 4M engineering ceiling.');}
  const dbResult=await queueCleanedWorkbookDatabaseImport({context:{env,userId:message.userId,actorId:message.userId},fileRef:p.csvFileRef,totalRows:preview.callRows||0,coeDataJobId:jobId});
  const notification=await sendApprovedNewSheetNotification(env,{...(p.summary||{}),status:'Complete'});
  try{const {resolveAccountTeamFromD1}=await import('../../../data/db/organization/store.js');const team=await resolveAccountTeamFromD1(env,p.summary?.client||'');if(team?.atl_member_id&&notification?.ts){const {postSlackMessage}=await import('../../../integrations/slack/client.js');const channel=String(env.CLEANER_NEW_SHEET_CHANNEL_ID||'C0BH3BWNQE9').trim();await postSlackMessage(env.SLACK_BOT_TOKEN,channel,`<@${team.atl_member_id}> new COE sheet is ready for ${p.summary?.client||'the selected Client'}.`,{threadTs:notification.ts});}}catch(error){console.warn('COE_Reuse ATL thread tag skipped:',error);}
  if(dbResult?.alreadyCompleted){const completed=await completeCoeDataJob(env,jobId);await sendCoeDataJobAuditDm(env,completed).catch(()=>{});}else await updateCoeDataJob(env,jobId,{status:'PROCESSING'});return{queued:true,jobId,dbResult};
}

function ctParts(now){const f=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});const parts=Object.fromEntries(f.formatToParts(now).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));const month=Number(parts.month),day=Number(parts.day),year=Number(parts.year);return{month,day,year,monthName:new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'long'}).format(new Date(Date.UTC(year,month-1,1)))};}
function excelSerial(y,m,d){return Math.floor((Date.UTC(y,m-1,d)-Date.UTC(1899,11,30))/86400000);}
function set(row,index,value){if(index>=0)row[index]=value;}
function val(row,index){return index>=0?row[index]??'':'';}
function norm(v){return String(v??'').trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ');}
function clean(v){return String(v??'').trim();}
