// Part 1 evidence/provenance gate. This is a pure validator, NOT a fetcher,
// database writer, publisher, or LLM invocation.
import {canScheduleSource} from './sourceRegistry.js';
import {SIGNAL_TYPES} from './contracts.js';
import {SIGNAL_POLARITIES} from './taxonomy.js';

const JOB_ID = /^job_[a-f0-9-]{36}$/;
const DOC_ID = /^doc_[A-Za-z0-9_-]{12,72}$/;
const EVIDENCE_ID = /^ev_[A-Za-z0-9_-]{12,72}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/;
const MAX_EXCERPT_CHARACTERS = 160;
const MAX_EXCERPT_WORDS = 20;
const ALLOWED_DOCUMENT_FIELDS = new Set([
  'id', 'canonicalUrl', 'method', 'title', 'publishedAt', 'capturedAt', 'contentHash',
]);
const ALLOWED_CLAIM_FIELDS = new Set([
  'id', 'summary', 'briefExcerpt', 'signalType', 'polarity', 'certainty',
]);
const MAX_EVIDENCE_PER_REVIEW = 50;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function strictFields(value, allowed, label) {
  if (!isPlainObject(value) || Object.keys(value).some((key) => !allowed.has(key))) {
    throw new TypeError(label + ' includes an unsupported field');
  }
}
function singleLine(value, min, max) {
  return typeof value === 'string' && value.trim().length >= min &&
    value.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(value);
}
function utcMillis(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) {
    throw new TypeError('Expected a strict UTC ISO-8601 timestamp');
  }
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) ||
      new Date(milliseconds).toISOString().slice(0, 19) !== value.slice(0, 19)) {
    throw new TypeError('Invalid UTC calendar timestamp');
  }
  return milliseconds;
}

export function validateEvidenceCandidate({jobId, sourceReview, document, claim}, options = {}) {
  if (typeof jobId !== 'string' || !JOB_ID.test(jobId)) {
    throw new TypeError('Evidence requires a valid research job ID');
  }
  strictFields(document, ALLOWED_DOCUMENT_FIELDS, 'Document');
  strictFields(claim, ALLOWED_CLAIM_FIELDS, 'Evidence claim');
  if (!isPlainObject(sourceReview) || typeof sourceReview.id !== 'string' ||
      !/^source_[a-z0-9_]{3,48}$/.test(sourceReview.id) ||
      !singleLine(sourceReview.organization, 3, 160)) {
    throw new TypeError('A reviewed publisher identity is required');
  }
  if (typeof document.canonicalUrl !== 'string' ||
      document.canonicalUrl.length > 2048 ||
      typeof document.method !== 'string' ||
      !canScheduleSource(sourceReview, document.canonicalUrl, document.method)) {
    throw new TypeError('Source approval, review policy, or canonical URL is invalid');
  }
  const url = new URL(document.canonicalUrl);
  if (url.hash || url.searchParams.has('access_token') ||
      url.searchParams.has('api_key') || url.searchParams.has('token')) {
    throw new TypeError('Canonical evidence URL cannot contain fragments or credentials');
  }
  if (!DOC_ID.test(document.id) ||
      !singleLine(document.title, 3, 240) ||
      !SHA256_HEX.test(document.contentHash)) {
    throw new TypeError('Document ID, title and SHA-256 digest are required');
  }
  const captured = utcMillis(document.capturedAt);
  const now = options.now == null ? Date.now() : utcMillis(options.now);
  if (captured > now + 5 * 60 * 1000) {
    throw new TypeError('Future capture timestamps are not accepted');
  }
  if (document.publishedAt != null && utcMillis(document.publishedAt) > captured) {
    throw new TypeError('Published date must not follow capture date');
  }
  if (!EVIDENCE_ID.test(claim.id) ||
      !singleLine(claim.summary, 20, 700) ||
      !SIGNAL_TYPES.includes(claim.signalType) ||
      !SIGNAL_POLARITIES.includes(claim.polarity) ||
      (claim.certainty != null && claim.certainty !== 'unverified')) {
    throw new TypeError('Evidence statement, signal, polarity or certainty is invalid');
  }
  const excerpt = claim.briefExcerpt ?? null;
  if (excerpt !== null) {
    if (!singleLine(excerpt, 1, MAX_EXCERPT_CHARACTERS) ||
        excerpt.trim().split(/\s+/).length > MAX_EXCERPT_WORDS) {
      throw new TypeError('Excerpt is longer than the initial conservative cap');
    }
  }
  // This candidate is only for staging/review. Part 2 must hydrate source
  // review metadata from a trusted registry, not a client request object.
  return Object.freeze({
    jobId,
    evidenceId: claim.id,
    documentId: document.id,
    summary: claim.summary.trim(),
    briefExcerpt: excerpt?.trim() ?? null,
    signalType: claim.signalType,
    polarity: claim.polarity,
    certainty: 'unverified',
    provenance: Object.freeze({
      sourceId: sourceReview.id,
      publisher: sourceReview.organization.trim(),
      canonicalUrl: url.toString(),
      title: document.title.trim(),
      contentHash: document.contentHash,
      publishedAt: document.publishedAt ?? null,
      capturedAt: document.capturedAt,
      captureMethod: document.method,
    }),
    manualReviewRequired: true,
    publicationEligible: false,
  });
}

export function assessEvidenceCoverage(evidenceCandidates, options = {}) {
  if (!Array.isArray(evidenceCandidates) ||
      evidenceCandidates.length > MAX_EVIDENCE_PER_REVIEW) {
    throw new TypeError('Evidence review expects at most 50 staged candidates');
  }
  for (const item of evidenceCandidates) {
    if (!isPlainObject(item) || !isPlainObject(item.provenance) ||
        item.publicationEligible !== false || item.manualReviewRequired !== true ||
        !singleLine(item.provenance.publisher, 3, 160)) {
      throw new TypeError('Evidence item is not a validated review candidate');
    }
  }
  const independentPublishers = new Set(
    evidenceCandidates.map((item) => item.provenance.publisher.toLowerCase().trim())
  ).size;
  const conflictingItems = evidenceCandidates.filter((item) => item.polarity === 'contradicts').length;
  const issues = [];
  if (!evidenceCandidates.length) issues.push('no_evidence');
  if (independentPublishers < 2) issues.push('limited_independent_confirmation');
  if (options.counterSearchDocumented !== true) issues.push('counter_evidence_search_not_documented');
  if (conflictingItems === 0) issues.push('no_contradictory_evidence_recorded');
  if (evidenceCandidates.some((item) => item.provenance.publishedAt == null)) {
    issues.push('unknown_publication_date');
  }
  return Object.freeze({
    candidateCount: evidenceCandidates.length,
    independentPublisherCount: independentPublishers,
    contradictoryEvidenceCount: conflictingItems,
    issues: Object.freeze(issues),
    manualReviewRequired: true,
    publishable: false,
  });
}
