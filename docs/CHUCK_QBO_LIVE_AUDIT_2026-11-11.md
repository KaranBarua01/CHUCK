# CHUCK live D1 QBO audit — 2026-11-11

**Database:** injcoedb, bound only inside CHUCK as CHUCK_DATA_DB.  
**Method:** temporary CHUCK-local development Worker with remote D1 binding; no production Worker deployed; only fixed SELECT statements.  
**Evidence:** [first successful live QBO audit](https://github.com/KaranBarua01/CHUCK/actions/runs/43006285498), [successful historical-date and approval check](https://github.com/KaranBarua01/CHUCK/actions/runs/43006671000), [successful date-recovery check](https://github.com/KaranBarua01/CHUCK/actions/runs/43007127616).  
**Captured as of:** 2026-11-11. The latest successful QFR refresh was 2026-11-10 15:37:22 UTC.
**Privacy:** logs contain schema names and anonymous counts only. No employee/client names, contact information, recordings or call-summary contents were returned.

## Verified QBO table aggregates

| Measure | Count |
|---|---:|
| qbo_records rows / distinct Response IDs | 1,942 / 1,942 |
| Meeting submissions | 1,530 |
| Approved Meeting submissions | 1,515 |
| Rejected Meeting submissions (approved=No) | 6 |
| Pending Meeting approvals (approved blank) | 9 |
| NDAs | 198 |
| RFQs | 214 |
| **Eligible QBOs (= approved Meetings + NDA + RFQ)** | **1,927** |
| Missing SDR email | 145 |
| Missing account | 6 |
| Missing ATL | 1,182 |
| Missing TL | 102 |
| Missing call summary | 1,302 |
| No Show/Rescheduled overlap | 32 |
| Future-dated No Show | 3 |
| Empty/missing achievement_date | 1,182 |
| Missing achievement dates: Meetings | 890 |
| Missing achievement dates: NDA/RFQ | 292 |
| Rows with HISTORICAL_* refresh_run_id | 1,182 |
| **Of undated achievement rows, populated booked_date** | **1,182** |
| Missing both achievement and booked date, but populated actual_date | 0 |
| Missing all three relevant dates | 0 |
| Missing email among historical rows | 145 |

Historical booked-date range: **2024-11-22 through 2026-09-18**. This suggests recoverable historical time-series coverage, but validate date formats, imported semantics and historical ownership first. The exact overlap of missing ATL and historical records was **not** computed; do not infer it merely from equal aggregate counts.

## Dated source-month production (achievement_date only)

| Month | All dated records | Approved Meeting QBOs | NDA | RFQ | Eligible QBO |
|---|---:|---:|---:|---:|---:|
| 2026-07 | 22 | 22 | 0 | 0 | 22 |
| 2026-08 | 207 | 169 | 10 | 25 | 204 |
| 2026-09 | 213 | 171 | 14 | 26 | 211 |
| 2026-10 | 254 | 211 | 14 | 20 | 245 |
| 2026-11 (through Nov 10) | 64 | 52 | 8 | 3 | 63 |

The monthly table accounts for **760** dated source records and **745** eligible dated QBOs. The other **1,182** historical rows have null/blank achievement_date but nonblank booked_date.

Latest successful refresh: **758** publication records (638 meetings, 120 nonmeetings), 4 inserted, 754 updated, 0 failed. The D1 table also preserves historical rows. Do not confuse the current QFR snapshot size with all-history stored records.

Directory table sizes: org_people **41**, sdr_reporting_mapping **29**, account_team_mapping **52**. Size is not equal to verified reporting/ownership coverage.

## Implications for SDR Insights

1. The user-confirmed business rule is **eligible QBO = Approved Meeting + NDA + RFQ**. A Meeting submission with Approved=No is rejected; blank is pending; neither is an achieved Meeting QBO.
2. **Achievement production and scheduled/executed meeting activity are separate dimensions.** QBO pace uses achievement_date (with a separately validated booked_date fallback for legacy rows). Meeting-schedule and outcome views use actual_date. For NDA/RFQ, the user confirmed booked and actual are the received date.
3. Historical missing achievement_date is **potentially recoverable without mutating D1** using a read-time expression such as COALESCE(NULLIF(q.achievement_date,''),NULLIF(q.booked_date,'')), but validate legacy booked_date format and the creation/approval semantics. Do not silently blend unverified historical rows into official pace.
4. Historical ATL/TL credit remains with the historical owner, not today's team. Effective-dated mappings are required where the record lacks historical owner. Do not attribute 145 historical records with no SDR email by guessing from client ownership.
5. Approval and attendance anomalies (6 rejected, 9 pending, 32 overlaps, 3 future No Shows) require explicit status semantics/reconciliation. Never conflate approval with attendance or cancellation with No Show.
6. Access control remains unimplemented. A password-free SDR landing page cannot grant per-user private-record rights; those rights require a validated server session and scopes. Any cross-cluster comparison must enforce **aggregate-only** disclosure to ATLs outside their own cluster.

## No permanent changes from the inspection

The temporary remote development binding was invoked from a private GitHub Actions runner and terminated at the end of the job. No D1 rows were modified and no production Worker was deployed. The read-only audit module remains in draft CHUCK PR #71, default-disabled until owner-reviewed. Live-data dashboard APIs and LYNX role authorization are separate pending work.
