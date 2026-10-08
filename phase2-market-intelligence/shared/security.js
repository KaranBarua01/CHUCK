export async function bearerAuthorized(header, secret) {
  // Missing secret ALWAYS fails closed; credential belongs in a Worker secret.
  if (typeof secret !== 'string' || secret.length < 24 || typeof header !== 'string') return false;
  const match = /^Bearer ([^\s]+)$/.exec(header);
  if (!match) return false;
  const encoded = new TextEncoder();
  const [provided, expected] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoded.encode(match[1])),
    crypto.subtle.digest('SHA-256', encoded.encode(secret)),
  ]);
  const a = new Uint8Array(provided); const b = new Uint8Array(expected);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

export function sourceEligibleForUrl(source, value) {
  if (!source || source.enabled !== 1 || source.review_status !== 'approved' ||
      !source.approved_by || !source.reviewed_at) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !host || host !== String(source.hostname).toLowerCase().replace(/\.$/, '')) return false;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') ||
        host.endsWith('.internal') || host.endsWith('.onion') || host.endsWith('.test') ||
        host.endsWith('.invalid') || /^\d+(\.\d+){3}$/.test(host) || host.includes(':')) return false;
    return true;
  } catch { return false; }
}

export function jsonResult(body, status = 200, extras = {}) {
  return new Response(JSON.stringify(body), {
    status, headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extras},
  });
}

export function apiError(code, message, status) {
  return jsonResult({error: {code, message}}, status);
}
