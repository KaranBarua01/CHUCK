/** MI-05 — source-version-pinned, bounded READ paging primitives. */
export const PAGE_CHARS=8000;
export const PAGE_ITEMS=15;
const HASH=/^[a-f0-9]{64}$/;
export function sourcePinMatches(pin,meeting){
 if(!pin||!HASH.test(String(pin.sourceHash||''))||
    !Number.isSafeInteger(pin.sourceVersion)||pin.sourceVersion<1)
  throw Error('INVALID_SOURCE_PIN');
 return meeting?.thread_hash===pin.sourceHash &&
  meeting?.source_version===pin.sourceVersion;
}
export function paginateText(text,cursor=0){
 if(typeof text!=='string'||text.length<1)throw Error('NO_SOURCE_TEXT');
 if(!Number.isSafeInteger(cursor)||cursor<0||cursor>1_000_000||
   cursor%PAGE_CHARS!==0||cursor>=text.length)throw Error('INVALID_CURSOR');
 const end=Math.min(cursor+PAGE_CHARS,text.length);
 return {chunk:text.slice(cursor,end),startOffset:cursor,endOffset:end,
  totalChars:text.length,hasMore:end<text.length,
  nextCursor:end<text.length?end:null};
}
export function paginateItems(items,offset=0,{size=PAGE_ITEMS,maxOffset=15000}={}){
 if(!Array.isArray(items)||!Number.isSafeInteger(offset)||offset<0||
    offset>maxOffset||offset%size!==0)throw Error('INVALID_OFFSET');
 const result=items.slice(offset,offset+size),hasMore=offset+size<items.length;
 return {items:result,total:items.length,offset,hasMore,
  nextOffset:hasMore?offset+size:null};
}
