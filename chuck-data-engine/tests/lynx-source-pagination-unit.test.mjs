import test from 'node:test';
import assert from 'node:assert/strict';
import {paginateText, paginateItems, sourcePinMatches, PAGE_CHARS, PAGE_ITEMS} from '../src/features/intelligence/lynxPaging.js';

const HASH='b'.repeat(64);
test('MI-05 text paging recovers >16k note exactly once and in order',()=>{
 const source='A'.repeat(8123)+'\ud83d\ude00'+'B'.repeat(19001)+'end';
 const chunks=[];
 let cursor=0;
 do {
  const part=paginateText(source,cursor);
  chunks.push(part.chunk);
  assert.equal(part.startOffset,cursor);
  assert.equal(part.endOffset-cursor,part.chunk.length);
  assert.equal(part.totalChars,source.length);
  assert.equal(part.hasMore,part.nextCursor!==null);
  cursor=part.nextCursor;
 } while(cursor!==null);
 assert(chunks.length>2);
 assert.equal(chunks.join(''),source);
 assert.equal(PAGE_CHARS,8000);
});
test('MI-05 source cursor rejects overlaps, arbitrary positions and exhausted cursor',()=>{
 assert.throws(()=>paginateText('abc',1),/INVALID_CURSOR/);
 assert.throws(()=>paginateText('abc',8000),/INVALID_CURSOR/);
 assert.throws(()=>paginateText('abc',-1),/INVALID_CURSOR/);
 assert.throws(()=>paginateText('',0),/NO_SOURCE_TEXT/);
});
test('MI-05 independent array pages recover >60 observations with exact totals',()=>{
 const observations=Array.from({length:67},(_,i)=>({id:'ob'+i}));
 let offset=0,seen=[];
 do{
  const page=paginateItems(observations,offset);
  assert.equal(page.total,67);
  assert.equal(page.offset,offset);
  assert.equal(page.hasMore,page.nextOffset!==null);
  seen.push(...page.items.map(x=>x.id));
  offset=page.nextOffset;
 }while(offset!==null);
 assert.equal(PAGE_ITEMS,15);
 assert.deepEqual(seen,observations.map(x=>x.id));
});
test('MI-05 collection cursor cannot skip/overlap or exceed bounded offset',()=>{
 assert.throws(()=>paginateItems([1,2],1),/INVALID_OFFSET/);
 assert.throws(()=>paginateItems([1,2],-15),/INVALID_OFFSET/);
 assert.throws(()=>paginateItems([1,2],15015),/INVALID_OFFSET/);
 assert.deepEqual(paginateItems([],0),{items:[],total:0,offset:0,hasMore:false,nextOffset:null});
});
test('MI-05 source pins fail closed after version/hash change',()=>{
 const meeting={thread_hash:HASH,source_version:2};
 assert.equal(sourcePinMatches({sourceHash:HASH,sourceVersion:2},meeting),true);
 assert.equal(sourcePinMatches({sourceHash:'a'.repeat(64),sourceVersion:2},meeting),false);
 assert.equal(sourcePinMatches({sourceHash:HASH,sourceVersion:3},meeting),false);
 assert.throws(()=>sourcePinMatches({sourceHash:'../bad',sourceVersion:2},meeting),/INVALID_SOURCE_PIN/);
});