/**
 * RFQ development bridge. Dedicated credential, fixed channel, bounded operations.
 * No production database, Slack credential, arbitrary method, or channel access.
 * Remains disabled until a dedicated secret and rate-limit binding are present.
 */
export const RFQ_BRIDGE_PATH='/internal/rfq-dev/messages';
const CHANNEL='C0CMCS1CS11'; // #rfq-and-fives
const PREFIX='[RFQ DEV] ';
const HEADERS={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const reply=(status,body,extra={})=>Response.json(body,{status,headers:{...HEADERS,...extra}});
const secretMatches=(provided,expected)=>{
  if(typeof provided!=='string'||typeof expected!=='string'||expected.length<43||expected.length>256||provided.length>263)return false;
  const target='Bearer '+expected;
  let diff=provided.length^target.length;
  for(let i=0;i<Math.max(provided.length,target.length);i++)diff|=(provided.charCodeAt(i)||0)^(target.charCodeAt(i)||0);
  return diff===0;
};
// Bound decoded body even if a request omits Content-Length.
async function readBody(request){
  if(!(request.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))throw Error('invalid body');
  if(!request.body)throw Error('missing body');
  const reader=request.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,text='';
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>16000){await reader.cancel();throw Error('body too large');}
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
    return JSON.parse(text);
  }finally{reader.releaseLock();}
}
export async function handleRfqDevMessaging(request,env,{fetcher=fetch,now=Date.now}={}){
  const url=new URL(request.url);
  if(url.pathname!==RFQ_BRIDGE_PATH)return reply(404,{ok:false});
  if(!secretMatches(request.headers.get('authorization'),env?.CHUCK_RFQ_BRIDGE_TOKEN))return reply(404,{ok:false});
  if(!env?.CHUCK_RFQ_RATE_LIMIT||typeof env?.SLACK_BOT_TOKEN!=='string'||env.SLACK_BOT_TOKEN.length<15)return reply(503,{ok:false,error:'bridge_unavailable'});
  if(!['GET','POST'].includes(request.method))return reply(405,{ok:false},{Allow:'GET, POST'});
  if(url.search)return reply(400,{ok:false,error:'query_not_supported'});
  let body;
  if(request.method==='POST'){
    try{body=await readBody(request);}catch{return reply(400,{ok:false,error:'invalid_body'});}
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||typeof body.text!=='string'||!body.text.trim()||body.text.length>3000)return reply(400,{ok:false,error:'invalid_text'});
  }
  try{
    const rate=await env.CHUCK_RFQ_RATE_LIMIT.limit({key:'rfq-dev-'+request.method});
    if(!rate.success)return reply(429,{ok:false,error:'rate_limited'},{'Retry-After':'60'});
    const auth={Authorization:'Bearer '+env.SLACK_BOT_TOKEN};
    let upstream;
    if(request.method==='POST'){
      const text=PREFIX+body.text.trim().replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      upstream=await fetcher('https://slack.com/api/chat.postMessage',{method:'POST',headers:{...auth,'Content-Type':'application/json'},body:JSON.stringify({channel:CHANNEL,text,mrkdwn:false,link_names:false,parse:'none',unfurl_links:false,unfurl_media:false})});
    }else{
      const target=new URL('https://slack.com/api/conversations.history');
      target.searchParams.set('channel',CHANNEL);
      target.searchParams.set('limit','20');
      target.searchParams.set('oldest',String(Math.floor(now()/1000)-86400));
      upstream=await fetcher(target.toString(),{headers:auth});
    }
    if(upstream.status===429)return reply(429,{ok:false,error:'upstream_rate_limited'},{'Retry-After':String(Math.max(1,Math.min(300,Number(upstream.headers.get('Retry-After'))||60)))});
    if(!upstream.ok)return reply(502,{ok:false,error:'slack_unavailable'});
    const data=await upstream.json();
    if(!data.ok)return reply(502,{ok:false,error:'slack_unavailable'});
    if(request.method==='POST')return reply(200,{ok:true,ts:data.ts});
    // Exclude own output to prevent feedback loops; no files, links to files, metadata or user profiles.
    const messages=(Array.isArray(data.messages)?data.messages:[]).filter(m=>typeof m?.text==='string'&&typeof m?.ts==='string'&&!m.text.startsWith(PREFIX)).slice(0,20).map(m=>({ts:m.ts,text:m.text.slice(0,4000)}));
    return reply(200,{ok:true,messages});
  }catch{return reply(503,{ok:false,error:'bridge_unavailable'});}
}
