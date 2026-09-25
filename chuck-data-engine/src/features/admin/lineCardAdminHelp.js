// ======================================================
// CHUCK 3.9.12 - LINE-CARD ADMIN / HELP ACCESS ROUTE
// ======================================================
// Read-only classification for operational questions. Working line-card
// retrieval and destructive/admin execution paths remain untouched.
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { isLineCardAdminHelpRequest } from "../lineCard.js";

export default {
  id: "line-card-admin-help",
  label: "line card admin help",
  priority: 2260,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    return isLineCardAdminHelpRoute(context.text || context.sanitizedRawText || context.rawText || "");
  },

  async run(context) {
    await reply(context, [
      "*Line-card admin workflow*",
      "Retrieval and administration are separate paths.",
      "• Upload/add: use the authenticated line-card admin upload workflow with the file attached.",
      "• Replace/change/update: use the authenticated replace workflow and identify the existing line card.",
      "• Delete/remove: use the authenticated delete workflow; destructive actions still require the existing authorization/confirmation checks.",
      "This help request is read-only — it did not upload, replace, delete, or modify a Drive file."
    ].join("\n"));
  }
};

export function isLineCardAdminHelpRoute(text) {
  const value = String(text || "").trim();
  if (!/\bline[- ]?cards?\b/i.test(value)) return false;

  // Reuse the existing classification first, then cover general admin/process
  // questions without capturing imperative destructive commands.
  if (isLineCardAdminHelpRequest(value)) return true;

  const asksForHelp = /^(?:how|what|where|which|can|could|should|would|help)\b/i.test(value) ||
    /\b(?:admin(?:istration)?\s+process|admin\s+workflow|management\s+process|instructions?|steps?|process)\b/i.test(value);
  const operationalLanguage = /\b(?:upload|add|replace|change|update|delete|remove|manage|admin|administer|process|workflow)\b/i.test(value);
  return asksForHelp && operationalLanguage;
}
