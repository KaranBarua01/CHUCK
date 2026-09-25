// ======================================================
// CHUCK 3.9.97-ph1p0 - COMPACT EVIDENCE PAGINATION
// ======================================================

export const EVIDENCE_PAGE_SIZE = 20;

export function pageEvidenceIds(ids = [], offset = 0, pageSize = EVIDENCE_PAGE_SIZE) {
  const unique = [...new Set((ids || []).map(value => String(value || "").trim()).filter(Boolean))];
  const size = Math.max(1, Math.min(50, Number(pageSize || EVIDENCE_PAGE_SIZE)));
  const maxOffset = unique.length ? Math.floor((unique.length - 1) / size) * size : 0;
  const safeOffset = Math.min(Math.max(0, Number(offset || 0)), maxOffset);
  const pageIds = unique.slice(safeOffset, safeOffset + size);
  return {
    ids: pageIds,
    offset: safeOffset,
    pageSize: size,
    total: unique.length,
    start: pageIds.length ? safeOffset + 1 : 0,
    end: safeOffset + pageIds.length,
    hasNext: safeOffset + size < unique.length,
    hasPrevious: safeOffset > 0
  };
}

export function renderEvidencePage(snapshot = {}, page = {}, options = {}) {
  const wanted = new Set((page.ids || []).map(String));
  const source = snapshot?.allRecords || [...(snapshot?.meetings || []), ...(snapshot?.nonMeetingQbos || []), ...(snapshot?.qbos || [])];
  const byId = new Map(source.map(record => [String(record?.responseId || record?.id || "").trim(), record]));
  const records = (page.ids || []).map(id => byId.get(String(id))).filter(Boolean);
  const title = options.title || "Underlying records";
  const lines = [`*${title}*`, `${page.total} records matched · showing ${page.start}–${page.end}.`, ""];
  for (const record of records) {
    const id = String(record?.responseId || record?.id || "NA");
    const date = record?.qboAchievementDate || record?.bookedDate || record?.actualDate || "";
    const type = record?.qboType || record?.kind || "Record";
    const label = [record?.account, record?.company, record?.sdrName ? `SDR: ${record.sdrName}` : ""].filter(Boolean).join(" · ");
    lines.push(`• ${date ? `${date} · ` : ""}${type} · ${label || "QFR record"} · Response ID ${id}`);
  }
  return lines.join("\n");
}
