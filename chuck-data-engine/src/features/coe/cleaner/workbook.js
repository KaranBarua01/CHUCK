// ======================================================
// CHUCK COE CLEANER - WORKBOOK ADAPTER
// ======================================================
// Reads Slack-uploaded Excel/CSV files with SheetJS and creates:
// - <CALL_DATA Tag>.xlsx with CALL_DATA + EMAIL_DATA
// - <CALL_DATA Tag>.csv with CALL_DATA only
// ======================================================

import {
  read,
  utils,
  write
} from "xlsx";

import {
  buildCleanerOutputs
} from "./engine.js";

export function prepareCleanerFiles({
  rawFileData,
  rawFileName = "RAW_DATA.xlsx",
  mappingFileData,
  mappingFileName = "AI_DOMAIN_MAPPING.xlsx",
  timezoneRows = [],
  runSettings = {},
  now = new Date()
} = {}) {
  if (!rawFileData) throw new Error("RAW file bytes are missing.");
  if (!mappingFileData) throw new Error("AI Domain Mapping file bytes are missing.");
  if (!String(runSettings?.client || "").trim()) throw new Error("Client is required before cleaning.");
  if (runSettings?.emailPercentage === undefined || runSettings?.emailPercentage === null || String(runSettings.emailPercentage).trim() === "") {
    throw new Error("Email Percentage is required before cleaning.");
  }
  if (!String(runSettings?.manufacturingProcess || "").trim()) {
    throw new Error("Manufacturing Process is required before cleaning.");
  }

  const rawWorkbook = parseWorkbook(rawFileData, rawFileName);
  const mappingWorkbook = parseWorkbook(mappingFileData, mappingFileName);

  const rawRows = findRawRows(rawWorkbook);
  const mappingRows = findMappingRows(mappingWorkbook);

  if (!rawRows) {
    throw new Error("Could not find RAW data. Use a RAW_DATA sheet or upload the Seamless CSV/XLSX export directly.");
  }

  if (!mappingRows) {
    throw new Error("Could not find AI Domain Mapping data. Expected: Domain/Website | Industry | Product/Products/What they make | Campaign. Email is never used as a Cleaner mapping key.");
  }

  // RUN_SETTINGS remains readable only for optional compatibility fields such
  // as Special Lead Set. Client/date/campaign are not inferred from filename.
  const settingsRows =
    getNamedSheetRows(rawWorkbook, ["RUN_SETTINGS", "Run Settings"]) ||
    getNamedSheetRows(mappingWorkbook, ["RUN_SETTINGS", "Run Settings"]) ||
    [];

  const result = buildCleanerOutputs({
    rawRows,
    mappingRows,
    timezoneRows,
    settingsRows,
    runSettings,
    now
  });

  const source = {
    rawFileName,
    mappingFileName,
    rawSheetNames: [...rawWorkbook.SheetNames],
    mappingSheetNames: [...mappingWorkbook.SheetNames]
  };

  // Explicit Cleaner checkpoint:
  // RAW + AI mapping + deterministic transformations are materialized into an
  // Excel workbook BEFORE QBO/unusable/undelivered removal is applied.
  const preCleanWorkbookBytes = serializeCleanerWorkbookBytes(result);
  const fileStem = safeFileStem(result.fileTag || buildFallbackTag(result.settings));

  return {
    ...result,
    source,
    preCleanWorkbookBytes,
    preCleanWorkbookFileName: `${fileStem}_PRE_CLEAN.xlsx`,
    preCleanStats: {
      callRows: Array.isArray(result.callRows) ? result.callRows.length : 0,
      emailRows: Array.isArray(result.emailRows) ? result.emailRows.length : 0
    }
  };
}

export function cleanUploadedFiles(options = {}) {
  const prepared = prepareCleanerFiles(options);
  return serializeCleanerArtifacts(prepared);
}


export function serializeCleanerWorkbookBytes(result = {}) {
  const callHeaders = Array.isArray(result.callHeaders) ? result.callHeaders : [];
  const callRows = Array.isArray(result.callRows) ? result.callRows : [];
  const emailHeaders = Array.isArray(result.emailHeaders) ? result.emailHeaders : [];
  const emailRows = Array.isArray(result.emailRows) ? result.emailRows : [];
  if (!callHeaders.length) throw new Error("CALL_DATA headers are required for Cleaner serialization.");
  if (!emailHeaders.length) throw new Error("EMAIL_DATA headers are required for Cleaner serialization.");

  const outputWorkbook = utils.book_new();
  const callSheet = utils.aoa_to_sheet([callHeaders, ...callRows]);
  const emailSheet = utils.aoa_to_sheet([emailHeaders, ...emailRows]);
  applyOutputSheetSettings(callSheet, callHeaders, callRows.length, { dateHeader: "Date" });
  applyOutputSheetSettings(emailSheet, emailHeaders, emailRows.length);
  utils.book_append_sheet(outputWorkbook, callSheet, "CALL_DATA");
  utils.book_append_sheet(outputWorkbook, emailSheet, "EMAIL_DATA");

  return normalizeBinary(write(outputWorkbook, {
    type: "array", bookType: "xlsx", compression: true
  }));
}

