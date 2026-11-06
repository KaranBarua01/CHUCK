// Step 1: read-only, zero-AI meeting lookup by client, prospect and CT date.
import { reply } from "../../actions/slack/reply.js";
import { isReservedStandaloneCommand, hasExplicitQboIntent, hasExplicitMeetingOpsIntent } from "../../core/commandPriority.js";
import { readMeetingsForDate, readKnownClientNames } from "../../data/db/qbo/meetingFinder.js";
import { loadD1RecordsByIds } from "../qbo-d1/operationalReader.js";
import { findQfrRecord, buildCanonicalQfrRecord, renderCanonicalQfrRecord } from "./records/canonical.js";
import { deliverFullRecord } from "../../actions/slack/logicalResponse.js";
import { isMeetingLookupShape, parseMeetingDate, resolveMeetingLookup, requestedMeetingDetail, meetingTimeLabel, meetingOptionLine } from "./meetingFinderCore.js";

const MAX_OPTIONS=12;
const EXPLICIT=/\b(?:response\s*id|call\s*summary|meeting\s*card|full\s*card|recording|meeting\s*details|find\s+(?:the\s+)?meeting|meeting\s+(?:with|for|at|between))\b/i;

export default {
 id:"meeting-finder",
 label:"Meeting finder (client + prospect + date)",
 priority:2185,
 agentAccess:"read",
 exposeErrors:true,

 async match(context){
  const text=String(context?.text||"").trim();
  if(!isMeetingLookupShape(text)||isReservedStandaloneCommand(text)||hasExplicitQboIntent(text)||hasExplicitMeetingOpsIntent(text))return false;
  const date=parseMeetingDate(text),explicit=EXPLICIT.test(text);
  if(!date.understood){
   if(!explicit)return false;
   context.__meetingFinder={date,records:[],resolved:null};
   return true;
  }
  const records=await readMeetingsForDate(context.env,date.date);
  let resolved=resolveMeetingLookup(text,records);
  if(!explicit&&!resolved.accountNames.length){
   const knownClients=await readKnownClientNames(context.env);
   resolved=resolveMeetingLookup(text,records,knownClients);
  }
  // Bare phrases are accepted only when a real client is identified.
  if(!explicit&&(!resolved.accountNames.length||!resolved.prospectQuery))return false;
  if(explicit&&!resolved.accountNames.length&&!resolved.prospectQuery)return false;
  context.__meetingFinder={date,records,resolved};
  return true;
 },

 async run(context){
  const text=String(context?.text||"").trim(),input=context.__meetingFinder;
  const date=input?.date||parseMeetingDate(text);
  if(!date.understood){
   await reply(context,"I could not interpret that meeting date safely. Please specify YYYY-MM-DD, today, yesterday, tomorrow, or a weekday in Central Time.");
   return;
  }
  const rows=input?.records||await readMeetingsForDate(context.env,date.date);
  const resolved=input?.resolved||resolveMeetingLookup(text,rows);
  if(resolved.matches.length!==1){
   await reply(context,selectionMessage(date.date,rows,resolved));
   return;
  }
  const hit=resolved.matches[0],id=String(hit.id||"").trim();
  if(!id){await reply(context,"A meeting matched but has no valid Response ID in D1. I cannot identify it safely.");return;}
  const detail=requestedMeetingDetail(text);
  if(detail==="card"){await reply(context,renderCompactCard(hit,date.date));return;}
  // Re-read the exact verified Response ID before displaying sensitive details.
  const snapshot=await loadD1RecordsByIds(context.env,[id]);
  const record=findQfrRecord(snapshot,id);
  if(!record||record.kind!=="Meeting"||record.actualDate!==date.date){
   await reply(context,"Response ID "+id+" could not be revalidated for "+date.date+" CT. I did not return a potentially stale record.");
   return;
  }
  if(detail==="full"){
   const payload=buildCanonicalQfrRecord(record,snapshot);
   await deliverFullRecord(context,{humanText:renderCanonicalQfrRecord(payload,{includeMachinePayload:false}),machinePayload:payload});
   return;
  }
  const value=String(detail==="summary"?record.callSummary||"":record.callRecording||"").trim();
  const label=detail==="summary"?"SDR call summary":"Call recording reference";
  const truncated=value.length>24000;
  await reply(context,"*"+label+" — Response ID "+id+"*\n"+(value?value.slice(0,24000):"Not recorded in QFR/D1.")+(truncated?"\n[Text truncated; use full record "+id+" for complete available fields.]":""));
 }
};

export function renderCompactCard(row,date){
 return [
  "*Meeting found — Response ID "+row.id+"*",
  "Client: "+(row.account||"NA"),
  "Prospect company: "+(row.company_name||"NA"),
  "Contact: "+(row.prospect_name||"NA"),
  "Meeting date: "+date+" (CT calendar date)",
  "Meeting time: "+meetingTimeLabel(row),
  "Operational status: "+(row.canonical_status||"Not recorded"),
  "Details: \u0060full record "+row.id+"\u0060 · Or ask for the call summary or recording with the client and prospect."
 ].join("\n");
}
export function selectionMessage(date,records,resolved){
 const matches=resolved?.matches||[];
 if(matches.length>1)return [
  "*"+matches.length+" matching meetings on "+date+" (CT).* I will not guess the Response ID.",
  ...matches.slice(0,MAX_OPTIONS).map(meetingOptionLine),
  ...(matches.length>MAX_OPTIONS?["And "+(matches.length-MAX_OPTIONS)+" more. Add the contact or meeting time to narrow your request."]:[]),
  "Select the exact record by Response ID, e.g. \u0060response id 889\u0060."
 ].join("\n");
 const scoped=resolved?.accountNames?.length
  ?records.filter(r=>resolved.accountNames.includes(String(r.account||"").trim())):records;
 const pairs=new Map();
 for(const r of scoped){
  const client=String(r.account||"").trim()||"Client NA",company=String(r.company_name||"").trim()||"Prospect NA";
  if(!pairs.has(client))pairs.set(client,new Set());
  pairs.get(client).add(company);
 }
 const options=[...pairs].sort(([a],[b])=>a.localeCompare(b)).flatMap(([client,companies])=>[...companies].sort().map(company=>client+" <> "+company));
 return [
  "*I couldn't identify an exact meeting on "+date+" (CT).*",
  "Available client/prospect combinations for that date (text selection in Step 1):",
  ...(options.length?options.slice(0,MAX_OPTIONS).map(v=>"• "+v):["No meetings are currently available for that date in D1."]),
  ...(options.length>MAX_OPTIONS?["And "+(options.length-MAX_OPTIONS)+" more combinations."]:[]),
  "Try: \u0060@Chuck Client Name Prospect Company on "+date+"\u0060.",
  "D1 may lag the live QFR workbook until its next successful refresh."
 ].join("\n");
}
