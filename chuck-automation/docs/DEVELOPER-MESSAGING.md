# CHUCK Developer Messaging

All implementation lives in `src/developer-services/` (the named entrypoint is exported from `src/worker.js`). The default `src/app.js` handler is unchanged.

This is a shared, project-scoped messaging API for authorized development Workers. It is not restricted to RFQ or one Slack channel.

## Provisioning (CHUCK administrator)

Generate an independent 32-byte random hex token for each project. Store the raw token in that project's Worker secret `CHUCK_MESSAGING_TOKEN`; store only its SHA-256 hash in the CHUCK automation Worker's `CHUCK_DEVELOPER_MESSAGING_GRANTS` secret. Never commit either secret or disclose the CHUCK Slack bot token.

Grant format:
```json
{"version":1,"grants":[{"project":"chuck-rfq-dev","slack_member_id":"U_EXAMPLE_REPLACE","token_sha256":"REPLACE_WITH_64_HEX_SHA256","enabled":true,"send":true,"read":true}]}
```
Use the verified Slack user ID of the project's owner. Additional developers/projects get separate tokens and grant entries. Disable an entry to revoke its access. Existing grant entries must be preserved when updating the secret.

Create a Worker service binding called `CHUCK` targeting `chuck-automation`, with named entrypoint `DeveloperServices`. Do not select the default entrypoint. This API is not routed through CHUCK’s public HTTP handler. In Wrangler: `"services": [{"binding":"CHUCK","service":"chuck-automation","entrypoint":"DeveloperServices"}]`. Use the project-specific token in the Authorization header. The service binding alone grants no access to this API. Existing CHUCK routes retain their original authentication requirements; never use this token as a production/admin credential.

## Usage from a development Worker

```js
const headers = {
  authorization: "Bearer " + env.CHUCK_MESSAGING_TOKEN,
  "content-type": "application/json"
};
const base = "https://chuck.internal/internal/developer-messaging/v1";
const result = await env.CHUCK.fetch(base + "/messages", {
  method: "POST",
  headers,
  body: JSON.stringify({
    channel: selectedSlackChannelId,
    text: "Message from my project",
    mrkdwn: true
  })
});
if (!result.ok) throw new Error("CHUCK messaging failed: " + result.status);
const sent = await result.json();
```

For display-only Slack Block Kit formatting, add a `blocks` array. V1 accepts header, divider, section (text/fields) and context text blocks, with a plain-text or mrkdwn fallback `text` still required. Use section fields or a preformatted text table for FIVES reports. A project source label is added automatically. Buttons, interactive callbacks and file upload are deliberately excluded from V1 and require separate capability contracts.

For a direct message, use `recipient` (an internal Slack member ID) instead of `channel`. For a channel thread, optionally set `thread_ts`. Use `GET /channels` to discover internal public channels. Use `GET /messages?channel=C...` to retrieve recent channel messages; append an encoded `cursor` from `next_cursor` for additional pages. The history window is seven days and each page contains at most 15 messages. Reads are optional per project. Private channels require verified project-owner membership in addition to the bot's existing Slack permissions. CHUCK cannot read direct messages through this API or send into external/shared channels. Bot capabilities depend on existing Slack scopes and channel membership; the API never adds itself to a channel.

## Boundaries

No fixed RFQ destination. No raw Slack token, arbitrary Slack API passthrough, file download, or administrative action. Outbound messages carry a CHUCK developer project prefix and suppress mention syntax and unfurls. Each project has an independent approximate Workers rate limit (12 requests/minute for each of read/send at a location), not a global budget cap. Upstream Slack limits also apply. Failed permission checks are closed. Direct messages are outbound only. Secrets must remain in Worker bindings. This API does not grant a developer control over CHUCK or other Workers, nor direct production D1 access.

## Verification

Run `node --test tests/developer-messaging.test.mjs` in chuck-automation with Node 22+. This exercises the adapter against a mocked Slack API. Before activation, deploy the tested source through the usual CHUCK release process, configure the grant, and run a real service-binding smoke test with approved test channels. Verify private non-member rejection and revocation. Do not test by sending unsolicited messages to real users.
