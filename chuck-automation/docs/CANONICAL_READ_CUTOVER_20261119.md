# CAN final organizational read cutover — evidence and release gate
Date: 2026-11-19

## Production parity verified before rollout
- Canonical `org_people` profile/manager mismatch count: **0** of 44 operational employees.
- Canonical Client registry active/account-key mismatch count: **0** of 56 clients.
- Fully verified COE current scope: **51 legacy / 51 canonical**, exact identity match.
- Canonical QBO current evidence: **2,043 rows / 2,043 unique Response IDs** (matches existing).
- CHUCK current booked/actual date **2026-11-19**: **0** email candidate differences.
- Historical QBO email candidate differences: **486**, comprising current role email matches to 431 ATL, 51 TL, 2 COE and 2 COE_ATL, which should **not be considered recorded SDR identities**. Prior source emails and recorded intake SDR IDs remain unchanged. This is a known semantic correction to current candidate attribution, not a historical rewrite.
- Legacy SDR mapping count **30** vs canonical verified hierarchy **29**: one legacy row belongs to a non-SDR COE ATL and was excluded from SDR authorization.
- Authorized SAGI/Admin display uses `v_canonical_admin_account_display_only` and independent `sagi_legacy_source_settings`; all 56 source configuration entries have exact parity. SAGI calling data and ATL/TL rules unchanged.

## Operational release
- `CHUCK_CANONICAL_OPS_READS_ENABLED=true` in Automation only after Cloudflare regression Build success.
- `CHUCK_CANONICAL_OPS_WRITES_ENABLED=true` is released separately and must pass real SQLite transactional tests.
- `CHUCK_CANONICAL_COE_SCOPE_ENABLED=true` remains active in both Workers.
- LYNX uses independent canonical Admin organization queries under the same verified grant and Super Admin allowlists; full-admin write flags remain unchanged.

## Unresolved evidence and table retirement blocker
- 14 owner source placeholders are not employees; 16 references use an unverified external Slack-format ID. Preserve their exact source values as review-only evidence; grant no permission.
- 358 historical QBO records under 43 unmatched account labels remain reviewable through evidence queue. Do not merge companies by name alone.
- Do not drop the three legacy source tables until source-write consumers are retired and 30+ D1 views/triggers are replaced and verified. Database and Worker rollback are separate. Avoid fabricated account/employee identities.
- A production smoke must use actual authorized user interactions; never create dummy production QBO or Cleaner records.

## Safety
No SAGI mapping or call-data change, no Super Admin grant change, no original QBO response identifier change, and no source historical record overwrite.