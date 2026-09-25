import {
  contactIdentityFromRow,
  findEmailColumn,
  findHeaderColumn,
  normalizeContactEmail,
  normalizeName,
  normalizePhone
} from './contactIdentity.js';

const DEFAULT_CHUNK = 80;

export async function loadEligibilitySnapshot(env, contactsOrEmails = []) {
  const contacts = normalizeContacts(contactsOrEmails);
  const emailSet = new Set(contacts.map(c => c.email).filter(Boolean));
  const phoneSet = new Set(contacts.map(c => c.phone).filter(Boolean));
  const qboEmails = new Set();
  const wrongEmailKeys = new Set();
  const wrongPhoneKeys = new Set();
  const undeliveredByEmail = new Map();

  const injDb = env?.CHUCK_DATA_DB;
  if (!injDb) throw new Error('CHUCK_DATA_DB D1 binding is required for QBO removal.');
  const cleanerDb = env?.COE_CLEANER_DB;
  if (!cleanerDb) throw new Error('COE_CLEANER_DB D1 binding is required for removal rules.');

  for (const chunk of chunks([...emailSet], chunkSize(env))) {
    if (!chunk.length) continue;
    const sql = `SELECT LOWER(TRIM(prospect_email)) AS email_norm FROM qbo_records
      WHERE prospect_email IS NOT NULL AND TRIM(prospect_email)<>''
      AND LOWER(TRIM(prospect_email)) IN (${chunk.map(()=>'?').join(',')})
      AND ((qbo='Meeting' AND is_approved=1) OR qbo IN ('NDA','RFQ'))
      GROUP BY LOWER(TRIM(prospect_email))`;
    const rows = await allRows(injDb.prepare(sql).bind(...chunk));
    for (const row of rows) { const email=normalizeContactEmail(row.email_norm); if(email) qboEmails.add(email); }
  }

  for (const chunk of chunks([...emailSet], chunkSize(env))) {
    if (!chunk.length) continue;
    const wrongSql = `SELECT first_name,last_name,email_address,contact_phone,extension FROM wrong_numbers
      WHERE email_address IS NOT NULL AND TRIM(email_address)<>''
      AND LOWER(TRIM(email_address)) IN (${chunk.map(()=>'?').join(',')})`;
    const wrongRows = await safeTableAll(cleanerDb, wrongSql, chunk, 'wrong_numbers');
    for (const row of wrongRows) {
      const email=normalizeContactEmail(row.email_address); if(email) wrongEmailKeys.add(email);
      const phone=normalizePhone(row.contact_phone); if(phone) wrongPhoneKeys.add(`${normalizeName(row.first_name)} ${normalizeName(row.last_name)}|${phone}`.trim());
    }

    const undeliveredSql = `SELECT first_name,last_name,email_address,replacement_email FROM undelivered_emails
      WHERE email_address IS NOT NULL AND TRIM(email_address)<>''
      AND LOWER(TRIM(email_address)) IN (${chunk.map(()=>'?').join(',')})`;
    const undelivered = await safeTableAll(cleanerDb, undeliveredSql, chunk, 'undelivered_emails');
    for (const row of undelivered) {
      const email=normalizeContactEmail(row.email_address); if(!email) continue;
      undeliveredByEmail.set(email, normalizeContactEmail(row.replacement_email));
    }
  }

  for (const chunk of chunks([...phoneSet], chunkSize(env))) {
    if (!chunk.length) continue;
    const sql = `SELECT first_name,last_name,email_address,contact_phone,extension FROM wrong_numbers
      WHERE REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(contact_phone,'+',''),'(',''),')',''),'-',''),' ',''),'.','') IN (${chunk.map(()=>'?').join(',')})`;
    const rows = await safeTableAll(cleanerDb, sql, chunk, 'wrong_numbers');
    for (const row of rows) {
      const phone=normalizePhone(row.contact_phone); if(phone) wrongPhoneKeys.add(`${normalizeName(row.first_name)} ${normalizeName(row.last_name)}|${phone}`.trim());
      const email=normalizeContactEmail(row.email_address); if(email) wrongEmailKeys.add(email);
    }
  }

  return { qboEmails, wrongEmailKeys, wrongPhoneKeys, undeliveredByEmail };
}

