// Chuck Part 2 Build 03: OFFLINE RSS 2.0 fixture reader, not a crawler.
// Narrow XML subset for deterministic local tests only. No fetch/D1/Queue/Cron.
export const RSS_FIXTURE_LIMITS=Object.freeze({
  maxResponseBytes:65536,maxChunks:64,maxItems:20,
  maxTitleCharacters:240,maxUrlCharacters:2048,
});
const SOURCE_ID=/^source_[a-z0-9_]{3,48}$/;
const TYPES=new Set(['application/rss+xml','application/xml','text/xml']);
const ENTITIES=Object.freeze({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"});
const ENTITY=/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g;
const SECRETS=/^(?:token|access_token|api_key|apikey|key|auth|authorization|secret|password)$/i;

function validUrl(value,hostname){
  if(typeof value!=='string'||value.length>RSS_FIXTURE_LIMITS.maxUrlCharacters||
     value.trim()!==value)return null;
  try{
    const u=new URL(value);
    const h=u.hostname.toLowerCase();
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||
       u.toString()!==value||h!==hostname.toLowerCase()||
       h==='localhost'||h.endsWith('.localhost')||h.endsWith('.local')||
       h.endsWith('.internal')||h.endsWith('.onion')||h.endsWith('.test')||
       h.endsWith('.invalid')||h.includes(':')||/^\d+(?:\.\d+){3}$/.test(h)||
       [...u.searchParams.keys()].some(k=>SECRETS.test(k))||
       /%(?:00|2f|5c|2e)/i.test(u.pathname))return null;
    return u.toString();
  }catch{return null;}
}
function utcMillis(value){
  if(typeof value!=='string'||
     !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value))
    throw new TypeError('A strict UTC capture date is required');
  const time=Date.parse(value);
  if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,19)!==value.slice(0,19))
    throw new TypeError('Invalid UTC capture date');
  return time;
}
function expectedLength(headers){
  if(!headers||typeof headers!=='object'||Array.isArray(headers))
    throw new TypeError('Fixture response headers are required');
  const normalized=new Map();
  for(const [key,value] of Object.entries(headers)){
    if(!/^[a-z0-9-]+$/i.test(key)||typeof value!=='string'||value.length>300)
      throw new TypeError('Invalid response header');
    const lower=key.toLowerCase();
    if(normalized.has(lower))throw new TypeError('Duplicate response header');
    normalized.set(lower,value.trim());
  }
  const parts=(normalized.get('content-type')??'').toLowerCase().split(';').map(x=>x.trim());
  if(!TYPES.has(parts[0])||
     parts.slice(1).some(v=>v!=='charset=utf-8'&&v!=='charset="utf-8"'))
    throw new TypeError('Only UTF-8 RSS XML content types are accepted');
  if(normalized.has('location') ||
     (normalized.has('content-encoding')&&
      normalized.get('content-encoding').toLowerCase()!=='identity'))
    throw new TypeError('Redirected or compressed fixture responses are refused');
  const declared=normalized.get('content-length');
  if(declared===undefined)return null;
  if(!/^\d+$/.test(declared)||!Number.isSafeInteger(Number(declared))||
     Number(declared)>RSS_FIXTURE_LIMITS.maxResponseBytes)
    throw new TypeError('Invalid or excessive declared response size');
  return Number(declared);
}
function decodeEntities(value){
  const decoded=value.replace(ENTITY,(_,code)=>{
    if(Object.hasOwn(ENTITIES,code))return ENTITIES[code];
    const n=code.startsWith('#x')?parseInt(code.slice(2),16):Number(code.slice(1));
    if(!Number.isInteger(n)||n<=0||n>0x10ffff||(n>=0xd800&&n<=0xdfff)||
       (n<32&&![9,10,13].includes(n)))
      throw new TypeError('Invalid XML character reference');
    return String.fromCodePoint(n);
  });
  if(/&(?:#|[A-Za-z][A-Za-z0-9]*)/.test(decoded))
    throw new TypeError('Unknown or nested XML entity');
  return decoded;
}
function plainText(raw){
  if(typeof raw!=='string')return null;
  const parts=raw.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/g);
  let text='';
  for(const part of parts){
    if(part.startsWith('<![CDATA[')&&part.endsWith(']]>')){
      text+=part.slice(9,-3);
    }else{
      if(/[<>]/.test(part)||part.includes(']]>'))
        throw new TypeError('Nested markup in fixture text');
      text+=decodeEntities(part);
    }
  }
  if(/[<>]/.test(text)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))
    throw new TypeError('Unsafe fixture text');
  return text.replace(/\s+/g,' ').trim()||null;
}
function field(item,name){
  const pattern=new RegExp('<'+name+'(?:\\s[^<>]{0,80})?>([\\s\\S]*?)<\\/'+name+'\\s*>','i');
  const match=pattern.exec(item);
  return match?plainText(match[1]):null;
}
function publishedDate(raw,captured){
  if(raw===null)return null;
  if(!/^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s*)?\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}\s+\d{2}:\d{2}:\d{2}\s+(?:GMT|UT|[+-]\d{4})$/i.test(raw))
    return null;
  const n=Date.parse(raw);
  if(!Number.isFinite(n)||n>captured+300000||n<Date.UTC(2000,0,1))
    return null;
  return new Date(n).toISOString();
}
async function hashUrl(value){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
}

