# BUILD_12A — Cloudflare Census Secret: operator-reported storage, unbound

**LATEST accepted exact Store ID candidate:** source `9bd01d18298a71fe0526587c76a837378d115629`, [no-deploy CI 38924594345](https://github.com/KaranBarua01/CHUCK/actions/runs/38924594345), **671/671 tests passed**. Operator-confirmed Store ID and `workers` scope; candidate staged only in `docs/`, not the Worker config. No new Worker version, binding, deployment or Census data GET.

**State:** SOURCE-ONLY BINDING READINESS ACCEPTED at `a29fa59f5520184d2239d0009f434e63592fdb8c`; [GitHub no-deploy CI 38921303846](https://github.com/KaranBarua01/CHUCK/actions/runs/38921303846) **PASS 666/666 tests**, local D1 and three Worker dry-runs. Account secret is still operator-reported, not independently verified. **No binding or publisher GET authorized.** The operator reported on 2026-10-16 that they saved the Census API key in Cloudflare after following the Secrets Store instructions. This is an **operator statement, not independently verified Cloudflare metadata or key access**. No credential value was supplied to CHUCK/ChatGPT/GitHub.

## Existing official source requirements

- Cloudflare [Workers + Secrets Store integration](https://developers.cloudflare.com/secrets-store/integrations/workers/): an account-level secret is separate from a Worker; linking it needs a Worker Secrets Store binding with `binding`, `store_id` and `secret_name`.
- Binding variable: `CENSUS_CBP_API_KEY`.
- Account secret name: `CENSUS_CBP_API_KEY`.
- Required account secret scope: `workers` (check [access control](https://developers.cloudflare.com/secrets-store/access-control/)).
- Intended future CHUCK Worker: `chph2-mi-collector`, **currently disabled**, with `workers_dev:false`, `preview_urls:false`, `PHASE2_CRAWLER_ENABLED:"false"`, production D1 binding frozen, and a 404-only fetch handler.
- Secrets Store account-level values are accessed after a Worker binding is deployed using `await env.CENSUS_CBP_API_KEY.get()`; they are **not** available to ordinary local Wrangler development. **Do not attempt to extract the value from Cloudflare.**
- Official dashboard path: **Workers & Pages > Worker > Settings > Bindings > Add > Secrets Store**; Cloudflare offers **Save version** instead of deploying to 100%. Either binding action changes Cloudflare Worker configuration and is explicitly **not authorized in this checkpoint**.
- No Cloudflare API token is needed to prepare this offline plan; do not grant high-privilege Secrets Store Edit tokens to GitHub CI merely for preflight.

## Nonexecuting code and tests

`shared/cbp23CloudflareSecretBinding.js` validates a *nonsecret* 32-character hexadecimal Store ID and produces a frozen, nondeploying descriptor equivalent to:

```json
{
  "secrets_store_secrets": [
    {
      "binding": "CENSUS_CBP_API_KEY",
      "store_id": "<STORE_ID_FROM_CLOUDFLARE_DASHBOARD>",
      "secret_name": "CENSUS_CBP_API_KEY"
    }
  ]
}
```

This example is **not** a modified Worker Wrangler config, not a binding, not a key and not a deployment. Nothing stores, reads, rotates or exposes the Census key.

`scripts/preview-cbp23-cloudflare-binding.mjs` prints review instructions only. `npm run research:cbp-cloudflare-binding` shows the template. `npm run research:cbp-cloudflare-binding:test` checks strict identifier allowlist, unknown secret/approval injection refusal, no-live flags, and verifies the real `chph2-mi-collector` Wrangler config and fetch handler remain unchanged.

## Exact Store ID reported and next review-only binding proposal

The operator provided the nonsecret **Secrets Store ID** `a05650eba4c74e8588cbd8d1bb162fd8` and confirmed `workers` scope on 2026-10-16. The format matches Cloudflare's documented Store ID syntax, and the exact Wrangler binding has been staged in [BUILD_12A Cloudflare binding review JSON](PART2_BUILD_12A_CLOUDFLARE_BINDING_REVIEW.json). **Cloudflare account metadata, the secret's exact name/value, and binding permissions have not been independently verified** through a connected Cloudflare account.

The proposed Wrangler fragment is:

```json
{
  "secrets_store_secrets": [
    {
      "binding": "CENSUS_CBP_API_KEY",
      "store_id": "a05650eba4c74e8588cbd8d1bb162fd8",
      "secret_name": "CENSUS_CBP_API_KEY"
    }
  ]
}
```

This is **only a review record in `docs/`**, not part of the actual `chph2-mi-collector/wrangler.jsonc`. The existing Worker handler continues to return 404. The code invokes neither `env.CENSUS_CBP_API_KEY.get()` nor any Census endpoint.

An eventual dashboard binding requires **Workers & Pages > chph2-mi-collector > Settings > Bindings > Add > Secrets Store**, variable `CENSUS_CBP_API_KEY`, selecting the account secret named `CENSUS_CBP_API_KEY`. Cloudflare offers **Save version** (do not deploy) or **Deploy**, either of which changes account configuration and requires separate operator approval. The operator must also have a Secrets Store Deployer/Super Administrator role or equivalent Secrets Store Edit API permission, in addition to the `workers` secret scope. [Official Worker integration](https://developers.cloudflare.com/secrets-store/integrations/workers/) and [access control](https://developers.cloudflare.com/secrets-store/access-control/).

This review step does NOT grant authority to save a version, deploy, read the key, run a live Census GET, touch production D1 or spend money. Actual Census pilot remains Ohio FIPS 39, 2017 NAICS 332710, 2023 County Business Patterns, one request after independent consent and testing. Cloudflare binding does not grant the local offline pilot access to production Secrets Store values.

## Authorized but not yet executed: Save version ONLY

On 2026-10-16, the operator explicitly approved the **narrow dashboard action** of binding the existing account-level `CENSUS_CBP_API_KEY` secret to **`chph2-mi-collector`** and selecting **Save version**, without deploying. This supersedes earlier *approval pending* notes **solely for that inactive-version action**. All other restrictions remain.

1. Open Cloudflare Dashboard > **Workers & Pages** > `chph2-mi-collector`.
2. Choose **Settings > Bindings > Add** and **Secrets Store**.
3. Variable name: `CENSUS_CBP_API_KEY`. Select the **existing** account secret named `CENSUS_CBP_API_KEY`. No secret value is entered, pasted, exported or read.
4. Select **Save version** from the deployment-options control, **not Deploy**. If no Save version action is offered, stop instead of accepting a deployment.
5. In **Deployments**, confirm a new saved version is listed and no newly deployed version/traffic promotion occurred. Report only the nonsecret version ID or safe screenshot.

The validated review candidate is [BUILD_12A Cloudflare binding JSON](PART2_BUILD_12A_CLOUDFLARE_BINDING_REVIEW.json). Store ID: `a05650eba4c74e8588cbd8d1bb162fd8`; `workers` scope was reported enabled by operator but not connector-verified. **Version creation is not confirmed by this documentation commit.** Saving the version does not authorize the separately gated one-shot Census 2023 CBP Ohio FIPS 39 / 2017 NAICS 332710 GET or any production use. The actual Worker source and D1 configuration in GitHub remain unchanged.

## Next operator action

On the Cloudflare dashboard, verify **Secrets Store > `CENSUS_CBP_API_KEY`** shows **Active** and **scope `workers`**. The secret value must remain hidden. Locate the associated **Store ID**; this is a nonsecret locator, distinct from the Census key. Report that the scope/name are correct. If later sharing Store ID for a config change, send only the Store ID, not the key or a screenshot exposing it.

**Current exception:** The operator has now explicitly approved binding this exact secret to the existing `chph2-mi-collector` and **Save version ONLY**, without deployment; that action is still awaiting operator confirmation. **Do not Deploy**, change production D1, or make a Census GET. A real Census request requires separate authorization. The present BUILD_12A live pilot is still OPEN, and nationwide 12B collection still needs its own permissions.

## Cost and custody

Census key registration is free, but the account's Cloudflare Workers Paid ~$5 base target is not a hard spending ceiling. Binding/secrets access, Worker execution, logging and any additional resources must be reviewed for billing before deployment. The Secrets Store value may be inaccessible from local testing; use fictional **local** secrets in tests, never real production credentials.

This preparation creates **zero actual Census API GETs, Cloudflare bindings/deployments/paid resources, production D1 writes or model calls**. No claim of verified secret installation, publisher response origin, Census data, national coverage or market growth follows from operator-reported secret storage.

