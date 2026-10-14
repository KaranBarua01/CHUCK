# CQI two-stage Slack review: synthetic test setup (HOLD)

This is a GitHub-only preparation. The existing `chuck-automation` Worker has **not** been deployed from this branch and `CQI_REVIEW_ENABLED` remains **false**. No test question, Slack notification, client answer or production D1 mutation has been sent.

## Confirmed workspace identities

| Role | Slack identity | Verified source |
| --- | --- | --- |
| Existing private test channel `#chuck-automation-bridge` | `C0BH0D13GQK` | Slack channel membership |
| ATL approver `@karan.b` | `U0AVDCE4CNB` | User confirmation and Slack profile: human account |
| Viktor `@viktor` | `U0C0FJBDRGC` | Slack profile: **bot** |
| CHUCK `@chuck` | `U0BQ8FXEX0E` | Slack profile: **bot** |
| Viktor Slack App bot ID | `B0BVAHNA1C7` | Existing CHUCK `trustedBots.js` constant; **confirm against a signed Slack event before activation** |

All three actors are already channel members. User identities and channel IDs are non-secret. Never put bot OAuth tokens, Slack signing secrets, VAULT service tokens or ATL approval tokens in GitHub source or this document.

## Bot-aware relay (draft CHUCK PR #25)

- Existing Slack-signature validation, durable event de-duplication, trusted bot routing, explicit CHUCK mentions and rate limits run **before** `handleCqiReviewThread`.
- Viktor's `message` events can arrive with `subtype:'bot_message'`; the CQI relay accepts this only with **both** `user=U0C0FJBDRGC` **and** `bot_id=B0BVAHNA1C7`, exactly as configured, plus the specified private channel, an established reply thread, and a leading explicit `<@CHUCK_BOT_USER_ID>` mention. Missing/mismatched bot IDs and edited/deleted message subtypes are rejected.
- Only `Answer: ...` from the verified Viktor bot is forwarded to VAULT's **draft-submission** endpoint. The relay uses the distinct `CQI_SLACK_VIKTOR_TOKEN`; it cannot approve knowledge.
- Only the **human** ATL user `U0AVDCE4CNB` with no bot attribution can issue `Question Approved`, `Question Rejected: ...`, `Answer Approved` or `Answer Rejected: ...`, with `CQI_SLACK_ATL_TOKEN`. **No bot can approve**, even if a message contains the human ATL user ID field.
- CHUCK mention syntax may include `<@U0BQ8FXEX0E>` or Slack's display form `<@U0BQ8FXEX0E|Chuck>`. Unmentioned messages, wrong users, wrong channels, top-level/root messages and other commands do not enter CQI review.
- Slack app event subscriptions / actual bot event envelopes must be verified before any live tests. Repository synthetic tests cannot prove the Slack app is actually subscribed to receive Viktor's messages.

## Staged non-secret CHUCK variables

The PR's `chuck-automation/wrangler.jsonc` includes the exact test channel, client `DPI`, human ATL ID, Viktor user **and** bot IDs, and CHUCK user ID, while leaving **`CQI_REVIEW_ENABLED = false`**.

### Release blockers — no live activation yet

1. VAULT two-stage review draft PR #1 must be reconciled with the *newer* VAULT preview/submit changes already merged to `main`; otherwise integration could regress the signed-preview workflow. Review the combined code/tests before merge.
2. Only after an explicit operator approval and backup, apply the standalone `0003_question_approval.sql` migration to **dedicated** `cqi_knowledge_db`; check existing columns first. Do not reapply 0001 or 0002 or operate on CHUCK's operational D1.
3. Use **separate** secrets `CQI_SLACK_ATL_TOKEN`, `CQI_SLACK_VIKTOR_TOKEN` and `SLACK_BOT_TOKEN` with restricted permissions; do not expose their values to a browser, this chat, or GitHub source.
4. The VAULT notifier and CHUCK relay must be reviewed, merged and manually deployed through their gated GitHub workflows. The public Lynx UI remains local-only and ECHO access policy remains deny-all.
5. This test channel is also used for ordinary CHUCK automation. Limit testing to one clearly labeled **synthetic** review thread, and consider a dedicated private CQI channel before any production traffic. No actual client facts or emails should be used in the pilot.
6. Confirm both bot IDs in an authenticated incoming Slack event (or other authoritative Slack app record) before setting **`CQI_REVIEW_ENABLED=true`**. Never accept bot messages based only on the display name.

### Test matrix

Run the PR's `chuck-automation/tests/cqi-review-router.test.mjs` together with CHUCK's existing CI. Synthetic cases must demonstrate: bot-message acceptance for exact Viktor pair; allowlisted CHUCK mention and thread; human ATL question/answer approvals; wrong bot/user/channel/thread rejected; edit/delete rejected; bot approval rejected; feature-off denial; event de-dup and normal CHUCK operational routing unaffected.

**No production Slack messages or client-intelligence database changes are authorized by this configuration.**
