// Build 10I — strict, local-only, single-member Census CBP 2023 state ZIP decoder.
// No network, D1, external commands or arbitrary archive path extraction.
// Reads <=24 MiB of ZIP bytes; streams inflation with a 256 MiB output cap.
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {createInflateRaw} from 'node:zlib';

export const CBP23_ZIP_MAX_BYTES=24*1024*1024;
export const CBP23_CSV_MAX_BYTES=256*1024*1024;
export const CBP23_MAX_SOURCE_ROWS=1000000;
export const CBP23_MAX_CSV_LINE_CHARS=8192;
export const CBP23_CANONICAL_URL=
 'https://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip';

const BASE=Object.freeze([
 'FIPSTATE','NAICS','LFO','EMP_NF','EMP','QP1_NF','QP1','AP_NF','AP','EST',
]);
const BINS=['<5','5_9','10_19','20_49','50_99','100_249',
 '250_499','500_999','1000'];
export const CBP23_FULL_STATE_FIELDS=Object.freeze([
 ...BASE,
 ...BINS.flatMap(bin=>['E'+bin+'NF','E'+bin,'Q'+bin+'NF',
  'Q'+bin,'A'+bin+'NF','A'+bin,'N'+bin]),
]);
export const CBP23_TOTALS_FIELDS=Object.freeze([...BASE].map(x=>x.toLowerCase()));
if(CBP23_FULL_STATE_FIELDS.length!==73)
 throw new Error('Unexpected CBP state layout field count');

