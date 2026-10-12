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
