import {
  contactIdentityFromRow,
  findEmailColumn,
  normalizeContactEmail
} from './contactIdentity.js';

const DEFAULT_CHUNK = 80;

export async function loadEligibilitySnapshot(env, contactsOrEmails = []) {
  const contacts = normalizeContacts(contactsOrEmails);
  const emailSet = new Set(contacts.map(contact => contact.email).filter(Boolean));
  const qboEmails = new Set();
  const hardBounceEmails = new Set();
  const callUnusableEmails = new Set();
  const unusableCallOutcomes = callUnusableSet(env);

  const injDb = env?.CHUCK_DATA_DB;
  if (!injDb) throw new Error('CHUCK_DATA_DB D1 binding is required for QBO removal.');
  const cleanerDb = env?.COE_CLEANER_DB;
  if (!cleanerDb) throw new Error('COE_CLEANER_DB D1 binding is required for removal rules.');

  for (const chunk of chunks([...emailSet], chunkSize(env))) {
    if (!chunk.length) continue;
    const sql = `SELECT LOWER(TRIM(prospect_email)) AS email_norm FROM qbo_records
      WHERE prospect_email IS NOT NULL AND TRIM(prospect_email)<>''
      AND LOWER(TRIM(prospect_email)) IN (${chunk.map(() => '?').join(',')})
      AND ((qbo='Meeting' AND is_approved=1) OR qbo IN ('NDA','RFQ'))
      GROUP BY LOWER(TRIM(prospect_email))`;
    const rows = await allRows(injDb.prepare(sql).bind(...chunk));
    for (const row of rows) {
      const email = normalizeContactEmail(row.email_norm);
      if (email) qboEmails.add(email);
    }
  }

  for (const chunk of chunks([...emailSet], chunkSize(env))) {
    if (!chunk.length) continue;
    const sql = `SELECT LOWER(TRIM("Email Address")) AS email_norm,
      "Email Delivery" AS email_delivery,
      "Call Outcome" AS call_outcome
      FROM Unusable_Contacts
      WHERE "Email Address" IS NOT NULL AND TRIM("Email Address")<>''
      AND LOWER(TRIM("Email Address")) IN (${chunk.map(() => '?').join(',')})`;
    const rows = await safeTableAll(cleanerDb, sql, chunk, 'Unusable_Contacts');
    for (const row of rows) {
      const email = normalizeContactEmail(row.email_norm);
      if (!email) continue;
      if (normalizeStatus(row.email_delivery) === 'hard bounce') hardBounceEmails.add(email);
      if (unusableCallOutcomes.has(normalizeStatus(row.call_outcome))) callUnusableEmails.add(email);
    }
  }

  // Compatibility aliases are intentionally preserved so chuck-automation does not
  // need a second deployment for this database-model correction.
  return {
    qboEmails,
    hardBounceEmails,
    callUnusableEmails,
    wrongEmailKeys: callUnusableEmails,
    wrongPhoneKeys: new Set(),
    undeliveredByEmail: new Map([...hardBounceEmails].map(email => [email, '']))
  };
}

