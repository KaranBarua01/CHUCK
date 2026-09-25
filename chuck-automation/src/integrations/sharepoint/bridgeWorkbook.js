// ======================================================
// CHUCK - BRIDGE WORKBOOK CLIENT (Sites.Selected ONLY)
// ======================================================
// Uses app-only Microsoft Graph file access with the existing Sites.Selected
// grant. Chuck downloads COE_All_Research.xlsx, patches only the two approved
// tables in OOXML, and replaces the file with If-Match eTag protection.
//
// No Microsoft Excel Workbook API is used, so no delegated Files.ReadWrite
// consent, refresh token, or interactive Microsoft login is required.
// ======================================================

import { getMicrosoftAppToken } from "./graph.js";
import { ZipPatchPackage } from "./ooxmlZip.js";

const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function createBridgeWorkbookClient({ env, fetchImpl = fetch } = {}) {
  if (!env) throw new Error("Bridge workbook client requires env.");
  const sessions = new Map();

  return {
    async getWorkbookMetadata(config) {
      const token = await getMicrosoftAppToken(env);
      const encodedPath = encodeDrivePath(config.filePath);
      const url = `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(config.siteId)}/drive/root:/${encodedPath}?$select=id,name,size,webUrl,eTag,parentReference`;
      const data = await graphJson(fetchImpl, url, token, "Bridge workbook lookup");
      const driveId = data?.parentReference?.driveId || "";
      if (!driveId || !data?.id) {
        throw new Error("Bridge workbook lookup did not return Drive ID and Item ID.");
      }
      return {
        id: data.id,
        driveId,
        name: data.name || "",
        size: Number(data.size || 0),
        webUrl: data.webUrl || "",
        eTag: data.eTag || ""
      };
    },

    async createSession(workbook) {
      const token = await getMicrosoftAppToken(env);
      const url = `${itemBase(workbook)}/content`;
      const response = await fetchImpl(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) {
        throw new Error(`Bridge workbook download failed (${response.status}): ${await safeResponseText(response)}`);
      }

      const bytes = new Uint8Array(await response.arrayBuffer());
      const sessionId = crypto.randomUUID();
      sessions.set(sessionId, {
        workbook,
        package: new ZipPatchPackage(bytes),
        originalEtag: workbook.eTag || "",
        tableCache: new Map(),
        dirty: false
      });
      return sessionId;
    },

    async abortSession(workbook, sessionId) {
      // Discard all in-memory OOXML mutations without replacing SharePoint.
      // This keeps the whole-file Bridge handoff atomic on processing errors.
      if (!sessions.has(sessionId)) return false;
      sessions.delete(sessionId);
      return true;
    },

    async closeSession(workbook, sessionId) {
      const state = requiredSession(sessions, sessionId);
      if (!state.dirty || !state.package.dirty) {
        sessions.delete(sessionId);
        return;
      }

      const output = await state.package.build();
      const token = await getMicrosoftAppToken(env);
      const headers = {
        Authorization: `Bearer ${token}`,
        "Content-Type": MIME_XLSX
      };
      if (state.originalEtag) headers["If-Match"] = state.originalEtag;

      const response = await fetchImpl(`${itemBase(workbook)}/content`, {
        method: "PUT",
        headers,
        body: output
      });

      if (response.status === 412) {
        throw new Error(
          "Bridge workbook changed after Chuck downloaded it. Chuck refused to overwrite the newer SharePoint version. Run the Cleaner Bridge handoff again."
        );
      }
      if (!response.ok) {
        throw new Error(`Bridge workbook replacement failed (${response.status}): ${await safeResponseText(response)}`);
      }

      sessions.delete(sessionId);
    },

    async getTableColumns(workbook, sessionId, tableName) {
      const state = requiredSession(sessions, sessionId);
      const table = await getTable(state, tableName);
      return table.columns.map((column, index) => ({ index, name: column.name }));
    },

    async getTableRows(workbook, sessionId, tableName) {
      const state = requiredSession(sessions, sessionId);
      const table = await getTable(state, tableName);
      return readTableRows(state, table);
    },

    async addTableRows(workbook, sessionId, tableName, values) {
      if (!Array.isArray(values) || values.length === 0) return [];
      const state = requiredSession(sessions, sessionId);
      const table = await getTable(state, tableName);
      const added = await appendTableRows(state, table, values);
      state.dirty = true;
      return added;
    },

    async updateTableRow(workbook, sessionId, tableName, rowIndex, values) {
      const state = requiredSession(sessions, sessionId);
      const table = await getTable(state, tableName);
      await patchTableRow(state, table, Number(rowIndex), values);
      state.dirty = true;
      return { index: Number(rowIndex), values };
    },

    async getTableRowRange(workbook, sessionId, tableName, rowIndex) {
      const state = requiredSession(sessions, sessionId);
      const table = await getTable(state, tableName);
      const row = table.startRow + 1 + Number(rowIndex);
      if (row < table.startRow + 1 || row > table.endRow) {
        throw new Error(`Bridge table row index ${rowIndex} is outside ${tableName}.`);
      }
      const address = `${columnName(table.startCol)}${row}:${columnName(table.endCol)}${row}`;
      return { address: `'${table.sheetEntry.replace(/'/g, "''")}'!${address}` };
    },

    async updateWorksheetRange(workbook, sessionId, sheetName, address, values) {
      const state = requiredSession(sessions, sessionId);
      const sheetEntry = normalizeSheetEntry(sheetName);
      if (!state.package.has(sheetEntry)) {
        throw new Error(`Bridge worksheet XML part not found: ${sheetEntry}`);
      }
      await patchWorksheetRange(state, sheetEntry, address, values);
      state.dirty = true;
      return { address: `'${sheetEntry}'!${address}`, values };
    }
  };
}