export function serializeCleanerArtifacts(result = {}) {
  const callHeaders = Array.isArray(result.callHeaders) ? result.callHeaders : [];
  const callRows = Array.isArray(result.callRows) ? result.callRows : [];
  const emailHeaders = Array.isArray(result.emailHeaders) ? result.emailHeaders : [];
  const emailRows = Array.isArray(result.emailRows) ? result.emailRows : [];
  if (!callHeaders.length) throw new Error("CALL_DATA headers are required for Cleaner serialization.");
  if (!emailHeaders.length) throw new Error("EMAIL_DATA headers are required for Cleaner serialization.");

  const workbookBytes = serializeCleanerWorkbookBytes(result);
  const dateIndex = callHeaders.indexOf("Date");
  const csvRows = [
    callHeaders,
    ...callRows.map(row => row.map((value,index) => index === dateIndex ? formatExcelSerialDate(value) : value))
  ];
  const csvText = utils.sheet_to_csv(utils.aoa_to_sheet(csvRows), { FS: ",", RS: "\n", blankrows: false });
  const csvBytes = new TextEncoder().encode(csvText);
  const fileStem = safeFileStem(result.fileTag || buildFallbackTag(result.settings));
  return {
    ...result,
    workbookBytes,
    csvBytes,
    workbookFileName: result.workbookFileName || `${fileStem}.xlsx`,
    csvFileName: result.csvFileName || `${fileStem}.csv`,
    stats: {
      ...(result.stats || {}),
      callRows: callRows.length,
      emailRows: emailRows.length
    }
  };
}

export function readCleanedCallData({ fileData, fileName = "cleaned.xlsx" } = {}) {
  if (!fileData) throw new Error("Cleaned workbook bytes are missing.");
  const name = String(fileName || "cleaned.xlsx").trim();
  let rows;
  let sheetName = "CALL_DATA";
  if (/\.csv$/i.test(name)) {
    rows = parseCsvRows(decodeFileText(fileData));
    sheetName = "CSV";
  } else {
    const workbook = parseWorkbook(fileData, name);
    const callSheetName = workbook.SheetNames.find(sheet => normalizeName(sheet) === "call data");
    if (!callSheetName) throw new Error("Cleaned workbook is missing CALL_DATA.");
    rows = sheetRows(workbook, callSheetName);
    sheetName = callSheetName;
  }
  if (!rows || rows.length < 2) throw new Error("CALL_DATA has no data rows.");

  const callHeaders = (rows[0] || []).map(value => String(value ?? "").trim());
  const emailIndex = callHeaders.findIndex(header => ["email id","email address"].includes(normalizeName(header)));
  if (emailIndex >= 0) callHeaders[emailIndex] = "Email ID";
  const required = [
    "Date", "Company Name", "Industry", "First Name", "Last Name", "Email ID",
    "Job Title", "Contact Phone", "Company Domain Name", "Campaign", "Client", "Tags", "Product"
  ];
  const present = new Set(callHeaders.map(normalizeName));
  const missing = required.filter(header => !present.has(normalizeName(header)));
  if (missing.length) throw new Error(`CALL_DATA is missing required column(s): ${missing.join(", ")}.`);

  const callRows = rows.slice(1).filter(row => Array.isArray(row) && row.some(value => String(value ?? "").trim() !== ""));
  if (!callRows.length) throw new Error("CALL_DATA has no usable data rows.");
  return { callHeaders, callRows, workbookFileName: name, source: { cleanedWorkbook: true, sheetName } };
}

