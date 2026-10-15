# CQI-05-LINKUP S2 — Step-scoped review acknowledgements (source-only)

**Tracking:** [CHUCK issue #26](https://github.com/KaranBarua01/CHUCK/issues/26)  
**Parent feature:** [CHUCK draft PR #25](https://github.com/KaranBarua01/CHUCK/pull/25), branch \`cqi/slack-two-stage-review\`  
**Related:** [VAULT draft PR #1](https://github.com/KaranBarua01/CHUCK-CLIENT-INTELLIGENCE/pull/1) and stacked [M1 test PR #6](https://github.com/KaranBarua01/CHUCK-CLIENT-INTELLIGENCE/pull/6).

## Why this milestone exists

The feature-off Slack review router previously treated any recognized VAULT success status as authoritative, even if returned by the wrong review endpoint. For example, a \`/v1/reviews/question-decision\` response of \`APPROVED\` could be announced as "Answer Approved" in Slack, even though that was the **question** step. This can mislead reviewers about whether a reusable fact was published.

## Exact scoped change

- **Feature-only module:** \`chuck-automation/src/integrations/slack/cqiReviewRouter.js\` now accepts a success status only for its corresponding command:
  - **Human ATL question action** (\`/v1/reviews/question-decision\`): \`QUESTION_APPROVED\` or \`QUESTION_REJECTED\`.
  - **Verified Viktor bot draft** (\`/v1/handoffs/slack-viktor-reply\`): \`DRAFT_RECORDED\` only.
  - **Human ATL answer action** (\`/v1/reviews/thread-answer-decision\`): \`APPROVED\` or \`REJECTED\`.
- Other responses (including a syntactically valid status for a *different* step) are acknowledged only as **not confirmed**. An HTTP error or malformed response continues to fail closed.
- Existing audience policy, Slack verified identity, channel/thread checks, signed ingress, event de-dup, separate reviewer secrets and VAULT endpoint paths are **unchanged**.
- **Tests:** \`chuck-automation/tests/cqi-review-router.test.mjs\` adds status mismatch, legitimate rejection, repeat-delivery stable key and malformed/error response cases. All responses and Slack event identities are synthetic.

## Source and contract compatibility

- The response names above are already documented for the feature branches in VAULT's \`docs/TWO-STAGE-SLACK-REVIEW.md\`. This is an additional acknowledgement guard, **not a VAULT API change**.
- VAULT M1 PR #6 pins a **test-only copy** of CHUCK router at \`0adf09a0c42f610a9ae8d0825891b61f12c89437\`. Because this source-only hardening changes the router, the M1 fixture will become stale **after** the feature change is reviewed. Refresh the private-repo snapshot and SHA only as a separately reviewed VAULT test update, then rerun synthetic full-chain CI. Do not silently replace pins.
- VAULT M1 also pins ECHO at an older revision; ECHO draft PR #5 is pending review. The cross-repo snapshot suite must be refreshed after relevant ECHO changes are authorized.
- M1 mocks Slack and uses in-memory SQLite. Passing tests do **not** verify actual Slack event subscriptions, Cloudflare secrets, deployed Worker parity or D1 production migration.

## Validation and release gates

1. On this **stacked source-only branch** run \`cd chuck-automation && node --test tests/cqi-review-router.test.mjs\`. Then run \`npm run check:two-worker\` and a Wrangler dry-run for both CHUCK Workers before integration approval.
2. CHUCK's current CI triggers only on PRs **targeting main**. This narrowly stacked PR targets the PR #25 feature branch to avoid accidentally re-merging the feature. **Do not claim automatic CI passed on this stacked PR** unless a job actually ran. The parent PR's complete CI must be rerun after this change is incorporated by explicit reviewer action.
3. Keep \`CQI_REVIEW_ENABLED=false\` in CHUCK and VAULT. Do not touch CHUCK Data Engine, LYNX anonymous browser, ECHO policy, production Slack, existing secrets or Worker deployments.
4. VAULT migration \`0003_question_approval.sql\` has **not** been authorized or applied to production D1. The separately guarded bookmark/preflight gate and rollback review remain before any migration.
5. No production code outside the feature-only CQI review router was changed. No Slack message, email, database write, D1 migration, merge or deploy is authorized by this test milestone.

**Required reviewer signoff:** CHUCK Slack owner and VAULT integration owner on step-level status contract and test evidence, then separate permission for any future activation.
