// Build 06B.3E: conservative, dependency-free OFFLINE RSS structure guard.
// This is NOT a full XML parser and does not grant permission to collect.
// It scans already supplied bounded bytes; never touches HTTP, D1, or AI.
export const OFFLINE_RSS_STRUCTURE_CAPS=Object.freeze({
  maxBytes:65536,maxChunks:64,maxElements:1500,maxDepth:16,
  maxItems:20,maxTagLength:2048,maxAttributes:12,
});
const NAME=/^[A-Za-z_][A-Za-z0-9_.:-]*$/;
const ENTITY=/&(?:amp|lt|gt|quot|apos|#(?:x[0-9a-fA-F]+|[0-9]+));/g;
function fail(code){throw new TypeError('Offline RSS XML rejected: '+code);}
function safeXmlChars(s){
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s))
    fail('illegal_xml_control');
  if(s.includes('&')){
    if(s.replace(ENTITY,'').includes('&'))fail('unknown_or_unescaped_entity');
    for(const match of s.matchAll(/&#(x[0-9a-fA-F]+|[0-9]+);/g)){
      const value=match[1];
      const num=value[0]==='x'?Number.parseInt(value.slice(1),16):Number(value);
      if(!Number.isInteger(num)||num<1||num>0x10ffff||
         (num>=0xd800&&num<=0xdfff)||
         (num<32&&num!==9&&num!==10&&num!==13))
        fail('invalid_numeric_entity');
    }
  }
}
function parsedTag(raw){
  if(raw.length>OFFLINE_RSS_STRUCTURE_CAPS.maxTagLength)fail('tag_length_exceeded');
  const trimmed=raw.trim();
  const close=trimmed.startsWith('/');
  const selfClosing=!close&&trimmed.endsWith('/');
  if(close){
    const name=trimmed.slice(1).trim();
    if(!NAME.test(name))fail('invalid_close_tag');
    return {name,close:true,selfClosing:false};
  }
  const tagBody=selfClosing?trimmed.slice(0,-1):trimmed;
  const match=/^([A-Za-z_][A-Za-z0-9_.:-]*)([\s\S]*)$/.exec(tagBody);
  if(!match)fail('invalid_start_tag');
  const name=match[1];
  let rest=match[2],count=0;
  const seen=new Set();
  while(rest.trim().length){
    const attr=/^\s+([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/.exec(rest);
    if(!attr)fail('malformed_attribute');
    if(seen.has(attr[1])||++count>OFFLINE_RSS_STRUCTURE_CAPS.maxAttributes)
      fail('duplicate_or_excess_attributes');
    seen.add(attr[1]);safeXmlChars(attr[2]??attr[3]);
    rest=rest.slice(attr[0].length);
  }
  return {name,close:false,selfClosing};
}
function scan(xml){
  if(xml.charCodeAt(0)===0xfeff)xml=xml.slice(1);
  xml=xml.trim();
  if(xml.startsWith('<?xml')){
    const declaration=/^<\?xml\s+version=(?:"1\.0"|'1\.0')(?:\s+encoding=(?:"UTF-8"|'UTF-8'))?\s*\?>/i.exec(xml);
    if(!declaration)fail('unsupported_xml_declaration');
    xml=xml.slice(declaration[0].length).trimStart();
  }
  if(!xml.startsWith('<rss'))fail('not_rss_root');
  const stack=[];
  let rootCount=0,channelCount=0,items=0,elements=0,channelClosed=false;
  let titleSeen=0,linkSeen=0,dateSeen=0;
  const leafs=new Set(['title','link','pubDate']);
  let pos=0;
  while(pos<xml.length){
    const next=xml.indexOf('<',pos);
    if(next<0){
      if(!stack.length&&xml.slice(pos).trim())fail('trailing_non_xml_content');
      safeXmlChars(xml.slice(pos));break;
    }
    const text=xml.slice(pos,next);
    if(text.trim()&&!stack.length)fail('text_outside_rss');
    safeXmlChars(text);
    if(xml.startsWith('<![CDATA[',next)){
      if(!stack.length)fail('cdata_outside_root');
      const end=xml.indexOf(']]>',next+9);
      if(end<0)fail('unclosed_cdata');
      safeXmlChars(xml.slice(next+9,end).replaceAll('&',''));
      pos=end+3;continue;
    }
    if(xml.startsWith('<!',next)||xml.startsWith('<?',next))fail('xml_declaration_or_doctype_forbidden');
    // A quoted > in an attribute must not terminate a start tag.
    let end=-1,quote=null;
    for(let i=next+1;i<xml.length;i++){
      const c=xml[i];
      if(quote){if(c===quote)quote=null;}
      else if(c==='"'||c==="'")quote=c;
      else if(c==='>'){end=i;break;}
    }
    if(end<0||quote)fail('unterminated_tag');
    const tag=parsedTag(xml.slice(next+1,end));
    const parent=stack.at(-1)??null;
    if(tag.close){
      if(parent!==tag.name)fail('mismatched_xml_tags');
      stack.pop();
      if(tag.name==='channel')channelClosed=true;
    }else{
      if(++elements>OFFLINE_RSS_STRUCTURE_CAPS.maxElements)fail('element_budget');
      if(stack.length>=OFFLINE_RSS_STRUCTURE_CAPS.maxDepth)fail('depth_budget');
      if(parent===null){
        if(tag.name!=='rss'||++rootCount>1||channelClosed)fail('multiple_or_invalid_root');
      }else if(tag.name==='channel'){
        if(parent!=='rss'||++channelCount>1)fail('invalid_duplicate_channel');
      }else if(tag.name==='item'){
        if(parent!=='channel'||++items>OFFLINE_RSS_STRUCTURE_CAPS.maxItems)
          fail('nested_or_excess_item');
        titleSeen=0;linkSeen=0;dateSeen=0;
      }else if(leafs.has(tag.name)&&parent!=='item'&&stack.includes('item')){
        fail('metadata_field_not_direct_item_child');
      }else if(parent==='item'){
        if(tag.name==='title'&&++titleSeen>1)fail('duplicate_item_title');
        if(tag.name==='link'&&++linkSeen>1)fail('duplicate_item_link');
        if(tag.name==='pubDate'&&++dateSeen>1)fail('duplicate_item_date');
      }else if(leafs.has(parent))fail('markup_inside_metadata_field');
      // Metadata extension tags are accepted structurally but NOT read
      // as evidence, content, conclusions or outbound URL instructions.
      if(tag.selfClosing){
        if(tag.name==='rss'||tag.name==='channel'||tag.name==='item'||
           (parent==='item'&&leafs.has(tag.name)))
          fail('self_closed_required_element');
      }else stack.push(tag.name);
    }
    pos=end+1;
  }
  if(stack.length||rootCount!==1||channelCount!==1||!channelClosed)
    fail('incomplete_rss_channel');
  return {elements,items};
}
export function inspectOfflineRssStructure({chunks}={}){
  if(!Array.isArray(chunks)||chunks.length<1||
     chunks.length>OFFLINE_RSS_STRUCTURE_CAPS.maxChunks)
    fail('invalid_chunk_budget');
  let size=0;
  for(const chunk of chunks){
    if(!(chunk instanceof Uint8Array))fail('non_binary_chunk');
    size+=chunk.byteLength;
    if(size>OFFLINE_RSS_STRUCTURE_CAPS.maxBytes)fail('byte_budget');
  }
  if(size===0)fail('empty_document');
  const body=new Uint8Array(size);
  let cursor=0;
  for(const chunk of chunks){body.set(chunk,cursor);cursor+=chunk.byteLength;}
  let xml;
  try{xml=new TextDecoder('utf-8',{fatal:true}).decode(body);}
  catch{fail('invalid_utf8');}
  const {elements,items}=scan(xml);
  return Object.freeze({
    mode:'offline_rss_structure_check_only',bytesRead:size,elementCount:elements,
    itemCount:items,syntacticallyCheckedLimitedSubset:true,
    completeXmlSpecImplementation:false,productionParserApproved:false,
    networkRequests:0,remoteD1Writes:0,canCollectNow:false,
  });
}
