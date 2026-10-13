// A shared BOUNDED local CSV decoder, never a file/network fetcher.
// Cell contents are treated as untrusted text; no formulas are evaluated.
export const INDUSTRIAL_CSV_MAX_BYTES=262144;
export const INDUSTRIAL_CSV_MAX_ROWS=1000;
export function parseIndustrialCsv(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.byteLength===0||
    bytes.byteLength>INDUSTRIAL_CSV_MAX_BYTES)
  throw new TypeError('CSV must be 1..262144 bytes of local input');
 let data;
 try{data=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
 catch{throw new TypeError('CSV must contain valid UTF-8');}
 if(data.startsWith('\uFEFF'))data=data.slice(1);
 if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(data))
  throw new TypeError('CSV contains forbidden control characters');
 if(/\r(?!\n)/.test(data))
  throw new TypeError('CSV contains bare CR line endings');
 data=data.replace(/\r\n/g,'\n');
 const table=[];let fields=[],cell='',state='start';
 function append(ch){
  cell+=ch;
  if(cell.length>4096)throw new TypeError('CSV cell is too large');
 }
 function field(){
  fields.push(cell);cell='';state='start';
  if(fields.length>100)throw new TypeError('Too many CSV columns');
 }
 function record(){
  field();
  table.push(fields);fields=[];
  if(table.length>INDUSTRIAL_CSV_MAX_ROWS+1)
   throw new TypeError('CSV has too many rows; use a bounded filtered extract');
 }
 for(let i=0;i<data.length;i++){
  const ch=data[i];
  if(state==='quoted'){
   if(ch==='"'){
    if(data[i+1]==='"'){append('"');i++;}
    else state='closed';
   }else if(ch==='\n')throw new TypeError('Multiline CSV cells are not supported');
   else append(ch);
  }else if(ch===','){field();}
  else if(ch==='\n'){record();}
  else if(ch==='"'){
   if(state!=='start')throw new TypeError('Misplaced CSV quote');
   state='quoted';
  }else if(state==='closed'){
   throw new TypeError('Unexpected text following closed CSV quote');
  }else{append(ch);state='bare';}
 }
 if(state==='quoted')throw new TypeError('Unterminated quoted CSV value');
 if(data.at(-1)!=='\n')record();
 if(table.length<2)throw new TypeError('CSV requires a header and data');
 const header=table.shift();
 if(header.length<3||header.some(x=>!x||x.length>100||
   !/^[A-Za-z_][A-Za-z0-9_]*$/.test(x))||
   new Set(header).size!==header.length)
  throw new TypeError('CSV headers must be unique, simple field names');
 if(table.some(row=>row.length!==header.length))
  throw new TypeError('CSV row width differs from header');
 return Object.freeze({
  columns:Object.freeze(header),
  records:Object.freeze(table.map(row=>Object.freeze(
   Object.fromEntries(header.map((name,index)=>[name,row[index]]))
  ))),
 });
}
export function nonnegativeIntegerText(s,label,{optional=false}={}){
 if(optional&&s==='')return null;
 if(typeof s!=='string'||!/^(?:0|[1-9]\d{0,14})$/.test(s))
  throw new TypeError('Invalid '+label+' numeric observation');
 return s; // No precision loss.
}
export function decimalText(s,label,{optional=false}={}){
 if(optional&&s==='')return null;
 if(typeof s!=='string'||!/^(?:0|[1-9]\d{0,12})(?:\.\d{1,8})?$/.test(s))
  throw new TypeError('Invalid '+label+' decimal observation');
 return s;
}
export function strictUtcStamp(s){
 if(typeof s!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(s))
  throw new TypeError('A strict as-of UTC timestamp is required');
 const ms=Date.parse(s);
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==s.slice(0,19))
  throw new TypeError('Invalid as-of UTC timestamp');
 return Number(s.slice(0,4));
}
