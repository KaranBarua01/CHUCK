// ======================================================
// CHUCK 3.9.11 / PHASE 1 - LIVE QFR TRUTH READER
// ======================================================

import {
  CHUCK_VERSION,
  getQfrConfig
} from "../../../config.js";

import {
  getQfrFileMetadata,
  downloadQfrWorkbook,
  testSharePointQfrConnection
} from "../../../integrations/sharepoint/graph.js";

import {
  parseTruthWorkbook
} from "./workbook.js";

import { auditTruthSnapshot } from "../../truth/quality/quality.js";
import {loadD1AnalysisSnapshot} from '../../db/qbo/operationalReader.js';

import {
  TRUTH_CACHE_SCHEMA,
  getMemoryTruth,
  setMemoryTruth,
  isUsableTruthSnapshot,
  readTruthFromDurableCache,
  readTruthFromKv,
  writeTruthToDurableCache
} from "./cache.js";

export async function getTruthSnapshot(env, options = {}) {
  // Once the D1-only cutover is explicitly activated, deterministic planners
  // read the same qbo_records canonical table as operational analytics, and
  // cannot silently fall back to an obsolete workbook snapshot.
  if(String(env?.CHUCK_QBO_DB_PRIMARY_ENABLED||'').toLowerCase()==='true' &&
     !env?.__CHUCK_TEST_TRUTH_SNAPSHOT){
    const snapshot=await loadD1AnalysisSnapshot(env,{});
    const stamp=Date.now();
    // The retired QFR import timestamp is provenance, not D1 freshness.
    // Derive the existing snapshot watermark from the live rows already read.
    const lastModified=(snapshot.allRecords||[]).reduce((latest,r)=>{
      const value=String(r.updatedAt||'');
      return value>latest?value:latest;
    },'');
    return {
      ...snapshot,version:CHUCK_VERSION,loadedAt:stamp,checkedAt:stamp,
      cacheSource:'d1-canonical-primary',
      eTag:'D1:'+String(snapshot?.counts?.responseIds||0)+':'+lastModified,
      metadata:{...snapshot.metadata,lastModified,sourceAuthority:'CHUCK_DATA_DB/qbo_records'}
    };
  }
  // Read-only release-test seam: mock only the external SharePoint boundary.
  // It is unreachable in production unless a caller deliberately supplies the
  // private in-memory test object; no runtime environment variable enables it.
  if (env && typeof env.__CHUCK_TEST_TRUTH_SNAPSHOT === "object") {
    return { ...env.__CHUCK_TEST_TRUTH_SNAPSHOT, cacheSource: "test-fixture" };
  }

  const config = getQfrConfig(env);
  const now = Date.now();
  const forceRefresh = options.forceRefresh === true;
  const memory = getMemoryTruth();

  // Latency-sensitive callers (notably Slack file-upload continuations) can
  // explicitly forbid a live SharePoint download/workbook parse. Cached truth
  // remains a safe fallback, but a cache miss fails closed instead of burning
  // the request-pipeline CPU budget.
  if (options.cacheOnly === true) {
    const memoryAge = snapshotAgeMs(memory, now);
    if (
      isUsableTruthSnapshot(memory) &&
      memoryAge <= config.cacheTtlSeconds * 1000
    ) {
      return {
        ...memory,
        cacheSource: "memory-cache-only"
      };
    }

    let persisted = await readTruthFromDurableCache(env);
    let cacheSource = "durable-object-cache-only";
    if (!persisted) {
      persisted = await readTruthFromKv(env);
      cacheSource = "kv-cache-only";
    }

    const persistedAge = snapshotAgeMs(persisted, now);
    if (
      isUsableTruthSnapshot(persisted) &&
      persistedAge <= config.cacheTtlSeconds * 1000
    ) {
      const restored = {
        ...persisted,
        checkedAt: Number(persisted.checkedAt || persisted.loadedAt || now)
      };
      setMemoryTruth(restored);
      return {
        ...restored,
        cacheSource
      };
    }

    throw new Error(
      "Cached QFR truth is unavailable or expired. Refresh QFR before retrying this latency-sensitive operation."
    );
  }

  if (
    !forceRefresh &&
    isUsableTruthSnapshot(memory) &&
    now - Number(memory.checkedAt || 0) < config.cacheCheckSeconds * 1000
  ) {
    return {
      ...memory,
      cacheSource: "memory"
    };
  }

  if (!forceRefresh && !isUsableTruthSnapshot(memory)) {
    let persisted = await readTruthFromDurableCache(env);
    let cacheSource = "durable-object-fast";
    if (!persisted) {
      persisted = await readTruthFromKv(env);
      cacheSource = "kv-fast";
    }
    const persistedCheckedAt = Number(persisted?.checkedAt || persisted?.loadedAt || 0);
    if (
      persisted &&
      persistedCheckedAt > 0 &&
      now - persistedCheckedAt < config.cacheCheckSeconds * 1000
    ) {
      const restored = { ...persisted, checkedAt: persistedCheckedAt };
      setMemoryTruth(restored);
      return { ...restored, cacheSource };
    }
  }

  const metadata = await getQfrFileMetadata(env);
  const eTag = String(metadata?.eTag || "");

  if (
    !forceRefresh &&
    isUsableTruthSnapshot(memory, eTag)
  ) {
    const refreshed = {
      ...memory,
      checkedAt: now,
      metadata: compactMetadata(metadata)
    };
    setMemoryTruth(refreshed);
    return {
      ...refreshed,
      cacheSource: "memory-etag"
    };
  }

  if (!forceRefresh && !isUsableTruthSnapshot(memory)) {
    let persisted = await readTruthFromDurableCache(env, eTag);
    let cacheSource = "durable-object";

    if (!persisted) {
      persisted = await readTruthFromKv(env, eTag);
      cacheSource = "kv";
      if (persisted) {
        await writeTruthToDurableCache(env, persisted, config.cacheTtlSeconds);
      }
    }

    if (persisted) {
      const restored = {
        ...persisted,
        checkedAt: now,
        metadata: compactMetadata(metadata)
      };
      setMemoryTruth(restored);
      return {
        ...restored,
        cacheSource
      };
    }
  }

  const bytes = await downloadQfrWorkbook(env, metadata);
  const parsed = parseTruthWorkbook(bytes, config);
  const snapshot = {
    version: CHUCK_VERSION,
    truthVersion: 7,
    cacheSchema: TRUTH_CACHE_SCHEMA,
    eTag,
    checkedAt: now,
    loadedAt: now,
    metadata: compactMetadata(metadata),
    ...parsed
  };

  if (!isUsableTruthSnapshot(snapshot, eTag)) {
    throw new Error(
      "The QFR workbook parsed, but the resulting Truth Layer failed schema validation. Chuck refused to cache or analyse it."
    );
  }

  setMemoryTruth(snapshot);
  await writeTruthToDurableCache(env, snapshot, config.cacheTtlSeconds);

  return {
    ...snapshot,
    cacheSource: "live-workbook"
  };
}

