// ======================================================
// CHUCK 3.9.6 - INTELLIGENCE TOOL-CALL BUDGET
// ======================================================
// One Slack turn may invoke planner/repair/interpretation model calls, but the
// total is bounded. Business calculations themselves remain deterministic.
// ======================================================

import { getQfrConfig } from "../config.js";

export function claimIntelligenceToolCall(context, label = "tool") {
  const config = getQfrConfig(context?.env || {});
  const limit = Math.max(1, Math.min(12, Number(config.intelligenceMaxToolCalls || 6)));
  const used = Number(context?.__chuckIntelligenceToolCalls || 0);
  if (used >= limit) {
    const error = new Error(`Intelligence tool-call budget exhausted (${used}/${limit}) before ${label}.`);
    error.code = "INTELLIGENCE_TOOL_BUDGET";
    throw error;
  }
  if (context && typeof context === "object") context.__chuckIntelligenceToolCalls = used + 1;
  return { used: used + 1, limit, label };
}

export function intelligenceToolCallCount(context) {
  return Number(context?.__chuckIntelligenceToolCalls || 0);
}