const CRC_TABLE=Uint32Array.from({length:256},(_,i)=>{
 let c=i;
 for(let j=0;j<8;j++)c=c&1?(0xedb88320^(c>>>1)):(c>>>1);
 return c>>>0;
});
export function crc32(bytes,seed=0xffffffff){
 let c=seed>>>0;
 for(const v of bytes)c=CRC_TABLE[(c^v)&255]^(c>>>8);
 return c>>>0;
}
function rejectIf(test,message){if(test)throw new TypeError('CBP ZIP rejected: '+message);}
function uint16(bytes,pos){return bytes.readUInt16LE(pos);}
function uint32(bytes,pos){return bytes.readUInt32LE(pos);}
function extraHasZip64(bytes,pos,len){
 for(let i=pos;i<pos+len;){
  rejectIf(i+4>pos+len,'malformed extra field');
  const tag=uint16(bytes,i),n=uint16(bytes,i+2);i+=4;
  rejectIf(i+n>pos+len,'malformed extra field size');
  if(tag===1)return true;
  i+=n;
 }
 return false;
}
export function inspectCbp23Zip(bytes){
 rejectIf(!Buffer.isBuffer(bytes)||bytes.length<104||
  bytes.length>CBP23_ZIP_MAX_BYTES,'archive is not a bounded Buffer');
 // EOCD comments and ZIP64 are deliberately unsupported; exact one-member ZIP.
 let end=-1;
 for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--){
  if(uint32(bytes,p)===0x06054b50&&p+22+uint16(bytes,p+20)===bytes.length){
   end=p;break;
  }
 }
 rejectIf(end<0,'missing or malformed ZIP end record');
 rejectIf(uint16(bytes,end+4)!==0||uint16(bytes,end+6)!==0||
  uint16(bytes,end+8)!==1||uint16(bytes,end+10)!==1,
  'must contain exactly one file on one disk');
 const cdSize=uint32(bytes,end+12),cdStart=uint32(bytes,end+16);
 rejectIf(cdSize===0||cdSize>8192||cdStart+cdSize!==end||
  cdStart+46>bytes.length||uint32(bytes,cdStart)!==0x02014b50,
  'central directory is not canonical');
 const c=cdStart;
 const madeBy=uint16(bytes,c+4),version=uint16(bytes,c+6);
 const flags=uint16(bytes,c+8),method=uint16(bytes,c+10);
 const crc=uint32(bytes,c+16),compressed=uint32(bytes,c+20);
 const uncompressed=uint32(bytes,c+24);
 const nameLen=uint16(bytes,c+28),extraLen=uint16(bytes,c+30),
  commentLen=uint16(bytes,c+32),disk=uint16(bytes,c+34),
  attributes=uint32(bytes,c+38),localOffset=uint32(bytes,c+42);
 rejectIf(version>45||disk!==0||!nameLen||nameLen>70||
  extraLen>4096||commentLen>1024||
  c+46+nameLen+extraLen+commentLen!==end,
  'invalid single-member central directory');
 rejectIf(![0,8].includes(method)||((flags&~0x080e)!==0)||
  (method===0&&(flags&6)!==0),'unsupported ZIP method or flags');
 rejectIf(compressed<=0||compressed>CBP23_ZIP_MAX_BYTES||
  uncompressed<=0||uncompressed>CBP23_CSV_MAX_BYTES,
  'declared input or expanded size exceeds limits');
 const name=bytes.toString('utf8',c+46,c+46+nameLen);
 rejectIf(!/^cbp23st\.(?:txt|csv)$/i.test(name),
  'member name must be cbp23st.txt or cbp23st.csv at archive root');
 rejectIf(extraHasZip64(bytes,c+46+nameLen,extraLen),'ZIP64 is unsupported');
 // Reject UNIX symlinks, directories and other special file types.
 if((madeBy>>8)===3){
  const kind=((attributes>>>16)&0xf000);
  rejectIf(kind!==0&&kind!==0x8000,'member is not a regular file');
 }
 const l=localOffset;
 rejectIf(l!==0||l+30>cdStart||uint32(bytes,l)!==0x04034b50,
  'noncanonical local member position');
 const localFlags=uint16(bytes,l+6),localMethod=uint16(bytes,l+8);
 const localCrc=uint32(bytes,l+14),localCompressed=uint32(bytes,l+18),
  localExpanded=uint32(bytes,l+22),localNameLen=uint16(bytes,l+26),
  localExtraLen=uint16(bytes,l+28);
 rejectIf(localFlags!==flags||localMethod!==method||
  localNameLen!==nameLen||localExtraLen>4096||
  l+30+localNameLen+localExtraLen>cdStart||
  !bytes.subarray(l+30,l+30+nameLen)
   .equals(bytes.subarray(c+46,c+46+nameLen)),
  'local header differs from central directory');
 const start=l+30+localNameLen+localExtraLen;
 rejectIf(extraHasZip64(bytes,l+30+localNameLen,localExtraLen),
  'local ZIP64 is unsupported');
 const after=start+compressed;
 rejectIf(after>cdStart,'member bytes overlap central directory');
 if(flags&8){
  // Data descriptor may be signed (16 bytes) or unsigned (12 bytes).
  let pos=after;
  if(pos+4<=cdStart&&uint32(bytes,pos)===0x08074b50)pos+=4;
  rejectIf(pos+12!==cdStart||uint32(bytes,pos)!==crc||
   uint32(bytes,pos+4)!==compressed||
   uint32(bytes,pos+8)!==uncompressed,
   'data descriptor differs from central directory');
  rejectIf(![0,crc].includes(localCrc)||
   ![0,compressed].includes(localCompressed)||
   ![0,uncompressed].includes(localExpanded),
   'unexpected local size/CRC under descriptor mode');
 }else{
  rejectIf(after!==cdStart||localCrc!==crc||
   localCompressed!==compressed||localExpanded!==uncompressed,
   'local member size or CRC inconsistent with ZIP directory');
 }
 return Object.freeze({
  entryName:name,compression:method===8?'deflate':'stored',
  start,end:after,compressedBytes:compressed,
  expandedBytes:uncompressed,expectedCrc32:crc,
  localZipSha256:createHash('sha256').update(bytes).digest('hex'),
  singleRegularMember:true,zip64:false,
 });
}
function chunks(buffer){
 return (function*(){
  for(let i=0;i<buffer.length;i+=65536)yield buffer.subarray(i,i+65536);
 })();
}
function csvLine(line){
 const values=[];let cell='',mode='start';
 function field(){
  rejectIf(cell.length>256,'overlong CSV field');
  values.push(cell);cell='';mode='start';
  rejectIf(values.length>90,'too many CSV columns');
 }
 for(let i=0;i<line.length;i++){
  const ch=line[i];
  rejectIf(ch==='\r'||ch==='\n'||
   (ch.charCodeAt(0)<32&&ch!=='\t')||ch.charCodeAt(0)===127,
   'invalid control in full CSV');
  if(mode==='quoted'){
   if(ch==='"'){
    if(line[i+1]==='"'){cell+='"';i++;}
    else mode='closed';
   }else cell+=ch;
  }else if(ch===','){field();}
  else if(ch==='"'){
   rejectIf(mode!=='start','misplaced quote');
   mode='quoted';
  }else if(mode==='closed')throw new TypeError(
   'CBP ZIP rejected: text after CSV quote');
  else {cell+=ch;mode='bare';}
  rejectIf(cell.length>256,'overlong CSV cell');
 }
 rejectIf(mode==='quoted','multiline or unclosed CSV quote');
 field();
 return values;
}
function encodeCsv(fields){
 return fields.map(s=>/[,"\r\n]/.test(s)?
  '"'+s.replace(/"/g,'""')+'"':s).join(',');
}
export async function projectCbp23Zip(bytes,{codes,states=[],asOf}={}){
 rejectIf(typeof asOf!=='string'||
  !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(asOf)||
  !Number.isFinite(Date.parse(asOf))||
  new Date(asOf).toISOString().slice(0,19)!==asOf.slice(0,19),
  'strict UTC as-of time required');
 rejectIf(!Array.isArray(codes)||codes.length<1||codes.length>10||
  codes.some(x=>typeof x!=='string'||!/^\d{6}$/.test(x))||
  new Set(codes).size!==codes.length,
  '1-10 unique six-digit NAICS filters required');
 rejectIf(!Array.isArray(states)||states.length>20||
  states.some(x=>typeof x!=='string'||!/^\d{2}$/.test(x)||x==='00')||
  new Set(states).size!==states.length,
  'up to 20 distinct two-digit state FIPS filters required');
 const archive=inspectCbp23Zip(bytes);
 const source=Readable.from(chunks(bytes.subarray(archive.start,archive.end)));
 const inflating=archive.compression==='deflate'?
  source.pipe(createInflateRaw({chunkSize:65536})):source;
 const decoder=new TextDecoder('utf-8',{fatal:true});
 const originalHash=createHash('sha256');
 let seenBytes=0,crc=0xffffffff,scanned=0,matched=0,lineNumber=0;
 let tail='',sawHeader=false,head=null;
 const projected=[CBP23_TOTALS_FIELDS.join(',')];
 let projectedByteCount=Buffer.byteLength(projected[0])+1;
 const codeSet=new Set(codes),stateSet=new Set(states);
 function acceptLine(line){
  rejectIf(line.length>CBP23_MAX_CSV_LINE_CHARS,'overlong source row');
  if(line.endsWith('\r'))line=line.slice(0,-1);
  if(!sawHeader){
   if(line.startsWith('\uFEFF'))line=line.slice(1);
   head=csvLine(line).map(x=>x.toUpperCase());
   rejectIf(head.length!==CBP23_FULL_STATE_FIELDS.length||
    head.some((field,i)=>field!==CBP23_FULL_STATE_FIELDS[i]),
    'full 73-column Census 2020-2023 STATE layout mismatch');
   sawHeader=true;lineNumber++;return;
  }
  rejectIf(!line.length,'blank row in source CSV');
  const cells=csvLine(line);
  rejectIf(cells.length!==head.length,'source row width mismatch');
  scanned++;lineNumber++;
  rejectIf(scanned>CBP23_MAX_SOURCE_ROWS,'source row count exceeds limit');
  const state=cells[0],naics=cells[1],lfo=cells[2];
  // The original Census state ZIP also includes aggregate NAICS codes like
  // 113///. Accept only a digit prefix and slash padding to 6 characters;
  // never treat these aggregate categories as six-digit industry matches.
  // All logical rows must be structurally valid, even when filtered out.
  rejectIf(!/^\d{2}$/.test(state)||state==='00'||
   !( /^[0-9A-Z-]{1,6}$/.test(naics) ||
      (naics.length===6 && /^\d{2,5}\/{1,4}$/.test(naics)) )||
   !['-','C','Z','S','P','N','G','O'].includes(lfo),
   'invalid state, NAICS or legal form in source');
  if(!/^\d{6}$/.test(naics)||!codeSet.has(naics)||
   (stateSet.size&&!stateSet.has(state))||lfo!=='-')return;
  matched++;
  rejectIf(matched>1000,'too many filtered rows for 10H CSV adapter');
  const projectedLine=encodeCsv(cells.slice(0,10));
  projectedByteCount+=Buffer.byteLength(projectedLine)+1;
  rejectIf(projectedByteCount>262144,
   'projection exceeds 10H 256 KiB CSV limit');
  projected.push(projectedLine);
 }
 function processText(text){
  let start=0,at;
  while((at=text.indexOf('\n',start))!==-1){
   const line=tail+text.slice(start,at);tail='';
   acceptLine(line);start=at+1;
  }
  tail+=text.slice(start);
  rejectIf(tail.length>CBP23_MAX_CSV_LINE_CHARS+1,
   'source CSV line exceeds limit');
 }
 try{
  for await(const buf of inflating){
   seenBytes+=buf.length;
   rejectIf(seenBytes>CBP23_CSV_MAX_BYTES||
    seenBytes>archive.expandedBytes,'uncompressed ZIP exceeds bound');
   originalHash.update(buf);crc=crc32(buf,crc);
   processText(decoder.decode(buf,{stream:true}));
  }
  processText(decoder.decode());
  if(tail.length){acceptLine(tail);tail='';}
 }catch(e){
  if(e instanceof TypeError)throw e;
  throw new TypeError('CBP ZIP rejected: corrupt deflate stream or invalid UTF-8');
 }finally{
  inflating.destroy();
  if(inflating!==source)source.destroy();
 }
 rejectIf(!sawHeader||matched===0,'no matching state/NAICS totals');
 rejectIf(seenBytes!==archive.expandedBytes||
  ((crc^0xffffffff)>>>0)!==archive.expectedCrc32,
  'expanded size or CRC32 does not match the original archive');
 const data=Buffer.from(projected.join('\n')+'\n','utf8');
 rejectIf(data.byteLength>262144,'projection size exceeds 10H limit');
 // Everything remains unverified: matching documented layout != provenance.
 return Object.freeze({
  mode:'chmi-cbp23-state-offline-projection-v1',
  origin:'operator_local_zip_unverified',
  declaredSourceUrl:CBP23_CANONICAL_URL,
  declaredReferenceYear:2023,declaredNaicsVintage:'2017',
  declaredLayout:'CBP 2020-2023 state 73-column CSV',
  ZIP:archive,
  csvDataRowsInspected:scanned,matchingAllLfoRows:matched,
  projectedCsvSha256:createHash('sha256').update(data).digest('hex'),
  fullCsvSha256:originalHash.digest('hex'),
  fullCsvCRC32:(crc^0xffffffff)>>>0,
  selectedCodes:Object.freeze([...codes]),
  selectedStates:Object.freeze([...states]),
  projectedCsvBytes:data,
  recordLayoutMatchesPublishedDictionary:true,
  publisherBytesAuthenticated:false,releaseVersionVerified:false,
  publishedReuseApproved:false,liveRequestsApproved:0,
  collectionEnabled:false,productionReady:false,
  networkRequests:0,cloudflareWrites:0,modelCalls:0,
 });
}
