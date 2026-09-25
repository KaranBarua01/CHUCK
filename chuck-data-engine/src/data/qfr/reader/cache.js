import { auditTruthSnapshot } from "../../truth/quality/quality.js";
import {
  deleteRuntimeValue,
  hasDurableRuntimeState,
  readRuntimeValue,
  writeRuntimeValue
} from "../../../infrastructure/durableRuntimeState.js";

// ======================================================
// CHUCK 3.9.11 / PHASE 1 - WORKBOOK-NATIVE TRUTH SNAPSHOT CACHE
// ======================================================
// Cache keys are schema-versioned. A deployment never reuses a snapshot
// produced by an older parser merely because the workbook eTag is unchanged.
// This prevents structurally valid counts with missing/obsolete date fields.
// ======================================================

export const TRUTH_CACHE_SCHEMA = "phase1-truth-v8-workbook-native";
const SNAPSHOT_KEY = `chuck:v3.1:truth:snapshot:${TRUTH_CACHE_SCHEMA}`;
const DURABLE_SNAPSHOT_KEY = `truth-snapshot:${TRUTH_CACHE_SCHEMA}`;
const MAX_DURABLE_TRUTH_BYTES = 700_000;
let memory = null;

export function getMemoryTruth() {
  return memory;
}

export function setMemoryTruth(snapshot) {
  memory = snapshot;
}

export function isUsableTruthSnapshot(snapshot, expectedETag = "") {
  if (!snapshot || typeof snapshot !== "object") return false;
  if (snapshot.cacheSchema !== TRUTH_CACHE_SCHEMA) return false;
  if (expectedETag && String(snapshot.eTag || "") !== String(expectedETag)) return false;
  if (!Array.isArray(snapshot.meetings)) return false;
  if (!Array.isArray(snapshot.qbos)) return false;
  if (!Array.isArray(snapshot.nonMeetingQbos)) return false;
  if (!snapshot.counts || typeof snapshot.counts !== "object") return false;
  if (!snapshot.organization || !Array.isArray(snapshot.organization.actors)) return false;
  if (!snapshot.organization.byMemberId || typeof snapshot.organization.byMemberId !== "object") return false;
  if (!snapshot.organization.accountOwnership || typeof snapshot.organization.accountOwnership !== "object") return false;

  const expectedTotal =
    Number(snapshot.counts.approvedMeetingQbos || 0) +
    Number(snapshot.counts.ndaQbos || 0) +
    Number(snapshot.counts.rfqQbos || 0);

  if (expectedTotal !== Number(snapshot.counts.totalEligibleQbos || 0)) return false;
  if (snapshot.qbos.length !== Number(snapshot.counts.totalEligibleQbos || 0)) return false;

  const allRecords = Array.isArray(snapshot.allRecords)
    ? snapshot.allRecords
    : [...snapshot.meetings, ...snapshot.nonMeetingQbos];

  const responseIds = allRecords.map(record => String(record?.responseId || "").trim());
  if (responseIds.some(value => !value)) return false;
  if (new Set(responseIds).size !== responseIds.length) return false;
  if (allRecords.some(record => String(record.id || "") !== String(record.responseId || ""))) return false;

  const quality = auditTruthSnapshot(snapshot);
  return quality.errors.length === 0;
}

export async function readTruthFromDurableCache(env, expectedETag = "") {
  if (!hasDurableRuntimeState(env)) return null;

  try {
    const snapshot = await readRuntimeValue(env, DURABLE_SNAPSHOT_KEY);
    return isUsableTruthSnapshot(snapshot, expectedETag) ? snapshot : null;
  } catch (error) {
    console.warn("Chuck 3.3.0-alpha.2.5 truth Durable Object read failed:", error);
    return null;
  }
}

// KV is the large-snapshot tier. Durable Object values remain the fast tier
// only for snapshots small enough to avoid SQLite payload limits.
export async function readTruthFromKv(env, expectedETag = "") {
  const kv = getKv(env);
  if (!kv) return null;

  try {
    const snapshot = await kv.get(SNAPSHOT_KEY, { type: "json" });
    return isUsableTruthSnapshot(snapshot, expectedETag) ? snapshot : null;
  } catch (error) {
    console.warn("Chuck truth KV read failed:", error);
    return null;
  }
}

