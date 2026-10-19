// INJ-INT-001: deterministic, private, source-linked intelligence extraction.
// No LLM calls, cross-client routing or external writes. Raw text is never persisted.
const CHANNEL = 'C0BMTE5G97D';
const CB = /circleback\.ai\/meetings\/([A-Za-z0-9_-]+)/i;
const REDACT = /\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b|\+?\d[\d\s().-]{8,}\d/g;
const BREMER = /\bbremer\b|\bbrimer\b/i;
const FACTS = [
 ['buyer_requirement', /\b(?:needs?|requires?|looking for|interested in|seeking|wants?)\b/i],
 ['manufacturing_process', /\b(?:casting|machining|grinding|sand cast|cnc|fabrication|sheet metal|molding|heat treat)\b/i],
 ['constraint', /\b(?:can't|cannot|doesn't|don't|not set up|no-go|no go|low volume|high volume|tolerances?|limit|minimum|maximum)\b/i],
 ['commercial_signal', /\b(?:rfq|quote|nda|supplier|sourcing|price|lead time|volume|purchase order)\b/i],
 ['action_item', /\b(?:follow up|send|confirm|schedule|prepare|review|introduce|verify)\b/i]
];
export function redact(text) { return String(text || '').replace(REDACT,'[REDACTED]').slice(0,320); }
export function meetingType(title) {
 const t=String(title||'').toLowerCase();
 if(/account review|account-review/i.test(t))return 'CLIENT_ACCOUNT_REVIEW';
 if(/status update|project review|catch.up/i.test(t))return 'CLIENT_STATUS_UPDATE';
 if(/campaign|targeting|strategy/i.test(t))return 'CAMPAIGN_STRATEGY';
 if(/introduction|\bintro\b|<>|&lt;&gt;/i.test(t))return 'PROSPECT_INTRODUCTION';
 return 'UNCLASSIFIED';
}
export function parseParent(text) {
 const raw=String(text||'');
 const match=raw.match(/<https?:\/\/circleback\.ai\/meetings\/([A-Za-z0-9_-]+)\|([^>]+)>/i);
 if(!match)return null;
 return {circlebackId:match[1],title:match[2].replace(/\*/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>'),circlebackUrl:'https://circleback.ai/meetings/'+match[1]};
}
export function classifyThread({workspaceId, channelId, rootTs, messages, circlebackBotUserId='U0B4Q20EP71'}) {
 if(channelId!==CHANNEL || !Array.isArray(messages)||!messages.length)return {eligible:false,reason:'source-not-allowlisted'};
 const parent=messages.find(m=>String(m.ts)===String(rootTs));
 const meta=parseParent(parent?.text);
 if(!meta)return {eligible:false,reason:'not-circleback-parent'};
 if(String(parent.user||'')!==circlebackBotUserId)return {eligible:false,reason:'sender-not-allowlisted'};
 // The Bremer-only pilot does NOT mine other clients' meetings.
 if(!BREMER.test(meta.title))return {eligible:false,reason:'not-bremer'};
 const type=meetingType(meta.title);
 if(type==='UNCLASSIFIED')return {eligible:false,reason:'needs-meeting-review'};
 const sorted=messages.slice().sort((a,b)=>Number(a.ts)-Number(b.ts));
 const facts=[];const seen=new Set();
 for(const msg of sorted) {
   if(String(msg.user||'')!==circlebackBotUserId || String(msg.ts)===String(rootTs))continue;
   const body=String(msg.text||'');
   let section='';
   for(const line of body.split(/\n/)) {
     const v=line.replace(/^[\s•*-]+/,'').replace(/\*/g,'').trim();
     if(!v)continue;
     if(/^(overview|action items|background|capabilities|manufacturing|supplier vetting|sourcing|technical|next steps)\s*$/i.test(v)){section=v;continue;}
     if(!/^[•*\-\s]/.test(line)&&v.length<65&&!/[.!?]$/.test(v)){section=v;continue;}
     const kinds=FACTS.filter(([_,rx])=>rx.test(v)).map(([k])=>k);
     if(!kinds.length)continue;
     const excerpt=redact(v);
     if(excerpt.length<12)continue;
     const kind=kinds[0];
     const key=String(msg.ts)+'|'+kind+'|'+excerpt.toLowerCase();
     if(seen.has(key))continue;seen.add(key);
     facts.push({sourceMessageTs:String(msg.ts),kind,value:excerpt,excerpt,section,certainty:'unverified'});
   }
 }
 return {eligible:true,meeting:{workspaceId:String(workspaceId),channelId,rootTs:String(rootTs),circlebackId:meta.circlebackId,title:meta.title,meetingType:type,clientId:'bremer',sourceUrl:meta.circlebackUrl},facts,messages:sorted.map(m=>({ts:String(m.ts),deleted:!!m.deleted}))};
}
