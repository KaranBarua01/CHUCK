// ======================================================
// CHUCK 3.9.9 - DETERMINISTIC PERSON DIRECTORY
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { loadD1DirectorySnapshot } from "../qbo-d1/operationalReader.js";
import { buildCanonicalPersonRegistry } from "../../identity/personSemantics.js";
import { recordBusinessProvenance } from "../../memory/provenance.js";

const ROLE_LABELS = Object.freeze({
  SDR: "SDRs",
  COE: "COEs",
  ATL: "ATLs",
  TL: "TLs",
  APM: "APMs"
});

export default {
  id: "person-directory",
  label: "Canonical person directory",
  priority: 2924,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    return Boolean(parseDirectoryRole(context?.text));
  },

  async run(context) {
    const role = parseDirectoryRole(context?.text);
    const snapshot = await loadD1DirectorySnapshot(context.env);
    const registry = buildCanonicalPersonRegistry(snapshot);
    const names = [...new Set((registry.identities || [])
      .filter(identity => (identity.valid_roles || []).includes(role))
      .map(identity => canonicalRoleName(identity, role))
      .filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));

    const label = ROLE_LABELS[role] || `${role}s`;
    if (!names.length) {
      await reply(context, `I couldn't load any mapped ${label} from the current D1 operational mapping. I did not invent a directory.`);
      return;
    }

    const pageSize = 60;
    const pages = Math.ceil(names.length / pageSize);
    for (let page = 0; page < pages; page += 1) {
      const slice = names.slice(page * pageSize, (page + 1) * pageSize);
      const lines = [
        `*Mapped ${label} — ${names.length}*${pages > 1 ? ` · ${page + 1}/${pages}` : ""}`,
        ...slice.map((name, index) => `${page * pageSize + index + 1}. ${name}`)
      ];
      await reply(context, lines.join("\n"), { partKey: `person-directory-${role.toLowerCase()}-${page + 1}`, responseType: "human-text" });
    }

    await recordBusinessProvenance(context, {
      plan: {
        intent: "person_directory",
        question: context.text,
        requestContract: {
          request_id: context.requestId || "",
          raw_text: context.text,
          intent: { canonical_intent: "person_directory", confidence: 1 },
          entities: { accounts: [], people: [], response_ids: [], companies: [] },
          period: { start: "", end: "", timezone: "", basis: "current registry", confidence: 1 },
          filters: [{ field: "role", operator: "=", value: role, source: "explicit", required: true }],
          source_authority: "D1 operational mapping / canonical person registry",
          unresolved_constraints: [],
          assumptions: []
        }
      },
      result: {
        kind: "person-directory",
        recordIds: [],
        warnings: [],
        canonicalResult: {
          interpretation: { source: "D1 operational mapping / canonical person registry", filters: [{ field: "role", operator: "=", value: role }] },
          lineage: { source: "CHUCK_DATA_DB mapping tables", record_ids: [] }
        }
      },
      response: `Mapped ${label} — ${names.length}`
    });
  }
};

function parseDirectoryRole(text) {
  const value = String(text || "")
    .trim()
    .replace(/[?.!]+$/g, "")
    .replace(/\s+in\s+(?:the\s+)?current\s+qfr\s+truth\s+layer(?:\.?)\s*(?:names\s+only)?$/i, "")
    .replace(/\s*[.,;:-]*\s*names\s+only$/i, "")
    .trim();
  const patterns = [
    ["SDR", /^(?:sdrs?|list\s+(?:all\s+|mapped\s+|all\s+mapped\s+)?sdrs?|show\s+(?:all\s+|mapped\s+|all\s+mapped\s+)?sdrs?|who\s+are\s+(?:the\s+)?sdrs?)$/i],
    ["COE", /^(?:coes?|list\s+(?:all\s+|mapped\s+|all\s+mapped\s+)?coes?|show\s+(?:all\s+|mapped\s+|all\s+mapped\s+)?coes?|who\s+are\s+(?:the\s+)?coes?)$/i],
    ["ATL", /^(?:atls?|list\s+(?:all\s+|mapped\s+|all\s+mapped\s+)?atls?|show\s+(?:all\s+|mapped\s+|all\s+mapped\s+)?atls?|who\s+are\s+(?:the\s+)?atls?)$/i],
    ["TL", /^(?:tls?|team\s+leads?|list\s+(?:all\s+|mapped\s+|all\s+mapped\s+)?(?:tls?|team\s+leads?)|show\s+(?:all\s+|mapped\s+|all\s+mapped\s+)?(?:tls?|team\s+leads?)|who\s+are\s+(?:the\s+)?(?:tls?|team\s+leads?))$/i],
    ["APM", /^(?:apms?|list\s+(?:all\s+|mapped\s+|all\s+mapped\s+)?apms?|show\s+(?:all\s+|mapped\s+|all\s+mapped\s+)?apms?|who\s+are\s+(?:the\s+)?apms?)$/i]
  ];
  return patterns.find(([, pattern]) => pattern.test(value))?.[0] || "";
}

function canonicalRoleName(identity, role) {
  const roleNames = identity?.role_names?.[role] || [];
  return String(roleNames[0] || identity?.canonical_name || "").trim();
}
