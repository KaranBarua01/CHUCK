// CHUCK Numeric Identity Stage 2 — internal QBO intake identity reader.
// Source QBO submission, approval and Slack IDs remain authoritative externally.
// This is identity resolution ONLY. It does not confer any authorization scope.

import { getMappingDb } from "../organization/store.js";

const clean = value => String(value ?? "").trim();

/** Returns canonical IDs and human display names for an existing CHUCK intake.
 *  NULL means the submission predates Stage 2 or has no recorded link.
 *  Do NOT turn this into a public endpoint or use it to authorize approvals.
 */
export async function readQboIntakeIdentityLink(env, submissionId) {
  const id = clean(submissionId);
  if (!id) return null;
  const db = getMappingDb(env);
  return (await db.prepare(`
    SELECT submission_id, response_id,
           client_id, client_name,
           sdr_user_id, sdr_name,
           atl_user_id, atl_name,
           tl_user_id, tl_name,
           client_resolution, sdr_resolution, atl_resolution, tl_resolution,
           recorded_at_utc, updated_at_utc
      FROM v_identity_qbo_intake_persisted
     WHERE submission_id = ? LIMIT 1
  `).bind(id).first()) ?? null;
}

/** Aggregated, non-PII reconciliation for canonical QBO submissions.
 *  Immutable pre-migration identities are preserved independently of intake tables.
 */
export async function readQboIntakeIdentityCoverage(env) {
  const db = getMappingDb(env);
  const summary = await db.prepare(`
    SELECT COUNT(*) AS linked,
           SUM(CASE WHEN client_id IS NULL THEN 1 ELSE 0 END) AS missing_client_id,
           SUM(CASE WHEN sdr_user_id IS NULL THEN 1 ELSE 0 END) AS missing_sdr_user_id,
           SUM(CASE WHEN atl_user_id IS NULL THEN 1 ELSE 0 END) AS missing_atl_user_id,
           SUM(CASE WHEN tl_user_id IS NULL THEN 1 ELSE 0 END) AS missing_tl_user_id
      FROM v_identity_qbo_intake_persisted
  `).first();
  const unlinked = await db.prepare(`
    SELECT COUNT(*) AS records
      FROM qbo_legacy_identity_evidence_v1 AS e
      LEFT JOIN v_identity_qbo_intake_persisted AS l
        ON l.submission_id=e.submission_id
     WHERE l.submission_id IS NULL
  `).first();
  return {
    linked: Number(summary?.linked ?? 0),
    missing_client_id: Number(summary?.missing_client_id ?? 0),
    missing_sdr_user_id: Number(summary?.missing_sdr_user_id ?? 0),
    missing_atl_user_id: Number(summary?.missing_atl_user_id ?? 0),
    missing_tl_user_id: Number(summary?.missing_tl_user_id ?? 0),
    legacy_unlinked: Number(unlinked?.records ?? 0)
  };
}
