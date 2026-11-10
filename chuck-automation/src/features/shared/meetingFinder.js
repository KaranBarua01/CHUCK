// Read-only meeting finder. D1 remains authoritative; AI is an optional
// semantic interpreter for novel meeting wording, never a source of facts.
import { reply } from '../../actions/slack/reply.js';
import {
  createMeetingFinderAction,
  createMeetingFinderChoiceActions,
  createMeetingFinderResultActions,
  finderMessageBlocks
} from './meetingFinderInteractions.js';
import { isReservedStandaloneCommand, hasExplicitQboIntent, hasExplicitMeetingOpsIntent } from '../../core/commandPriority.js';
import { readMeetingsForDateSnapshot, readKnownClientNames } from '../../data/db/qbo/meetingFinder.js';
import { loadD1RecordsByIds } from '../qbo-d1/operationalReader.js';
import { findQfrRecord, buildCanonicalQfrRecord, renderCanonicalQfrRecord } from './records/canonical.js';
import { deliverFullRecord } from '../../actions/slack/logicalResponse.js';
import {
  isMeetingLookupShape, parseMeetingDate, resolveMeetingLookup,
  requestedMeetingDetail, meetingOptionLine, formatMeetingIdentityCard
} from './meetingFinderCore.js';
import {
  isMeetingFinderClarificationReply, loadMeetingFinderPending,
  saveMeetingFinderPending, clearMeetingFinderPending, resolveMeetingFinderPendingReply,
  isNovelMeetingLocator, interpretMeetingFinderFallback
} from './meetingFinderDialogue.js';

const MAX_OPTIONS = 12;
const failText='Meeting lookup is temporarily unavailable: the latest complete QFR-to-D1 snapshot could not be verified. I will not guess or return older results. Please retry after a successful `qfr refresh`.';

function logFailure(error) {
  console.error('Meeting finder source verification failed', {
    code: String(error?.code || 'LOOKUP_FAILED'),
    detail: String(error?.message || error).slice(0, 200)
  });
}

function sourceSnapshotForActions(current,date) {
  return {date,runId:current.runId,completedAt:current.completedAt};
}

async function presentMatchedMeeting(context,current,row,date,text) {
  const id=String(row.id||'').trim();
  if (!id) {
    await reply(context,'A meeting matched, but its Response ID is invalid. No record was returned.');
    return;
  }
  const detail=requestedMeetingDetail(text);
  if (detail==='card') {
    const blocks=await createMeetingFinderResultActions(context,sourceSnapshotForActions(current,date),row);
    const msg=renderCompactCard(row);
    await reply(context,msg,blocks.length?{blocks:finderMessageBlocks(msg,blocks)}:{});
    return;
  }
  if (!context.isDM) {
    await reply(context,'To see call summaries, full meeting records, or recording references, please ask CHUCK in your personal DM.');
    return;
  }
  try {
    const snapshot=await loadD1RecordsByIds(context.env,[id]);
    const record=findQfrRecord(snapshot,id);
    if (!record || record.kind!=='Meeting'||String(record.actualDate)!==date ||
      String(record.refreshRunId||'')!==current.runId) {
      await reply(context,`Response ID ${id} could not be verified for ${date} CT in the current QFR refresh. No details were returned.`);
      return;
    }
    if (detail==='full') {
      const payload=buildCanonicalQfrRecord(record,snapshot);
      await deliverFullRecord(context,{
        humanText:renderCanonicalQfrRecord(payload,{includeMachinePayload:false}),
        machinePayload:payload
      });
      return;
    }
    const value=detail==='summary'?String(record.callSummary||'').trim():String(record.callRecording||'').trim();
    const label=detail==='summary'?'SDR call summary':'Call recording reference';
    await reply(context,`*${label} — Response ID ${id}*\n${value ? value.slice(0,12000) : 'Not recorded in QFR/D1.'}${value.length>12000?'\n[Truncated: use full record for complete details.]':''}`);
  } catch(error) {
    logFailure(error);
    await reply(context,'The selected meeting details could not be verified in D1. No unverified details were returned.');
  }
}

