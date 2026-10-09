// Chuck Phase 2 Part 2 Build 04: destination and IP checks for OFFLINE fixtures.
// This does not resolve DNS, pin a socket, authorize requests or call fetch.
// A supplied "DNS answer" is untrusted test data and NEVER proves that the
// actual Cloudflare network route would connect to the same public address.

const QUERY_SECRETS=/^(?:token|access_token|api_key|apikey|key|auth|authorization|secret|password)$/i;
const BAD_HOST_SUFFIXES=['.localhost','.local','.internal','.onion','.test','.invalid'];
const v4Blocks=[
  [0,0,0,0,8],[10,0,0,0,8],[100,64,0,0,10],[127,0,0,0,8],
  [169,254,0,0,16],[172,16,0,0,12],[192,0,0,0,24],
  [192,0,2,0,24],[192,88,99,0,24],[192,168,0,0,16],
  [198,18,0,0,15],[198,51,100,0,24],[203,0,113,0,24],
  [224,0,0,0,4],[240,0,0,0,4],
];
function v4Number(parts){
  return (((parts[0]*0x1000000) + (parts[1]<<16) + (parts[2]<<8) + parts[3])>>>0);
}
function inNetwork(value,parts,bits){
  const mask=bits===0?0:(0xffffffff<<(32-bits))>>>0;
  return (value&mask)===(v4Number(parts)&mask);
}
/**
 * Conservatively classify an IP string. These are security *test policy*
 * checks, not a resolver or assurance against DNS rebinding.
 */
export function classifyIpFixture(input){
  if(typeof input!=='string'||input.length>64||input.trim()!==input)
    return Object.freeze({publicRoutable:false,family:null,reason:'invalid_ip'});
  if(/^\d{1,3}(?:\.\d{1,3}){3}$/.test(input)){
    const parts=input.split('.').map(Number);
    if(parts.some((n,i)=>n>255||String(n)!==input.split('.')[i]))
      return Object.freeze({publicRoutable:false,family:4,reason:'invalid_ipv4'});
    const value=v4Number(parts);
    const blocked=v4Blocks.some(([a,b,c,d,bits])=>inNetwork(value,[a,b,c,d],bits));
    return Object.freeze({publicRoutable:!blocked,family:4,
      reason:blocked?'reserved_or_private_ipv4':null});
  }
  // WHATWG URL rejects malformed IPv6 and normalizes compressed syntax.
  if(!/^[0-9a-fA-F:]+$/.test(input)||!input.includes(':'))
    return Object.freeze({publicRoutable:false,family:null,reason:'invalid_ip'});
  let parsed;
  try{parsed=new URL('https://['+input+']/').hostname.slice(1,-1);}
  catch{return Object.freeze({publicRoutable:false,family:6,reason:'invalid_ipv6'});}
  const first=parseInt(parsed.split(':')[0]||'0',16);
  // Only global-unicast 2000::/3 candidates; reject well-known exceptions:
  // 2001::/23 protocol assignments, 2001:db8::/32 documentation,
  // 2001:2::/48 benchmarking. A future production resolver needs the
  // full maintained IANA registry, connection/IP pinning and rebinding tests.
  const global=first>=0x2000&&first<=0x3fff;
  const second=parseInt(parsed.split(':')[1]||'0',16);
  const documented=first===0x2001 && second===0x0db8;
  const assignments=first===0x2001 && second<=0x01ff;
  const benchmark=first===0x2001 && second===2;
  const publicRoutable=global&&!documented&&!assignments&&!benchmark;
  return Object.freeze({publicRoutable,family:6,
    reason:publicRoutable?null:'reserved_or_private_ipv6'});
}
function validExactHost(host){
  if(typeof host!=='string'||host.length>253||host!==host.toLowerCase()||
     !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)||host.startsWith('xn--')||
     host.split('.').some(part=>part.length>63||part.startsWith('-')||part.endsWith('-')||part.startsWith('xn--')))
    return false;
  return host!=='localhost'&&!BAD_HOST_SUFFIXES.some(s=>host.endsWith(s)) &&
    !/^\d+(?:\.\d+){3}$/.test(host);
}
/** Exact reviewed endpoint required. No redirects, query secrets or credentials. */
export function validateExactHttpsDestination(url,expectedUrl,hostname){
  if(typeof url!=='string'||typeof expectedUrl!=='string'||
     url!==expectedUrl||url.length>2048||!url.startsWith('https://')||
     !validExactHost(hostname))return false;
  try {
    const u=new URL(url);
    if(u.protocol!=='https:'||u.hostname!==hostname||u.toString()!==url||
       u.username||u.password||u.port||u.hash ||
       /%(?:00|2e|2f|5c)/i.test(u.pathname)||u.pathname.includes('\\')||
       [...u.searchParams.keys()].some(k=>QUERY_SECRETS.test(k)))return false;
    return true;
  }catch{return false;}
}
/**
 * Simulates inspection of a DNS lookup supplied by an offline test.
 * All entries must be public. Missing, mixed, private, malformed, or
 * excessive answers block. Even a clean fixture NEVER authorizes fetch.
 */
export function inspectOfflineNetworkDestination({
  targetUrl,approvedUrl,hostname,dnsAnswers,
}={}){
  const blockers=[];
  if(!validateExactHttpsDestination(targetUrl,approvedUrl,hostname))
    blockers.push('endpoint_not_exactly_approved');
  if(!Array.isArray(dnsAnswers)||dnsAnswers.length<1||dnsAnswers.length>8||
     dnsAnswers.some(x=>typeof x!=='string'))
    blockers.push('untrusted_or_missing_dns_fixture');
  else if(dnsAnswers.some(x=>!classifyIpFixture(x).publicRoutable))
    blockers.push('private_reserved_or_invalid_dns_answer');
  return Object.freeze({
    hostname:typeof hostname==='string'?hostname:null,
    fixtureAddressCount:Array.isArray(dnsAnswers)?Math.min(dnsAnswers.length,8):0,
    fixturePolicyAcceptable:blockers.length===0,
    blockers:Object.freeze(blockers),
    actualDnsVerified:false,
    connectionPinned:false,
    executable:false,
    networkRequests:0,
  });
}
