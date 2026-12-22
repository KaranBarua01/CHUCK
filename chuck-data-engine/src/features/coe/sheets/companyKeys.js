// Company keys for coecleanerdb.Prospect_Company_DB (Karan, 22 Dec 2026). Worked out once,
// when a company row is inserted or backfilled; nothing is merged on them.
// Also inlined verbatim into scripts/one-off/prospect-company-keys-20261222.mjs runs.

import { ICANN_RULES } from './publicSuffixIcann.js';

const NAME_ENDINGS = new Set(['inc', 'llc', 'ltd', 'co', 'corp', 'company', 'corporation', 'gmbh', 'pvt', 'limited']);

/** Lowercase, punctuation stripped, trailing legal endings removed, spaces collapsed.
 * "Gorman-Rupp Co., Inc." -> "gorman rupp"; "Acme Pvt. Ltd" -> "acme". A name that is only an
 * ending keeps its last word, so "Company" stays "company". Empty names give null. */
export function nameKey(name) {
  const words = String(name ?? '').normalize('NFKC').toLowerCase()
    .replace(/[.'’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim().split(' ').filter(Boolean);
  while (words.length > 1 && NAME_ENDINGS.has(words.at(-1))) words.pop();
  return words.length ? words.join(' ') : null;
}

let rules = null;
function suffixRules() {
  if (rules) return rules;
  rules = { exact: new Set(), wild: new Set(), except: new Set() };
  for (const r of ICANN_RULES.split(',')) {
    if (r.startsWith('!')) rules.except.add(r.slice(1));
    else if (r.startsWith('*.')) rules.wild.add(r.slice(2));
    else rules.exact.add(r);
  }
  return rules;
}

/** Registrable domain (eTLD+1) under the ICANN public suffix rules: shop.acme.com -> acme.com,
 * a.b.acme.co.uk -> acme.co.uk. Input is an already normalized hostname. A hostname that is
 * itself a public suffix, or is not a hostname, gives null. */
export function rootDomain(domain) {
  const host = String(domain ?? '').toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
  const labels = host.split('.'), { exact, wild, except } = suffixRules();
  let suffixLength = 1;
  for (let i = 0; i < labels.length; i++) {
    const candidate = labels.slice(i).join('.');
    if (except.has(candidate)) { suffixLength = labels.length - i - 1; break; }
    if (exact.has(candidate)) { suffixLength = Math.max(suffixLength, labels.length - i); }
    if (i > 0 && wild.has(labels.slice(i).join('.')) ) suffixLength = Math.max(suffixLength, labels.length - i + 1);
  }
  if (suffixLength >= labels.length) return null;
  return labels.slice(labels.length - suffixLength - 1).join('.');
}
