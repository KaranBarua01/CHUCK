# Chuck Control Room — Basic Website (Read-only v0.1)

## What you can see

This is a single simple **website page** showing the last verified state
of our Market Intelligence project. It lives in
\`phase2-market-intelligence/dashboard/index.html\`.

- Last tested builds and a filterable activity timeline.
- Source approval status, one synthetic cancelled job, and evidence count.
- API, Collector, Analyst and D1 *last observed / expected* states.
- Links to GitHub Actions, the Part 2 build log and the public health endpoint.
- The budget target, with **real spend shown as unknown**.

**This page displays a recorded snapshot, not live operational data.**
The snapshot is sourced from the previously verified operator D1 inspection
and GitHub Actions results. Nothing on this dashboard accesses private
research questions, tokens, D1 connections or billing.

## Open it right now — no setup

1. On GitHub, go to
   \`phase2-market-intelligence/dashboard/index.html\` on branch
   \`phase2/market-intelligence-collection\`.
2. Select **Raw** and save as \`index.html\`, or use GitHub's download option.
3. Double-click the file to open it in Chrome, Edge or another browser.

The HTML includes its last verified snapshot, so it works **offline**.

## Publish later (optional, not done)

The folder \`dashboard/\` is ready for static hosting such as a
Cloudflare Pages project. The files are just HTML and JSON; no build
step, npm packages, external analytics, or paid model are needed.

**Do not deploy publicly before deciding whether these internal
project milestones should be public.** A private dashboard should be
protected by authenticated access such as Cloudflare Access. The
static snapshot is informational; it does not require the operator
API secret, and that secret must never be copied into browser code.

The test workflow **does not deploy** these files. Cloudflare
Workers and D1 schemas remain unchanged.

## How refreshing works

- \`index.html\` contains an embedded verified snapshot for offline viewing.
- When **hosted** alongside \`status.json\`, clicking **Refresh snapshot**
  checks the same-origin JSON file only.
- The page can check that file every 60 seconds while open. This detects
  edits to the JSON file; it **does not** query GitHub, D1, Slack or Cloudflare.
- After a new verified build, update both the embedded snapshot in
  \`index.html\` and \`status.json\`. The CI regression test ensures the two
  match so the offline view never contradicts the hosted view.
- Do not write fake live numbers or unsupported uptime/latency claims.

## What must change before truly live monitoring

A separate, authenticated **read-only status service** would query
the dedicated Phase 2 D1 for non-sensitive counts (jobs, sources and
evidence), and a server-to-server GitHub integration would read Actions
status without exposing credentials. The public web page must not
directly hold \`MI_API_TOKEN\` or GitHub secrets.

We need an explicit hosting/security review and an approved release
before adding a live endpoint. Do not reactivate the research acceptance
window or collector just to power a dashboard.

## Project boundary

The basic page is on the **Part 2 development branch only**. Frozen
Part 1, Phase 1 Workers and main remain untouched. Opening it does not
collect data, store anything in Cloudflare, run a crawler or consume AI.

## Build status

This is **Dashboard Build 01**, a small off-track read-only interface,
not Part 2 source collection Build 03. Full validation: check the
\`Phase 2 Part 2 - Collection Development CI (No Deployment)\` GitHub run
for this commit; no test/deploy results should be claimed until passed.
