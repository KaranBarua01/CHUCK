# Chuck — /find-meeting modal (today by default)

## Behavior

- A new `/find-meeting` invocation **always** opens a new modal with **today's date in America/Chicago**. Prior user selections are not reused.
- The modal displays the resolved date, a **Change date** button, and a verified list of clients with meetings scheduled on that exact date (`actual_date`).
- No date input is required during normal use. Click **Change date** to reveal Slack's native calendar picker. Selecting a date clears the old client/prospect choices, shows a loading state, reads the complete published QFR/D1 snapshot for the new date, and refreshes the same modal.
- Client selection filters prospect companies to that client and date. Prospect selection filters individual meeting times/contacts/Response IDs.
- The final result is revalidated against QFR/D1 before sending the card privately to the requester's DM.
- Empty dates retain the **Change date** button and do not provide a submission button. Invalid dates and unverified QFR snapshots fail closed.
- Date changes never invoke Workers AI or tag anyone.

## Slack app setup required after deployment

1. In Chuck's Slack app configuration, create a slash command named `/find-meeting`.
2. Set **Request URL** to the existing deployed Chuck Automation Worker origin plus `/slack/commands`. Do not use the data-engine Worker.
3. Preserve the already-configured **Interactivity Request URL** at the same Worker origin plus `/slack/interactions`.
4. Save and reinstall/refresh Slack app permissions if Slack requires it. The command cannot work before registration and Worker deployment.
5. Slash command and modal interactions require valid Slack signing-secret verification. Do not send these requests to a public unsigned endpoint.

## Data and UX contract

- Primary source: current successful QFR-to-D1 snapshot in `CHUCK_DATA_DB`.
- Meeting date: `actual_date` in **CT**, including daylight-saving transitions.
- Safe limit: 100 rows per modal; no truncated client/prospect lists.
- Date switching preserves requester/team authorization and session expiry (15 minutes).
- Background fetches use a nonce to avoid restoring a prior date's options if requests complete out of order.
- Open modal promptly using the Slack `trigger_id`, then load rows asynchronously to avoid exceeding the trigger deadline.
- Slack app registration and production deployment are **not performed by this PR**.

## Tests

- Modal opens on CT today with a visible date and Change date button.
- Client dropdown shows only meetings for the default date.
- Clicking Change date reveals a calendar initialized to the selected date.
- Picking another date reloads clients and prospects without stale selections.
- A day with no meetings keeps the date control.
- Malformed calendar dates and cross-user interactions do not change the result.
- Existing Find Meeting actions continue to function.

## Optional ATL integration

No ATL mapping, table, tagging, or automatic escalation is added. Keep the separate Account → ATL table design for a future change.
