// ======================================================
// CHUCK 3.9.7.5 - SAFE ACCOUNT MASTER / ALIAS FRAMEWORK
// ======================================================
// Similar-looking account names are business master-data candidates, not
// permission to merge. Only human-approved ACTIVE aliases may auto-resolve.
// CANDIDATE and REJECTED rows are diagnostic/review evidence only.
// ======================================================

export const ACCOUNT_MASTER_STATUSES = Object.freeze({
  ACTIVE: "ACTIVE",
  CANDIDATE: "CANDIDATE",
  REJECTED: "REJECTED"
});

const GENERIC_EXTENSION_TOKENS = new Set([
  "technology", "technologies", "tech", "systems", "system", "solutions",
  "group", "company", "companies", "associates", "industries", "industry",
  "manufacturing", "manufacturers", "services", "service"
]);
const LEGAL_SUFFIXES = new Set(["inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company", "plc", "lp", "llp"]);

export function accountMasterEntries(snapshot = {}) {
  const raw = [
    ...(Array.isArray(snapshot?.accountMasterAliases) ? snapshot.accountMasterAliases : []),
    ...(Array.isArray(snapshot?.organization?.accountMasterAliases) ? snapshot.organization.accountMasterAliases : [])
  ];
  return raw.map(normalizeEntry).filter(Boolean);
}

export function activeAccountMasterAliases(snapshot = {}) {
  return accountMasterEntries(snapshot).filter(item => item.status === ACCOUNT_MASTER_STATUSES.ACTIVE);
}

export function resolveApprovedAccountMasterAlias(input, snapshot = {}, accounts = []) {
  const raw = clean(input);
  const key = normalizeAccountMasterKey(raw);
  if (!key) return { status: "NOT_FOUND", input_text: raw, canonical_account: "", candidates: [] };
  const canonicalAccounts = unique((accounts || snapshot?.accounts || []).map(clean).filter(Boolean));
  const matches = activeAccountMasterAliases(snapshot).filter(item => normalizeAccountMasterKey(item.alias) === key);
  const valid = matches.filter(item => !canonicalAccounts.length || canonicalAccounts.some(account => normalizeAccountMasterKey(account) === normalizeAccountMasterKey(item.canonical_account)));
  const candidates = unique(valid.map(item => canonicalAccountSpelling(item.canonical_account, canonicalAccounts)).filter(Boolean));
  if (candidates.length === 1) {
    const entry = valid.find(item => normalizeAccountMasterKey(item.canonical_account) === normalizeAccountMasterKey(candidates[0])) || valid[0];
    return {
      status: "MATCHED",
      input_text: raw,
      canonical_account: candidates[0],
      candidates,
      resolution_method: "approved_account_master_alias",
      approved_by: entry?.approved_by || "",
      approved_at: entry?.approved_at || "",
      source: entry?.source || "account_master"
    };
  }
  if (candidates.length > 1) return { status: "AMBIGUOUS", input_text: raw, canonical_account: "", candidates, resolution_method: "approved_account_master_alias_collision" };
  return { status: "NOT_FOUND", input_text: raw, canonical_account: "", candidates: [] };
}

// Diagnostic/review helper only. It NEVER writes aliases and NEVER merges QFR
// history. O(n^2) is acceptable because callers should run it only on explicit
// account-master diagnostics, not on every Slack message.
export function findPotentialAccountDuplicates(accounts = []) {
  const values = unique(accounts.map(clean).filter(Boolean));
  const out = [];
  for (let i = 0; i < values.length; i += 1) {
    for (let j = i + 1; j < values.length; j += 1) {
      const left = values[i];
      const right = values[j];
      const a = normalizeAccountMasterKey(left);
      const b = normalizeAccountMasterKey(right);
      if (!a || !b || a === b) continue;
      const score = similarity(compact(a), compact(b));
      const extension = genericExtensionRelationship(a, b);
      if (score < 0.86 && !extension) continue;
      out.push({
        left,
        right,
        status: ACCOUNT_MASTER_STATUSES.CANDIDATE,
        score: Number(score.toFixed(3)),
        reason: extension ? "generic_name_extension" : "high_name_similarity",
        auto_merge: false
      });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.left.localeCompare(b.left));
}

export function normalizeAccountMasterKey(value) {
  let text = clean(value)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const tokens = text.split(" ").filter(Boolean);
  while (tokens.length > 1 && LEGAL_SUFFIXES.has(tokens.at(-1))) tokens.pop();
  return tokens.join(" ");
}

function normalizeEntry(item) {
  if (!item || typeof item !== "object") return null;
  const canonical = clean(item.canonical_account || item.canonical || item.account);
  const alias = clean(item.alias || item.input_alias);
  if (!canonical || !alias) return null;
  const status = clean(item.status || ACCOUNT_MASTER_STATUSES.CANDIDATE).toUpperCase();
  if (!Object.values(ACCOUNT_MASTER_STATUSES).includes(status)) return null;
  return {
    canonical_account: canonical,
    alias,
    status,
    approved_by: clean(item.approved_by),
    approved_at: clean(item.approved_at),
    source: clean(item.source || "account_master")
  };
}

function canonicalAccountSpelling(value, accounts) {
  const key = normalizeAccountMasterKey(value);
  return accounts.find(account => normalizeAccountMasterKey(account) === key) || clean(value);
}

function genericExtensionRelationship(a, b) {
  const left = a.split(" ").filter(Boolean);
  const right = b.split(" ").filter(Boolean);
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  if (!shorter.length || longer.length <= shorter.length) return false;
  if (!shorter.every((token, index) => token === longer[index])) return false;
  return longer.slice(shorter.length).every(token => GENERIC_EXTENSION_TOKENS.has(token));
}

function similarity(left, right) {
  if (left === right) return 1;
  if (!left || !right) return 0;
  const distance = levenshtein(left, right);
  return 1 - distance / Math.max(left.length, right.length);
}
function levenshtein(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_v, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const old = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = old;
    }
  }
  return prev[b.length];
}
function compact(value) { return String(value || "").replace(/\s+/g, ""); }
function unique(values) { return [...new Set(values)]; }
function clean(value) { return String(value ?? "").replace(/\s+/g, " ").trim(); }