export default {
  id:'meeting-finder',
  label:'Meeting finder (client + prospect + date)',
  priority:2185,
  agentAccess:'read',
  exposeErrors:true,

  // Never query D1 just to claim a recognized user intent.
  async match(context) {
    const text=String(context?.text||'').trim();
    if (!text || isReservedStandaloneCommand(text) || hasExplicitQboIntent(text) ||
      hasExplicitMeetingOpsIntent(text)) return false;
    const knownShape=isMeetingLookupShape(text);
    const novelShape=isNovelMeetingLocator(text);
    if (isMeetingFinderClarificationReply(text)) {
      const pending=await loadMeetingFinderPending(context);
      if (pending) {
        const candidate=resolveMeetingFinderPendingReply(text,pending);
        if (candidate.status!=='invalid' || !knownShape) {
          context.__finderPending=pending;
          return true;
        }
      }
    }
    return knownShape || novelShape;
  },

  async run(context) {
    const text=String(context?.text||'').trim();
    const pending=context.__finderPending;
    if (pending) {
      const candidate=resolveMeetingFinderPendingReply(text,pending);
      if (candidate.status==='cancelled') {
        await clearMeetingFinderPending(context);
        await reply(context,'Meeting selection cancelled.');
        return;
      }
      if (candidate.status==='selected') {
        let fresh;
        try {
          fresh=await readMeetingsForDateSnapshot(context.env,pending.date);
          if (fresh.runId!==pending.runId) throw new Error('The QFR snapshot changed');
          const row=fresh.rows.find(item=>String(item.id)===String(candidate.row.id) &&
            String(item.account)===String(candidate.row.account) &&
            String(item.company_name)===String(candidate.row.company_name));
          if (!row) throw new Error('The chosen meeting is no longer in this exact scope');
          await presentMatchedMeeting(context,fresh,row,pending.date,text);
          await clearMeetingFinderPending(context);
          return;
        } catch(error) {
          logFailure(error);
          await clearMeetingFinderPending(context);
          await reply(context,'The prior meeting choices are no longer verified. Please repeat the full lookup.');
          return;
        }
      }
      if (candidate.status==='ambiguous') {
        await reply(context,`${candidate.count} choices share that name. Select a numbered meeting from the prior list.`);
        return;
      }
      if (!isMeetingLookupShape(text)&&!isNovelMeetingLocator(text)) {
        await reply(context,'I could not identify that choice. Reply with a number, Response ID, unique company/contact, or `cancel`.');
        return;
      }
    }

    const parsedDate=parseMeetingDate(text);
    if (!parsedDate.understood) {
      await reply(context,'I cannot safely interpret the requested date. Please specify YYYY-MM-DD, today, yesterday, tomorrow, or a weekday in Central Time.');
      return;
    }

    let current,resolved,clients=[];
    try {
      current=await readMeetingsForDateSnapshot(context.env,parsedDate.date);
      resolved=resolveMeetingLookup(text,current.rows);
      const novel=isNovelMeetingLocator(text);
      // Abbreviations must be checked against the complete client directory,
      // not just clients that happen to have meetings on this CT date.
      if (!resolved.accountNames.length || resolved.pairRequested || resolved.needsDirectory || novel) {
        clients=await readKnownClientNames(context.env);
        resolved=resolveMeetingLookup(text,current.rows,clients);
      }
      // Do not spend AI on a known ambiguous client: require human clarification.
      if (novel && !resolved.matches.length && !resolved.ambiguousClientNames?.length) {
        const semantic=await interpretMeetingFinderFallback(context,clients);
        if (semantic?.query) {
          const interpreted=resolveMeetingLookup(semantic.query,current.rows,clients);
          if (interpreted.accountNames.length && interpreted.prospectQuery) resolved=interpreted;
        }
      }
    } catch(error) {
      logFailure(error);
      await reply(context,failText);
      return;
    }
    const basis=sourceSnapshotForActions(current,parsedDate.date);
    if (resolved.pairRequested && (!resolved.clientQuery || !resolved.prospectQuery)) {
      await reply(context,'Please use `Client <> Prospect` with a company or contact on each side. CHUCK searches today in Central Time unless you specify a date.');
      return;
    }
    if (resolved.ambiguousClientNames?.length) {
      const names=resolved.ambiguousClientNames.slice(0,10).map(name=>`• ${name}`).join('\n');
      await reply(context,`*Several clients match "${resolved.clientQuery}" on ${parsedDate.date} (CT):*\n${names}\nPlease use the full client name before I return a Response ID.`);
      return;
    }
    if (!resolved.accountNames.length && !resolved.prospectQuery) {
      await reply(context,'Please specify a client and prospect/company, or say `meetings today for <client>`.');
      return;
    }
    if (!resolved.matches.length) {
      const account=resolved.accountNames.length?resolved.accountNames.join(', '):'the specified prospect';
      const prospect=resolved.accountNames.length && resolved.prospectQuery?` / ${resolved.prospectQuery}`:'';
      const scoped=resolved.accountNames.length===1
        ? current.rows.filter(row=>row.account===resolved.accountNames[0]) : [];
      const blocks=scoped.length
        ? await createMeetingFinderAction(context,parsedDate.date,resolved.accountNames[0],scoped,current.runId)
        : [];
      if (scoped.length && scoped.length<=80) {
        await saveMeetingFinderPending(context,basis,scoped,'no-exact-match').catch(()=>false);
      }
      const message=`No verified meeting matched *${account}${prospect}* on ${parsedDate.date} (CT). Latest QFR refresh: ${current.completedAt}. I did not substitute an unrelated meeting.${blocks.length?' You may select a different meeting for this client on the same date.':''}`;
      await reply(context,message,blocks.length?{blocks:finderMessageBlocks(message,blocks)}:{});
      return;
    }

    if (resolved.matches.length>1) {
      if (resolved.matches.length<=80) await saveMeetingFinderPending(context,basis,resolved.matches).catch(()=>false);
      const blocks=await createMeetingFinderChoiceActions(context,basis,resolved.matches);
      const message=selectionMessage(parsedDate.date,current.rows,resolved);
      await reply(context,message,blocks.length?{blocks:finderMessageBlocks(message,blocks)}:{});
      return;
    }

    await clearMeetingFinderPending(context);
    await presentMatchedMeeting(context,current,resolved.matches[0],parsedDate.date,text);
  }
};

export function renderCompactCard(row) {
  return formatMeetingIdentityCard(row);
}

export function selectionMessage(date,_records,resolution) {
  const matches=resolution?.matches||[];
  if (matches.length>1) return [
    `*${matches.length} matching meetings on ${date} (CT).* I will not guess the Response ID.`,
    ...matches.slice(0,MAX_OPTIONS).map(meetingOptionLine),
    ...(matches.length>MAX_OPTIONS?[`And ${matches.length-MAX_OPTIONS} more. Narrow the client or contact name.`]:[]),
    matches.length<=80?'Select a numbered choice, Response ID, full company/contact line, or use the meeting selector below.':'Too many options for a safe selector; narrow your request.'
  ].join('\n');
  return `No matching meeting on ${date} (CT). No unrelated records were returned.`;
}