export function splitGraphRangeAddress(value) {
  const raw = String(value || "").trim();
  const bang = raw.lastIndexOf("!");
  if (bang < 0) throw new Error(`Unexpected Excel range address: ${raw}`);
  let sheet = raw.slice(0, bang).trim();
  const address = raw.slice(bang + 1).trim();
  if (sheet.startsWith("'") && sheet.endsWith("'")) {
    sheet = sheet.slice(1, -1).replace(/''/g, "'");
  }
  if (!sheet || !address) throw new Error(`Unexpected Excel range address: ${raw}`);
  return { sheetName: sheet, address };
}

async function getTable(state, tableName) {
  if (state.tableCache.has(tableName)) return state.tableCache.get(tableName);

  const candidates = state.package
    .listNames()
    .filter(name => /^xl\/tables\/table\d+\.xml$/i.test(name));

  for (const entryName of candidates) {
    const xml = await state.package.getText(entryName);
    const tableTag = xml.match(/<table\b[^>]*>/i)?.[0] || "";
    const attrs = parseAttributes(tableTag);
    if (decodeXml(attrs.name || attrs.displayName || "") !== tableName) continue;

    const range = parseRange(attrs.ref || "");
    const columns = parseTableColumns(xml);
    const sheetEntry = await findWorksheetForTable(state.package, entryName);
    const table = {
      name: tableName,
      entryName,
      sheetEntry,
      xml,
      startCol: range.startCol,
      endCol: range.endCol,
      startRow: range.startRow,
      endRow: range.endRow,
      columns
    };
    state.tableCache.set(tableName, table);
    return table;
  }

  throw new Error(`Bridge workbook table not found: ${tableName}.`);
}

function parseTableColumns(xml) {
  const columns = [];
  const regex = /<tableColumn\b([^>]*?)(?:\/>|>([\s\S]*?)<\/tableColumn>)/gi;
  let match;
  while ((match = regex.exec(xml))) {
    const attrs = parseAttributes(match[1] || "");
    const body = match[2] || "";
    const formulaMatch = body.match(/<calculatedColumnFormula(?:\s[^>]*)?>([\s\S]*?)<\/calculatedColumnFormula>/i);
    columns.push({
      name: decodeXml(attrs.name || ""),
      formula: formulaMatch ? decodeXml(formulaMatch[1]) : ""
    });
  }
  return columns;
}

async function findWorksheetForTable(pkg, tableEntryName) {
  const tableFile = tableEntryName.split("/").pop();
  const relEntries = pkg
    .listNames()
    .filter(name => /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/i.test(name));

  for (const relName of relEntries) {
    const xml = await pkg.getText(relName);
    const regex = /<Relationship\b([^>]*)\/?\s*>/gi;
    let match;
    while ((match = regex.exec(xml))) {
      const attrs = parseAttributes(match[1] || "");
      const target = String(attrs.Target || attrs.target || "").replace(/\\/g, "/");
      if (!target.endsWith(`/tables/${tableFile}`) && !target.endsWith(`tables/${tableFile}`)) continue;
      const sheetFile = relName.match(/\/([^/]+)\.rels$/)?.[1];
      if (sheetFile) return `xl/worksheets/${sheetFile}`;
    }
  }
  throw new Error(`Could not locate worksheet relationship for ${tableEntryName}.`);
}

