// ======================================================
// CHUCK 3.3.0-alpha.2.5 - ADMIN AUDIT LOG
// ======================================================
// Audit events are always emitted to Cloudflare logs. When the existing
// CONVERSATION_STATE Durable Object namespace is available, a 30-day copy is
// stored there. Workers KV is deliberately not used for audit writes.
// ======================================================

import {
  writeRuntimeValue
} from "../infrastructure/durableRuntimeState.js";

const AUDIT_PREFIX = "audit:";
const AUDIT_TTL_SECONDS = 60 * 60 * 24 * 30;

export async function writeAuditLog(env, entry) {
  const timestamp = Date.now();
  const id = crypto.randomUUID();

  const safeEntry = {
    timestamp: new Date(timestamp).toISOString(),
    ...entry
  };

  console.log(
    "CHUCK_AUDIT",
    JSON.stringify(safeEntry)
  );

  try {
    await writeRuntimeValue(
      env,
      `${AUDIT_PREFIX}${timestamp}:${id}`,
      safeEntry,
      AUDIT_TTL_SECONDS
    );
  } catch (error) {
    // Observability log above remains the durable operational fallback.
    console.warn("Audit Durable Object write failed; log entry remains in observability:", error);
  }
}
