// INJ-INT-001: bounded deterministic extraction from approved Circleback Slack threads.
// No model calls; every observation is source-reported, not an independently verified fact.
export const DEFAULT_CHANNEL_ID = 'C0BMTE5G97D';
export const DEFAULT_CIRCLEBACK_USER_ID = 'U0B4Q20EP71';
const BREMER = /\bbremer(?:\s+manufacturing)?\b|\bbrimer\b/i;
const EMAIL = /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi;
const PHONE = /(?:\+?\d[\d\s().-]{8,}\d)/g;
const SLACK_MENTION = /<@U[A-Z0-9]+(?:\|[^>]+)?>/g;
const SLACK_MAILTO = /<mailto:[^>|]+\|[^>]+>/gi;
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
  return String(text || '').replace(SLACK_MAILTO, '[EMAIL]').replace(SLACK_MENTION,'[MENTION]').replace(EMAIL, '[EMAIL]').replace(PHONE, '[PHONE]').replace(/\s+/g,' ').trim().slice(0,MAX_EXCERPT);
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

export function classifyThread({workspaceId,channelId,rootTs,messages,circlebackBotUserId=DEFAULT_CIRCLEBACK_USER_ID,allowedChannelId=DEFAULT_CHANNEL_ID,approvedClientId=undefined}) {
  if (!workspaceId || !rootTs || channelId !== allowedChannelId || !Array.isArray(messages) || !messages.length) return {eligible:false,reason:'invalid-source'};
  const parent=messages.find(m=>String(m.ts)===String(rootTs));
  if(!parent || String(parent.user||'')!==circlebackBotUserId)return {eligible:false,reason:'sender-not-allowlisted'};
  const meta=parseParent(parent.text);
  if(!meta)return {eligible:false,reason:'not-circleback-parent'};
  // The automation Worker resolves parent titles against the authoritative,
  // active operational client registry. Missing explicit approvals fail closed.
  // Legacy tests without approvedClientId retain the original Bremer pilot.
  const explicitlyChecked=approvedClientId!==undefined;
  const clientId=explicitlyChecked?String(approvedClientId||'').trim():'bremer';
  if(explicitlyChecked && !/^[a-z0-9][a-z0-9 -]{0,119}$/.test(clientId))
    return {eligible:false,reason:'client-not-approved'};
  if(!explicitlyChecked && !BREMER.test(meta.title))return {eligible:false,reason:'not-bremer'};
  const type=meetingType(meta.title),sorted=[...messages].sort((a,b)=>Number(a.ts)-Number(b.ts));
  if(sorted.length>400)throw new Error('CIRCLEBACK_THREAD_TOO_LARGE');
  const facts=[],seen=new Set();
  // Circleback supplies bullet facts AND unbulleted Action Item assignments.
  // Keep both while retaining the source reply link and review-required status.
  function addFact(msg,kind,rawValue,section) {
    const excerpt=redact(rawValue);
    if(excerpt.length<14)return;
    const key=String(msg.ts)+':'+kind+':'+excerpt.toLowerCase();
    if(seen.has(key))return;
    seen.add(key);
    facts.push({sourceMessageTs:String(msg.ts),kind,value:excerpt,excerpt,certainty:'unverified',section:section.slice(0,80)});
  }
  for(const msg of sorted) {
    if(String(msg.ts)===String(rootTs)||String(msg.user||'')!==circlebackBotUserId||msg.deleted)continue;
    let section='',pendingAction='';
    function finishAction() {
      if(pendingAction) {
        addFact(msg,'action_item',pendingAction,'Action Items');
        pendingAction='';
      }
    }
    for(const line of String(msg.text||'').split(/\r?\n/)) {
      const original=line.trim();
      if(!original)continue;
      const bullet=/^[•*-]\s+/.test(original);
      const value=original.replace(/^[•*-]\s+/,'').replace(/\*/g,'').trim();
      if(!value)continue;
      if(!bullet && /^\*[^*]{2,90}\*$/.test(original)) {
        finishAction();
        section=value;
        continue;
      }
      // Assignment lines follow the form "<@person>: *Task*", with the next
      // unbulleted line often providing relevant deadline/qualification context.
      const task=!bullet && /^Action Items$/i.test(section)
        ? original.match(/^.{1,110}:\s+\*([^*\r\n]{4,250})\*\s*$/)
        : null;
      if(task) {
        finishAction();
        pendingAction=task[1].trim();
        continue;
      }
      if(pendingAction && !bullet && /^Action Items$/i.test(section)) {
        addFact(msg,'action_item',pendingAction+' — '+value,section);
        pendingAction='';
        continue;
      }
      if(bullet) {
        const category=CATEGORIES.find(([,pattern])=>pattern.test(value))?.[0];
        if(category)addFact(msg,category,value,section);
        if(facts.length>=MAX_FACTS)break;
        continue;
      }
      // Do not infer that generic narrative paragraphs are standalone facts.
      // Action Items with no preceding assignee are still preserved for review.
      if(/^Action Items$/i.test(section) && value!=='None' &&
          /^(?:follow up|send|schedule|confirm|review|prepare|verify)\b/i.test(value)) {
        addFact(msg,'action_item',value,section);
      }
      if(facts.length>=MAX_FACTS)break;
    }
    finishAction();
    if(facts.length>=MAX_FACTS)break;
  }
  return {
    eligible:true,
    meeting:{workspaceId:String(workspaceId),channelId,rootTs:String(rootTs),circlebackId:meta.circlebackId,title:meta.title,meetingType:type,clientId,sourceUrl:meta.circlebackUrl},
    facts,
    messages:sorted.map(m=>({ts:String(m.ts),text:String(m.text||''),deleted:!!m.deleted})),
  };
}