export function parseWorkbook(fileData, fileName = "file.xlsx") {
  try {
    return read(fileData, {
      type: "array",
      cellDates: false,
      cellNF: false,
      cellText: false,
      raw: true
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error || "Unknown parse error");
    throw new Error(`Could not read ${fileName}: ${message}`);
  }
}



function decodeFileText(fileData) {
  if (typeof fileData === "string") return fileData;
  if (fileData instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(fileData));
  if (ArrayBuffer.isView(fileData)) return new TextDecoder().decode(new Uint8Array(fileData.buffer, fileData.byteOffset, fileData.byteLength));
  throw new Error("CSV bytes are unavailable.");
}

function parseCsvRows(text) {
  const rows=[]; let row=[]; let field=""; let quoted=false;
  const source=String(text||"").replace(/^\uFEFF/,"");
  for(let i=0;i<source.length;i+=1){const ch=source[i]; if(quoted){if(ch==='"'){if(source[i+1]==='"'){field+='"';i+=1;}else quoted=false;}else field+=ch;continue;} if(ch==='"'&&field===''){quoted=true;}else if(ch===','){row.push(field);field="";}else if(ch==='\n'){row.push(field.replace(/\r$/,''));rows.push(row);row=[];field="";}else field+=ch;}
  if(field!==""||row.length){row.push(field.replace(/\r$/,''));rows.push(row);} return rows;
}

function findRawRows(workbook) {
  const named = getNamedSheetRows(workbook, ["RAW_DATA", "RAW DATA", "Raw Data"]);
  if (named) return named;

  for (const sheetName of workbook.SheetNames) {
    const rows = sheetRows(workbook, sheetName);
    if (looksLikeRawData(rows)) return rows;
  }

  return firstNonEmptySheetRows(workbook);
}

function findMappingRows(workbook) {
  const named = getNamedSheetRows(workbook, [
    "AI_DOMAIN_MAPPING",
    "AI DOMAIN MAPPING",
    "Domain Mapping",
    "Mapping"
  ]);

  if (named && looksLikeDomainMapping(named)) return named;

  for (const sheetName of workbook.SheetNames) {
    const rows = sheetRows(workbook, sheetName);
    if (looksLikeDomainMapping(rows)) return rows;
  }

  // If a specifically named mapping sheet exists but one header is slightly
  // wrong/missing, pass it to the deterministic engine so the user receives
  // the exact missing-header error instead of a generic "could not find".
  return named || null;
}

function getNamedSheetRows(workbook, candidates) {
  const sheetName = workbook.SheetNames.find(name =>
    candidates.some(candidate => normalizeName(candidate) === normalizeName(name))
  );

  return sheetName ? sheetRows(workbook, sheetName) : null;
}

function sheetRows(workbook, sheetName) {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) return null;

  const rows = utils.sheet_to_json(sheet, {
    header: 1,
    raw: true,
    defval: "",
    blankrows: false
  });

  return Array.isArray(rows) && rows.length ? rows : null;
}

function firstNonEmptySheetRows(workbook) {
  for (const sheetName of workbook.SheetNames) {
    const rows = sheetRows(workbook, sheetName);
    if (rows?.length) return rows;
  }
  return null;
}

function looksLikeRawData(rows) {
  if (!Array.isArray(rows) || !rows.length) return false;
  const headers = new Set((rows[0] || []).map(normalizeName));

  const hasCompany = ["company name", "company name cleaned"].some(value => headers.has(value));
  const hasContact = ["contact phone 1", "contactphone1", "primary email", "email 1"].some(value => headers.has(value));
  const hasWebsite = ["company website domain", "company website", "website", "company domain", "domain"].some(value => headers.has(value));

  return hasCompany && hasContact && hasWebsite;
}

function looksLikeDomainMapping(rows) {
  if (!Array.isArray(rows) || !rows.length) return false;
  const headers = new Set((rows[0] || []).map(normalizeName));

  const hasDomain = ["domain", "website", "company domain", "company website", "company website domain"]
    .some(value => headers.has(value));
  const hasIndustry = headers.has("industry");
  const hasProduct = ["product", "products", "what they make", "what they make / product", "what they make/product"].some(value => headers.has(value));
  const hasCampaign = ["campaign", "campaigns", "campaign name", "campaignname"].some(value => headers.has(value));

  return hasDomain && hasIndustry && hasProduct && hasCampaign;
}

function applyOutputSheetSettings(sheet, headers, dataRowCount = 0, { dateHeader = "" } = {}) {
  const columnCount = headers.length;
  const widths = headers.map(header => {
    const normalized = normalizeName(header);
    if (["company name", "job title", "linkedin url", "company domain name", "company website", "product", "manufacturing process"].includes(normalized)) {
      return { wch: 28 };
    }
    return { wch: 18 };
  });

  sheet["!cols"] = widths;
  sheet["!autofilter"] = {
    ref: `A1:${columnLetters(columnCount)}1`
  };

  if (dateHeader) {
    const dateIndex = headers.indexOf(dateHeader);
    if (dateIndex >= 0) {
      const col = columnLetters(dateIndex + 1);
      for (let row = 2; row <= dataRowCount + 1; row += 1) {
        const cell = sheet[`${col}${row}`];
        if (cell) cell.z = "m/d/yyyy";
      }
    }
  }
}

function formatExcelSerialDate(value) {
  const serial = Number(value);
  if (!Number.isFinite(serial)) return String(value ?? "");

  const base = Date.UTC(1899, 11, 30);
  const date = new Date(base + Math.floor(serial) * 86400000);
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}/${date.getUTCFullYear()}`;
}

function buildFallbackTag(settings = {}) {
  return [
    settings.client,
    settings.yearNumber,
    settings.monthName,
    settings.weekNumber
  ].filter(value => String(value ?? "").trim() !== "").join("_") || "COE_CLEANED";
}

function safeFileStem(value) {
  return String(value || "COE_CLEANED")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "") || "COE_CLEANED";
}

function columnLetters(columnCount) {
  let number = Math.max(1, Number(columnCount || 1));
  let result = "";

  while (number > 0) {
    number -= 1;
    result = String.fromCharCode(65 + (number % 26)) + result;
    number = Math.floor(number / 26);
  }

  return result;
}

function normalizeBinary(value) {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new Error("SheetJS returned an unsupported output binary format.");
}

function normalizeName(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}
