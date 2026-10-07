import {
  contactIdentityFromRow,
  findEmailColumn,
  normalizeContactEmail
} from './contactIdentity.js';
import { loadRemovalGridSnapshot } from './removalGrid.js';

export async function loadEligibilitySnapshot(env, contactsOrEmails = []) {
  const contacts = normalizeContacts(contactsOrEmails);
  const emails = [...new Set(contacts.map(contact => contact.email).filter(Boolean))];
  const injDb = env?.CHUCK_DATA_DB;
  if (!injDb) throw new Error('CHUCK_DATA_DB D1 binding is required for Cleaner eligibility.');

  const snapshot = await loadRemovalGridSnapshot(injDb, emails);

  // Compatibility aliases are intentionally preserved for callers that still use
  // the pre-consolidation eligibility snapshot shape.
  return {
    ...snapshot,
    wrongEmailKeys: snapshot.callUnusableEmails,
    wrongPhoneKeys: new Set(),
    undeliveredByEmail: new Map([...snapshot.hardBounceEmails].map(email => [email, '']))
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

function asSet(value) {
  return value instanceof Set ? value : new Set(Array.isArray(value) ? value : []);
}

function mapKeys(value) {
  return value instanceof Map
    ? value.keys()
    : Array.isArray(value)
      ? value.map(entry => Array.isArray(entry) ? entry[0] : '').filter(Boolean)
      : [];
}
