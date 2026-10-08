// Source catalog validation only. This module never fetches or enables a source.
import {sourceEligibleForUrl} from './security.js';

export const SOURCE_CLASSES = Object.freeze([
  'official_statistics', 'regulator', 'industry_body', 'trade_publication',
  'company_disclosure', 'news', 'community',
]);
export const ALLOWED_METHODS = Object.freeze(['rss', 'public_api', 'public_html']);
const ID = /^source_[a-z0-9_]{3,48}$/;
const HOST = /^(?=.{4,253}$)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

export function validateSourceCandidate(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new TypeError('Source must be an object');
  const {id, organization, hostname, sourceClass, allowedMethods, seedUrl} = source;
  if (!ID.test(id) || typeof organization !== 'string' || organization.trim().length < 3 ||
      organization.length > 160 || typeof hostname !== 'string' || !HOST.test(hostname) ||
      !SOURCE_CLASSES.includes(sourceClass) || !Array.isArray(allowedMethods) ||
      allowedMethods.length === 0 || allowedMethods.length > 3 ||
      new Set(allowedMethods).size !== allowedMethods.length ||
      allowedMethods.some((method) => !ALLOWED_METHODS.includes(method))) {
    throw new TypeError('Invalid source identity, class or methods');
  }
  // An unapproved draft can be checked for URL safety without ever being enabled.
  if (seedUrl != null && !sourceEligibleForUrl({
    enabled: 1, review_status: 'approved', approved_by: 'validation_only',
    reviewed_at: 'validation_only', hostname,
  }, seedUrl)) throw new TypeError('Source seed URL must use the exact public HTTPS hostname');
  return Object.freeze({
    id, organization: organization.trim(), hostname, sourceClass,
    allowedMethods: [...allowedMethods], seedUrl: seedUrl ?? null,
    enabled: false, reviewStatus: 'pending', approvedBy: null,
    termsReviewedAt: null, robotsReviewedAt: null, copyrightReviewedAt: null,
    maxPagesPerDay: 0, crawlMinIntervalSeconds: 3600,
  });
}

export function canScheduleSource(source, url, method) {
  // No source becomes executable merely because a registry row says approved.
  // Independent policy review gates are mandatory and currently not seeded.
  if (!source || !ALLOWED_METHODS.includes(method) ||
      !Array.isArray(source.allowedMethods) || !source.allowedMethods.includes(method) ||
      !source.termsReviewedAt || !source.robotsReviewedAt || !source.copyrightReviewedAt ||
      !Number.isInteger(source.maxPagesPerDay) || source.maxPagesPerDay <= 0 ||
      source.maxPagesPerDay > 50 || !Number.isInteger(source.crawlMinIntervalSeconds) ||
      source.crawlMinIntervalSeconds < 3600) return false;
  return sourceEligibleForUrl({
    ...source, review_status: source.reviewStatus, approved_by: source.approvedBy,
    reviewed_at: source.reviewedAt,
  }, url);
}
