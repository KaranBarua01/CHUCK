// ======================================================
// CHUCK COE CLEANER - BRIDGE HANDOFF
// ======================================================
// FINAL DAYTIME CONTRACT
// - QFR Mapping owns COE identity + account/client access.
// - Bridge.xlsx owns the small daytime staging tables.
// - tblBridge keeps only the current day's contact rows.
// - wrkbook_info keeps short-lived workbook-name/audit history.
// - Chuck dedupes only against tblBridge (normalized Email ID).
// - Historical Master dedupe/import is owned by Power Automate + Office Script.
// - Chuck never writes COE_All_Research.xlsx in this workflow.
// ======================================================

import {
  createBridgeWorkbookClient
} from "../../../integrations/sharepoint/bridgeWorkbook.js";

import {
  resolveActorContext
} from "../../../identity/actorContext.js";

const DEFAULT_CONTACT_TABLE = "tblBridge";
const DEFAULT_INFO_TABLE = "wrkbook_info";
const SOURCE_SHEET_NAME = "CALL_DATA";

const CONTACT_REQUIRED_HEADERS = Object.freeze([
  "Date",
  "Workbook Name",
  "Sheet Name",
  "Company Name",
  "Industry",
  "First Name",
  "Last Name",
  "Email ID",
  "Job Title",
  "Contact Phone",
  "Extension",
  "Company Phone",
  "LinkedIn URL",
  "Company Domain Name",
  "State",
  "Country",
  "Time zone",
  "Campaign",
  "Week Number",
  "Month",
  "Year",
  "Special Lead Set",
  "Client",
  "Tags",
  "Product",
  "APPEARANCES"
]);

const INFO_REQUIRED_HEADERS = Object.freeze([
  "Workbook Owner",
  "Workbook_Name",
  "Processed At",
  "Rows Imported",
  "Duplicate Emails",
  "Sheets Imported",
  "Last Message"
]);

export async function getCleanerPreparationSnapshot({
  context,
  client = null,
  truthSnapshot = null
} = {}) {
  if (!context?.env) throw new Error("Cleaner preparation requires Slack context/env.");

  // QFR is the single source of truth for COE -> Account ownership.
  const truth = truthSnapshot || await (async () => {
    const { getTruthSnapshot } = await import("../../../brains/truth/reader.js");
    return getTruthSnapshot(context.env);
  })();
  const scope = resolveCleanerQfrScope(
    truth,
    context.userId || context.actorId || ""
  );
  const { requesterName, clients } = scope;
  const config = getBridgeConfig(context.env);
  assertSafeBridgeConfig(config);

  const workbookClient = client || createBridgeWorkbookClient({ env: context.env });
  const workbook = await workbookClient.getWorkbookMetadata(config);
  const sessionId = await workbookClient.createSession(workbook);

  try {
    const infoColumns = await workbookClient.getTableColumns(
      workbook,
      sessionId,
      config.infoTable
    );
    validateColumns(infoColumns, INFO_REQUIRED_HEADERS, config.infoTable);

    const infoRows = await workbookClient.getTableRows(
      workbook,
      sessionId,
      config.infoTable
    );

    const infoMap = columnIndexMap(infoColumns);
    const workbookNameIndex = requiredIndex(infoMap, "Workbook_Name", config.infoTable);
    const workbookNames = infoRows
      .map(row => clean(row?.values?.[workbookNameIndex]))
      .filter(Boolean);

    return {
      requesterName,
      clients,
      workbookNames,
      qfrCacheSource: truth.cacheSource || ""
    };
  } finally {
    if (typeof workbookClient.abortSession === "function") {
      await workbookClient.abortSession(workbook, sessionId).catch(() => {});
    }
  }
}


