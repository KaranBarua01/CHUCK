// Phase 1: Deterministic client/prospect/date -> verified Response ID.
// AI and interactive modal fallbacks are separate Phase 2 work.
import { reply } from '../../actions/slack/reply.js';
import { createMeetingFinderAction } from './meetingFinderInteractions.js';
import { isReservedStandaloneCommand, hasExplicitQboIntent, hasExplicitMeetingOpsIntent } from '../../core/commandPriority.js';
import { readMeetingsForDate, readKnownClientNames } from '../../data/db/qbo/meetingFinder.js';
import { loadD1RecordsByIds } from '../qbo-d1/operationalReader.js';
import { findQfrRecord, buildCanonicalQfrRecord, renderCanonicalQfrRecord } from './records/canonical.js';
import { deliverFullRecord } from '../../actions/slack/logicalResponse.js';
import { isMeetingLookupShape, parseMeetingDate, resolveMeetingLookup, requestedMeetingDetail, meetingTimeLabel, meetingOptionLine } from './meetingFinderCore.js';

const MAX_OPTIONS = 12;

export default {
  id: 'meeting-finder',
  label: 'Meeting finder (client + prospect + date)',
  priority: 2185,
  agentAccess: 'read',
  exposeErrors: true,

  async match(context) {
    const text = String(context?.text || '').trim();
    if (!isMeetingLookupShape(text) || isReservedStandaloneCommand(text) || hasExplicitQboIntent(text) || hasExplicitMeetingOpsIntent(text)) return false;
    const parsedDate = parseMeetingDate(text);
    const explicit = /\b(?:response\s*id|call\s*summary|meeting\s*card|full\s*card|recording|meeting\s*details|find\s+(?:the\s+)?meeting|meeting\s+(?:with|for|at|between))\b/i.test(text);
    if (!parsedDate.understood) {
      if (!explicit) return false;
      context.__meetingFinder = { parsedDate, records: [], resolution: null };
      return true;
    }
    const records = await readMeetingsForDate(context.env, parsedDate.date);
    let resolution = resolveMeetingLookup(text, records);
    if (!explicit && !resolution.accountNames.length) {
      const knownClients = await readKnownClientNames(context.env);
      resolution = resolveMeetingLookup(text, records, knownClients);
    }
    // A bare phrase is not a command unless a real client name occurs in today's D1.
    if (!explicit && (!resolution.accountNames.length || !resolution.prospectQuery)) return false;
    if (explicit && !resolution.accountNames.length && !resolution.prospectQuery) return false;
    context.__meetingFinder = { parsedDate, records, resolution };
    return true;
  },

  async run(context) {
    const input = context.__meetingFinder;
    const text = String(context?.text || '').trim();
    const parsedDate = input?.parsedDate || parseMeetingDate(text);
    if (!parsedDate.understood) {
      await reply(context, 'I could not interpret the requested meeting date safely. Please specify YYYY-MM-DD, today, yesterday, tomorrow, or a weekday in Central Time.');
      return;
    }
    const records = input?.records || await readMeetingsForDate(context.env, parsedDate.date);
    const resolved = input?.resolution || resolveMeetingLookup(text, records);
    if (resolved.matches.length !== 1) {
      const message = selectionMessage(parsedDate.date, records, resolved);
      const blocks = await createMeetingFinderAction(context, parsedDate.date, resolved.accountNames.length === 1 ? resolved.accountNames[0] : '').catch(() => []);
      await reply(context, message, blocks.length ? {blocks} : {});
      return;
    }

    const hit = resolved.matches[0];
    const id = String(hit.id || '').trim();
    if (!id) {
      await reply(context, 'A meeting matched, but it has no valid Response ID in D1. I cannot identify it safely.');
      return;
    }
    const detail = requestedMeetingDetail(text);
    if (detail === 'card') {
      const message = renderCompactCard(hit, parsedDate.date);
      await reply(context, message);
      return;
    }
    // Fetch exact identity through the existing authoritative D1 path, not a
    // second fuzzy query. No data from the AI model becomes a business fact.
    const snapshot = await loadD1RecordsByIds(context.env, [id]);
    const record = findQfrRecord(snapshot, id);
    if (!record || record.kind !== 'Meeting' || record.actualDate !== parsedDate.date) {
      await reply(context, `Response ID ${id} could not be revalidated for ${parsedDate.date} CT. I did not return a possibly stale record.`);
      return;
    }
    if (detail === 'full') {
      const payload = buildCanonicalQfrRecord(record, snapshot);
      await deliverFullRecord(context, {
        humanText: renderCanonicalQfrRecord(payload, { includeMachinePayload: false }),
        machinePayload: payload
      });
      return;
    }
    const value = detail === 'summary' ? String(record.callSummary || '').trim() : String(record.callRecording || '').trim();
    const label = detail === 'summary' ? 'SDR call summary' : 'Call recording reference';
    // Limit reply length so Slack does not silently truncate a business record.
    await reply(context, `*${label} — Response ID ${id}*\n${value ? value.slice(0, 24000) : 'Not recorded in QFR/D1.'}${value.length > 24000 ? '\n[Summary truncated; use full record ' + id + ' for all available fields.]' : ''}`);
  }
};

export function renderCompactCard(row, date) {
  return [
    `*Meeting found — Response ID ${row.id}*`,
    `Client: ${row.account || 'NA'}`,
    `Prospect company: ${row.company_name || 'NA'}`,
    `Contact: ${row.prospect_name || 'NA'}`,
    `Meeting date: ${date} (CT calendar date)`,
    `Meeting time: ${meetingTimeLabel(row)}`,
    `Operational status: ${row.canonical_status || 'Not recorded'}`,
    `Details: \`full record ${row.id}\` · Or ask for the call summary or recording with the client and prospect.`
  ].join('\n');
}

export function selectionMessage(date, records, resolution) {
  const matches = resolution?.matches || [];
  if (matches.length > 1) return [
    `*${matches.length} matching meetings on ${date} (CT).* I will not guess the Response ID.`,
    ...matches.slice(0, MAX_OPTIONS).map(meetingOptionLine),
    ...(matches.length > MAX_OPTIONS ? [`And ${matches.length - MAX_OPTIONS} more. Add the contact or meeting time to narrow your request.`] : []),
    'Select the record by its Response ID, e.g. `response id 889`.'
  ].join('\n');
  const scoped = resolution?.accountNames?.length
    ? records.filter(row => resolution.accountNames.includes(String(row.account || '').trim()))
    : records;
  const byClient = new Map();
  for (const row of scoped) {
    const client = String(row.account || '').trim() || 'Client NA';
    const prospect = String(row.company_name || '').trim() || 'Prospect NA';
    if (!byClient.has(client)) byClient.set(client, new Set());
    byClient.get(client).add(prospect);
  }
  const lines = [...byClient].sort(([a], [b]) => a.localeCompare(b)).flatMap(([client, companies]) =>
    [...companies].sort().map(company => `${client} <> ${company}`));
  return [
    `*I couldn't identify an exact meeting on ${date} (CT).*`,
    'Available client/prospect combinations for that date (text selection in Step 1):',
    ...(lines.length ? lines.slice(0, MAX_OPTIONS).map(item => `• ${item}`) : ['No meetings are currently available for that date in D1.']),
    ...(lines.length > MAX_OPTIONS ? [`And ${lines.length - MAX_OPTIONS} more client/prospect combinations.`] : []),
    `Try: \`@Chuck Client Name Prospect Company on ${date}\`.`,
    'D1 may lag the live QFR workbook until its next successful refresh.'
  ].join('\n');
}