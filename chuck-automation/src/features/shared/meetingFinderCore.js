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
  const value = normalizedName(String(text || '').replace(/<@[A-Z0-9]+>/gi, ' '));
  if (!value || value.length > 180) return false;
  if (/\b(?:how many|count|totals?|aggregate|compare|versus|vs|trend|performance|rate|leaderboard|rank|why|qbos?|rfqs?|ndas?|report|all meetings|every meeting|this month|last month|this week|last week|confirm|confirmation|reminder|invited|accepted)\b/.test(value)) return false;
  if (/^(?:hi|hello|hey|good|thanks|thank you|how are|who are|what do|help|line card|account team|full record|qfr|meeting status check)\b/.test(value)) return false;
  if (/^(?:(?:meetings?|calls?)\s+(?:today|tomorrow|yesterday)|(?:today|tomorrow|yesterday)\s+(?:meetings?|calls?))$/.test(value)) return false;
  if (/\b(?:response id|call summary|meeting card|full card|recording|meeting details|find meeting|find the meeting|meeting with|meeting for|meeting at|meeting between)\b/.test(value)) return true;
  // Short-form: "Find EVCO Orthofix meeting on 2026-11-11".
  // Route to exact client+prospect lookup, not the generic QFR date list.
  if (/^(?:find|fetch|get|show(?: me)?|locate|retrieve|pull up)\s+.+\s+(?:meeting|call)(?:\s+(?:on|for|at)\s+.+)?$/.test(value)) return true;
  // Client-scoped date listings must not fall through to unfiltered analytics.
  if (/^(?:show(?: me)?\s+)?(?:meetings?\s+(?:today|tomorrow|yesterday)\s+(?:for|at)|(?:today|tomorrow|yesterday)\s+meetings?\s+(?:for|at))\b/.test(value)) return true;
  // Naked client + prospect phrase, e.g. "Focal Point Kelvin". Match only if a real
  // client is present in that date's records (checked later, not by grammar alone).
  const raw = String(text || '').replace(/<@[A-Z0-9]+>/gi,' ').trim()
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
  let value = normalizedName(String(text || '').replace(/<@[A-Z0-9]+>/gi, ' '));
  value = value.replace(/\b\d{4}\s+\d{2}\s+\d{2}\b/g, ' ');
  value = value.replace(/\b\d{1,2}\s+\d{1,2}\s+\d{4}\b/g, ' ');
  value = value.replace(/\b(?:last|next|this)\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g, ' ');
  value = value.replace(/\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g, ' ');
  value = value.replace(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|sept|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:\s+\d{4})?\b/g, ' ');
  return value.replace(/\s+/g, ' ').trim();
}

function matchAccountNames(text, records) {
  const clients = [...new Set(records.map(row => String(row.account || '').trim()).filter(Boolean))];
  const exact = clients.filter(name => containsPhrase(text, normalizedName(name)));
  if (exact.length) {
    const longest = Math.max(...exact.map(name => normalizedName(name).length));
    return exact.filter(name => normalizedName(name).length === longest);
  }
  // Treat "Focalpoint" as "Focal Point" only when the compressed alias is unique.
  const tokens = text.split(' ');
  const compact = clients.filter(name => tokens.includes(normalizedName(name).replace(/\s+/g, '')));
  return compact.length === 1 ? compact : [];
}

export function resolveMeetingLookup(text, records = [], knownClients = []) {
  const original = stripKnownPhrases(text);
  const accountNames = matchAccountNames(original, [...records, ...knownClients.map(account => ({ account }))]);
  let remainder = original;
  for (const account of accountNames) {
    const name = normalizedName(account);
    remainder = (` ${remainder} `).replace(` ${name} `, ' ').trim();
    const compact = name.replace(/\s+/g, '');
    remainder = (` ${remainder} `).replace(` ${compact} `, ' ').trim();
  }
  const prospectQuery = remainder.split(' ').filter(token => token && !REMOVABLE.has(token) && !/^\d+$/.test(token)).join(' ');
  const scoped = accountNames.length
    ? records.filter(row => accountNames.includes(String(row.account || '').trim()))
    : records;
  const matches = prospectQuery
    ? scoped.filter(row => containsPhrase(normalizedName(row.company_name), prospectQuery) || containsPhrase(normalizedName(row.prospect_name), prospectQuery))
    : accountNames.length ? scoped : [];
  return { accountNames, prospectQuery, matches };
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
