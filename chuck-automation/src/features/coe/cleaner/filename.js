import {
  claimRuntimeKey
} from "../../../infrastructure/durableRuntimeState.js";

const RESERVATION_TTL_SECONDS = 7 * 24 * 60 * 60;
const localClaims = new Map();

export async function allocateCleanerFileNames({ env, result, existingWorkbookNames = [] } = {}) {
  const settings = result?.settings || {};
  const clientStem = slugClient(settings.client || "COE");
  const year = clean(settings.yearNumber || settings.year || "");
  const month = clean(settings.monthName || settings.month || "");
  const week = clean(settings.weekNumber || "");
  const baseStem = [clientStem, year, month, week].filter(Boolean).join("_") || "COE_CLEANED";

  const campaign = firstCampaign(result);
  const csvBaseStem = campaign
    ? `${baseStem}_${safeCampaign(campaign)}`
    : baseStem;

  const existing = new Set(
    (existingWorkbookNames || [])
      .map(value => clean(value).toLowerCase())
      .filter(Boolean)
  );

  for (let suffix = 0; suffix < 10000; suffix += 1) {
    const marker = suffix === 0 ? "" : `(${suffix})`;
    const workbookFileName = `${baseStem}${marker}.xlsx`;
    if (existing.has(workbookFileName.toLowerCase())) continue;

    if (!(await reserveCandidate(env, workbookFileName))) continue;

    return {
      sequence: suffix,
      baseStem,
      workbookFileName,
      csvFileName: `${csvBaseStem}${marker}.csv`
    };
  }

  throw new Error(`Chuck could not allocate a unique Cleaner filename for ${baseStem}.`);
}

export function firstCampaign(result) {
  const headers = Array.isArray(result?.callHeaders) ? result.callHeaders : [];
  const rows = Array.isArray(result?.callRows) ? result.callRows : [];
  const index = headers.findIndex(header => normalizeHeader(header) === "campaign");
  if (index >= 0) {
    for (const row of rows) {
      const value = clean(row?.[index]);
      if (value) return value;
    }
  }
  return "";
}

export function firstTag(result) {
  const headers = Array.isArray(result?.callHeaders) ? result.callHeaders : [];
  const rows = Array.isArray(result?.callRows) ? result.callRows : [];
  const index = headers.findIndex(header => normalizeHeader(header) === "tags");
  if (index >= 0) {
    for (const row of rows) {
      const value = clean(row?.[index]);
      if (value) return value;
    }
  }
  return clean(result?.fileTag);
}

export function applyAllocatedFileNames(result, allocation) {
  return {
    ...result,
    workbookFileName: allocation.workbookFileName,
    csvFileName: allocation.csvFileName,
    fileSequence: allocation.sequence,
    fileBaseStem: allocation.baseStem
  };
}

function slugClient(value) {
  return clean(value)
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "") || "COE";
}

function safeCampaign(value) {
  return clean(value)
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^\.+|\.+$/g, "")
    .trim() || "Campaign";
}

async function reserveCandidate(env, workbookFileName) {
  const key = `cleaner-filename:${workbookFileName.toLowerCase()}`;
  try {
    const claim = await claimRuntimeKey(env, key, RESERVATION_TTL_SECONDS);
    if (claim) return !claim.duplicate;
  } catch (error) {
    console.warn("Cleaner filename Durable Object reservation unavailable; using isolate memory:", error);
  }

  pruneLocalClaims();
  if (localClaims.has(key)) return false;
  localClaims.set(key, Date.now() + RESERVATION_TTL_SECONDS * 1000);
  return true;
}

function pruneLocalClaims() {
  const now = Date.now();
  for (const [key, expiresAt] of localClaims.entries()) {
    if (now >= expiresAt) localClaims.delete(key);
  }
}

function normalizeHeader(value) {
  return clean(value)
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

function clean(value) {
  return String(value ?? "").trim();
}
