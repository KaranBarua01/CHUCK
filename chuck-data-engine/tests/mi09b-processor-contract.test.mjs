import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTELLIGENCE_PROCESSOR_DESCRIPTOR,
  projectManualRefreshProcessorReceipt
} from '../src/features/intelligence/processedIntelligence.js';

const sourceId='cb_'+'1'.repeat(40);
const sourceHash='2'.repeat(64);
const coverage={
  source_line_count:8,
  accounted_line_count:8,
  classified_line_count:5,
  unclassified_line_count:1,
  structural_line_count:2
};
const receipt={
  ok:true,status:'processed',meetingId:sourceId,clientId:'bremer',sourceVersion:7,
  sourceHash,rulesetVersion:'1.0.0',
  processedKey:`intelligence/v1/bremer/${sourceId}/intelligence.json`,
  runKey:`intelligence/v1/bremer/${sourceId}/runs/${sourceHash}-v7-rules-1.0.0.json`,coverage
};
const expected={sourceId,sourceHash,sourceVersion:7};

test('MI09B processor descriptor is one immutable server-owned version contract',()=>{
  assert.deepEqual(INTELLIGENCE_PROCESSOR_DESCRIPTOR,{
    schema:'CHUCK_MI09_PROCESSOR_DESCRIPTOR/v1',
    parserExtractorVersion:'ci-deterministic-1.0.0',
    rulebookVersion:'1.0.0'
  });
  assert.equal(Object.isFrozen(INTELLIGENCE_PROCESSOR_DESCRIPTOR),true);
  assert.throws(()=>{INTELLIGENCE_PROCESSOR_DESCRIPTOR.parserExtractorVersion='browser-choice';},TypeError);
});

test('MI09B processor projection excludes storage keys and retains bounded source-linked counts',()=>{
  assert.deepEqual(projectManualRefreshProcessorReceipt(receipt,expected),{
    schema:'CHUCK_MI09_PROCESSOR_RECEIPT/v1',status:'processed',sourceId,
    sourceHash,sourceVersion:7,rulesetVersion:'1.0.0',coverage
  });
  const encoded=JSON.stringify(projectManualRefreshProcessorReceipt(receipt,expected));
  assert.equal(encoded.includes('processedKey'),false);
  assert.equal(encoded.includes('runKey'),false);
  assert.equal(encoded.includes('/runs/'),false);
});

test('MI09B processor projection rejects extras, stale pins and unsafe coverage',()=>{
  assert.throws(()=>projectManualRefreshProcessorReceipt({...receipt,rawText:'private'},expected),/INVALID_MI09_PROCESSOR_RECEIPT/);
  assert.throws(()=>projectManualRefreshProcessorReceipt(receipt,{...expected,sourceHash:'3'.repeat(64)}),/MI09_PROCESSOR_SOURCE_MISMATCH/);
  assert.throws(()=>projectManualRefreshProcessorReceipt({...receipt,coverage:{...coverage,source_line_count:-1}},expected),/INVALID_MI09_PROCESSOR_RECEIPT/);
  assert.throws(()=>projectManualRefreshProcessorReceipt({...receipt,status:'failed'},expected),/INVALID_MI09_PROCESSOR_RECEIPT/);
});
