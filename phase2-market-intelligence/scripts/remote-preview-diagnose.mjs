// Operator-only SAFE classification of a LOCAL Wrangler stderr/stdout log.
// NEVER prints the original log (it may contain secrets or account metadata).
// Does not contact Cloudflare, change settings, or run test requests.
import fs from 'node:fs';
if(process.argv.length!==3)throw Error('Expected one LOCAL Wrangler log file path');
const log=fs.readFileSync(process.argv[2],'utf8');
let code='UNKNOWN_PREVIEW_FAILURE';
let guidance='Review local redacted Wrangler debug diagnostics and account preview settings; contact Cloudflare support if needed.';
if(/<title>[^<]*Cloudflare Access|Sign in[^\n]*Cloudflare Access|cloudflared access login|service token credentials are required/i.test(log)){
  code='CLOUDFLARE_ACCESS_CHALLENGE';
  guidance='Inspect Access rules for the selected account workers.dev and preview hosts; authenticate appropriately. Do not disable security policies.';
}else if(/\b1031\b|Invalid Workers Preview configuration|Improperly configured Workers Preview/i.test(log)){
  code='INVALID_WORKERS_PREVIEW_CONFIGURATION';
  guidance='Check account preview initialization and retain a redacted Ray ID/error code for Cloudflare support. Do not recreate D1.';
}else if(/\b9109\b|\b10000\b|Invalid API token|Authentication error/i.test(log)){
  code='WRANGLER_AUTHENTICATION_ERROR';
  guidance='Check wrangler whoami and the selected account; remove an invalid CLOUDFLARE_API_TOKEN override without exposing credentials.';
}else if(/Could not create remote preview session|Failed to start the remote proxy session/i.test(log)){
  code='REMOTE_PROXY_SESSION_UNAVAILABLE';
  guidance='Check workers.dev account initialization and Access policy, then capture sanitized Wrangler debug output for support.';
}
console.log('REMOTE_PREVIEW_DIAGNOSIS='+code);
console.log('NEXT: '+guidance);
console.log('Raw Wrangler logs intentionally omitted; redact credentials before sharing diagnostics.');


// Safe diagnostics from an EXISTING log. Do not echo arbitrary log lines,
// URLs, request/response headers, session data, access tokens, or Worker names.
// These fields are observational hints; they do NOT prove the root cause.
const has=re=>re.test(log);
const pathType=has(/\/workers\/subdomain\/edge-preview\b/i)
  ?'SUBDOMAIN_EDGE_PREVIEW'
  :has(/\/workers\/scripts\/[^\s/]+\/edge-preview\b/i)
  ?'WORKER_SCRIPT_EDGE_PREVIEW'
  :has(/\bedge-preview\b/i)?'EDGE_PREVIEW_UNSPECIFIED':'NOT_OBSERVED';
const allowlistedCodes=['1031','10375','10021','9109','10000'];
const codes=allowlistedCodes.filter(value=>
  new RegExp('\\b'+value+'\\b').test(log));
const failureStatuses=[...new Set(
  [...log.matchAll(/\b(?:HTTP(?:\/\d+(?:\.\d+)?)?\s+|status(?:Code)?\s*[:=]\s*|response\s+status\s*(?:(?:code|=|:)\s*)?)(400|401|403|404|409|429|500|502|503|504)\b/gi)]
    .map(match=>match[1]))];
const rayIds=[...new Set(
  [...log.matchAll(/\b(?:CF-RAY|Ray[\s-]*ID)\s*[:=]?\s*([a-f0-9]{16,32})\b/gi)]
    .map(match=>match[1].toLowerCase()))].slice(0,3);
const yesNo=value=>value?'YES':'NO';
console.log('PREVIEW_ENDPOINT_TYPE='+pathType);
console.log('KNOWN_CLOUDFLARE_ERROR_CODES='+ (codes.join(',')||'NOT_OBSERVED'));
console.log('HTTP_ERROR_STATUSES_SEEN='+ (failureStatuses.join(',')||'NOT_OBSERVED'));
console.log('HTML_RESPONSE_INDICATOR='+yesNo(has(/<!doctype html\b|<html\b|content-type:\s*text\/html/i)));
console.log('CLOUDFLARE_RAY_IDS='+ (rayIds.join(',')||'NOT_OBSERVED'));
console.log('These are sanitized log indicators, not confirmed causes or full response traces.');
