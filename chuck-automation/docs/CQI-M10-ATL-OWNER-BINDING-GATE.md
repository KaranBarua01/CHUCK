# CQI M10 — Fail-closed ATL reviewer/channel operator gate (source-only)

**Base:** [CHUCK draft PR #27](https://github.com/KaranBarua01/CHUCK/pull/27), private CQI reviewer route, feature OFF. **State:** Source-only unmerged testing; not a real staff or Slack authorization.

## Why

CHUCK's CQI router already checks a signed Slack envelope (upstream), exact configured ATL member, Viktor bot pair, review channel and thread, separate VAULT credentials, step-specific acknowledgements, and `CQI_REVIEW_ENABLED`. However, a separately confirmed **owner-approved reviewer/channel binding** was not required after merely setting `CQI_REVIEW_ENABLED`. Historical DPI ATL assignment remains provisional. A configured Slack ID does not by itself confer reviewer authority.

## Changed behavior (CQI feature router only)

After an explicit CHUCK mention in the configured CQI thread, but **before any VAULT call**, require *all three* operator-managed settings:

- `CQI_REVIEW_OWNER_AUTHORIZED === 'true'` — absent, `True`, `1` or false all DENY.
- `CQI_REVIEW_CONFIRMED_ATL_USER_ID` — nonempty and exactly matches `CQI_ATL_USER_ID`.
- `CQI_REVIEW_CONFIRMED_CHANNEL_ID` — nonempty and exactly matches `CQI_REVIEW_CHANNEL_ID`.

If any assertion is absent/mismatched, the bot does **not forward** Question Approved, Answer Approved, rejections or Viktor answers to VAULT. The response simply says the reviewer/destination are not operator-confirmed. This is a defensive **configuration assertion**, not evidence the human is authorized, that Slack signatures are valid in production, or that the bot has live channel access.

The main `CQI_REVIEW_ENABLED` remains `false` in committed Wrangler config, and all three new assertions are **absent**, making even accidental feature enablement fail closed. No runtime env/secret values have been changed. The ordinary CHUCK and Data Engine code paths are untouched.

## Required real-world steps before any enablement

1. Owner identifies the authorized **DPI-specific** human ATL, not merely an unrelated CHUCK test-channel reviewer. Verify workspace member identity and permissions using trusted staff controls. Keep any sensitive evidence out of repository comments.
2. Establish a restricted, bot-accessible review channel, confirmed app membership, signed Slack ingress subscriptions and correct actor/thread controls. A historical DM is not a substitute.
3. Request **separate explicit approval** to set these configuration assertions, separately to deploy, post live synthetic messages, authorize D1 migration 0003 if needed, and enable review. None is granted by this PR.
4. Validate signed event delivery, failure paths, approval audit and rollback in an owner-approved environment. Source-only HMAC and actor tests are NOT proof of production verification.
5. Keep `CQI_REVIEW_ENABLED=false` and PUBLIC LYNX answer activation OFF; VAULT D1 0003 remains unconfirmed/unapplied. Retain CHUCK Data Engine/QBO/Cleaner behavior.

## Synthetic regression gates

The existing router test fixture explicitly uses **synthetic only** confirmed bindings so its earlier isolated tests still exercise the intended positive path. New tests cover default deny with legacy configured member/channel, mismatched/missing assertions, exact pairing, Viktor draft-only status, feature OFF and wrong channel/thread, static Wrangler OFF, real WebCrypto HMAC/stale/replay signature negatives and upstream signed ingress order.

CI now runs both old and new CQI test files as part of **automation worker's standard two-worker tests** and the branch-specific GitHub workflow runs the existing full two-worker checks and Wrangler `--dry-run` on **both** Workers. This proof is source-only; do not claim production Slack/D1 parity.

**Program dashboard:** Engineering MVP ~70%; production readiness ~35%; 20 DPI pilot scope authorized only, 0 ATL fact approvals, original 170 master unresolved, G2–G7 blocked.