export function resolveCleanerQfrScope(snapshot, slackMemberId) {
  const actor = resolveActorContext(snapshot, slackMemberId);

  if (!actor?.known) {
    throw new Error(
      `Slack requester ${clean(slackMemberId) || "unknown"} is not mapped in QFR Mapping.`
    );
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

export async function syncCleanerResultToBridge({
  context,
  result,
  client = null,
  requesterName: requesterNameOverride = ""
} = {}) {
  if (!context?.env) throw new Error("Bridge handoff requires Slack context/env.");
  if (!result?.callHeaders || !Array.isArray(result?.callRows)) {
    throw new Error("Bridge handoff requires completed Cleaner CALL_DATA.");
  }

  const config = getBridgeConfig(context.env);
  if (!config.enabled) {
    return {
      skipped: true,
      reason: "BRIDGE_ENABLED is false"
    };
  }

  assertSafeBridgeConfig(config);

  // Resolve owner from QFR, not from Bridge.xlsx or COE_All_Research.xlsx.
  let requesterName = clean(requesterNameOverride);
  if (!requesterName) {
    const { getTruthSnapshot } = await import("../../../brains/truth/reader.js");
    const truth = await getTruthSnapshot(context.env);
    requesterName = resolveCleanerQfrScope(
      truth,
      context.userId || context.actorId || ""
    ).requesterName;
  }

  const workbookClient = client || createBridgeWorkbookClient({ env: context.env });
  const workbook = await workbookClient.getWorkbookMetadata(config);
  const sessionId = await workbookClient.createSession(workbook);

  try {
    const [contactColumns, infoColumns] = await Promise.all([
      workbookClient.getTableColumns(workbook, sessionId, config.contactTable),
      workbookClient.getTableColumns(workbook, sessionId, config.infoTable)
    ]);

    validateColumns(contactColumns, CONTACT_REQUIRED_HEADERS, config.contactTable);
    validateColumns(infoColumns, INFO_REQUIRED_HEADERS, config.infoTable);

    const existingRows = await workbookClient.getTableRows(
      workbook,
      sessionId,
      config.contactTable
    );

    const incomingRows = buildBridgeIncomingRows({
      result,
      tableColumns: contactColumns
    });

    const plan = planBridgeUpsert({
      columns: contactColumns,
      existingRows,
      incomingRows,
      contactTable: config.contactTable
    });

    // Bridge is intentionally small, so the original deterministic update path
    // is safe here. Existing contacts only receive APPEARANCES changes.
    for (const update of plan.updates) {
      await workbookClient.updateTableRow(
        workbook,
        sessionId,
        config.contactTable,
        update.index,
        update.values
      );
    }

    for (const batch of chunk(plan.newRows, config.batchSize)) {
      await workbookClient.addTableRows(
        workbook,
        sessionId,
        config.contactTable,
        batch
      );
    }

    const processedAt = new Date().toISOString();
    const infoRow = rowForColumns(infoColumns, {
      "Workbook Owner": requesterName,
      "Workbook_Name": result.workbookFileName,
      "Processed At": processedAt,
      "Rows Imported": plan.rowsImported,
      "Duplicate Emails": plan.duplicateEmails,
      "Sheets Imported": 1,
      "Last Message": `Bridge import successful - ${plan.rowsImported} new, ${plan.duplicateEmails} duplicate email(s)`
    });

    await workbookClient.addTableRows(
      workbook,
      sessionId,
      config.infoTable,
      [infoRow]
    );

    // One atomic Sites.Selected replacement of the small Bridge workbook.
    await workbookClient.closeSession(workbook, sessionId);

    return {
      success: true,
      bridgeMode: true,
      contactTable: config.contactTable,
      infoTable: config.infoTable,
      requesterName,
      workbookName: result.workbookFileName,
      rowsProcessed: incomingRows.length,
      rowsImported: plan.rowsImported,
      duplicateEmails: plan.duplicateEmails,
      appearancesUpdated: plan.appearancesUpdated,
      rowsWithoutEmailKey: plan.rowsWithoutEmailKey,
      destinationDuplicateKeys: plan.destinationDuplicateKeys,
      processedAt
    };
  } catch (error) {
    // Never upload a partially patched Bridge workbook.
    if (typeof workbookClient.abortSession === "function") {
      await workbookClient.abortSession(workbook, sessionId).catch(abortError => {
        console.error("Bridge session abort failed:", abortError);
      });
    }
    throw error;
  }
}

export function getBridgeConfig(env = {}) {
  return {
    enabled: parseBoolean(env.BRIDGE_ENABLED, true),
    siteId: clean(env.BRIDGE_SITE_ID) || clean(env.QFR_SITE_ID),
    filePath: clean(env.BRIDGE_FILE_PATH) || "1_General/Bridge.xlsx",
    contactTable: clean(env.BRIDGE_CONTACT_TABLE) || DEFAULT_CONTACT_TABLE,
    infoTable: clean(env.BRIDGE_WORKBOOK_INFO_TABLE) || DEFAULT_INFO_TABLE,
    batchSize: positiveInteger(env.BRIDGE_BATCH_SIZE, 100)
  };
}

export function assertSafeBridgeConfig(config) {
  if (!config.siteId) throw new Error("BRIDGE_SITE_ID/QFR_SITE_ID is not configured.");
  if (!config.filePath) throw new Error("BRIDGE_FILE_PATH is not configured.");
  if (config.contactTable !== DEFAULT_CONTACT_TABLE) {
    throw new Error(
      `Bridge safety guard refused contact table '${config.contactTable}'. This build writes Cleaner contacts only to ${DEFAULT_CONTACT_TABLE}.`
    );
  }
  if (config.infoTable !== DEFAULT_INFO_TABLE) {
    throw new Error(
      `Bridge safety guard refused info table '${config.infoTable}'. This build writes Cleaner audit rows only to ${DEFAULT_INFO_TABLE}.`
    );
  }
}

export function buildBridgeIncomingRows({ result, tableColumns }) {
  const callHeaderMap = new Map(
    result.callHeaders.map((header, index) => [normalizeHeader(header), index])
  );
  const appearance = buildAppearance(result.workbookFileName, SOURCE_SHEET_NAME);

  return result.callRows.map(callRow => {
    const byHeader = {
      "Workbook Name": result.workbookFileName,
      "Sheet Name": SOURCE_SHEET_NAME,
      "APPEARANCES": appearance
    };

    for (const header of result.callHeaders) {
      const normalized = normalizeHeader(header);
      // Master/Bridge 26-column schema intentionally has no Manufacturing Process.
      if (normalized === "manufacturing process") continue;
      byHeader[header] = callRow[callHeaderMap.get(normalized)];
    }

    return rowForColumns(tableColumns, byHeader);
  });
}

export function planBridgeUpsert({
  columns,
  existingRows,
  incomingRows,
  contactTable = DEFAULT_CONTACT_TABLE
}) {
  const map = columnIndexMap(columns);
  const emailIndex = requiredIndex(map, "Email ID", contactTable);
  const appearanceIndex = requiredIndex(map, "APPEARANCES", contactTable);

  const existingByEmail = new Map();
  const destinationDuplicateKeys = new Set();

  for (const row of existingRows || []) {
    const key = normalizeEmailKey(row?.values?.[emailIndex]);
    if (!key) continue;
    if (existingByEmail.has(key)) {
      destinationDuplicateKeys.add(key);
      continue;
    }
    existingByEmail.set(key, row);
  }

  const pendingNewKeys = new Set();
  const newRows = [];
  const updates = [];
  let duplicateEmails = 0;
  let appearancesUpdated = 0;
  let rowsWithoutEmailKey = 0;

  for (const incoming of incomingRows || []) {
    const key = normalizeEmailKey(incoming[emailIndex]);

    // Phone-valid contacts can legitimately have blank/not-found email.
    // Keep every such contact independent; never create a fake duplicate key.
    if (!key) {
      newRows.push([...incoming]);
      rowsWithoutEmailKey += 1;
      continue;
    }

    const existing = existingByEmail.get(key);
    if (existing) {
      duplicateEmails += 1;
      const currentAppearance = clean(existing.values[appearanceIndex]);
      const incomingAppearance = clean(incoming[appearanceIndex]);
      const nextAppearance = appendAppearance(currentAppearance, incomingAppearance);

      if (nextAppearance !== currentAppearance) {
        const patchValues = Array(columns.length).fill(null);
        patchValues[appearanceIndex] = nextAppearance;
        updates.push({ index: existing.index, values: patchValues });
        existing.values[appearanceIndex] = nextAppearance;
        appearancesUpdated += 1;
      }
      continue;
    }

    // Deduplicate repeated usable emails inside this single incoming Cleaner run.
    if (pendingNewKeys.has(key)) {
      duplicateEmails += 1;
      continue;
    }

    pendingNewKeys.add(key);
    newRows.push([...incoming]);
  }

  return {
    newRows,
    updates,
    rowsImported: newRows.length,
    duplicateEmails,
    appearancesUpdated,
    rowsWithoutEmailKey,
    destinationDuplicateKeys: [...destinationDuplicateKeys]
  };
}

export function buildAppearance(workbookFileName, sheetName = SOURCE_SHEET_NAME) {
  return `${stripXlsx(workbookFileName)}_${String(sheetName || "").trim()}`
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function appendAppearance(currentValue, nextValue) {
  const next = clean(nextValue);
  const current = clean(currentValue);
  if (!next) return current;

  const items = current
    ? current.split(",").map(item => clean(item)).filter(Boolean)
    : [];

  const normalized = new Set(items.map(item => item.toLowerCase()));
  if (!normalized.has(next.toLowerCase())) items.push(next);
  return items.join(", ");
}

function validateColumns(columns, requiredHeaders, label) {
  const present = new Set((columns || []).map(column => normalizeHeader(column.name)));
  const missing = requiredHeaders.filter(header => !present.has(normalizeHeader(header)));
  if (missing.length) {
    throw new Error(`${label} is missing required column(s): ${missing.join(", ")}.`);
  }
}

function rowForColumns(columns, valuesByHeader) {
  const normalizedValues = new Map(
    Object.entries(valuesByHeader || {}).map(([key, value]) => [normalizeHeader(key), value])
  );

  return (columns || []).map(column => {
    const normalized = normalizeHeader(column.name);
    return normalizedValues.has(normalized) ? normalizedValues.get(normalized) : "";
  });
}

function columnIndexMap(columns) {
  const map = new Map();
  (columns || []).forEach((column, arrayIndex) => {
    const normalized = normalizeHeader(column.name);
    const index = Number.isFinite(Number(column.index)) ? Number(column.index) : arrayIndex;
    map.set(normalized, index);
  });
  return map;
}

function requiredIndex(map, header, label) {
  const index = map.get(normalizeHeader(header));
  if (!Number.isFinite(index)) {
    throw new Error(`${label} is missing required column: ${header}.`);
  }
  return index;
}

function normalizeEmailKey(value) {
  const text = clean(value).toLowerCase();
  if (!text || ["not found", "n/a", "na", "none", "null", "not available", "-"].includes(text)) return "";
  if (!text.includes("@")) return "";
  return text;
}

function normalizeHeader(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

function stripXlsx(value) {
  return String(value || "")
    .trim()
    .replace(/\.xlsx$/i, "");
}

function chunk(values, size) {
  const result = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const text = String(value).trim().toLowerCase();
  if (["true", "1", "yes", "y", "on"].includes(text)) return true;
  if (["false", "0", "no", "n", "off"].includes(text)) return false;
  return fallback;
}

function positiveInteger(value, fallback) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function uniqueSorted(values) {
  return [...new Set((values || []).map(value => clean(value)).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
}

function clean(value) {
  return String(value ?? "").trim();
}
