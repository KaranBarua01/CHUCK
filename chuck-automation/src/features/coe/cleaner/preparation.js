// ======================================================
// CHUCK 3.9.93ph1 - CLEANER QFR-ONLY PREPARATION
// ======================================================
// Active Cleaner preparation intentionally depends only on QFR identity/account
// mapping. Historical workbook handoff state is not part of the Cleaner runtime path.
// ======================================================

import { getTruthSnapshot } from "../../../brains/truth/reader.js";
import { resolveActorContext } from "../../../identity/actorContext.js";

export async function getCleanerPreparationSnapshot({ context, truthSnapshot = null } = {}) {
  if (!context?.env) throw new Error("Cleaner preparation requires Slack context/env.");
  const truth = truthSnapshot || await getTruthSnapshot(context.env);
  const scope = resolveCleanerQfrScope(truth, context.userId || context.actorId || "");
  return {
    requesterName: scope.requesterName,
    clients: scope.clients,
    // Compatibility only. DB-direct Cleaner no longer consults Bridge workbook
    // history when allocating output names.
    workbookNames: [],
    qfrCacheSource: truth?.cacheSource || ""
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

function uniqueSorted(values) {
  return [...new Set((values || []).map(value => clean(value)).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
}

function clean(value) {
  return String(value ?? "").trim();
}
