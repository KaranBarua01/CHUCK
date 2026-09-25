interface BridgeCleanupResult {
  mode: string;
  table: string;
  rowsDeleted: number;
  rowsRemaining: number;
  retentionDays: number;
  status: string;
}

function main(
  workbook: ExcelScript.Workbook,
  mode: string,
  retentionDays: number = 14
): BridgeCleanupResult {
  const normalized = String(mode ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

  if (["clean_tblbridge", "clean_bridge", "tblbridge", "bridge"].includes(normalized)) {
    const table = workbook.getTable("tblBridge");
    if (!table) throw new Error("Table 'tblBridge' was not found in Bridge.xlsx.");

    const originalCount = table.getRowCount();
    deleteAllRows(table, originalCount);

    return {
      mode: "clean_tblbridge",
      table: "tblBridge",
      rowsDeleted: originalCount,
      rowsRemaining: 0,
      retentionDays: 0,
      status: `SUCCESS - ${originalCount} row(s) deleted from tblBridge; headers preserved.`
    };
  }

  if ([
    "clean_wrkbook_info",
    "clean_workbook_info",
    "wrkbook_info",
    "workbook_info"
  ].includes(normalized)) {
    const days = Number.isFinite(retentionDays) && retentionDays > 0
      ? Math.floor(retentionDays)
      : 14;

    const table = workbook.getTable("wrkbook_info");
    if (!table) throw new Error("Table 'wrkbook_info' was not found in Bridge.xlsx.");

    const headers = table.getHeaderRowRange().getTexts()[0].map(v => String(v ?? "").trim());
    const processedAtIndex = headers.findIndex(v => normalizeHeader(v) === "processed at");
    if (processedAtIndex < 0) {
      throw new Error("wrkbook_info is missing required column 'Processed At'.");
    }

    const rowCount = table.getRowCount();
    if (rowCount === 0) {
      return {
        mode: "clean_wrkbook_info",
        table: "wrkbook_info",
        rowsDeleted: 0,
        rowsRemaining: 0,
        retentionDays: days,
        status: `SUCCESS - wrkbook_info already empty; ${days}-day retention applied.`
      };
    }

    const values = table.getRangeBetweenHeaderAndTotal().getValues();
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const deleteIndexes: number[] = [];

    for (let i = 0; i < values.length; i++) {
      const timestamp = parseDateValue(values[i][processedAtIndex]);
      // Blank/unparseable timestamps are preserved for safety.
      if (timestamp !== null && timestamp < cutoff) deleteIndexes.push(i);
    }

    deleteIndexes.sort((a, b) => b - a);
    for (const index of deleteIndexes) {
      table.deleteRowsAt(index, 1);
    }

    return {
      mode: "clean_wrkbook_info",
      table: "wrkbook_info",
      rowsDeleted: deleteIndexes.length,
      rowsRemaining: table.getRowCount(),
      retentionDays: days,
      status: `SUCCESS - removed ${deleteIndexes.length} wrkbook_info row(s) older than ${days} days; newer naming history preserved.`
    };
  }

  throw new Error(
    "Invalid cleanup mode. Use 'clean_tblbridge' or 'clean_wrkbook_info'."
  );
}

function deleteAllRows(table: ExcelScript.Table, count: number): void {
  let remaining = count;
  const DELETE_BATCH_SIZE = 500;
  while (remaining > 0) {
    const batch = Math.min(DELETE_BATCH_SIZE, remaining);
    table.deleteRowsAt(0, batch);
    remaining -= batch;
  }
}

function parseDateValue(value: string | number | boolean): number | null {
  if (typeof value === "number") {
    // Excel 1900 date system serial -> UTC milliseconds.
    const base = Date.UTC(1899, 11, 30);
    return base + Math.floor(value) * 86400000;
  }

  const text = String(value ?? "").trim();
  if (!text) return null;

  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeHeader(value: string): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}