export async function writeTruthToDurableCache(env, snapshot, ttlSeconds) {
  const safeSnapshot = sanitizeSnapshotForKv({
    ...snapshot,
    cacheSchema: TRUTH_CACHE_SCHEMA
  });
  const ttl = Math.max(300, Number(ttlSeconds || 3600));
  const bytes = serializedBytes(safeSnapshot);

  // Persist a large-safe copy first. This is intentionally independent from
  // the Durable Object write so SQLITE_TOOBIG can never make Truth persistence
  // all-or-nothing.
  const kvWritten = await writeTruthToKv(env, safeSnapshot, ttl);

  if (!hasDurableRuntimeState(env)) return kvWritten;
  if (bytes > MAX_DURABLE_TRUTH_BYTES) {
    console.warn(`Chuck Truth snapshot ${bytes} bytes exceeds Durable Object safe limit; persisted to KV only.`);
    return kvWritten;
  }

  try {
    const durableWritten = await writeRuntimeValue(
      env,
      DURABLE_SNAPSHOT_KEY,
      safeSnapshot,
      ttl
    );
    return Boolean(durableWritten || kvWritten);
  } catch (error) {
    console.warn("Chuck Truth Durable Object write failed; KV/memory cache remains active:", error);
    return kvWritten;
  }
}

async function writeTruthToKv(env, snapshot, ttlSeconds) {
  const kv = getKv(env);
  if (!kv || typeof kv.put !== "function") return false;
  try {
    await kv.put(SNAPSHOT_KEY, JSON.stringify(snapshot), {
      expirationTtl: Math.max(300, Number(ttlSeconds || 3600))
    });
    return true;
  } catch (error) {
    console.warn("Chuck Truth KV write failed; memory cache remains active:", error);
    return false;
  }
}

export async function clearTruthCache(env) {
  memory = null;

  if (hasDurableRuntimeState(env)) {
    try {
      await deleteRuntimeValue(env, DURABLE_SNAPSHOT_KEY);
    } catch (error) {
      console.warn("Chuck 3.3.0-alpha.2.5 truth Durable Object clear failed:", error);
    }
  }

  // Do not synchronously delete the KV copy here. Cache keys are schema-versioned,
  // so a stale value becomes unusable automatically when the schema changes.
}

export function clearTruthMemoryForTests() {
  memory = null;
}

function sanitizeSnapshotForKv(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return snapshot;

  return {
    ...snapshot,
    meetings: sanitizeRecords(snapshot.meetings),
    nonMeetingQbos: sanitizeRecords(snapshot.nonMeetingQbos),
    qbos: sanitizeRecords(snapshot.qbos),
    allRecords: sanitizeRecords(snapshot.allRecords),
    people: sanitizePeople(snapshot.people),
    organization: sanitizeOrganization(snapshot.organization),
    mappings: sanitizeMappings(snapshot.mappings)
  };
}

function sanitizeRecords(records) {
  return (Array.isArray(records) ? records : []).map(record => {
    const safe = { ...record };

    delete safe.email;
    delete safe.prospectEmail;
    delete safe.phoneNumber;
    delete safe.callRecording;
    delete safe.istDateTime;
    delete safe.cstDateTime;

    return safe;
  });
}

function sanitizePeople(people) {
  return (Array.isArray(people) ? people : []).map(person => {
    const safe = { ...person };
    delete safe.email;
    delete safe.atlEmail;
    delete safe.tlEmail;
    return safe;
  });
}

function sanitizeMappings(mappings) {
  if (!mappings || typeof mappings !== "object") return mappings;

  return {
    ...mappings,
    people: sanitizePeople(mappings.people),
    organization: sanitizeOrganization(mappings.organization)
  };
}

function sanitizeOrganization(organization) {
  if (!organization || typeof organization !== "object") return organization;
  const actors = (Array.isArray(organization.actors) ? organization.actors : []).map(actor => {
    const safe = { ...actor };
    delete safe.email;
    return safe;
  });

  return {
    ...organization,
    actors,
    byMemberId: Object.fromEntries(actors.filter(actor => actor.memberId).map(actor => [actor.memberId, actor]))
  };
}

function serializedBytes(value) {
  try { return new TextEncoder().encode(JSON.stringify(value)).byteLength; }
  catch { return Number.POSITIVE_INFINITY; }
}

function getKv(env) {
  return env?.CHUCK_CACHE || env?.MICROSOFT_AUTH || null;
}
