import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildOfflineMarketBrief,BRIEF_MODE} from '../shared/offlineMarketBrief.js';
import {emptyTermMemory,observeMarketTerms} from '../shared/marketTermMemory.js';
import {prioritizeTermCandidates} from '../shared/marketTermQuality.js';

const notes=JSON.parse(readFileSync(
 new URL('../examples/term-learning-demo-cards.v1.json',import.meta.url),'utf8'));
const brief=cards=>buildOfflineMarketBrief({
 version:BRIEF_MODE,origin:'operator_supplied',
 asOf:'2026-10-12T17:40:00Z',
 research:{market:'Automotive',region:'USA',
  question:'Where are emerging automotive technology opportunities?',
  lookbackDays:90,signalTypes:['technology','risk'],maxSources:5},
 cards,
});

test('keeps corroborated technical phrases while filtering arbitrary headline fragments',()=>{
 const found=observeMarketTerms(emptyTermMemory(),brief(notes));
 assert.ok(found.newTerms.includes('software-defined vehicles'));
 for(const noise of ['hypothetical','hypothetical supplier','influence component',
  'vehicles influence component','component supply planning',
  'software-defined vehicles influence','software-defined vehicles lead',
  'software-defined']){
   assert.equal(found.newTerms.includes(noise),false,noise);
 }
 assert.ok(found.newTerms.length<=8);
 assert.equal(found.memory.entries.find(x=>x.term==='software-defined vehicles')
  .observations.length,2);
});

test('repeat ingestion of same notes stays idempotent with no new candidate noise',()=>{
 const first=observeMarketTerms(emptyTermMemory(),brief(notes));
 const second=observeMarketTerms(first.memory,brief(notes));
 assert.deepEqual(second.newTerms,[]);
 assert.equal(second.memory.entries.length,first.memory.entries.length);
});

test('technical single-source compounds may be proposed but cannot bypass review',()=>{
 const changed=[{...notes[0],title:'Rare-earth magnets challenge component economics'}];
 const report=brief(changed);
 const result=observeMarketTerms(emptyTermMemory(),report);
 assert.ok(result.newTerms.some(x=>x.includes('rare-earth magnets')));
 assert.ok(result.memory.entries.every(x=>x.status==='pending'));
});

test('candidate filter limits are bounded and invalid payloads are rejected',()=>{
 assert.throws(()=>prioritizeTermCandidates(null),TypeError);
 assert.throws(()=>prioritizeTermCandidates([{term:'test',sources:null,score:4}]),TypeError);
 assert.throws(()=>prioritizeTermCandidates([],{limit:13}),TypeError);
 assert.deepEqual(prioritizeTermCandidates([]),[]);
});