async function readTableRows(state, table) {
  const sheetXml = await state.package.getText(table.sheetEntry);
  const rows = [];
  const sharedRefs = new Set();

  for (const rowInfo of parseRows(sheetXml)) {
    if (rowInfo.row < table.startRow + 1 || rowInfo.row > table.endRow) continue;
    const values = Array(table.columns.length).fill("");
    for (const cell of parseCells(rowInfo.xml)) {
      const pos = parseCellRef(cell.ref);
      if (!pos || pos.col < table.startCol || pos.col > table.endCol) continue;
      const index = pos.col - table.startCol;
      const value = parseCellValue(cell.xml);
      values[index] = value;
      if (value && typeof value === "object" && Number.isInteger(value.sharedStringIndex)) {
        sharedRefs.add(value.sharedStringIndex);
      }
    }
    rows.push({ index: rowInfo.row - (table.startRow + 1), values });
  }

  if (sharedRefs.size > 0 && state.package.has("xl/sharedStrings.xml")) {
    const resolved = await resolveSharedStrings(state.package, sharedRefs);
    for (const row of rows) {
      row.values = row.values.map(value => {
        if (value && typeof value === "object" && Number.isInteger(value.sharedStringIndex)) {
          return resolved.get(value.sharedStringIndex) ?? "";
        }
        return value;
      });
    }
  }

  return rows;
}

async function appendTableRows(state, table, matrix) {
  let sheetXml = await state.package.getText(table.sheetEntry);
  let tableXml = table.xml;
  const added = [];
  let endRow = table.endRow;

  // APPEND-ONLY FAST PATH
  // Build every new table row first, then merge the whole batch into the
  // worksheet XML in one pass. This avoids repeatedly scanning/replacing the
  // full worksheet once per contact.
  const styleMap = findTemplateStyles(sheetXml, table, endRow);
  const rowMerges = [];

  for (const values of matrix) {
    const targetRow = endRow + 1;
    const rowCells = buildRowCells({ table, values, targetRow, styleMap });
    rowMerges.push({ row: targetRow, cells: rowCells });
    added.push({ index: targetRow - (table.startRow + 1), values: [...values] });
    endRow = targetRow;
  }

  sheetXml = mergeTableRowsIntoSheet(
    sheetXml,
    rowMerges,
    table.startCol,
    table.endCol
  );

  const nextRef = `${columnName(table.startCol)}${table.startRow}:${columnName(table.endCol)}${endRow}`;
  tableXml = updateTableRef(tableXml, nextRef);
  sheetXml = updateWorksheetDimension(sheetXml, table.startCol, table.startRow, table.endCol, endRow);

  state.package.setText(table.sheetEntry, sheetXml);
  state.package.setText(table.entryName, tableXml);
  table.xml = tableXml;
  table.endRow = endRow;

  if (table.columns.some(column => column.formula)) {
    await markWorkbookForRecalculation(state.package);
  }

  return added;
}

function mergeTableRowsIntoSheet(sheetXml, rowMerges, startCol, endCol) {
  if (!Array.isArray(rowMerges) || rowMerges.length === 0) return sheetXml;

  const sheetDataMatch = /(<sheetData\b[^>]*>)([\s\S]*?)(<\/sheetData>)/i.exec(sheetXml);
  if (!sheetDataMatch) throw new Error("Worksheet has no sheetData element.");

  const inner = sheetDataMatch[2];
  const targets = [...rowMerges].sort((a, b) => a.row - b.row);
  const rowRegex = /<row\b[^>]*\br="(\d+)"[^>]*(?:\/>|>[\s\S]*?<\/row>)/gi;
  const output = [];
  let cursor = 0;
  let targetIndex = 0;
  let match;

  while ((match = rowRegex.exec(inner))) {
    const existingXml = match[0];
    const existingRow = Number(match[1]);
    output.push(inner.slice(cursor, match.index));

    while (targetIndex < targets.length && targets[targetIndex].row < existingRow) {
      output.push(buildStandaloneRowXml(targets[targetIndex]));
      targetIndex += 1;
    }

    if (targetIndex < targets.length && targets[targetIndex].row === existingRow) {
      assertAppendAreaClearInRow(existingXml, existingRow, startCol, endCol);
      output.push(mergeCellsIntoRowXml(existingXml, existingRow, targets[targetIndex].cells));
      targetIndex += 1;
    } else {
      output.push(existingXml);
    }

    cursor = match.index + existingXml.length;
  }

  while (targetIndex < targets.length) {
    output.push(buildStandaloneRowXml(targets[targetIndex]));
    targetIndex += 1;
  }

  output.push(inner.slice(cursor));
  const nextInner = output.join("");
  const innerStart = sheetDataMatch.index + sheetDataMatch[1].length;
  const innerEnd = innerStart + inner.length;
  return `${sheetXml.slice(0, innerStart)}${nextInner}${sheetXml.slice(innerEnd)}`;
}

