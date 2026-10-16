// BUILD_12A — offline Cloudflare Secrets Store binding proposal only.
// Deliberately no fetch(), Worker deployment, secret.get(), env access, D1, or publisher GET.
// A binding is NOT created by this file; actual account secret contents are never read.
export const CBP23_CF_BINDING_MODE='chmi-12a-cloudflare-secret-binding-preview-v1';
export const CBP23_CF_BINDING_SECRET='CENSUS_CBP_API_KEY';
export const CBP23_CF_BINDING_TARGET_WORKER='chph2-mi-collector';
const STORE_ID=/^[a-f0-9]{32}$/;
const MAX_FIELDS=['storeId'];
function exact(x) {
 if (!x || typeof x!=='object' || Array.isArray(x) ||
     ![Object.prototype,null].includes(Object.getPrototypeOf(x)) ||
     Object.keys(x).length!==MAX_FIELDS.length ||
     Object.keys(x).some(k=>!MAX_FIELDS.includes(k))) {
   throw new TypeError('Only nonsecret Cloudflare Secrets Store ID is allowed');
 }
}
/**
 * Prepare a review-only binding descriptor from the NONSECRET account store ID.
 * No caller-provided secrets, Worker names, custom origins, or approval flags.
 * The destination Worker config is intentionally left unchanged.
 */
export function previewCbp23CloudflareSecretBinding(input) {
 exact(input);
 if (typeof input.storeId!=='string' || !STORE_ID.test(input.storeId)) {
   throw new TypeError('Expected a 32-character hexadecimal Secrets Store ID');
 }
 const binding=Object.freeze({
   binding:CBP23_CF_BINDING_SECRET,
   store_id:input.storeId,
   secret_name:CBP23_CF_BINDING_SECRET,
 });
 return Object.freeze({
   mode:CBP23_CF_BINDING_MODE,
   status:'NONEXECUTING_PROPOSAL_NOT_BOUND_OR_VERIFIED',
   worker:CBP23_CF_BINDING_TARGET_WORKER,
   accountSecretScopeRequired:'workers',
   wranglerProposedEntry:binding,
   storeIdIsNotAnApiKey:true,
   actualSecretValueRead:false,
   secretExistsInCloudflareIndependentlyVerified:false,
   bindingCreated:false,
   workerConfigModified:false,
   workerVersionSaved:false,
   workerDeployed:false,
   livePublisherRequestAuthorized:false,
   actualPublisherRequests:0,
   originalCensusResponseCaptured:false,
   productionD1Writes:0,
   newPaidResources:0,
   nextUserAction:'Confirm secret metadata and store ID privately in Cloudflare; obtain separate explicit operator authorization before binding or deployment.',
 });
}
/** Review summary never includes an API credential or claims access to Cloudflare. */
export function renderCbp23SecretBindingInstructions() {
 return [
  '# CHUCK BUILD_12A — Cloudflare Secrets Store (review only)',
  'Target Worker: '+CBP23_CF_BINDING_TARGET_WORKER,
  'Account secret name: '+CBP23_CF_BINDING_SECRET,
  'Proposed binding variable: '+CBP23_CF_BINDING_SECRET,
  'Cloudflare secret scope must include: workers',
  'Review-only Wrangler configuration shape:',
  JSON.stringify({secrets_store_secrets:[{
   binding:CBP23_CF_BINDING_SECRET,
   store_id:'<COPY_32_HEX_STORE_ID_FROM_CLOUDFLARE>',
   secret_name:CBP23_CF_BINDING_SECRET,
  }]},null,2),
  'DO NOT paste a Census key into GitHub, ChatGPT, CLI history or Worker source.',
  'DO NOT bind the secret, save a Worker version, click Deploy or run publisher requests without separate approval.',
  'The existing chph2-mi-collector stays disabled and serves HTTP 404.',
  'This helper makes zero Cloudflare calls and zero Census data GETs.',
  '',
 ].join('\n');
}
