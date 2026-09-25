// ======================================================
// CHUCK 3.9.5 - CLEANER TIMEZONE AUTHORITY LOADER
// ======================================================
// Primary update channel: SharePoint 1_General/Timezone_Mapping.xlsx
// Runtime safety authority: the exact supplied InsideJob chart bundled with
// the release. A SharePoint outage, missing file, stale/incomplete workbook or
// invalid sheet must NEVER turn every contact into the final CST fallback.
// ======================================================

import { read, utils } from "xlsx";
import { downloadSharePointFileByPath } from "../../../integrations/sharepoint/fileByPath.js";
import {
  BUILTIN_TIMEZONE_ROWS,
  TIMEZONE_AUTHORITY_ROW_COUNT,
  TIMEZONE_AUTHORITY_SENTINELS,
  TIMEZONE_AUTHORITY_SHA256,
  TIMEZONE_AUTHORITY_VERSION
} from "./timezoneAuthority.js";

let cache = null;
const CACHE_MS = 5 * 60 * 1000;

export async function loadCleanerTimezoneMapping(env = {}, { forceRefresh = false } = {}) {
  const config = getCleanerTimezoneConfig(env);

  // 3.9.5: "disabled" means skip the remote copy, not destroy the authoritative
  // mapping. The bundled chart remains available so valid geography resolves.
  if (!config.enabled) {
    return bundledAuthority(
      "Remote timezone mapping disabled; using the bundled InsideJob timezone authority."
    );
  }

  const now = Date.now();
  if (!forceRefresh && cache && cache.key === config.cacheKey && now - cache.loadedAt < CACHE_MS) {
    return cache.value;
  }

  try {
    const { bytes, metadata } = await downloadSharePointFileByPath(env, {
      siteId: config.siteId,
      filePath: config.filePath
    });

    const workbook = read(bytes, {
      type: "array",
      cellDates: false,
      cellNF: false,
      cellText: false,
      raw: true
    });

    const sheetName = selectSheet(workbook, config.sheetName);
    if (!sheetName) throw new Error("Timezone mapping workbook has no readable worksheet.");

    const rows = utils.sheet_to_json(workbook.Sheets[sheetName], {
      header: 1,
      raw: true,
      defval: "",
      blankrows: false
    });

    validateTimezoneRows(rows);
    const inspection = inspectTimezoneAuthorityRows(rows);

    // The previous generated workbook omitted chart rows whose S.No was blank
    // (including Jacksonville, Florida). 3.9.5 refuses any remote copy that is
    // incomplete or fails sentinel values and falls back to the bundled chart.
    if (!inspection.complete) {
      const value = bundledAuthority(
        `Remote timezone workbook rejected as incomplete/stale: ${inspection.reason}. ` +
        `Using bundled ${TIMEZONE_AUTHORITY_VERSION} authority instead.`,
        {
          remoteName: metadata?.name || config.filePath,
          remoteETag: metadata?.eTag || "",
          remoteLastModifiedDateTime: metadata?.lastModifiedDateTime || "",
          remoteRowCount: inspection.dataRowCount,
          remoteSentinelsPassed: inspection.sentinelsPassed
        }
      );
      cache = { key: config.cacheKey, loadedAt: now, value };
      return value;
    }

    const value = {
      rows,
      source: `${metadata?.name || config.filePath} / ${sheetName}`,
      authoritySource: "sharepoint_validated",
      warning: "",
      metadata: {
        name: metadata?.name || "",
        eTag: metadata?.eTag || "",
        lastModifiedDateTime: metadata?.lastModifiedDateTime || "",
        rowCount: inspection.dataRowCount,
        sentinelsPassed: inspection.sentinelsPassed,
        bundledAuthorityVersion: TIMEZONE_AUTHORITY_VERSION,
        bundledAuthoritySha256: TIMEZONE_AUTHORITY_SHA256
      }
    };

    cache = { key: config.cacheKey, loadedAt: now, value };
    return value;
  } catch (error) {
    // 3.9.5 root-cause fix: the old fallback returned rows:[], so every contact
    // fell through to CST. We now fall back to the bundled authoritative chart,
    // while CST remains only the final per-row fallback after chart lookup.
    const warning = `Remote timezone mapping unavailable; using bundled InsideJob timezone authority. ${safeMessage(error)}`;
    const value = bundledAuthority(warning);
    cache = { key: config.cacheKey, loadedAt: now, value };
    return value;
  }
}