/**
 * Reads only caller-supplied Uint8Array chunks (not Response or network).
 * Returns bounded, unverified metadata. Does not retain article bodies,
 * run search, create evidence, or write to D1. URLs here are DATA, never
 * fetch instructions. Do not use as a production XML parser without review.
 */
export async function normalizeOfflineRssFixture({
  chunks,headers,status=200,feedUrl,hostname,sourceId,publisher,capturedAt,
}={}){
  if(status!==200)throw new TypeError('Non-200 or redirected fixtures refused');
  if(!SOURCE_ID.test(sourceId??'')||typeof hostname!=='string'||
     !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(hostname)||
     typeof publisher!=='string'||publisher.trim()!==publisher||
     publisher.length<3||publisher.length>160||
     !validUrl(feedUrl,hostname))
    throw new TypeError('Valid source and exact HTTPS feed hostname required');
  const captured=utcMillis(capturedAt);
  const declared=expectedLength(headers);
  if(!Array.isArray(chunks)||chunks.length<1||
     chunks.length>RSS_FIXTURE_LIMITS.maxChunks)
    throw new TypeError('Bounded fixture chunk array required');
  let total=0;
  for(const chunk of chunks){
    if(!(chunk instanceof Uint8Array))
      throw new TypeError('Fixture chunks must be bytes');
    total+=chunk.byteLength;
    if(total>RSS_FIXTURE_LIMITS.maxResponseBytes)
      throw new TypeError('Fixture exceeds maximum response bytes');
  }
  if(total===0||(declared!==null&&declared!==total))
    throw new TypeError('Empty RSS fixture or Content-Length mismatch');
  const joined=new Uint8Array(total);
  let position=0;
  for(const chunk of chunks){joined.set(chunk,position);position+=chunk.byteLength;}
  let xml;
  try{xml=new TextDecoder('utf-8',{fatal:true}).decode(joined).trim();}
  catch{throw new TypeError('RSS fixture contains invalid UTF-8');}
  if(xml.startsWith('<?xml'))
    xml=xml.replace(/^<\?xml\s+version=["']1\.0["'](?:\s+encoding=["']UTF-8["'])?\s*\?>\s*/i,'');
  if(/<!DOCTYPE|<!ENTITY|<!--|<\?|\]\]>\s*<!|<script\b/i.test(xml))
    throw new TypeError('Unsafe or unsupported XML instructions');
  if(!/^<rss(?:\s[^<>]{0,300})?>[\s\S]*<\/rss\s*>$/i.test(xml))
    throw new TypeError('Only narrow RSS 2.0 fixtures are accepted');
  const channel=/<channel(?:\s[^<>]{0,120})?>([\s\S]*?)<\/channel\s*>/i.exec(xml);
  if(!channel)throw new TypeError('No RSS channel');
  const opens=(channel[1].match(/<item(?:\s|>)/gi)||[]).length;
  const closes=(channel[1].match(/<\/item\s*>/gi)||[]).length;
  if(opens>RSS_FIXTURE_LIMITS.maxItems||opens!==closes)
    throw new TypeError('Too many RSS items or malformed item tags');
  const entries=[...channel[1].matchAll(/<item(?:\s[^<>]{0,120})?>([\s\S]*?)<\/item\s*>/gi)];
  if(entries.length!==opens)throw new TypeError('Nested or malformed RSS item tags');
  const seen=new Set(),records=[],rejected={invalid:0,duplicate:0};
  for(const entry of entries){
    try{
      const title=field(entry[1],'title');
      const link=field(entry[1],'link');
      const canonicalUrl=validUrl(link,hostname);
      const rawDate=field(entry[1],'pubDate');
      const publishedAt=publishedDate(rawDate,captured);
      if(!title||title.length>RSS_FIXTURE_LIMITS.maxTitleCharacters||
         !canonicalUrl||(rawDate!==null&&publishedAt===null)){
        rejected.invalid++;continue;
      }
      if(seen.has(canonicalUrl)){rejected.duplicate++;continue;}
      seen.add(canonicalUrl);
      records.push(Object.freeze({
        sourceId,publisher,feedUrl,title,canonicalUrl,
        urlHash:await hashUrl(canonicalUrl),
        publishedAt,capturedAt,
        status:'unverified',manualReviewRequired:true,publicationEligible:false,
      }));
    }catch{rejected.invalid++;}
  }
  return Object.freeze({
    mode:'offline_fixture_only',feedType:'rss_2_0',sourceId,feedUrl,
    bytesRead:total,totalItems:opens,
    rejected:Object.freeze(rejected),records:Object.freeze(records),
    networkRequests:0,cloudflareWrites:0,
    collectionEnabled:false,analysisEnabled:false,
  });
}
