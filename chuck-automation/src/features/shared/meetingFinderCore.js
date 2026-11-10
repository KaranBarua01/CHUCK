// Deterministic, read-only meeting identification. Never guess an ambiguous Response ID.
import { todayKeyInZone, addDays, parseDateKey } from '../../core/dateTime.js';

export const MEETING_TIME_ZONE = 'America/Chicago';
const REMOVABLE = new Set([
  'chuck', 'please', 'find', 'fetch', 'get', 'give', 'show', 'tell', 'me', 'us', 'what', 'whats',
  'is', 'was', 'the', 'a', 'an', 'for', 'of', 'from', 'with', 'and', 'at', 'on', 'about', 'to',
  'response', 'id', 'meeting', 'meet', 'meetings', 'call', 'calls', 'details', 'detail',
  'full', 'card', 'summary', 'recording', 'record', 'today', 'tomorrow', 'yesterday', 'in',
  'which', 'could', 'you', 'want', 'need', 'can', 'i', 'do', 'we', 'had', 'their', 'its'
]);
const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function normalizedName(value) {
  return String(value || '').replace(/[\u2019']/g, "'").replace(/'s\b/gi, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function containsPhrase(haystack, needle) {
  return Boolean(needle) && (` ${haystack} `).includes(` ${needle} `);
}

export function isMeetingLookupShape(text) {
  const value = normalizedName(String(text || '').replace(/<@[A-Z0-9]+(?:\|[^>]+)?>/gi, ' ').replace(/^\s*@chuck\b/i, ' '));
  if (!value || value.length > 180) return false;
  if (/\b(?:how many|count|totals?|aggregate|compare|versus|vs|trend|performance|rate|leaderboard|rank|why|qbos?|rfqs?|ndas?|report|all meetings|every meeting|this month|last month|this week|last week|confirm|confirmation|reminder|invited|accepted)\b/.test(value)) return false;
  if (/^(?:hi|hello|hey|good|thanks|thank you|how are|who are|what do|help|line card|account team|full record|qfr|meeting status check)\b/.test(value)) return false;
  if (/^(?:(?:meetings?|calls?)\s+(?:today|tomorrow|yesterday)|(?:today|tomorrow|yesterday)\s+(?:meetings?|calls?))$/.test(value)) return false;
  // Explicit client <> prospect syntax is role-directed; unlike unstructured
  // names it does not need capitalization or an AI call to be recognized.
  if (parseDelimitedMeetingPair(text) || parseHyphenMeetingPair(text)) return true;
  if (/\b(?:response id|call summary|meeting card|full card|recording|meeting details|find meeting|find the meeting|meeting with|meeting for|meeting at|meeting between)\b/.test(value)) return true;
  // Short-form: "Find EVCO Orthofix meeting on 2026-11-11".
  // Route to exact client+prospect lookup, not the generic QFR date list.
  if (/^(?:find|fetch|get|show(?: me)?|locate|retrieve|pull up)\s+.+\s+(?:meeting|call)(?:\s+(?:on|for|at)\s+.+)?$/.test(value)) return true;
  // Client-scoped date listings must not fall through to unfiltered analytics.
  if (/^(?:show(?: me)?\s+)?(?:meetings?\s+(?:today|tomorrow|yesterday)\s+(?:for|at)|(?:today|tomorrow|yesterday)\s+meetings?\s+(?:for|at))\b/.test(value)) return true;
  // Naked client + prospect phrase, e.g. "Focal Point Kelvin". Match only if a real
  // client is present in that date's records (checked later, not by grammar alone).
  const raw = String(text || '').replace(/<@[A-Z0-9]+(?:\|[^>]+)?>/gi, ' ').replace(/^\s*@chuck\b/i, ' ').trim()
    .replace(/\b(?:today|yesterday|tomorrow)\b/gi,' ')
    .replace(/\b(?:(?:last|next|this|on)\s+)?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi,' ')
    .replace(/\b(?:on\s+)?\d{4}-\d{2}-\d{2}\b/gi,' ')
    .replace(/\b(?:on\s+)?\d{1,2}\/\d{1,2}\/\d{4}\b/gi,' ')
    .replace(/\b(?:on\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:,?\s+\d{4})?\b/gi,' ')
    .replace(/\s+/g,' ').trim();
  const pieces = value.split(' ');
  // Bare client + prospect must resemble a name; casual chat is not a lookup.
  return pieces.length >= 2 && pieces.length <= 9 &&
    !/\b(?:show|analysis|analyze|status|which|who|what|where|when|i|you|we|they|love|like|hate|want|need|thanks|please|can|could|would)\b/.test(value) &&
    /^(?:[A-Z][\p{L}\p{N}&.'-]*)(?:\s+[A-Z][\p{L}\p{N}&.'-]*){1,8}$/u.test(raw);
}

export function parseMeetingDate(text, now = Date.now()) {
  const value = normalizedName(text);
  const today = todayKeyInZone(MEETING_TIME_ZONE, now);
  const iso = String(text || '').match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return { date: parseDateKey(iso[1]) ? iso[1] : '', explicit: true, understood: Boolean(parseDateKey(iso[1])) };
  const usDate = String(text || '').match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (usDate) {
    const date = `${usDate[3]}-${usDate[1].padStart(2, '0')}-${usDate[2].padStart(2, '0')}`;
    return { date: parseDateKey(date) ? date : '', explicit: true, understood: Boolean(parseDateKey(date)) };
  }
  const monthName = value.match(/\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\s+(\d{1,2})(?:\s+(\d{4}))?\b/);
  if (monthName) {
    const month = MONTHS.indexOf(monthName[1].slice(0, 3)) + 1;
    const year = Number(monthName[3] || today.slice(0, 4));
    const date = `${year}-${String(month).padStart(2, '0')}-${monthName[2].padStart(2, '0')}`;
    return { date: parseDateKey(date) ? date : '', explicit: true, understood: Boolean(parseDateKey(date)) };
  }
  if (containsPhrase(value, 'yesterday')) return { date: addDays(today, -1), explicit: true, understood: true };
  if (containsPhrase(value, 'tomorrow')) return { date: addDays(today, 1), explicit: true, understood: true };
  if (containsPhrase(value, 'today')) return { date: today, explicit: true, understood: true };
  const weekday = value.match(/\b(?:(last|next|this)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (weekday) {
    const current = new Date(`${today}T12:00:00Z`).getUTCDay();
    const wanted = DAY_NAMES.indexOf(weekday[2]);
    let offset = wanted - current;
    if (weekday[1] === 'last') offset = offset < 0 ? offset : offset - 7;
    else if (weekday[1] === 'next') offset = offset > 0 ? offset : offset + 7;
    else if (weekday[1] === 'this') offset = wanted - current;
    else if (offset < 0) offset += 7; // unqualified weekday = upcoming occurrence
    return { date: addDays(today, offset), explicit: true, understood: true };
  }
  // Do not silently substitute today for a date expression we cannot parse.
  if (/\b(?:last|next|ago|earlier|previous|date|week|month|year)\b/.test(value) || /\b\d{1,2}\/\d{1,2}\/\d{2}\b/.test(String(text || ''))) return { date: '', explicit: true, understood: false };
  return { date: today, explicit: false, understood: true };
}

export function requestedMeetingDetail(text) {
  const value = normalizedName(text);
  if (/\b(?:call summary|what did|what was said)\b/.test(value)) return 'summary';
  if (/\b(?:recording|recorded call|call recording)\b/.test(value)) return 'recording';
  if (/\b(?:full card|meeting card|full details|all details)\b/.test(value)) return 'full';
  return 'card';
}

function stripKnownPhrases(text) {
  let value = normalizedName(String(text || '').replace(/<@[A-Z0-9]+(?:\|[^>]+)?>/gi, ' ').replace(/^\s*@chuck\b/i, ' '));
  value = value.replace(/\b\d{4}\s+\d{2}\s+\d{2}\b/g, ' ');
  value = value.replace(/\b\d{1,2}\s+\d{1,2}\s+\d{4}\b/g, ' ');
  value = value.replace(/\b(?:last|next|this)\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g, ' ');
  value = value.replace(/\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g, ' ');
  value = value.replace(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|sept|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:\s+\d{4})?\b/g, ' ');
  return value.replace(/\s+/g, ' ').trim();
}


const PAIR_LEADING_WORDS = new Set([
  'chuck', 'please', 'find', 'fetch', 'get', 'give', 'show', 'tell',
  'me', 'us', 'locate', 'retrieve', 'pull', 'up', 'meeting', 'meetings',
  'call', 'calls', 'with', 'for', 'at', 'on', 'about', 'could', 'can', 'you'
]);
const PAIR_TRAILING_WORDS = new Set([
  'today', 'tomorrow', 'yesterday', 'on', 'for', 'at', 'meeting',
  'meetings', 'call', 'calls', 'details', 'detail', 'summary',
  'recording', 'card'
]);

function cleanMeetingPairSide(text, leftSide) {
  const parts = stripKnownPhrases(text).split(' ').filter(Boolean);
  if (leftSide) {
    while (parts.length && PAIR_LEADING_WORDS.has(parts[0])) parts.shift();
  } else {
    while (parts.length && parts[0] === 'the') parts.shift();
  }
  while (parts.length && PAIR_TRAILING_WORDS.has(parts[parts.length - 1])) parts.pop();
  return parts.join(' ');
}

// Only the exact "<>" boundary assigns roles: left is the client/account,
// right is the prospect company/contact. Do not use a prospect as a client
// merely because the same organization appears in the client directory.
export function parseDelimitedMeetingPair(text) {
  const raw = String(text || '')
    .replace(/<@[A-Z0-9]+(?:\|[^>]+)?>/gi, ' ')
    .replace(/&lt;\s*&gt;/gi, '<>')
    .trim();
  const parts = raw.split('<>');
  if (parts.length !== 2 || raw.length > 230) return null;
  const clientQuery = cleanMeetingPairSide(parts[0], true);
  const prospectQuery = cleanMeetingPairSide(parts[1], false);
  return { clientQuery, prospectQuery };
}

// In conversational Slack lookups, a spaced dash also separates Client - Prospect.
// Do not split hyphens inside company names (e.g. TISCH-ENV) or multi-dash prose.
export function parseHyphenMeetingPair(text) {
  const raw = String(text || '')
    .replace(/<@[A-Z0-9]+(?:\|[^>]+)?>/gi, ' ')
    .replace(/^\s*@chuck\b/i, ' ')
    .trim();
  const sides = raw.split(/\s+[-\u2013\u2014]\s+/u);
  if (sides.length !== 2 || raw.length > 230 ||
      sides.some(side => !/\p{L}/u.test(side))) return null;
  const clientQuery = cleanMeetingPairSide(sides[0], true);
  const prospectQuery = cleanMeetingPairSide(sides[1], false);
  return clientQuery && prospectQuery ? {clientQuery,prospectQuery} : null;
}

const uniqueNames = names => {
  const found = new Map();
  for (const name of names) {
    const cleaned = String(name || '').trim();
    const key = normalizedName(cleaned);
    if (key && !found.has(key)) found.set(key, cleaned);
  }
  return [...found.values()];
};

function scopedClientMatch(query, records, knownClients) {
  const wanted = normalizedName(query);
  if (!wanted) return { matches: [], ambiguous: [] };
  const active = uniqueNames(records.map(row => row.account));
  const directory = uniqueNames([...active, ...knownClients]);
  const equal = name => normalizedName(name) === wanted;
  const startsWithWords = name => normalizedName(name).startsWith(wanted + ' ');

  // An exact client name outranks an abbreviation, including when the exact
  // client has no meeting today; never silently substitute a similarly named
  // client's meeting.
  const exact = directory.filter(equal);
  if (exact.length) return exact.length === 1
    ? { matches: exact, ambiguous: [] }
    : { matches: [], ambiguous: exact };

  // The requested CT date limits abbreviation resolution. When multiple
  // active clients share a prefix, force clarification instead of guessing.
  const activePrefix = active.filter(startsWithWords);
  if (activePrefix.length) return activePrefix.length === 1
    ? { matches: activePrefix, ambiguous: [] }
    : { matches: [], ambiguous: activePrefix };

  const knownPrefix = directory.filter(startsWithWords);
  return knownPrefix.length === 1
    ? { matches: knownPrefix, ambiguous: [] }
    : { matches: [], ambiguous: knownPrefix.length > 1 ? knownPrefix : [] };
}

function directionalProspectMatches(query, records) {
  const wanted = normalizedName(query);
  if (!wanted) return [];
  // Exact business identity first; safe word-prefix matching next. Only
  // search contacts if no prospect-company name matches. Never search clients
  // on the right-hand side of "<>".
  for (const field of ['company_name', 'prospect_name']) {
    const exact = records.filter(row => normalizedName(row[field]) === wanted);
    if (exact.length) return exact;
    const prefixed = records.filter(row => normalizedName(row[field]).startsWith(wanted + ' '));
    if (prefixed.length) return prefixed;
    const contained = records.filter(row => containsPhrase(normalizedName(row[field]), wanted));
    if (contained.length) return contained;
  }
  return [];
}

// Resolve clients from the actual D1/known-client directory, never from AI guesses.
// Full names win over abbreviations (including a real "Corey" account).
function matchAccountNames(text, records) {
  const clients = uniqueNames(records.map(row => row.account));
  const full = clients.filter(name => containsPhrase(text, normalizedName(name)));
  if (full.length) {
    const longest = Math.max(...full.map(name => normalizedName(name).length));
    return { names: full.filter(name => normalizedName(name).length === longest),
      ambiguous: [], consumed: '', needsDirectory: false, stage: 'full' };
  }

  const tokens = text.split(' ').filter(Boolean);
  const compact = clients.filter(name => tokens.includes(normalizedName(name).replace(/\s+/g, '')));
  if (compact.length) return {
    names: compact.length === 1 ? compact : [],
    ambiguous: compact.length > 1 ? compact : [],
    consumed: compact.length === 1 ? normalizedName(compact[0]).replace(/\s+/g, '') : '',
    needsDirectory: true, stage: 'compact'
  };

  // An unstructured name starts with the client after harmless command words.
  // Abbreviations must match a complete first word, never partial characters.
  const lead = tokens.find(token => !REMOVABLE.has(token));
  if (!lead || lead.length < 3) return {
    names: [], ambiguous: [], consumed: '', needsDirectory: false, stage: 'none'
  };
  const prefixes = clients.filter(name => normalizedName(name).startsWith(lead + ' '));
  return {
    names: prefixes.length === 1 ? prefixes : [],
    ambiguous: prefixes.length > 1 ? prefixes : [],
    consumed: prefixes.length === 1 ? lead : '',
    needsDirectory: prefixes.length > 0, stage: prefixes.length ? 'abbreviation' : 'none'
  };
}

export function resolveMeetingLookup(text, records = [], knownClients = []) {
  const pair = parseDelimitedMeetingPair(text) || parseHyphenMeetingPair(text);
  if (pair) {
    const client = scopedClientMatch(pair.clientQuery, records, knownClients);
    const scoped = client.matches.length === 1
      ? records.filter(row => normalizedName(row.account) === normalizedName(client.matches[0]))
      : [];
    return {
      accountNames: client.matches,
      prospectQuery: pair.prospectQuery,
      matches: pair.prospectQuery ? directionalProspectMatches(pair.prospectQuery, scoped) : [],
      clientQuery: pair.clientQuery,
      ambiguousClientNames: client.ambiguous,
      pairRequested: true,
      needsDirectory: true,
      matchStage: 'explicit-pair'
    };
  }

  const original = stripKnownPhrases(text);
  const resolved = matchAccountNames(original, [...records, ...knownClients.map(account => ({ account }))]);
  if (resolved.ambiguous.length) return {
    accountNames: [], prospectQuery: '', matches: [],
    ambiguousClientNames: resolved.ambiguous, clientQuery: resolved.consumed || original,
    needsDirectory: resolved.needsDirectory, matchStage: resolved.stage
  };

  const accountNames = resolved.names;
  let remainder = original;
  for (const account of accountNames) {
    const name = normalizedName(account);
    const consumed = resolved.consumed || name;
    remainder = (' ' + remainder + ' ').replace(' ' + consumed + ' ', ' ').trim();
    const compact = name.replace(/\s+/g, '');
    remainder = (' ' + remainder + ' ').replace(' ' + compact + ' ', ' ').trim();
  }
  const prospectQuery = remainder.split(' ').filter(token => token && !REMOVABLE.has(token) && !/^\d+$/.test(token)).join(' ');
  const scoped = accountNames.length
    ? records.filter(row => accountNames.includes(String(row.account || '').trim()))
    : records;
  const matches = prospectQuery
    ? directionalProspectMatches(prospectQuery, scoped)
    : accountNames.length ? scoped : [];
  return {
    accountNames, prospectQuery, matches,
    ambiguousClientNames: [], needsDirectory: resolved.needsDirectory,
    matchStage: resolved.stage
  };
}

export function meetingTimeLabel(row) {
  const ct = String(row.meeting_datetime_ct || '').match(/T(\d{2}):(\d{2})/);
  if (ct) {
    const hour = Number(ct[1]);
    return `${hour % 12 || 12}:${ct[2]} ${hour >= 12 ? 'PM' : 'AM'} CT`;
  }
  const time = String(row.meeting_time || '').trim();
  if (!time) return 'Time not recorded';
  const zone = String(row.time_zone || '').trim();
  return `${time} ${zone || '(timezone not recorded)'}`;
}

export function meetingOptionLine(row) {
  return `[${String(row.id)}] ${row.account || 'Client NA'} <> ${row.company_name || 'Company NA'} · ${row.prospect_name || 'Contact NA'} · ${meetingTimeLabel(row)} · ${row.canonical_status || 'Status NA'}`;
}
// User-facing identity only. Dates, status, contact, and evidence remain in
// the verified D1 record and are available through the detail buttons.
export function formatMeetingIdentityCard(row) {
  return [
    `*Response ID: ${String(row?.id || 'NA')}*`,
    `Company Name: ${String(row?.account || 'NA')}`,
    `Prospect Company: ${String(row?.company_name || 'NA')}`
  ].join('\n');
}
