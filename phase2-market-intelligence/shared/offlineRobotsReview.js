// Chuck Part 2 Build 06B.2: OFFLINE robots.txt inspection for one reviewed feed.
// Not a live RFC9309 crawler implementation; bytes are provided by tests.
// An Allow line here never grants machine access or permission to collect.
import {validateExactHttpsDestination} from './offlineNetworkPolicy.js';

export const ROBOTS_FIXTURE_LIMITS=Object.freeze({
  maxBytes:65536,maxLines:2048,maxLineLength:2048,maxRules:4096,
  userAgentProduct:'ChuckMI',
});
const TEXT_TYPE=/^text\/plain(?:\s*;\s*charset\s*=\s*"?utf-8"?)?$/i;
function result({verdict='unknown',blockers=[],pattern=null,kind=null,group=null,rules=0}={}){
  return Object.freeze({
    mode:'offline_robots_fixture_only',pathVerdict:verdict,
    blockers:Object.freeze([...new Set(blockers)]),
    matchedRule:pattern,matchedRuleType:kind,
    selectedAgentGroup:group,applicableRules:rules,
    robotAgent:ROBOTS_FIXTURE_LIMITS.userAgentProduct,
    independentlyVerified:false,publisherPermissionGranted:false,
    canCollectNow:false,executable:false,networkRequests:0,
  });
}
function inputPolicy({robotsUrl,feedUrl,responseUrl,status,redirected,contentType,contentEncoding,bodyBytes,contentLength}){
  const blockers=[];
  try{
    const u=new URL(feedUrl),host=u.hostname;
    if(u.search||u.hash||!validateExactHttpsDestination(feedUrl,feedUrl,host)||
       u.origin+'/robots.txt'!==robotsUrl||
       !validateExactHttpsDestination(robotsUrl,robotsUrl,host))
      blockers.push('unexpected_robots_origin_or_feed');
  }catch{blockers.push('unexpected_robots_origin_or_feed');}
  if(status!==200||redirected!==false||responseUrl!==robotsUrl)
    blockers.push('missing_or_redirected_robots_response');
  if(typeof contentType!=='string'||!TEXT_TYPE.test(contentType.trim()))
    blockers.push('robots_media_type_not_verified');
  if(contentEncoding!==null&&contentEncoding!==undefined&&contentEncoding!=='identity')
    blockers.push('compressed_robots_file');
  if(!(bodyBytes instanceof Uint8Array)||bodyBytes.length<1||
     bodyBytes.length>ROBOTS_FIXTURE_LIMITS.maxBytes)
    blockers.push('missing_or_oversized_robots_bytes');
  if(contentLength!==null&&contentLength!==undefined&&
    (!Number.isSafeInteger(contentLength)||contentLength!==bodyBytes?.byteLength))
    blockers.push('robots_response_length_mismatch');
  return blockers;
}
function matcher(pattern) {
  // Conservative ASCII-only subset with '*' wildcards and terminal '$'.
  // Percent escapes / Unicode need separate manual review, never guessing.
  if(pattern.includes('[')||pattern.includes(']')||
     !pattern.startsWith('/')||pattern.length>1024||
     /[^\x21-\x7e]/.test(pattern)||pattern.includes('%')||
     (pattern.includes('$')&&!pattern.endsWith('$')))return null;
  const ending=pattern.endsWith('$'),base=ending?pattern.slice(0,-1):pattern;
  if(base.includes('$')||(base.match(/\*/g)||[]).length>1)return null;
  const meta=new Set(['.','+','?','^','$','{','}','(',')','|','[',']','\\']);
  const escaped=[...base].map(c=>c==='*'?'.*':meta.has(c)?'\\'+c:c).join('');
  try{return {
    regex:new RegExp('^'+escaped+(ending?'$':'')),
    specificity:new TextEncoder().encode(base.replaceAll('*','')).length,
  };}catch{return null;}
}
/**
 * Evaluates already-supplied robots bytes for fixed ChuckMI UA. Specific
 * groups override wildcard, same-agent groups are merged, longest matching
 * rule wins, Allow breaks ties. Unsupported patterns fail closed.
 */