function buildStandaloneRowXml(target) {
  const cells = [...target.cells].sort((a, b) => a.col - b.col);
  return `<row r="${target.row}">${cells.map(cell => cell.xml).join("")}</row>`;
}

function mergeCellsIntoRowXml(rowXml, rowNumber, newCells) {
  const selfClosing = /\/>$/.test(rowXml);
  const rawRowStart = rowXml.match(/^<row\b[^>]*>/i)?.[0] || `<row r="${rowNumber}">`;
  const rowStart = selfClosing ? rawRowStart.replace(/\/>$/, ">") : rawRowStart;
  const existingCells = selfClosing ? [] : parseCells(rowXml).map(cell => ({
    ...cell,
    col: parseCellRef(cell.ref)?.col || Number.MAX_SAFE_INTEGER
  }));
  const byRef = new Map(existingCells.map(cell => [cell.ref, cell]));
  for (const cell of newCells) byRef.set(cell.ref, cell);
  const sorted = [...byRef.values()].sort((a, b) => a.col - b.col);
  return `${rowStart}${sorted.map(cell => cell.xml).join("")}</row>`;
}

function assertAppendAreaClearInRow(rowXml, rowNumber, startCol, endCol) {
  for (const cell of parseCells(rowXml)) {
    const pos = parseCellRef(cell.ref);
    if (!pos || pos.col < startCol || pos.col > endCol) continue;
    const value = parseCellValue(cell.xml);
    const hasFormula = /<f(?:\s[^>]*)?>/i.test(cell.xml);
    if (hasFormula || (value !== "" && value !== null && value !== undefined)) {
      throw new Error(
        `Bridge safety guard refused to expand a table into occupied worksheet row ${rowNumber}. Move the Bridge destination table to an empty area/sheet and retry.`
      );
    }
  }
}

async function patchTableRow(state, table, rowIndex, values) {
  const targetRow = table.startRow + 1 + Number(rowIndex);
  if (!Number.isInteger(targetRow) || targetRow < table.startRow + 1 || targetRow > table.endRow) {
    throw new Error(`Bridge table row index ${rowIndex} is outside ${table.name}.`);
  }

  let sheetXml = await state.package.getText(table.sheetEntry);
  const styleMap = findTemplateStyles(sheetXml, table, targetRow);
  const cells = [];
  for (let offset = 0; offset < table.columns.length; offset += 1) {
    const value = values?.[offset];
    if (value === null || value === undefined) continue;
    const col = table.startCol + offset;
    const ref = `${columnName(col)}${targetRow}`;
    cells.push({ col, ref, xml: buildCellXml(ref, value, styleMap.get(col) || "", "", table.startRow + 1, targetRow) });
  }
  sheetXml = mergeCellsIntoSheetRow(sheetXml, targetRow, cells);
  state.package.setText(table.sheetEntry, sheetXml);
}

async function patchWorksheetRange(state, sheetEntry, address, matrix) {
  const range = parseRange(address);
  if (!Array.isArray(matrix) || matrix.length === 0) return;
  let sheetXml = await state.package.getText(sheetEntry);

  for (let rowOffset = 0; rowOffset < matrix.length; rowOffset += 1) {
    const targetRow = range.startRow + rowOffset;
    const values = matrix[rowOffset] || [];
    const existingStyles = findStylesForRow(sheetXml, targetRow);
    const cells = [];
    for (let colOffset = 0; colOffset < values.length; colOffset += 1) {
      const value = values[colOffset];
      if (value === null || value === undefined) continue;
      const col = range.startCol + colOffset;
      if (col > range.endCol) break;
      const ref = `${columnName(col)}${targetRow}`;
      cells.push({ col, ref, xml: buildCellXml(ref, value, existingStyles.get(col) || "", "", targetRow, targetRow) });
    }
    sheetXml = mergeCellsIntoSheetRow(sheetXml, targetRow, cells);
  }

  state.package.setText(sheetEntry, sheetXml);
}

