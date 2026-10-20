// INJ-INT-001: bounded deterministic extraction from approved Circleback Slack threads.
// No model calls; every observation is source-reported, not an independently verified fact.
export const DEFAULT_CHANNEL_ID = 'C0BMTE5G97D';
export const DEFAULT_CIRCLEBACK_USER_ID = 'U0B4Q20EP71';
const BREMER = /\bbremer(?:\s+manufacturing)?\b|\bbrimer\b/i;
const EMAIL = /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi;
const PHONE = /(?:\+?\d[\d\s().-]{8,}\d)/g;
const SLACK_MENTION = /<@U[A-Z0-9]+(?:\|[^>]+)?>/g;
const CATEGORIES = [
  ['buyer_requirement', /\b(?:needs?|requires?|looking for|interested in|seeking|wants?|prefers?)\b/i],
  ['constraint', /\b(?:cannot|can't|doesn't|don't|not set up|no-go|no go|not looking|high.volume|low.volume|minimum|maximum|tolerances?|limitations?)\b/i],
  ['manufacturing_process', /\b(?:castings?|machining|grinding|sand.cast|cnc|fabrication|sheet.metal|molding|heat.treat|assemblies?|polishing|coating)\b/i],
  ['commercial_signal', /\b(?:rfqs?|quotes?|nda|suppliers?|sourcing|pricing?|lead.times?|volumes?|purchase.order|order|prospects?)\b/i],
  ['action_item', /\b(?:follow.up|send|confirm|schedule|prepare|review|introduce|verify|target|retarget|remove|focus)\b/i],
];
const MAX_FACTS = 80;
const MAX_EXCERPT = 320;

export function redact(text) {
  return String(text || '').replace(EMAIL, '[EMAIL]').replace(PHONE, '[PHONE]').replace(SLACK_MENTION,'[MENTION]').replace(/\s+/g,' ').trim().slice(0,MAX_EXCERPT);
}

export function meetingType(title) {
  const t = String(title || '');
  if (/\baccount[\s-]*review\b/i.test(t)) return 'CLIENT_ACCOUNT_REVIEW';
  if (/\bstatus[\s-]*update\b|\bproject[\s-]*review\b|\bcatch[\s-]*up\b/i.test(t)) return 'CLIENT_STATUS_UPDATE';
  if (/\bcampaign\b|\btargeting\b|\bstrategy\b/i.test(t)) return 'CAMPAIGN_STRATEGY';
  if (/\bintroduction\b|\bintro\b|<>|&lt;&gt;/i.test(t)) return 'PROSPECT_INTRODUCTION';
  return 'UNCLASSIFIED';
}

export function parseParent(text) {
  // Slack message is typically one rich-text link; titles may contain literal "<>".
  const firstLine = String(text || '').split('\n')[0];
  const start = firstLine.search(/<https?:\/\/circleback\.ai\/meetings\/[a-z0-9_-]+\|/i);
  if (start < 0) return null;
  const line = firstLine.slice(start);
  const sep = line.indexOf('|'), close = line.lastIndexOf('>');
  if (sep < 0 || close <= sep) return null;
  const target = line.slice(1,sep);
  const match = /^https:\/\/circleback\.ai\/meetings\/([a-z0-9_-]+)$/i.exec(target);
  if (!match) return null;
  const title = line.slice(sep + 1, close).replace(/\*/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').trim();
  if (!title || title.length > 300) return null;
  return {circlebackId:match[1],title,circlebackUrl:'https://circleback.ai/meetings/'+match[1]};
}

export function classifyThread({workspaceId,channelId,rootTs,messages,circlebackBotUserId=DEFAULT_CIRCLEBACK_USER_ID,allowedChannelId=DEFAULT_CHANNEL_ID}) {
  if (!workspaceId || !rootTs || channelId !== allowedChannelId || !Array.isArray(messages) || !messages.length) return {eligible:false,reason:'invalid-source'};
  const parent = messages.find(m => String(m.ts) === String(rootTs));
  if (!parent || String(parent.user || '') !== circlebackBotUserId) return {eligible:false,reason:'sender-not-allowlisted'};
  const meta = parseParent(parent.text);
  if (!meta) return {eligible:false,reason:'not-circleback-parent'};
  if (!BREMER.test(meta.title)) return {eligible:false,reason:'not-bremer'};
  const type = meetingType(meta.title);
  const sorted = [...messages].sort((a,b)=>Number(a.ts)-Number(b.ts));
  if (sorted.length > 400) throw new Error('CIRCLEBACK_THREAD_TOO_LARGE');
  const facts = [], seen = new Set();
  for (const msg of sorted) {
    if (String(msg.ts) === String(rootTs) || String(msg.user || '') !== circlebackBotUserId || msg.deleted) continue;
    let section = '';
    for (const line of String(msg.text || '').split(/\r?\n/)) {
      const original = line.trim();
      if (!original) continue;
      const bullet = /^[•*-]\s+/.test(original);
      const value = original.replace(/^[•*-]\s+/,'').replace(/\*/g,'').trim();
      if (!value) continue;
      if (!bullet && value.length < 95 && !/[.!?]$/.test(value)) {section = value;continue;}
      if (!bullet && !/^(?:action items|overview)/i.test(section)) continue;
      const category = CATEGORIES.find(([,pattern])=>pattern.test(value))?.[0];
      if (!category) continue;
      const excerpt = redact(value);
      if (excerpt.length < 14) continue;
      const identity = String(msg.ts) + ':' + category + ':' + excerpt.toLowerCase();
      if (seen.has(identity)) continue;
      seen.add(identity);
      facts.push({sourceMessageTs:String(msg.ts),kind:category,value:excerpt,excerpt,certainty:'unverified',section:section.slice(0,80)});
      if (facts.length >= MAX_FACTS) break;
    }
    if (facts.length >= MAX_FACTS) break;
  }
  return {
    eligible:true,
    meeting:{workspaceId:String(workspaceId),channelId,rootTs:String(rootTs),circlebackId:meta.circlebackId,title:meta.title,meetingType:type,clientId:'bremer',sourceUrl:meta.circlebackUrl},
    facts,
    messages:sorted.map(m=>({ts:String(m.ts),text:String(m.text||''),deleted:!!m.deleted})),
  };
}