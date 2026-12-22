// ======================================================
// SEAMLESS.AI PUBLIC API CLIENT (contacts only)
// ======================================================
// Contact search by company domain and contact research (Full Contact).
// The key lives only in the chuck-data-engine secret SEAMLESS_API_KEY.
// Every response's X-PublicAPI-Credits header is recorded so a job can report
// credits used as balance-before minus balance-after.
// ======================================================

export const SEAMLESS_BASE_URL = 'https://api.seamless.ai/api/client/v1';
export const SEAMLESS_KEY_MISSING = 'SEAMLESS_KEY_MISSING';
export const SEAMLESS_SENIORITIES = Object.freeze(['C-Level', 'VP', 'Director', 'Manager', 'Senior', 'Entry Level', 'Mid-Level', 'Other']);
export const SEAMLESS_DEPARTMENTS = Object.freeze(['Sales', 'Marketing', 'Engineering', 'Human Resources', 'Finance', 'IT', 'Operations', 'Support', 'Legal', 'Project Management', 'Other']);
const MIN_INTERVAL_MS = 1100;
const MAX_RATE_WAIT_MS = 65000;

export function seamlessKeyConfigured(env) {
  return typeof env?.SEAMLESS_API_KEY === 'string' && env.SEAMLESS_API_KEY.trim().length >= 16;
}

export class SeamlessError extends Error {
  constructor(message, { status = 0, code = '' } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createSeamlessClient(env, { fetchImpl = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)), now = () => Date.now() } = {}) {
  if (!seamlessKeyConfigured(env)) throw new SeamlessError('Seamless is not connected yet.', { code: SEAMLESS_KEY_MISSING });
  const key = env.SEAMLESS_API_KEY.trim();
  let last = 0;
  const credits = { first: null, last: null };

  async function call(method, path, body) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait = last + MIN_INTERVAL_MS - now();
      if (wait > 0) await sleep(wait);
      last = now();
      const response = await fetchImpl(SEAMLESS_BASE_URL + path, {
        method,
        headers: { Token: key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      const balance = Number(response.headers.get('X-PublicAPI-Credits'));
      if (Number.isFinite(balance)) { if (credits.first === null) credits.first = balance; credits.last = balance; }
      if (response.status === 429) {
        const reset = Number(response.headers.get('X-RateLimit-Reset'));
        await sleep(Math.min(MAX_RATE_WAIT_MS, Math.max(1000, Number.isFinite(reset) ? reset * 1000 - now() : 5000)));
        continue;
      }
      let data = null;
      try { data = await response.json(); } catch { data = null; }
      if (!response.ok) {
        const code = String(data?.error?.code || data?.code || data?.error || '').slice(0, 80);
        throw new SeamlessError(`Seamless ${method} ${path.split('?')[0]} failed (${response.status}${code ? ' ' + code : ''}).`, { status: response.status, code });
      }
      return data;
    }
    throw new SeamlessError('Seamless rate limit did not clear.', { status: 429, code: 'rateLimited' });
  }

  return {
    credits,
    async searchContactsByDomain(domain, { jobTitles = [], seniorities = [], departments = [], limit = 10 } = {}) {
      const body = { companyDomain: [domain], limit: Math.max(1, Math.min(50, Number(limit) || 10)) };
      if (jobTitles.length) body.jobTitle = jobTitles.slice(0, 20);
      const seniority = seniorities.filter(s => SEAMLESS_SENIORITIES.includes(s)).slice(0, 5);
      if (seniority.length) body.seniority = seniority;
      const department = departments.filter(d => SEAMLESS_DEPARTMENTS.includes(d));
      if (department.length) body.department = department;
      const data = await call('POST', '/search/contacts', body);
      return Array.isArray(data?.data) ? data.data : [];
    },
    async research(searchResultIds) {
      const ids = searchResultIds.filter(Boolean).slice(0, 500);
      if (!ids.length) return [];
      const data = await call('POST', '/contacts/research', { searchResultIds: ids });
      const items = Array.isArray(data?.data) ? data.data : [];
      if (items.length && items.some(x => x && typeof x === 'object' && x.requestId)) {
        return items.map((x, i) => ({ requestId: String(x?.requestId || ''), searchResultId: String(x?.searchResultId || ids[i] || '') }));
      }
      const requestIds = data?.requestIds || data?.data?.requestIds || [];
      return (Array.isArray(requestIds) ? requestIds : []).map((r, i) => ({ requestId: String(r || ''), searchResultId: ids[i] }));
    },
    async poll(requestIds) {
      const out = [];
      for (let i = 0; i < requestIds.length; i += 50) {
        const chunk = requestIds.slice(i, i + 50);
        const data = await call('GET', '/contacts/research/poll?requestIds=' + chunk.map(encodeURIComponent).join(','));
        if (Array.isArray(data?.data)) out.push(...data.data);
      }
      return out;
    }
  };
}