function buildRowCells({ table, values, targetRow, styleMap }) {
  const cells = [];
  for (let offset = 0; offset < table.columns.length; offset += 1) {
    const column = table.columns[offset];
    const col = table.startCol + offset;
    const ref = `${columnName(col)}${targetRow}`;
    const value = values?.[offset];
    cells.push({
      col,
      ref,
      xml: buildCellXml(
        ref,
        value,
        styleMap.get(col) || "",
        column.formula || "",
        table.startRow + 1,
        targetRow
      )
    });
  }
  return cells;
}

function buildCellXml(ref, value, style, formula, formulaBaseRow, targetRow) {
  const styleAttr = style ? ` s="${escapeXmlAttr(style)}"` : "";
  if ((value === null || value === undefined) && formula) {
    const adjusted = translateFormulaRows(formula, formulaBaseRow, targetRow);
    return `<c r="${ref}"${styleAttr}><f>${escapeXml(adjusted)}</f><v></v></c>`;
  }
  if (value === null || value === undefined || value === "") {
    return `<c r="${ref}"${styleAttr}/>`;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return `<c r="${ref}"${styleAttr}><v>${String(value)}</v></c>`;
  }
  if (typeof value === "boolean") {
    return `<c r="${ref}"${styleAttr} t="b"><v>${value ? 1 : 0}</v></c>`;
  }
  const text = String(value);
  return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

function mergeCellsIntoSheetRow(sheetXml, rowNumber, newCells) {
  if (!newCells.length) return sheetXml;
  const rowRegex = new RegExp(`<row\\b[^>]*\\br="${rowNumber}"[^>]*(?:\\/>|>[\\s\\S]*?<\\/row>)`, "i");
  const match = sheetXml.match(rowRegex);

  if (match) {
    const original = match[0];
    const selfClosing = /\/>$/.test(original);
    const rawRowStart = original.match(/^<row\b[^>]*>/i)?.[0] || `<row r="${rowNumber}">`;
    const rowStart = selfClosing ? rawRowStart.replace(/\/>$/, ">") : rawRowStart;
    const existingCells = selfClosing ? [] : parseCells(original).map(cell => ({
      ...cell,
      col: parseCellRef(cell.ref)?.col || Number.MAX_SAFE_INTEGER
    }));
    const byRef = new Map(existingCells.map(cell => [cell.ref, cell]));
    for (const cell of newCells) byRef.set(cell.ref, cell);
    const sorted = [...byRef.values()].sort((a, b) => a.col - b.col);
    const replacement = `${rowStart}${sorted.map(cell => cell.xml).join("")}</row>`;
    return sheetXml.replace(rowRegex, replacement);
  }

  const replacement = `<row r="${rowNumber}">${newCells.sort((a, b) => a.col - b.col).map(cell => cell.xml).join("")}</row>`;
  const rows = parseRows(sheetXml);
  const next = rows.find(row => row.row > rowNumber);
  if (next) return sheetXml.replace(next.xml, `${replacement}${next.xml}`);
  if (!/<\/sheetData>/i.test(sheetXml)) throw new Error("Worksheet has no sheetData element.");
  return sheetXml.replace(/<\/sheetData>/i, `${replacement}</sheetData>`);
}

function ensureAppendAreaClear(sheetXml, rowNumber, startCol, endCol) {
  const row = parseRows(sheetXml).find(item => item.row === rowNumber);
  if (!row) return;
  for (const cell of parseCells(row.xml)) {
    const pos = parseCellRef(cell.ref);
    if (!pos || pos.col < startCol || pos.col > endCol) continue;
    const value = parseCellValue(cell.xml);
    const hasFormula = /<f(?:\s[^>]*)?>/i.test(cell.xml);
    if (hasFormula || (value !== "" && value !== null && value !== undefined)) {
      throw new Error(
        `Bridge safety guard refused to expand a table into occupied worksheet row ${rowNumber}. Move the Bridge destination table to an empty area/sheet and retry.`
      );
    }
  }
}

function findTemplateStyles(sheetXml, table, preferredRow) {
  const combined = new Map();
  for (let row = preferredRow; row >= table.startRow + 1; row -= 1) {
    const styles = findStylesForRow(sheetXml, row);
    for (const [col, style] of styles.entries()) {
      if (col >= table.startCol && col <= table.endCol && !combined.has(col)) {
        combined.set(col, style);
      }
    }
    if (combined.size >= table.endCol - table.startCol + 1) break;
  }
  return combined;
}

function findStylesForRow(sheetXml, rowNumber) {
  const row = parseRows(sheetXml).find(item => item.row === rowNumber);
  const map = new Map();
  if (!row) return map;
  for (const cell of parseCells(row.xml)) {
    const pos = parseCellRef(cell.ref);
    if (!pos) continue;
    const attrs = parseAttributes(cell.xml.match(/^<c\b[^>]*>/i)?.[0] || "");
    if (attrs.s !== undefined) map.set(pos.col, attrs.s);
  }
  return map;
}

function stylesFromCells(cells) {
  const map = new Map();
  for (const cell of cells) {
    const attrs = parseAttributes(cell.xml.match(/^<c\b[^>]*>/i)?.[0] || "");
    if (attrs.s !== undefined) map.set(cell.col, attrs.s);
  }
  return map;
}

function parseRows(sheetXml) {
  const rows = [];
  const regex = /<row\b[^>]*\br="(\d+)"[^>]*(?:\/>|>[\s\S]*?<\/row>)/gi;
  let match;
  while ((match = regex.exec(sheetXml))) {
    rows.push({ row: Number(match[1]), xml: match[0] });
  }
  return rows;
}

function parseCells(rowXml) {
  const cells = [];
  const regex = /<c\b([^>]*\br="([A-Z]+\d+)"[^>]*)(?:\/>|>([\s\S]*?)<\/c>)/gi;
  let match;
  while ((match = regex.exec(rowXml))) {
    cells.push({ ref: match[2], xml: match[0] });
  }
  return cells;
}

function parseCellValue(cellXml) {
  const start = cellXml.match(/^<c\b[^>]*>/i)?.[0] || cellXml.match(/^<c\b[^>]*\/>/i)?.[0] || "";
  const attrs = parseAttributes(start);
  const type = String(attrs.t || "");

  if (type === "inlineStr") {
    return extractTextNodes(cellXml);
  }

  const valueMatch = cellXml.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/i);
  const raw = valueMatch ? decodeXml(valueMatch[1]) : "";

  if (type === "s") {
    const index = Number.parseInt(raw, 10);
    return Number.isInteger(index) ? { sharedStringIndex: index } : "";
  }
  if (type === "str" || type === "e") return raw;
  if (type === "b") return raw === "1";
  if (raw === "") return "";
  const number = Number(raw);
  return Number.isFinite(number) ? number : raw;
}

