# PM Meeting Assignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Assign an active PM to a production Meeting from LYNX /PM with Baruch-only authority and idempotent Slack notification.

**Architecture:** CHUCK owns D1 write, Journey audit and Slack message outbox. LYNX renders the assigned PM and forwards verified Baruch actions through the existing CHUCK service bridge.

**Tech Stack:** Cloudflare Workers, D1, TypeScript/React, JavaScript, Slack Web API.

**Spec:** `docs/superpowers/specs/2026-11-27-pm-meeting-ownership-design.md`

## Global Constraints
- Do not alter OG shared shell or external workbook.
- Exact recipient `PM` role only; Baruch-only assigner.
- No production notification until a successful, audited D1 commit.
- Review failures before release; do not bypass required deployment checks.

## Review Focus
- Two concurrent reassignment requests: only one CAS wins.
- Same-assignee or client retry: no duplicate Journey entry or DM.
- Slack delivery failure: assignment remains, notification can be retried.
- Inactive assignee / wrong OTP / forged actor: fail closed.
- Test channel, NDA, RFQ, missing activity: no assignment.

### Task 1: Schema and tests
**Files:** `chuck-automation/migrations/qbo-activity-pm-assignment-20261127.sql`, `chuck-automation/tests/pm-meeting-assignment.test.mjs`
**Interfaces:** qbo_activity.assigned_pm_member_id; pm_assignment_dm_outbox(request_id, response_id, ...).
- [ ] Add test for exact PM eligibility and Baruch-only authorizer.
- [ ] Verify RED (test fails due missing handler).
- [ ] Create additive SQL and outbox table; test migration on isolated D1.
- [ ] Run tests.

### Task 2: CHUCK canonical assignment + delivery
**Files:** `chuck-automation/src/features/qbo-intake/pmMeetingAssignment.js`, `chuck-automation/src/features/qbo-intake/lynxPmWorkflowBridge.js`.
**Interfaces:** `assignPmMeeting(env,input,actor)`, and private `/internal/lynx-pm/assign`.
- [ ] Add invalid, stale, reassignment, no-op, delivery failure tests.
- [ ] Verify RED, then add validated D1 CAS + append-only audit/outbox write.
- [ ] Add Slack DM through existing bot, with bounded retry and no secrets in logs.
- [ ] Re-run tests and existing CHUCK bridge tests.

### Task 3: LYNX gateway and UI
**Files:** `src/integrations/lynx-otp/pm-workspace.ts`, `src/integrations/lynx-otp/gateway.ts`, `src/features/pm-workspace/page.tsx`, relevant tests.
**Interfaces:** GET `/pm/pms`; POST `/pm/assign`; `canAssignPm` and `assignedPmName` in existing API.
- [ ] Add tests for role-only options and denied non-Baruch requests.
- [ ] Verify RED; implement authenticated API and view model.
- [ ] Add Assigned PM column and selector with clear success/pending feedback.
- [ ] Run LYNX role/OG/release-integrity tests.

### Task 4: Release validation
- [ ] Review merged PRs in CHUCK and LYNX; verify identical source to Cloudflare deployment.
- [ ] Run the additive D1 migration once immediately before compatible Worker release.
- [ ] Verify exact live PM-only dropdown, Baruch-only write access, and a consented real assignment DM.
- [ ] Report deployed version IDs and any remaining CI or Cloudflare build blockers.