export function applySharedEligibility({ callHeaders = [], callRows = [], emailHeaders = [], emailRows = [], snapshot } = {}) {
  const snap = snapshot || {};
  const qboEmails = asSet(snap.qboEmails);
  const callUnusableEmails = snap.callUnusableEmails instanceof Set
    ? snap.callUnusableEmails
    : asSet(snap.wrongEmailKeys);
  const hardBounceEmails = snap.hardBounceEmails instanceof Set
    ? snap.hardBounceEmails
    : new Set(mapKeys(snap.undeliveredByEmail));

  const callEmailIndex = findEmailColumn(callHeaders);
  const emailEmailIndex = findEmailColumn(emailHeaders);
  if (callEmailIndex < 0) throw new Error('CALL_DATA email column is required for removal rules.');
  if (emailEmailIndex < 0) throw new Error('EMAIL_DATA email column is required for removal rules.');

  let qboRemoved = 0;
  let wrongNumbersRemoved = 0;
  let undeliveredEmailsRemoved = 0;
  const qboSeen = new Set();
  const callUnusableSeen = new Set();
  const hardBounceSeen = new Set();

  const filteredCall = [];
  for (const row of callRows || []) {
    const identity = contactIdentityFromRow(callHeaders, row);
    if (identity.email && qboEmails.has(identity.email)) {
      if (!qboSeen.has(identity.email)) {
        qboSeen.add(identity.email);
        qboRemoved += 1;
      }
      continue;
    }
    if (identity.email && callUnusableEmails.has(identity.email)) {
      if (!callUnusableSeen.has(identity.email)) {
        callUnusableSeen.add(identity.email);
        wrongNumbersRemoved += 1;
      }
      continue;
    }
    filteredCall.push([...row]);
  }

  const filteredEmail = [];
  for (const row of emailRows || []) {
    const next = [...row];
    const email = normalizeContactEmail(next[emailEmailIndex]);
    if (email && qboEmails.has(email)) {
      if (!qboSeen.has(email)) {
        qboSeen.add(email);
        qboRemoved += 1;
      }
      continue;
    }
    if (email && hardBounceEmails.has(email)) {
      if (!hardBounceSeen.has(email)) {
        hardBounceSeen.add(email);
        undeliveredEmailsRemoved += 1;
      }
      continue;
    }
    filteredEmail.push(next);
  }

  return {
    callHeaders: [...callHeaders],
    callRows: filteredCall,
    emailHeaders: [...emailHeaders],
    emailRows: filteredEmail,
    stats: {
      qboRemoved,
      wrongNumbersRemoved,
      undeliveredEmailsRemoved,
      callRowsBefore: (callRows || []).length,
      emailRowsBefore: (emailRows || []).length,
      callRowsAfter: filteredCall.length,
      emailRowsAfter: filteredEmail.length
    }
  };
}

export function collectEligibilityContacts(callHeaders = [], callRows = [], emailHeaders = [], emailRows = []) {
  const byKey = new Map();
  for (const [headers, rows] of [[callHeaders, callRows], [emailHeaders, emailRows]]) {
    for (const row of rows || []) {
      const contact = contactIdentityFromRow(headers, row);
      const key = contact.email || `${contact.nameKey}|${contact.phone}`;
      if (key && !byKey.has(key)) {
        byKey.set(key, {
          email: contact.email,
          firstName: contact.firstName,
          lastName: contact.lastName,
          phone: contact.phone,
          extension: contact.extension
        });
      }
    }
  }
  return [...byKey.values()];
}

function normalizeContacts(values) {
  return (values || []).map(value => {
    if (typeof value === 'string') return { email: normalizeContactEmail(value) };
    return {
      email: normalizeContactEmail(value?.email || value?.email_id || value?.['Email ID'] || value?.['Email Address'])
    };
  });
}
function chunks(values, size) { const out = []; for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size)); return out; }
function chunkSize(env) { const n = Number.parseInt(String(env?.COE_DATA_LOOKUP_CHUNK || DEFAULT_CHUNK), 10); return Number.isFinite(n) && n > 0 && n <= 90 ? n : DEFAULT_CHUNK; }
function callUnusableSet(env) { return new Set(String(env?.COE_UNUSABLE_CALL_OUTCOMES || '').split(',').map(normalizeStatus).filter(Boolean)); }
function normalizeStatus(value) { return String(value ?? '').trim().toLowerCase(); }
function asSet(value) { return value instanceof Set ? value : new Set(Array.isArray(value) ? value : []); }
function mapKeys(value) { return value instanceof Map ? value.keys() : Array.isArray(value) ? value.map(entry => Array.isArray(entry) ? entry[0] : '').filter(Boolean) : []; }
async function allRows(stmt) { const out = await stmt.all(); return Array.isArray(out) ? out : (out?.results || []); }
async function safeTableAll(db, sql, args, table) {
  try { return await allRows(db.prepare(sql).bind(...args)); }
  catch (error) {
    if (/no such table/i.test(String(error?.message || error))) throw new Error(`${table} D1 table is not available.`);
    throw error;
  }
}