export async function getTruthDiagnostics(env, options = {}) {
  const connection=String(env?.CHUCK_QBO_DB_PRIMARY_ENABLED||'').toLowerCase()==='true'
    ?{connected:true,provider:'Cloudflare D1',source:'CHUCK_DATA_DB/qbo_records'}
    :await testSharePointQfrConnection(env);

  try {
    const snapshot = await getTruthSnapshot(env, options);
    const quality = auditTruthSnapshot(snapshot, { maxAgeMs: getQfrConfig(env).cacheTtlSeconds * 1000 });
    return {
      ...connection,
      truth: {
        success: true,
        truthVersion: snapshot.truthVersion,
        cacheSchema: snapshot.cacheSchema,
        cacheSource: snapshot.cacheSource,
        meetings: snapshot.counts.meetingRows,
        approvedMeetingQbos: snapshot.counts.approvedMeetingQbos,
        ndaQbos: snapshot.counts.ndaQbos,
        rfqQbos: snapshot.counts.rfqQbos,
        totalEligibleQbos: snapshot.counts.totalEligibleQbos,
        callSummaries: snapshot.counts.callSummaries,
        accounts: snapshot.accounts.length,
        people: snapshot.people.length,
        loadedAt: new Date(snapshot.loadedAt).toISOString(),
        eTag: snapshot.eTag,
        currentTeamLead: snapshot.organization?.currentTeamLead?.name || "",
        quality: {
          status: quality.status,
          errors: quality.errors.length,
          warnings: quality.warnings.length,
          info: quality.info.length,
          mappingCoverage: quality.mappingCoverage,
          identityIntegrity: quality.identityIntegrity,
          timezoneIntegrity: quality.timezoneIntegrity,
          statusConsistency: quality.statusConsistency,
          capacityConflicts: quality.capacityConflicts.length,
          operationalSnapshotFreshness: quality.operationalSnapshotFreshness
        }
      }
    };
  } catch (error) {
    return {
      ...connection,
      truth: {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    };
  }
}

function snapshotAgeMs(snapshot, now = Date.now()) {
  if (!snapshot || typeof snapshot !== "object") return Number.POSITIVE_INFINITY;
  const stamp = Number(snapshot.checkedAt || snapshot.loadedAt || 0);
  if (!Number.isFinite(stamp) || stamp <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(0, Number(now) - stamp);
}

function compactMetadata(metadata) {
  return {
    id: metadata?.id || "",
    name: metadata?.name || "",
    size: Number(metadata?.size || 0),
    eTag: metadata?.eTag || "",
    lastModified: metadata?.lastModifiedDateTime || "",
    driveId: metadata?.parentReference?.driveId || ""
  };
}