export function inspectOfflineRobotsFixture({
  robotsUrl,feedUrl,responseUrl,status,redirected=false,contentType,
  contentEncoding=null,contentLength=null,bodyBytes,
}={}){
  const errors=inputPolicy({robotsUrl,feedUrl,responseUrl,status,
    redirected,contentType,contentEncoding,contentLength,bodyBytes});
  if(errors.length)return result({blockers:errors});
  let raw;
  try{raw=new TextDecoder('utf-8',{fatal:true}).decode(bodyBytes).replace(/^\uFEFF/,'');}
  catch{return result({blockers:['robots_utf8_invalid']});}
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(raw))
    return result({blockers:['robots_control_character']});
  const lines=raw.split(/\r\n|\r|\n/);
  if(lines.length>ROBOTS_FIXTURE_LIMITS.maxLines||
     lines.some(s=>s.length>ROBOTS_FIXTURE_LIMITS.maxLineLength))
    return result({blockers:['robots_line_budget_exceeded']});
  const groups=[];
  let agents=[],rules=[],unknown=[],seenRules=false;
  const finish=()=>{
    if(agents.length)groups.push({agents:[...agents],rules:[...rules],unknown:[...unknown]});
    agents=[];rules=[];unknown=[];seenRules=false;
  };
  let total=0;
  for(const rawLine of lines){
    const line=rawLine.split('#',1)[0].trim();
    if(!line)continue;
    const match=/^([a-z][a-z-]*)\s*:\s*(.*?)\s*$/i.exec(line);
    if(!match){if(agents.length)unknown.push('malformed_line');continue;}
    const key=match[1].toLowerCase(),value=match[2];
    if(key==='user-agent'){
      if(seenRules)finish();
      if(!value||value.length>128||!/^(?:\*|[a-z_-]+)$/i.test(value))
        unknown.push('invalid_user_agent');
      else agents.push(value.toLowerCase());
      continue;
    }
    if(!agents.length)continue;
    seenRules=true;
    if(key==='allow'||key==='disallow'){
      if(++total>ROBOTS_FIXTURE_LIMITS.maxRules)
        return result({blockers:['robots_rule_budget_exceeded']});
      if(!value)continue;
      const compiled=matcher(value);
      if(!compiled)unknown.push('unsupported_robots_path_rule');
      else rules.push({kind:key,pattern:value,...compiled});
    }else if(key==='sitemap'){
      // Informational and never interpreted as permission.
    }else{
      unknown.push('unrecognized_robots_directive');
    }
  }
  finish();
  const selected=groups.filter(g=>g.agents.includes('chuckmi'));
  const chosen=selected.length?selected:groups.filter(g=>g.agents.includes('*'));
  if(chosen.some(g=>g.unknown.length))
    return result({blockers:['unsupported_relevant_robots_rules'],
      group:selected.length?'ChuckMI':'*'});
  const applicable=chosen.flatMap(g=>g.rules);
  const path=new URL(feedUrl).pathname;
  let best=null;
  for(const r of applicable){
    if(!r.regex.test(path))continue;
    if(!best||r.specificity>best.specificity||
       (r.specificity===best.specificity&&r.kind==='allow'&&best.kind==='disallow'))
      best=r;
  }
  return result({
    verdict:best?.kind==='disallow'?'disallowed':'allowed_in_fixture_only',
    blockers:best?.kind==='disallow'?['robots_path_disallowed']:[],
    pattern:best?.pattern??null,kind:best?.kind??null,
    group:chosen.length?(selected.length?'ChuckMI':'*'):'none',
    rules:applicable.length,
  });
}
)||(base.match(/\*/g)||[]).length>1)return null;
  const meta=new Set(['.','+','?','^','$','{','}','(',')','|','[',']','\\']);
  const escaped=[...base].map(c=>c==='*'?'.*':meta.has(c)?'\\'+c:c).join('');
  try{return {
    regex:new RegExp('^'+escaped+(ending?'$':'')),
    specificity:new TextEncoder().encode(base.replaceAll('*','')).length,
  };}catch{return null;}
}
/**
 * Evaluates already-supplied robots bytes for fixed ChuckMI UA. Specific
 * groups override wildcard, same-agent groups are merged, longest matching
 * rule wins, Allow breaks ties. Unsupported patterns fail closed.
 */