export function applySharedEligibility({ callHeaders = [], callRows = [], emailHeaders = [], emailRows = [], snapshot } = {}) {
  const snap = snapshot || { qboEmails:new Set(), wrongEmailKeys:new Set(), wrongPhoneKeys:new Set(), undeliveredByEmail:new Map() };
  const callEmailIndex = findEmailColumn(callHeaders);
  const emailEmailIndex = findEmailColumn(emailHeaders);
  if (callEmailIndex < 0) throw new Error('CALL_DATA email column is required for removal rules.');
  if (emailEmailIndex < 0) throw new Error('EMAIL_DATA email column is required for removal rules.');

  let qboRemoved = 0;
  let wrongNumbersRemoved = 0;
  let undeliveredEmailsRemoved = 0;
  const qboSeen = new Set();
  const wrongSeen = new Set();
  const undeliveredSeen = new Set();

  const filteredCall = [];
  for (const row of callRows || []) {
    const identity = contactIdentityFromRow(callHeaders,row);
    if (identity.email && snap.qboEmails.has(identity.email)) {
      if (!qboSeen.has(identity.email)) { qboSeen.add(identity.email); qboRemoved += 1; }
      continue;
    }
    const wrongByEmail = identity.email && snap.wrongEmailKeys.has(identity.email);
    const wrongByPhone = identity.phone && snap.wrongPhoneKeys.has(`${normalizeName(identity.firstName)} ${normalizeName(identity.lastName)}|${identity.phone}`.trim());
    if (wrongByEmail || wrongByPhone) {
      const key = identity.email || `${identity.nameKey}|${identity.phone}`;
      if (!wrongSeen.has(key)) { wrongSeen.add(key); wrongNumbersRemoved += 1; }
      continue;
    }
    filteredCall.push([...row]);
  }

  const filteredEmail = [];
  for (const row of emailRows || []) {
    const next = [...row];
    const email = normalizeContactEmail(next[emailEmailIndex]);
    if (email && snap.qboEmails.has(email)) {
      if (!qboSeen.has(email)) { qboSeen.add(email); qboRemoved += 1; }
      continue;
    }
    if (email && snap.undeliveredByEmail.has(email)) {
      const replacement = snap.undeliveredByEmail.get(email) || '';
      if (!undeliveredSeen.has(email)) { undeliveredSeen.add(email); undeliveredEmailsRemoved += 1; }
      if (replacement) {
        next[emailEmailIndex] = replacement;
      } else {
        continue;
      }
    }
    filteredEmail.push(next);
  }

  return {
    callHeaders:[...callHeaders], callRows:filteredCall,
    emailHeaders:[...emailHeaders], emailRows:filteredEmail,
    stats:{
      qboRemoved, wrongNumbersRemoved, undeliveredEmailsRemoved,
      callRowsBefore:(callRows||[]).length,emailRowsBefore:(emailRows||[]).length,
      callRowsAfter:filteredCall.length,emailRowsAfter:filteredEmail.length
    }
  };
}

export function collectEligibilityContacts(callHeaders=[],callRows=[],emailHeaders=[],emailRows=[]) {
  const byKey=new Map();
  for(const [headers,rows] of [[callHeaders,callRows],[emailHeaders,emailRows]]){
    for(const row of rows||[]){
      const c=contactIdentityFromRow(headers,row);
      const key=c.email || `${c.nameKey}|${c.phone}`;
      if(key && !byKey.has(key)) byKey.set(key,{email:c.email,firstName:c.firstName,lastName:c.lastName,phone:c.phone,extension:c.extension});
    }
  }
  return [...byKey.values()];
}

function normalizeContacts(values){
  return (values||[]).map(value=>{
    if(typeof value==='string') return {email:normalizeContactEmail(value),firstName:'',lastName:'',phone:'',extension:''};
    return {email:normalizeContactEmail(value?.email || value?.email_id || value?.['Email ID'] || value?.['Email Address']), firstName:String(value?.firstName||value?.first_name||'').trim(), lastName:String(value?.lastName||value?.last_name||'').trim(), phone:normalizePhone(value?.phone||value?.contact_phone||''), extension:String(value?.extension||'').trim()};
  });
}
function chunks(values,size){ const out=[]; for(let i=0;i<values.length;i+=size) out.push(values.slice(i,i+size)); return out; }
function chunkSize(env){ const n=Number.parseInt(String(env?.COE_DATA_LOOKUP_CHUNK||DEFAULT_CHUNK),10); return Number.isFinite(n)&&n>0&&n<=90?n:DEFAULT_CHUNK; }
async function allRows(stmt){ const out=await stmt.all(); return Array.isArray(out)?out:(out?.results||[]); }
async function safeTableAll(db,sql,args,table){ try{return await allRows(db.prepare(sql).bind(...args));}catch(error){ if(/no such table/i.test(String(error?.message||error))) throw new Error(`${table} D1 table is not available.`); throw error; } }
