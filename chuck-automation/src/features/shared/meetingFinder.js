// Phase 1: Deterministic client/prospect/date -> verified Response ID.
// AI and interactive modal fallbacks are separate Phase 2 work.
import { reply } from '../../actions/slack/reply.js';
import { createMeetingFinderAction } from './meetingFinderInteractions.js';
import { isReservedStandaloneCommand, hasExplicitQboIntent, hasExplicitMeetingOpsIntent } from '../../core/commandPriority.js';
import { readMeetingsForDateSnapshot, readKnownClientNames } from '../../data/db/qbo/meetingFinder.js';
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

  // Recognize intent without accessing D1. A D1 outage must never send a
  // meeting lookup to the social or speculative AI fallback.
  match(context) {
    const text = String(context?.text || '').trim();
    return isMeetingLookupShape(text) && !isReservedStandaloneCommand(text) &&
      !hasExplicitQboIntent(text) && !hasExplicitMeetingOpsIntent(text);
  },

  async run(context) {
    const text = String(context?.text || '').trim();
    const parsedDate = parseMeetingDate(text);
    if (!parsedDate.understood) {
      await reply(context, 'I cannot safely interpret that date. Specify YYYY-MM-DD, today, yesterday, tomorrow, or a weekday in Central Time.');
      return;
    }

    let current, resolved;
    try {
      current = await readMeetingsForDateSnapshot(context.env, parsedDate.date);
      resolved = resolveMeetingLookup(text, current.rows);
      if (!resolved.accountNames.length) {
        // Recognize active client names without importing historical D1 rows.
        const clients = await readKnownClientNames(context.env);
        resolved = resolveMeetingLookup(text, current.rows, clients);
      }
    } catch (error) {
      console.error('Meeting finder source verification failed', {
        code: String(error?.code || 'LOOKUP_FAILED'),
        detail: String(error?.message || error).slice(0, 220)
      });
      await reply(context, 'Meeting lookup is temporarily unavailable: the latest complete QFR-to-D1 snapshot could not be verified. I will not guess or return older results. Please retry after a successful `qfr refresh`.');
      return;
    }

    if (!resolved.accountNames.length && !resolved.prospectQuery) {
      await reply(context, 'Please specify a client and prospect company/contact, or request `meetings today for <client>`.');
      return;
    }
    if (!resolved.matches.length) {
      const account = resolved.accountNames.length ? resolved.accountNames.join(', ') : 'the specified prospect';
      const prospect = resolved.accountNames.length && resolved.prospectQuery ? ` / ${resolved.prospectQuery}` : '';
      await reply(context, `No verified meeting matched *${account}${prospect}* on ${parsedDate.date} (CT). Latest completed QFR-to-D1 refresh: ${current.completedAt}. I did not search older or unrelated meetings.`);
      return;
    }

    if (resolved.matches.length > 1) {
      const message = selectionMessage(parsedDate.date, current.rows, resolved);
      const blocks = resolved.accountNames.length === 1
        ? await createMeetingFinderAction(context, parsedDate.date, resolved.accountNames[0]).catch(() => [])
        : [];
      await reply(context, message, blocks.length ? { blocks } : {});
      return;
    }

    const hit = resolved.matches[0];
    const id = String(hit.id || '').trim();
    if (!id) {
      await reply(context, 'The meeting has no verified Response ID. I cannot return its details safely.');
      return;
    }
    const detail = requestedMeetingDetail(text);
    if (detail === 'card') {
      await reply(context, `${renderCompactCard(hit, parsedDate.date)}\nQFR-to-D1 refreshed: ${current.completedAt}`);
      return;
    }
    if (!context.isDM) {
      await reply(context, 'For call summaries, full meeting records, and recordings, please use your direct message with Chuck.');
      return;
    }

    // Detail requests must resolve the same Response ID in the same published refresh.
    let snapshot, record;
    try {
      snapshot = await loadD1RecordsByIds(context.env, [id]);
      record = findQfrRecord(snapshot, id);
    } catch (error) {
      console.error('Meeting finder detail validation failed', String(error?.message || error).slice(0, 200));
      await reply(context, 'I could not verify this meeting record in D1. No details were returned.');
      return;
    }
    if (!record || record.kind !== 'Meeting' || record.actualDate !== parsedDate.date ||
        String(record.refreshRunId || '') !== current.runId) {
      await reply(context, `Response ID ${id} could not be verified against the current published QFR refresh for ${parsedDate.date} CT. No details were returned.`);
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
    await reply(context, `*${label} — Response ID ${id}*\n${value ? value.slice(0, 12000) : 'Not recorded in QFR/D1.'}${value.length > 12000 ? '\n[Truncated: use full record for complete details.]' : ''}`);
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

export function selectionMessage(date, _records, resolution) {
  const matches = resolution?.matches || [];
  if (matches.length > 1) return [
    `*${matches.length} matching meetings on ${date} (CT).* I will not guess the Response ID.`,
    ...matches.slice(0, MAX_OPTIONS).map(meetingOptionLine),
    ...(matches.length > MAX_OPTIONS ? [`And ${matches.length - MAX_OPTIONS} more. Specify a contact or meeting time to narrow your request.`] : []),
    'Choose a specific Response ID with `response id <ID>`, or use the meeting selector when available.'
  ].join('\n');
  return `No matching meeting on ${date} (CT). No unrelated records were returned.`;
}
