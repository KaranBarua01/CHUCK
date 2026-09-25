// ======================================================
// CHUCK 3.9.6 - INTERNAL SPECIALIST CAPABILITY REGISTRY
// ======================================================
// Specialists are capability labels, not separate Slack personas or models.
// They make planning/audit artifacts explicit without changing business truth.
// ======================================================

export const SPECIALISTS = Object.freeze({
  QBO_ANALYST: Object.freeze({ sources: ["qfr_qbos"], concepts: ["qbo", "nda", "rfq", "booked_date"] }),
  MEETING_ANALYST: Object.freeze({ sources: ["qfr_meetings"], concepts: ["meeting", "outcome", "show", "no show", "actual_date"] }),
  RATING_ANALYST: Object.freeze({ sources: ["qfr_meetings"], concepts: ["rating", "sdr_rating", "tl_rating", "completeness"] }),
  ACCOUNT_ANALYST: Object.freeze({ sources: ["qfr_meetings", "qfr_qbos", "organization"], concepts: ["account", "client", "ownership"] }),
  CLIENT_INTELLIGENCE: Object.freeze({ sources: ["qfr_meetings", "client_documents"], concepts: ["prospect", "fit", "industry", "target"] }),
  ORGANIZATION_RESOLVER: Object.freeze({ sources: ["organization"], concepts: ["sdr", "coe", "atl", "tl", "apm", "person"] }),
  SYSTEM_DIAGNOSTICS: Object.freeze({ sources: [], concepts: ["diagnostic", "health", "why this answer"] })
});

export function inferSpecialists(plan = {}) {
  const datasets = new Set(plan.mode === "composite"
    ? (plan.pipelines || []).flatMap(item => item.datasets || [])
    : plan.datasets || []);
  const text = JSON.stringify(plan).toLowerCase();
  const selected = [];

  for (const [id, definition] of Object.entries(SPECIALISTS)) {
    const sourceHit = definition.sources.some(source => datasets.has(source));
    const conceptHit = definition.concepts.some(concept => text.includes(String(concept).toLowerCase()));
    if (sourceHit && conceptHit) selected.push(id);
  }

  if (datasets.has("qfr_qbos") && !selected.includes("QBO_ANALYST")) selected.push("QBO_ANALYST");
  if (datasets.has("qfr_meetings") && !selected.includes("MEETING_ANALYST")) selected.push("MEETING_ANALYST");
  if (datasets.has("organization") && !selected.includes("ORGANIZATION_RESOLVER")) selected.push("ORGANIZATION_RESOLVER");
  return selected.slice(0, 6);
}