export function inspectTimezoneAuthorityRows(rows) {
  try {
    validateTimezoneRows(rows);
  } catch (error) {
    return {
      complete: false,
      reason: safeMessage(error),
      dataRowCount: Math.max(0, Array.isArray(rows) ? rows.length - 1 : 0),
      sentinelsPassed: 0
    };
  }

  const headerMap = new Map((rows[0] || []).map((value, index) => [normalize(value), index]));
  const cityIdx = headerMap.get("city");
  const stateIdx = headerMap.get("state");
  const timezoneIdx = headerMap.has("time zone") ? headerMap.get("time zone") : headerMap.get("timezone");
  const lookup = new Map();

  for (let index = 1; index < rows.length; index += 1) {
    const row = Array.isArray(rows[index]) ? rows[index] : [];
    const city = normalize(row[cityIdx]);
    const state = normalize(row[stateIdx]);
    if (!city || !state) continue;
    const timezone = clean(row[timezoneIdx]).toUpperCase();
    lookup.set(`${city}|${state}`, timezone);
  }

  let sentinelsPassed = 0;
  const missing = [];
  for (const [city, state, timezone] of TIMEZONE_AUTHORITY_SENTINELS) {
    const actual = lookup.get(`${normalize(city)}|${normalize(state)}`) || "";
    if (actual === timezone) sentinelsPassed += 1;
    else missing.push(`${city}|${state} expected ${timezone} got ${actual || "missing"}`);
  }

  const dataRowCount = Math.max(0, rows.length - 1);
  if (dataRowCount < TIMEZONE_AUTHORITY_ROW_COUNT) {
    return {
      complete: false,
      reason: `row count ${dataRowCount} is below bundled authority ${TIMEZONE_AUTHORITY_ROW_COUNT}`,
      dataRowCount,
      sentinelsPassed,
      missing
    };
  }

  if (missing.length) {
    return {
      complete: false,
      reason: `sentinel mismatch: ${missing.slice(0, 3).join("; ")}`,
      dataRowCount,
      sentinelsPassed,
      missing
    };
  }

  return {
    complete: true,
    reason: "",
    dataRowCount,
    sentinelsPassed,
    missing: []
  };
}

export function getCleanerTimezoneConfig(env = {}) {
  const siteId = clean(env.CLEANER_TIMEZONE_SITE_ID) || clean(env.BRIDGE_SITE_ID) || clean(env.QFR_SITE_ID);
  const filePath = clean(env.CLEANER_TIMEZONE_FILE_PATH) || "1_General/Timezone_Mapping.xlsx";
  const sheetName = clean(env.CLEANER_TIMEZONE_SHEET) || "Timezone Mapping";
  return {
    enabled: parseBoolean(env.CLEANER_TIMEZONE_MAPPING_ENABLED, true),
    required: parseBoolean(env.CLEANER_TIMEZONE_MAPPING_REQUIRED, false),
    siteId,
    filePath,
    sheetName,
    cacheKey: `${siteId}|${filePath}|${sheetName}|${TIMEZONE_AUTHORITY_VERSION}`
  };
}

function bundledAuthority(warning = "", remote = {}) {
  return {
    rows: BUILTIN_TIMEZONE_ROWS,
    source: `bundled:${TIMEZONE_AUTHORITY_VERSION}`,
    authoritySource: "bundled_insidejob_chart",
    warning,
    metadata: {
      rowCount: TIMEZONE_AUTHORITY_ROW_COUNT,
      authorityVersion: TIMEZONE_AUTHORITY_VERSION,
      authoritySha256: TIMEZONE_AUTHORITY_SHA256,
      sentinelsPassed: TIMEZONE_AUTHORITY_SENTINELS.length,
      ...remote
    }
  };
}

function selectSheet(workbook, preferred) {
  const names = Array.isArray(workbook?.SheetNames) ? workbook.SheetNames : [];
  const exact = names.find(name => normalize(name) === normalize(preferred));
  return exact || names[0] || "";
}

function validateTimezoneRows(rows) {
  if (!Array.isArray(rows) || rows.length < 2) throw new Error("Timezone mapping sheet is empty.");
  const headers = new Set((rows[0] || []).map(normalize));
  if (!headers.has("city")) throw new Error("Timezone mapping is missing City.");
  if (!headers.has("state")) throw new Error("Timezone mapping is missing State.");
  if (!headers.has("time zone") && !headers.has("timezone")) throw new Error("Timezone mapping is missing Time Zone.");
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const text = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "y", "on"].includes(text)) return true;
  if (["false", "0", "no", "n", "off"].includes(text)) return false;
  return fallback;
}

function normalize(value) {
  return clean(value).toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

function safeMessage(error) {
  return String(error instanceof Error ? error.message : error || "Unknown error").replace(/\s+/g, " ").slice(0, 220);
}

function clean(value) {
  return String(value ?? "").trim();
}
