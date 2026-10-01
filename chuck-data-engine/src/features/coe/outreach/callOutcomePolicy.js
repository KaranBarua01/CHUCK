// ======================================================
// CHUCK CALL OUTCOME POLICY
// ======================================================
// Business rule:
// - Original Call Outcome/Disposition is stored unchanged in business tables.
// - Usable/unusable is derived in code only.
// - Only outcomes proving the PHONE NUMBER itself is unusable are exclusions.
// - Do Not Call, wrong contact/person, not interested, retryable failures, etc.
//   are NOT Cleaner exclusions.
// ======================================================

const UNUSABLE_EXACT = new Set([
  'wrong number',
  'invalid number',
  'no longer in service',
  'no longer in services',
  'not in service',
  'number not in use',
  'number not in service',
  'not a working number',
  'non working number',
  'not in use'
]);

export function normalizeCallOutcome(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/<br\s*\/?\s*>/gi, ' ')
    .replace(/[_-]+/g, ' ')
    .replace(/[^a-zA-Z0-9> ]+/g, ' ')
    .toLowerCase()
    .replace(/\s*>\s*/g, ' > ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function canonicalCallOutcome(value) {
  let text = normalizeCallOutcome(value);

  // Known historical SAGI / OS spelling variants.
  const replacements = [
    [/\bwroong\b/g, 'wrong'],
    [/\bservioce\b/g, 'service'],
    [/\bservices\b/g, 'services'],
    [/^no no longer in service$/, 'no longer in service'],
    [/^number not in u$/, 'number not in use']
  ];

  for (const [pattern, replacement] of replacements) {
    text = text.replace(pattern, replacement);
  }

  return text.replace(/\s+/g, ' ').trim();
}

export function isUnusableCallOutcome(value) {
  const outcome = canonicalCallOutcome(value);
  if (!outcome) return false;

  if (UNUSABLE_EXACT.has(outcome)) return true;

  // Keep this deliberately narrow. These patterns describe the number itself,
  // not the person, timing, interest level, DNC preference or dialer failure.
  if (/^(?:the )?wrong number$/.test(outcome)) return true;
  if (/^invalid number$/.test(outcome)) return true;
  if (/^(?:no longer|not) in service(?:s)?$/.test(outcome)) return true;
  if (/^number (?:is )?not in (?:use|service)$/.test(outcome)) return true;
  if (/^(?:not a working|non working) number$/.test(outcome)) return true;

  return false;
}

export function classifyCallOutcome(value) {
  return isUnusableCallOutcome(value) ? 'UNUSABLE' : 'USABLE';
}
