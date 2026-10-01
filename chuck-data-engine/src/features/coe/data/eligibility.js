import {
  contactIdentityFromRow,
  findEmailColumn,
  normalizeContactEmail
} from './contactIdentity.js';

import {
  hashRemovalEmail,
  removalGridAvailable
} from '../../../data/removalGrid.js';

const DEFAULT_CHUNK = 80;

export async function loadEligibilitySnapshot(env, contactsOrEmails = []) {
  const contacts = normalizeContacts(contactsOrEmails);
  const emailSet = new Set(contacts.map(contact => contact.email).filter(Boolean));

  if (!emailSet.size) return emptyEligibilitySnapshot("cleaner_removal_grid");

  const injDb = env?.CHUCK_DATA_DB;
  if (!injDb) throw new Error('CHUCK_DATA_DB D1 binding is required for Cleaner removal rules.');

  if (await removalGridAvailable(env)) {
    return loadEligibilitySnapshotFromRemovalGrid(env, [...emailSet]);
  }

  // Compatibility fallback for local/older test databases that do not yet
  // contain cleaner_removal_grid. Production Cleaner uses the hash grid.
  return loadLegacyEligibilitySnapshot(env, [...emailSet]);
}

async function loadEligibilitySnapshotFromRemovalGrid(env, emails = []) {
  const db = env.CHUCK_DATA_DB;
  const routes = await Promise.all(emails.map(hashRemovalEmail));
  const columns = [...new Set(routes.map(route => route.column))].sort();

  if (!columns.length) return emptyEligibilitySnapshot("cleaner_removal_grid");

  const selectColumns = columns.map(quoteHashColumn).join(',');
  const result = await db.prepare(
    `SELECT category,shard,${selectColumns}
     FROM cleaner_removal_grid
     WHERE category IN (
       'Meeting','NDA','RFQ',
       'Unusable_Only','Undelivered_Only',
       'Unusable_Undelivered','Unusable_And_Undelivered'
     )
     ORDER BY category,shard`
  ).all();
  const rows = rowsOf(result);

  const qboHashes = new Set();
  const unusableHashes = new Set();
  const undeliveredHashes = new Set();

  for (const row of rows) {
    const category = String(row?.category || '').trim();
    for (const column of columns) {
      const hashes = parseHashCell(row?.[column]);
      if (!hashes.length) continue;

      if (['Meeting','NDA','RFQ'].includes(category)) {
        for (const hash of hashes) qboHashes.add(hash);
      }
      if (category === 'Unusable_Only' || isCombinedCategory(category)) {
        for (const hash of hashes) unusableHashes.add(hash);
      }
      if (category === 'Undelivered_Only' || isCombinedCategory(category)) {
        for (const hash of hashes) undeliveredHashes.add(hash);
      }
    }
  }

  const qboEmails = new Set();
  const callUnusableEmails = new Set();
  const hardBounceEmails = new Set();

  for (const route of routes) {
    if (qboHashes.has(route.hashKey)) qboEmails.add(route.email);
    if (unusableHashes.has(route.hashKey)) callUnusableEmails.add(route.email);
    if (undeliveredHashes.has(route.hashKey)) hardBounceEmails.add(route.email);
  }

  return eligibilitySnapshot({
    qboEmails,
    callUnusableEmails,
    hardBounceEmails,
    source: 'cleaner_removal_grid',
    gridRowsRead: rows.length,
    gridBucketsRead: columns.length
  });
}

async function loadLegacyEligibilitySnapshot(env, emails = []) {
  const qboEmails = new Set();
  const hardBounceEmails = new Set();
  const callUnusableEmails = new Set();
  const unusableCallOutcomes = callUnusableSet(env);
  const injDb = env?.CHUCK_DATA_DB;
  const cleanerDb = env?.COE_CLEANER_DB;

  if (!cleanerDb) {
    throw new Error('cleaner_removal_grid is not available and COE_CLEANER_DB legacy fallback is not configured.');
  }

  for (const chunk of chunks(emails, chunkSize(env))) {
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

  for (const chunk of chunks(emails, chunkSize(env))) {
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

  return eligibilitySnapshot({
    qboEmails,
    callUnusableEmails,
    hardBounceEmails,
    source: 'legacy_lookup',
    gridRowsRead: 0,
    gridBucketsRead: 0
  });
}

function eligibilitySnapshot({
  qboEmails = new Set(),
  callUnusableEmails = new Set(),
  hardBounceEmails = new Set(),
  source = '',
  gridRowsRead = 0,
  gridBucketsRead = 0
} = {}) {
  return {
    qboEmails,
    hardBounceEmails,
    callUnusableEmails,
    wrongEmailKeys: callUnusableEmails,
    wrongPhoneKeys: new Set(),
    undeliveredByEmail: new Map([...hardBounceEmails].map(email => [email, ''])),
    removalSource: source,
    gridRowsRead,
    gridBucketsRead
  };
}

function emptyEligibilitySnapshot(source = '') {
  return eligibilitySnapshot({ source });
}

function parseHashCell(value) {
  return [...new Set(String(value ?? '')
    .split(';')
    .map(item => item.trim().toLowerCase())
    .filter(item => /^[0-9a-f]{32}$/.test(item)))];
}

function quoteHashColumn(value) {
  const column = String(value || '');
  if (!/^H\d{2}$/.test(column)) throw new Error(`Unsafe cleaner_removal_grid column: ${column}`);
  return `"${column}"`;
}

function isCombinedCategory(value) {
  return value === 'Unusable_Undelivered' || value === 'Unusable_And_Undelivered';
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

function rowsOf(result) {
  if (Array.isArray(result)) return result;
  return Array.isArray(result?.results) ? result.results : [];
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