async function resolveSharedStrings(pkg, wanted) {
  const xml = await pkg.getText("xl/sharedStrings.xml", { cache: false });
  const found = new Map();
  const regex = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/gi;
  let index = 0;
  let match;
  while ((match = regex.exec(xml))) {
    if (wanted.has(index)) {
      found.set(index, extractTextNodes(match[1]));
      if (found.size === wanted.size) break;
    }
    index += 1;
  }
  return found;
}

function extractTextNodes(xml) {
  const parts = [];
  const regex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi;
  let match;
  while ((match = regex.exec(xml))) parts.push(decodeXml(match[1]));
  return parts.join("");
}

function updateTableRef(xml, ref) {
  let updated = xml.replace(/(<table\b[^>]*\bref=")[^"]*(")/i, `$1${ref}$2`);
  updated = updated.replace(/(<autoFilter\b[^>]*\bref=")[^"]*(")/i, `$1${ref}$2`);
  return updated;
}

function updateWorksheetDimension(xml, startCol, startRow, endCol, endRow) {
  const match = xml.match(/<dimension\b[^>]*\bref="([^"]+)"[^>]*\/>/i);
  if (!match) return xml;
  let current;
  try {
    current = parseRange(match[1]);
  } catch {
    return xml;
  }
  const next = {
    startCol: Math.min(current.startCol, startCol),
    startRow: Math.min(current.startRow, startRow),
    endCol: Math.max(current.endCol, endCol),
    endRow: Math.max(current.endRow, endRow)
  };
  const ref = `${columnName(next.startCol)}${next.startRow}:${columnName(next.endCol)}${next.endRow}`;
  return xml.replace(/(<dimension\b[^>]*\bref=")[^"]*(")/i, `$1${ref}$2`);
}

async function markWorkbookForRecalculation(pkg) {
  if (!pkg.has("xl/workbook.xml")) return;
  let xml = await pkg.getText("xl/workbook.xml");
  if (/<calcPr\b[^>]*\/>/i.test(xml)) {
    xml = xml.replace(/<calcPr\b([^>]*)\/>/i, (_all, attrs) => {
      const cleaned = String(attrs)
        .replace(/\s+fullCalcOnLoad="[^"]*"/gi, "")
        .replace(/\s+forceFullCalc="[^"]*"/gi, "")
        .replace(/\s+calcMode="[^"]*"/gi, "");
      return `<calcPr${cleaned} fullCalcOnLoad="1" forceFullCalc="1" calcMode="auto"/>`;
    });
  } else {
    xml = xml.replace(/<\/workbook>/i, '<calcPr fullCalcOnLoad="1" forceFullCalc="1" calcMode="auto"/></workbook>');
  }
  pkg.setText("xl/workbook.xml", xml);
}

function translateFormulaRows(formula, baseRow, targetRow) {
  return String(formula || "").replace(/(\$?[A-Z]{1,3})(\$?)(\d+)/g, (full, col, absoluteRow, rowText) => {
    if (absoluteRow === "$") return full;
    return Number(rowText) === Number(baseRow) ? `${col}${targetRow}` : full;
  });
}

function parseRange(ref) {
  const text = String(ref || "").replace(/\$/g, "").trim();
  const [left, right = left] = text.split(":");
  const a = parseCellRef(left);
  const b = parseCellRef(right);
  if (!a || !b) throw new Error(`Invalid OOXML range: ${ref}`);
  return {
    startCol: Math.min(a.col, b.col),
    endCol: Math.max(a.col, b.col),
    startRow: Math.min(a.row, b.row),
    endRow: Math.max(a.row, b.row)
  };
}

function parseCellRef(ref) {
  const match = String(ref || "").replace(/\$/g, "").match(/^([A-Z]+)(\d+)$/i);
  if (!match) return null;
  return { col: columnNumber(match[1]), row: Number(match[2]) };
}

function columnNumber(name) {
  let number = 0;
  for (const char of String(name || "").toUpperCase()) {
    number = number * 26 + (char.charCodeAt(0) - 64);
  }
  return number;
}

function columnName(number) {
  let n = Number(number);
  let output = "";
  while (n > 0) {
    n -= 1;
    output = String.fromCharCode(65 + (n % 26)) + output;
    n = Math.floor(n / 26);
  }
  return output;
}

function parseAttributes(tag) {
  const attrs = {};
  const regex = /([:\w.-]+)\s*=\s*"([^"]*)"/g;
  let match;
  while ((match = regex.exec(String(tag || "")))) attrs[match[1]] = match[2];
  return attrs;
}

function decodeXml(value) {
  return String(value || "")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeXmlAttr(value) {
  return escapeXml(value).replace(/"/g, "&quot;");
}

function normalizeSheetEntry(value) {
  const text = String(value || "").replace(/\\/g, "/").trim();
  return text.startsWith("xl/worksheets/") ? text : `xl/worksheets/${text}`;
}

function requiredSession(sessions, sessionId) {
  const state = sessions.get(sessionId);
  if (!state) throw new Error("Bridge workbook file session is missing or already closed.");
  return state;
}

function itemBase(workbook) {
  return `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(workbook.driveId)}/items/${encodeURIComponent(workbook.id)}`;
}

function encodeDrivePath(path) {
  return String(path || "")
    .split("/")
    .filter(Boolean)
    .map(part => encodeURIComponent(part))
    .join("/");
}

async function graphJson(fetchImpl, url, token, label) {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!response.ok) throw new Error(`${label} failed (${response.status}): ${await safeResponseText(response)}`);
  return response.json();
}

async function safeResponseText(response) {
  try {
    return String(await response.text()).replace(/\s+/g, " ").slice(0, 500);
  } catch {
    return "No response body";
  }
}
