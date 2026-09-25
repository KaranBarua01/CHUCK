// ======================================================
// CHUCK 3.9.6.5 - DETERMINISTIC ACCOUNT DIRECTORY
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { getTruthSnapshot } from "../../brains/truth/reader.js";
import { recordBusinessProvenance } from "../../memory/provenance.js";
import { listAccountMappings } from "../mapping-admin/store.js";

export default {
  id: "account-list",
  label: "Canonical account list",
  priority: 2925,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    return /^(?:accounts?|accounts?\s+list|list\s+(?:all\s+|active\s+)?accounts?|show\s+(?:all\s+|active\s+)?accounts?|active\s+accounts?|clients?|list\s+(?:all\s+|active\s+)?clients?|show\s+(?:all\s+|active\s+)?clients?)$/i.test(String(context?.text || "").trim());
  },

  async run(context) {
    let accounts = [];
    let sourceAuthority = "D1 account_team_mapping";
    let d1ReadSucceeded = false;
    if (context?.env?.CHUCK_DATA_DB) {
      try {
        accounts = (await listAccountMappings(context.env, { activeOnly: true }))
          .map(row => String(row?.account || "").trim())
          .filter(Boolean);
        d1ReadSucceeded = true;
      } catch (error) {
        console.warn("Chuck mapping D1 account-list read failed; using QFR Truth fallback:", error);
      }
    }

    if (d1ReadSucceeded && !accounts.length) {
      await reply(context, "*Active InsideJob Accounts — 0*\nNo active accounts are currently mapped in D1.", { partKey: "accounts-list-empty", responseType: "human-text" });
      return;
    }

    if (!accounts.length) {
      const snapshot = await getTruthSnapshot(context.env);
      accounts = [...new Set((snapshot.accounts || []).map(value => String(value || "").trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b));
      sourceAuthority = "QFR Truth Layer / active Account registry";
    }

    if (!accounts.length) {
      await reply(context, "I couldn't load an authorized active-account list from D1 or the current QFR Truth Layer. I did not invent one.");
      return;
    }

    const pageSize = 60;
    const pages = Math.ceil(accounts.length / pageSize);
    for (let page = 0; page < pages; page += 1) {
      const slice = accounts.slice(page * pageSize, (page + 1) * pageSize);
      const lines = [
        `*Active InsideJob Accounts — ${accounts.length}*${pages > 1 ? ` · ${page + 1}/${pages}` : ""}`,
        ...slice.map((account, index) => `${page * pageSize + index + 1}. ${account}`)
      ];
      await reply(context, lines.join("\n"), { partKey: `accounts-list-${page + 1}`, responseType: "human-text" });
    }
    await recordBusinessProvenance(context, {
      plan: {
        intent: "account_list",
        question: context.text,
        requestContract: {
          request_id: context.requestId || "",
          raw_text: context.text,
          intent: { canonical_intent: "account_list", confidence: 1 },
          entities: { accounts: [], people: [], response_ids: [], companies: [] },
          period: { start: "", end: "", timezone: "", basis: "current registry", confidence: 1 },
          filters: [], source_authority: sourceAuthority, unresolved_constraints: [], assumptions: []
        }
      },
      result: { kind: "account-list", recordIds: [], warnings: [], canonicalResult: { interpretation: { source: sourceAuthority, filters: [] }, lineage: { source: sourceAuthority, record_ids: [] } } },
      response: `Active InsideJob Accounts — ${accounts.length}`
    });
  }
};
