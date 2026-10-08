import test from 'node:test';
import assert from 'node:assert/strict';
import {validateEvidenceCandidate, assessEvidenceCoverage} from '../shared/evidenceProvenance.js';

const firstSource = {
  id: 'source_test_agency_one',
  organization: 'Test Statistics Agency One', hostname: 'stats-one.example.org',
  enabled: 1, reviewStatus: 'approved', approvedBy: 'reviewer-1',
  reviewedAt: '2026-10-07', allowedMethods: ['public_html'],
  termsReviewedAt: '2026-10-07', robotsReviewedAt: '2026-10-07',
  copyrightReviewedAt: '2026-10-07', maxPagesPerDay: 5,
  crawlMinIntervalSeconds: 3600,
};
const doc = {
  id: 'doc_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  canonicalUrl: 'https://stats-one.example.org/public-data',
  method: 'public_html',
  title: 'Public manufacturing order statistics',
  publishedAt: '2026-10-06T13:00:00Z',
  capturedAt: '2026-10-07T13:00:00Z',
  contentHash: 'a'.repeat(64),
};
const claim = {
  id: 'ev_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  summary: 'The published manufacturing order indicator rose during the sample month.',
  briefExcerpt: 'Orders rose in the reported period.',
  signalType: 'demand', polarity: 'supports', certainty: 'unverified',
};
const jobId = 'job_00000000-0000-4000-8000-000000000001';
const now = '2026-10-09T00:00:00Z';
function good(changes={}) {
  return validateEvidenceCandidate({
    jobId,
    sourceReview: {...firstSource, ...(changes.sourceReview ?? {})},
    document: {...doc, ...(changes.document ?? {})},
    claim: {...claim, ...(changes.claim ?? {})},
  }, {now});
}

test('approved candidate carries traceable publisher, URL and dates but never publishes', () => {
  const result=good();
  assert.equal(result.provenance.sourceId,firstSource.id);
  assert.equal(result.provenance.publisher,firstSource.organization);
  assert.equal(result.provenance.canonicalUrl,doc.canonicalUrl);
  assert.equal(result.provenance.publishedAt,doc.publishedAt);
  assert.equal(result.provenance.capturedAt,doc.capturedAt);
  assert.equal(result.certainty,'unverified');
  assert.equal(result.publicationEligible,false);
  assert.equal(result.manualReviewRequired,true);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.provenance));
});

test('unreviewed source policy or disabled source cannot pass staging', () => {
  for (const sourceReview of [
    {enabled:0}, {reviewStatus:'pending'}, {copyrightReviewedAt:null},
    {robotsReviewedAt:null}, {termsReviewedAt:null},
    {approvedBy:null}, {reviewedAt:null}, {maxPagesPerDay:0},
    {crawlMinIntervalSeconds:3}, {allowedMethods:['rss']},
  ]) assert.throws(()=>good({sourceReview}),TypeError);
});

test('documents with unsafe URLs or embedded credentials are rejected', () => {
  for (const canonicalUrl of [
    'http://stats-one.example.org/public-data',
    'https://127.0.0.1/private',
    'https://stats-one.example.org.evil.test/content',
    'https://u:p@stats-one.example.org/content',
    'https://stats-one.example.org/content#fragment',
    'https://stats-one.example.org/content?access_token=hidden',
  ]) assert.throws(()=>good({document:{canonicalUrl}}),TypeError);
});

test('strict UTC publication and capture dates prevent fabricated time context', () => {
  assert.throws(()=>good({document:{publishedAt:'2026-10-08T01:00:00Z'}}),TypeError);
  assert.throws(()=>good({document:{capturedAt:'2027-01-01T00:00:00Z'}}),TypeError);
  assert.throws(()=>good({document:{capturedAt:'2026-02-30T00:00:00Z'}}),TypeError);
  assert.throws(()=>good({document:{publishedAt:'2026-10-06'}}),TypeError);
});

test('large raw web content is never accepted in a staged evidence candidate', () => {
  assert.throws(()=>good({document:{rawHtml:'<html>entire copyrighted page</html>'}}),TypeError);
  assert.throws(()=>good({claim:{rawText:'unbounded original body'}}),TypeError);
  assert.throws(()=>good({claim:{briefExcerpt:'word '.repeat(21).trim()}}),TypeError);
  assert.throws(()=>good({claim:{briefExcerpt:'x'.repeat(161)}}),TypeError);
});

test('claims cannot assert their own corroboration or invent taxonomy labels', () => {
  assert.throws(()=>good({claim:{certainty:'corroborated'}}),TypeError);
  assert.throws(()=>good({claim:{polarity:'certain'}}),TypeError);
  assert.throws(()=>good({claim:{signalType:'made_up_signal'}}),TypeError);
  assert.throws(()=>good({document:{contentHash:'unverified'}}),TypeError);
  assert.throws(()=>validateEvidenceCandidate({
    jobId:'job_invalid',sourceReview:firstSource,document:doc,claim,
  },{now}),TypeError);
});

test('single-publisher claims cannot look like well-corroborated conclusions', () => {
  const result=assessEvidenceCoverage([good()]);
  assert.equal(result.publishable,false);
  assert.equal(result.independentPublisherCount,1);
  assert.ok(result.issues.includes('limited_independent_confirmation'));
  assert.ok(result.issues.includes('counter_evidence_search_not_documented'));
  assert.ok(result.issues.includes('no_contradictory_evidence_recorded'));
});

test('even multi-publisher and contradictory evidence requires a human publication gate', () => {
  const second=good({
    sourceReview: {
      id:'source_test_agency_two',organization:'Test Statistics Agency Two',
      hostname:'stats-two.example.org',
    },
    document: {
      id:'doc_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      canonicalUrl:'https://stats-two.example.org/indicators',
      contentHash:'b'.repeat(64),
    },
    claim:{
      id:'ev_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      polarity:'contradicts',
      summary:'This second independent data series challenges the first demand signal.',
    },
  });
  const result=assessEvidenceCoverage([good(),second],{counterSearchDocumented:true});
  assert.equal(result.candidateCount,2);
  assert.equal(result.independentPublisherCount,2);
  assert.equal(result.contradictoryEvidenceCount,1);
  assert.deepEqual(result.issues,[]);
  assert.equal(result.publishable,false);
  assert.equal(result.manualReviewRequired,true);
});

test('empty or oversized evidence packages remain nonpublishable or are rejected', () => {
  assert.ok(assessEvidenceCoverage([]).issues.includes('no_evidence'));
  assert.throws(()=>assessEvidenceCoverage(Array(51).fill(good())),TypeError);
  assert.throws(()=>assessEvidenceCoverage([{publicationEligible:true}]),TypeError);
});
