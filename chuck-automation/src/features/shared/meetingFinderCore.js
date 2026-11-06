import { todayKeyInZone, addDays, parseDateKey } from "../../core/dateTime.js";
const CT="America/Chicago";
const STOP=new Set("chuck please find fetch get give show tell me us what whats is was the a an for of from with and at on about to response id meeting meet meetings call calls details detail full card summary recording record today tomorrow yesterday in which could you want need can i do we had their its".split(" "));
const days=["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
const months=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
export function normalizedName(v){return String(v||"").replace(/[\u2019']s\b/gi,"").replace(/[\u2019']/g,"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9]+/g," ").trim().replace(/\s+/g," ");}
function has(text,needle){return Boolean(needle)&&(" "+text+" ").includes(" "+needle+" ");}
export function isMeetingLookupShape(text){
 const v=normalizedName(String(text||"").replace(/<@[A-Z0-9]+>/gi,""));
 if(!v||v.length>180)return false;
 if(/\b(?:how many|count|totals?|aggregate|compare|versus|vs|trend|performance|rate|leaderboard|rank|why|qbos?|rfqs?|ndas?|report|all meetings|every meeting|this month|last month|this week|last week|confirm|confirmation|reminder|invited|accepted)\b/.test(v))return false;
 if(/^(?:hi|hello|hey|good|thanks|thank you|how are|who are|what do|help|line card|account team|full record|qfr|meeting status check)\b/.test(v))return false;
 if(/\b(?:response id|call summary|meeting card|full card|recording|meeting details|find meeting|find the meeting|meeting with|meeting for|meeting at|meeting between)\b/.test(v))return true;
 return v.split(" ").length>=2&&v.split(" ").length<=9&&!/\b(?:show|analysis|analyze|status|which|who|what|where|when)\b/.test(v);
}
export function parseMeetingDate(text,now=Date.now()){
 const v=normalizedName(text),today=todayKeyInZone(CT,now);
 const iso=String(text||"").match(/\b(\d{4}-\d{2}-\d{2})\b/);
 if(iso)return {date:parseDateKey(iso[1])?iso[1]:"",explicit:true,understood:Boolean(parseDateKey(iso[1]))};
 const us=String(text||"").match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
 if(us){const date=us[3]+"-"+us[1].padStart(2,"0")+"-"+us[2].padStart(2,"0");return {date:parseDateKey(date)?date:"",explicit:true,understood:Boolean(parseDateKey(date))};}
 const m=v.match(/\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sep|sept|october|oct|november|nov|december|dec)\s+(\d{1,2})(?:\s+(\d{4}))?\b/);
 if(m){const date=String(m[3]||today.slice(0,4))+"-"+String(months.indexOf(m[1].slice(0,3))+1).padStart(2,"0")+"-"+m[2].padStart(2,"0");return {date:parseDateKey(date)?date:"",explicit:true,understood:Boolean(parseDateKey(date))};}
 if(has(v,"yesterday"))return {date:addDays(today,-1),explicit:true,understood:true};
 if(has(v,"tomorrow"))return {date:addDays(today,1),explicit:true,understood:true};
 if(has(v,"today"))return {date:today,explicit:true,understood:true};
 const weekday=v.match(/\b(?:(last|next|this)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
 if(weekday){const current=new Date(today+"T12:00:00Z").getUTCDay(),want=days.indexOf(weekday[2]);let offset=want-current;
  if(weekday[1]==="last")offset=offset<0?offset:offset-7;
  else if(weekday[1]==="next")offset=offset>0?offset:offset+7;
  else if(weekday[1]==="this")offset=want-current;
  else if(offset<0)offset+=7;
  return {date:addDays(today,offset),explicit:true,understood:true};}
 if(/\b(?:last|next|ago|earlier|previous|date|week|month|year)\b/.test(v))return {date:"",explicit:true,understood:false};
 return {date:today,explicit:false,understood:true};
}
export function requestedMeetingDetail(text){
 const v=normalizedName(text);
 if(/\b(?:call summary|what did|what was said)\b/.test(v))return "summary";
 if(/\b(?:recording|recorded call|call recording)\b/.test(v))return "recording";
 if(/\b(?:full card|meeting card|full details|all details)\b/.test(v))return "full";
 return "card";
}
function strip(text){
 let v=normalizedName(String(text||"").replace(/<@[A-Z0-9]+>/gi,""));
 v=v.replace(/\b\d{4}\s+\d{2}\s+\d{2}\b/g," ").replace(/\b\d{1,2}\s+\d{1,2}\s+\d{4}\b/g," ");
 v=v.replace(/\b(?:last|next|this)\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g," ");
 v=v.replace(/\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/g," ");
 v=v.replace(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|sept|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:\s+\d{4})?\b/g," ");
 return v.replace(/\s+/g," ").trim();
}
export function resolveMeetingLookup(text,records=[],knownClients=[]){
 const original=strip(text);
 const clients=[...new Set([...records.map(r=>r.account),...knownClients].map(v=>String(v||"").trim()).filter(Boolean))];
 let accounts=clients.filter(c=>has(original,normalizedName(c)));
 if(accounts.length){const longest=Math.max(...accounts.map(c=>normalizedName(c).length));accounts=accounts.filter(c=>normalizedName(c).length===longest);}
 else {const words=original.split(" ");const compressed=clients.filter(c=>words.includes(normalizedName(c).replace(/\s+/g,"")));accounts=compressed.length===1?compressed:[];}
 let remainder=original;
 for(const account of accounts){const n=normalizedName(account);remainder=(" "+remainder+" ").replace(" "+n+" "," ").trim();remainder=(" "+remainder+" ").replace(" "+n.replace(/\s+/g,"")+" "," ").trim();}
 const prospectQuery=remainder.split(" ").filter(t=>t&&!STOP.has(t)&&!/^\d+$/.test(t)).join(" ");
 const scoped=accounts.length?records.filter(r=>accounts.includes(String(r.account||"").trim())):records;
 const matches=prospectQuery?scoped.filter(r=>has(normalizedName(r.company_name),prospectQuery)||has(normalizedName(r.prospect_name),prospectQuery)):accounts.length?scoped:[];
 return {accountNames:accounts,prospectQuery,matches};
}
export function meetingTimeLabel(row){
 const ct=String(row.meeting_datetime_ct||"").match(/T(\d{2}):(\d{2})/);
 if(ct){const h=Number(ct[1]);return String(h%12||12)+":"+ct[2]+" "+(h>=12?"PM":"AM")+" CT";}
 const time=String(row.meeting_time||"").trim(),tz=String(row.time_zone||"").trim();
 return time?time+" "+(tz||"(timezone not recorded)"):"Time not recorded";
}
export function meetingOptionLine(row){return "["+String(row.id)+"] "+(row.account||"Client NA")+" <> "+(row.company_name||"Company NA")+" · "+(row.prospect_name||"Contact NA")+" · "+meetingTimeLabel(row)+" · "+(row.canonical_status||"Status NA");}
