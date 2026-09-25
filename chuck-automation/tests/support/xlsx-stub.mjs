function decodeJson(data) {
  try {
    if (typeof data === 'string') return JSON.parse(data);
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || []);
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('3.9.99 focused test stub: unsupported workbook payload');
  }
}

export function read(data) {
  const parsed = decodeJson(data);
  const rows = Array.isArray(parsed?.rows) ? parsed.rows : [];
  return {
    SheetNames: ['CALL_DATA'],
    Sheets: { CALL_DATA: { __rows: rows } }
  };
}

export function write(workbook) {
  const firstName = workbook?.SheetNames?.[0] || 'Sheet1';
  const rows = workbook?.Sheets?.[firstName]?.__rows || [];
  return new TextEncoder().encode(JSON.stringify({ rows }));
}

export const utils = {
  book_new() { return { SheetNames: [], Sheets: {} }; },
  aoa_to_sheet(rows) { return { __rows: Array.isArray(rows) ? rows : [] }; },
  book_append_sheet(workbook, sheet, name) {
    workbook.SheetNames.push(name);
    workbook.Sheets[name] = sheet;
  },
  sheet_to_json(sheet) { return sheet?.__rows || []; },
  sheet_to_csv(sheet, { FS = ',', RS = '\n' } = {}) {
    return (sheet?.__rows || []).map(row => (row || []).map(value => {
      const text = String(value ?? '');
      return /[",\n]/.test(text) ? `"${text.replaceAll('"','""')}"` : text;
    }).join(FS)).join(RS);
  }
};
