import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSourceCandidate, canScheduleSource} from '../shared/sourceRegistry.js';
import {normalizeSignal, validateSignalTag, TAXONOMY_VERSION} from '../shared/taxonomy.js';
import {validateResearchRequest} from '../shared/contracts.js';
import {compileSearchPreview} from '../shared/queryPlaybook.js';

const sample = {id:'source_bls_example', organization:'Bureau of Labor Statistics',
  hostname:'www.bls.gov', sourceClass:'official_statistics', allowedMethods:['public_html'],
  seedUrl:'https://www.bls.gov/'};

test('source registry drafts stay disabled even with seemingly valid URLs', () => {
  const source = validateSourceCandidate(sample);
  assert.equal(source.enabled, false);
  assert.equal(source.reviewStatus, 'pending');
  assert.equal(source.maxPagesPerDay, 0);
  assert.equal(canScheduleSource(source, sample.seedUrl, 'public_html'), false);
});

test('source validation rejects unrelated hosts, HTTP, credentials and private addresses', () => {
  for (const seedUrl of ['http://www.bls.gov/', 'https://www.bls.gov.evil.test/',
     'https://127.0.0.1/', 'https://guest:pass@www.bls.gov/']) {
    assert.throws(() => validateSourceCandidate({...sample, seedUrl}), TypeError);
  }
  assert.throws(() => validateSourceCandidate({...sample, allowedMethods:['anything']}), TypeError);
});

test('source policy requires independent terms, robots and data-rights review', () => {
  const base = {...validateSourceCandidate(sample), enabled:1, reviewStatus:'approved',
    approvedBy:'reviewer', reviewedAt:'2026-10-08', maxPagesPerDay:5};
  assert.equal(canScheduleSource(base, sample.seedUrl, 'public_html'), false);
  const reviewed = {...base, termsReviewedAt:'2026-10-08', robotsReviewedAt:'2026-10-08',
    copyrightReviewedAt:'2026-10-08'};
  assert.equal(canScheduleSource(reviewed, sample.seedUrl, 'public_html'), true);
  assert.equal(canScheduleSource(reviewed, sample.seedUrl, 'rss'), false);
  assert.equal(canScheduleSource({...reviewed, maxPagesPerDay:100}, sample.seedUrl, 'public_html'), false);
});

test('taxonomy keeps original expressions, groups synonyms, and flags unknowns', () => {
  assert.ok(normalizeSignal('Backlog increasing').signalTypes.includes('demand'));
  assert.ok(normalizeSignal('orders falling').signalTypes.includes('demand'));
  assert.equal(normalizeSignal('????').needsReview, true);
  assert.equal(normalizeSignal('????').signalTypes[0], 'unclassified');
  assert.equal(normalizeSignal('orders').taxonomyVersion, TAXONOMY_VERSION);
  assert.equal(validateSignalTag({sourceExpression:'Tariffs',polarity:'contradicts',industry:'manufacturing'}).polarity,'contradicts');
  assert.throws(()=>validateSignalTag({sourceExpression:'Tariffs',polarity:'agree',industry:'manufacturing'}),TypeError);
});

test('operator query preview is deterministic, bounded, contradictory and non-executable', () => {
  const r = validateResearchRequest({market:'precision manufacturing', region:'US',
     question:'What direction are CNC machining demand and capacity moving?',
     signalTypes:['demand','capacity']});
  const a = compileSearchPreview(r);
  assert.deepEqual(a, compileSearchPreview(r));
  assert.equal(a.queries.length, 3);
  assert.ok(a.queries.some(q=>q.templateId==='counter_evidence'));
  assert.ok(a.queries.every(q=>q.executable===false && q.eligibleSourceIds.length===0));
  assert.ok(a.queries.every(q=>q.query.length<500));
});
