// ======================================================
// CHUCK 3.9.93ph1 - CLEANER QFR-ONLY PREPARATION
// ======================================================
// Cleaner preparation must stay lightweight on Slack's request-pipeline CPU
// budget. The compact D1 mapping mirror is the fast path; cached QFR truth is
// a fail-closed compatibility fallback. This path must never download/parse
// the live QFR workbook inline with a Cleaner file upload.
// ======================================================

import { getTruthSnapshot } from "../../../brains/truth/reader.js";
import { resolveActorContext } from "../../../identity/actorContext.js";

export async function getCleanerPreparationSnapshot({ context, truthSnapshot = null } = {}) {
  if (!context?.env) throw new Error("Cleaner preparation requires Slack context/env.");

  const memberId = clean(context.userId || context.actorId || "");

  // Explicit snapshots are used by deterministic tests/callers and preserve
  // the original QFR-only resolution semantics.
  if (truthSnapshot) {
    return preparationFromTruth(truthSnapshot, memberId, "provided-truth");
  }

  // Fast path: Cleaner only needs requester identity + COE account names.
  // Query those rows directly instead of materializing the full QFR workbook.
  const numericMode = String(context.env.CHUCK_NUMERIC_ID_CLEANER_ENABLED || "").toLowerCase() === "true";
  // In numeric mode, stale QFR cache must never authorize a currently revoked
  // client assignment. The canonical D1 directory must resolve successfully.
  const d1Scope = numericMode
    ? await resolveCleanerD1Scope(context.env, memberId)
    : await resolveCleanerD1Scope(context.env, memberId).catch(error => {
        console.warn("Cleaner compact D1 mapping lookup unavailable; trying cached QFR truth:", error);
        return null;
      });
  if (d1Scope?.clients?.length) {
    return {
      requesterName: d1Scope.requesterName,
      requesterUserId: d1Scope.requesterUserId ?? null,
      clientOptions: d1Scope.clientOptions || [],
      clients: d1Scope.clients,
      workbookNames: [],
      qfrCacheSource: numericMode ? "d1-verified-numeric-directory" : "d1-mapping-fast"
    };
  }
  if (numericMode) {
    throw new Error("Cleaner requires an active verified COE account assignment in the canonical User/Client directory.");
  }

  // Compatibility fallback only. cacheOnly prevents a cold/stale request from
  // downloading and parsing the full QFR workbook inside chuck-automation.
  const truth = await getTruthSnapshot(context.env, { cacheOnly: true });
  return preparationFromTruth(truth, memberId, truth?.cacheSource || "cached-truth");
}

export async function resolveCleanerD1Scope(env, slackMemberId) {
  const memberId = clean(slackMemberId);
  if (!memberId) return null;

  const db = env?.CHUCK_DATA_DB;
  if (!db || typeof db.prepare !== "function") return null;

  const numericMode = String(env?.CHUCK_NUMERIC_ID_CLEANER_ENABLED || "").toLowerCase() === "true";
  const canonicalMode = numericMode &&
    (String(env?.CHUCK_CANONICAL_COE_SCOPE_ENABLED || "").toLowerCase() === "true" ||
     String(env?.CHUCK_CANONICAL_OPS_READS_ENABLED || "").toLowerCase() === "true");
  const statement = canonicalMode
    ? db.prepare(`
      SELECT account, requester_name, user_id AS requester_user_id, client_id
        FROM v_canonical_coe_scope_current
       WHERE slack_member_id=?
       ORDER BY account COLLATE NOCASE ASC
    `)
    : numericMode
    ? db.prepare(`
      SELECT a.account, p.name AS requester_name, u.user_id AS requester_user_id,
             c.client_id
        FROM account_team_mapping a
        JOIN org_people p ON p.member_id=a.coe_member_id AND p.active=1
        JOIN user_registry u ON u.slack_member_id=p.member_id
        JOIN client_registry c ON c.account_key=a.account
       WHERE a.active=1 AND a.coe_member_id=? AND p.member_id=?
       ORDER BY a.account COLLATE NOCASE ASC
    `)
    : db.prepare(`
      SELECT a.account,
        (SELECT p.name FROM org_people p WHERE p.member_id=? AND p.active=1 LIMIT 1) AS requester_name
        FROM account_team_mapping a
       WHERE a.active=1 AND a.coe_member_id=?
       ORDER BY a.account COLLATE NOCASE ASC
    `);
  const result = await statement.bind(...(canonicalMode ? [memberId] : [memberId, memberId])).all();

  const rows = Array.isArray(result) ? result : (result?.results || []);
  const clients = uniqueSorted(rows.map(row => row?.account));
  if (!clients.length) return null;

  return {
    requesterName: clean(rows.find(row => clean(row?.requester_name))?.requester_name) || memberId,
    requesterUserId: numericMode ? Number(rows[0]?.requester_user_id) || null : null,
    clientOptions: numericMode ? rows.map(row => ({
      name: clean(row.account),
      clientId: Number(row.client_id)
    })) : [],
    clients
  };
}

export function resolveCleanerQfrScope(snapshot, slackMemberId) {
  const actor = resolveActorContext(snapshot, slackMemberId);
  if (!actor?.known) {
    throw new Error(`Slack requester ${clean(slackMemberId) || "unknown"} is not mapped in QFR Mapping.`);
  }

  const clients = uniqueSorted(actor.coeAccounts || []);
  if (!clients.length) {
    throw new Error(
      `QFR Mapping does not currently assign any COE Accounts to ${actor.name || actor.memberId}. Cleaner will not accept a free-text Client.`
    );
  }

  return {
    requesterName: clean(actor.roleNames?.COE?.[0]) || clean(actor.name) || clean(actor.sdrName) || clean(actor.memberId),
    clients,
    actor
  };
}

function preparationFromTruth(truth, memberId, cacheSource) {
  const scope = resolveCleanerQfrScope(truth, memberId);
  return {
    requesterName: scope.requesterName,
    clients: scope.clients,
    // Compatibility only. DB-direct Cleaner no longer consults Bridge workbook
    // history when allocating output names.
    workbookNames: [],
    qfrCacheSource: cacheSource
  };
}

function uniqueSorted(values) {
  return [...new Set((values || []).map(value => clean(value)).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
}

function clean(value) {
  return String(value ?? "").trim();
}