export function inspectOfflineRobotsFixture({
  robotsUrl,feedUrl,responseUrl,status,redirected=false,contentType,
  contentEncoding=null,contentLength=null,bodyBytes,
}={}){
  const errors=inputPolicy({robotsUrl,feedUrl,responseUrl,status,
    redirected,contentType,contentEncoding,contentLength,bodyBytes});
  if(errors.length)return result({blockers:errors});
  let raw;
  try{raw=new TextDecoder('utf-8',{fatal:true}).decode(bodyBytes).replace(/^\uFEFF/,'');}
  catch{return result({blockers:['robots_utf8_invalid']});}
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(raw))
    return result({blockers:['robots_control_character']});
  const lines=raw.split(/\r\n|\r|\n/);
  if(lines.length>ROBOTS_FIXTURE_LIMITS.maxLines||
     lines.some(s=>s.length>ROBOTS_FIXTURE_LIMITS.maxLineLength))
    return result({blockers:['robots_line_budget_exceeded']});
  const groups=[];
  let agents=[],rules=[],unknown=[],seenRules=false;
  const finish=()=>{
    if(agents.length)groups.push({agents:[...agents],rules:[...rules],unknown:[...unknown]});
    agents=[];rules=[];unknown=[];seenRules=false;
  };
  let total=0;
  for(const rawLine of lines){
    const line=rawLine.split('#',1)[0].trim();
    if(!line)continue;
    const match=/^([a-z][a-z-]*)\s*:\s*(.*?)\s*$/i.exec(line);
    if(!match){if(agents.length)unknown.push('malformed_line');continue;}
    const key=match[1].toLowerCase(),value=match[2];
    if(key==='user-agent'){
      if(seenRules)finish();
      if(!value||value.length>128||!/^(?:\*|[a-z_-]+)$/i.test(value))
        unknown.push('invalid_user_agent');
      else agents.push(value.toLowerCase());
      continue;
    }
    if(!agents.length)continue;
    seenRules=true;
    if(key==='allow'||key==='disallow'){
      if(++total>ROBOTS_FIXTURE_LIMITS.maxRules)
        return result({blockers:['robots_rule_budget_exceeded']});
      if(!value)continue;
      const compiled=matcher(value);
      if(!compiled)unknown.push('unsupported_robots_path_rule');
      else rules.push({kind:key,pattern:value,...compiled});
    }else if(key==='sitemap'){
      // Informational and never interpreted as permission.
    }else{
      unknown.push('unrecognized_robots_directive');
    }
  }
  finish();
  const selected=groups.filter(g=>g.agents.includes('chuckmi'));
  const chosen=selected.length?selected:groups.filter(g=>g.agents.includes('*'));
  if(chosen.some(g=>g.unknown.length))
    return result({blockers:['unsupported_relevant_robots_rules'],
      group:selected.length?'ChuckMI':'*'});
  const applicable=chosen.flatMap(g=>g.rules);
  const path=new URL(feedUrl).pathname;
  let best=null;
  for(const r of applicable){
    if(!r.regex.test(path))continue;
    if(!best||r.specificity>best.specificity||
       (r.specificity===best.specificity&&r.kind==='allow'&&best.kind==='disallow'))
      best=r;
  }
  return result({
    verdict:best?.kind==='disallow'?'disallowed':'allowed_in_fixture_only',
    blockers:best?.kind==='disallow'?['robots_path_disallowed']:[],
    pattern:best?.pattern??null,kind:best?.kind??null,
    group:chosen.length?(selected.length?'ChuckMI':'*'):'none',
    rules:applicable.length,
  });
}
