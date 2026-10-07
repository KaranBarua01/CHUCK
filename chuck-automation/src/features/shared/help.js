import {
  CHUCK_PHASE,
  CHUCK_VERSION
} from "../../config.js";

import {
  reply
} from "../../actions/slack/reply.js";
import { helpVisibleCapabilityKeys } from "../../core/capabilityRegistry.js";

export const HELP_CATEGORIES = Object.freeze([
  {
    number: 1,
    key: "qbo",
    title: "QBO & Performance",
    aliases: ["qbo", "performance", "qbo performance", "reporting"],
    lines: [
      "• `How many QBOs were achieved in August 2026? Break them into Meeting, NDA and RFQ.`",
      "• `QBOs by COE owner in August`",
      "• `find Equimin RFQ` — return the most recent matching RFQ from QFR history",
      "• `accounts list` — deterministic active account directory from D1 account mappings",
      "• `show Steve's accounts with zero QBOs this month`",
      "• `how are my accounts doing this month?`",
      "• `what happened yesterday?`",
      "• `what is going on with Phillips Precision?`",
      "• `Preview QBO Update 9/4/26` — build the official QBO post without posting or changing source data",
      "• `Post QBO Update 9/4/26` — human-only official post; QFR remains read-only and duplicate protection is stored in Durable Object state",
      "• Daily QBO posts use a deterministic Chuck shop-floor sign-off that changes by report date."
    ]
  },
  {
    number: 2,
    key: "meetings",
    title: "Meetings & Availability",
    aliases: ["meetings", "meeting", "availability", "slots", "meetings availability"],
    lines: [
      "• `meetings tomorrow`",
      "• `show only rescheduled meetings this week`",
      "• `all available slots September 15 EST`",
      "• `Phillips Precision slots September 15 EST`",
      "• `after 10 AM EST but before 1 PM CST on September 15`",
      "• Ask for meetings or available slots by account/client, date and timezone."
    ]
  },
  {
    number: 3,
    key: "ratings",
    title: "Ratings & Call Intelligence",
    aliases: ["ratings", "rating", "calls", "call intelligence", "signals"],
    lines: [
      "• `SDR Ratings for August 2026`",
      "• `average TL Rating in the last 2 weeks`",
      "• `show all SDRs with average TL Rating at least 3 in August`",
      "• `which accounts have average TL Rating below 3 this month?`",
      "• `which calls look promising this week?`",
      "• Ask about pricing, quotation, drawing/specification, volume and other Call Summary signals."
    ]
  },
  {
    number: 4,
    key: "organization",
    title: "Accounts & Organization",
    aliases: ["accounts", "organization", "people", "owners", "account organization"],
    lines: [
      "• `how is Sunil doing this month?`",
      "• `how are my accounts doing this month?`",
      "• `which APM has the most meetings this week?`",
      "• `QBOs by COE owner in August`",
      "• `What industries is MachineTek allowed to target?` — reads approved Client Policy only; Chuck will not infer policy from QFR history",
      "• `What are Phillips Precision scheduling rules?` — reads approved Scheduling Policy only",
      "• Ask who owns an account, who the APM/COE owner is, or break results down by SDR/account."
    ]
  },
  {
    number: 5,
    key: "documents",
    title: "Documents & Line Cards",
    aliases: ["documents", "document", "line cards", "line card", "files", "drive"],
    lines: [
      "• `give me Equimin line card`",
      "• `which active clients are missing line cards?` — inventory/readiness only; this never attempts unsolicited file delivery",
      "• Ask Chuck to find, fetch, send or share supported Drive documents."
    ]
  },
  {
    number: 6,
    key: "cleaner",
    title: "COE Cleaner",
    aliases: ["cleaner", "coe cleaner", "coecleaner", "cleaning"],
    lines: [
      "• `COE_Cleaner` — start RAW Seamless cleaning mode",
      "• Upload RAW file, then AI Domain Mapping file",
      "• Choose a Client from Chuck's approved Client list",
      "• Send Email Percentage + Manufacturing Process",
      "• Output Excel = CALL_DATA + EMAIL_DATA",
      "• Output CSV = CALL_DATA only",
      "• `Cancel Cleaner` / `stop` — discard the active Cleaner session",
      "• Client options come only from your QFR COE account mapping.",
      "• Domain mapping uses RAW `Website` only: exact approved domain match; no email/Company Website Domain/parent-domain rescue.",
      "• Unmapped eligible rows are preserved with mapping-dependent fields blank; mapping failure alone never deletes a person.",
      "• Timezone uses the InsideJob City/State chart only. Contact geography has priority; unresolved/invalid mapping defaults to CST; final timezone is always EST/CST/PST.",
      "• After files are generated, the Owner reviews them and chooses `Send Notification to Team` or `Clean again`.",
      "• `Send Notification to Team` posts the approved Cleaner summary to the configured team channel first, then starts the D1 append/dedupe pipeline. Bridge.xlsx is not used.",
      "• `Clean again` keeps RAW + mapping and asks Client / Email Percentage / Manufacturing Process again.",
      "• Before files are sent to Slack, the final Removal Gate removes approved QBO contacts from CALL+EMAIL, Wrong Number contacts from CALL only, and undelivered emails from EMAIL (using a replacement email when one is available).",
      "• Owner review and the approved team notification both show `QBOs Removed`, `Wrong Numbers Removed`, and `Undelivered Emails Removed` from the same Cleaner result.",
      "• `DB_Upsert` — upload an already-cleaned XLSX or CALL_DATA CSV; Chuck previews Bridge new/appearance/no-change counts, then Apply commits it without a password. (`Bridge_Upsert` remains a legacy alias.)",
      "• `COE_Reuse` — reuse an existing cleaned XLSX/CSV with an explicit new Client + Campaign; regeneration and removal rules run before preview, then Apply commits without a password.",
      "• `Outreach_Update` — preview Email or Call outreach result mappings and changed/no-op/NA counts before password-authorized batched updates.",
      "• `Bridge_To_COE_Master` — preview up to 10,000 scoped Bridge rows, then process authorized 1,000-row logical batches with appearance-only updates for existing Master emails."
    ]
  },
  {
    number: 7,
    key: "diagnostics",
    title: "Diagnostics & System",
    aliases: ["diagnostics", "system", "tests", "health", "qfr health"],
    lines: [
      "• `Chuck fast test` — critical deployment health",
      "• `Chuck medium test` — major feature/integration test",
      "• `Chuck detailed test` — detailed command/logic/lineage diagnostics",
      "• `qfr status` / `qfr health` / `qfr check`",
      "• `qfr refresh` — force a live QFR re-download",
      "• `why this answer` — show Chuck's canonical intent, resolved entities, date range/basis, filters/provenance, source authority, warnings and Response IDs for the previous business answer",
      "• `phase status` / `Chuck version`"
    ]
  },
  {
    number: 8,
    key: "admin",
    title: "Admin Commands",
    aliases: ["admin", "administrator", "admin commands"],
    lines: [
      "• `admin mapping help` — D1 Mapping Admin command guide",
      "• `mapping health` — mapping completeness without changing data",
      "• `update account mapping` — choose an account by number, then change COE / SDR / APM / PM or status",
      "• `update SDR reporting` — choose an SDR by number, then change ATL / TL / SDR email or status",
      "• `add account` · `add SDR @member` · `activate/deactivate account` · `activate/deactivate SDR`",
      "• Every mapping write requires fresh admin-password authentication in a Slack modal; the password is never requested in chat text.",
      "• `pause the cleaning` / `Resume Cleaning` remain authorized Cleaner-admin controls.",
      "• Drive admin upload/change/delete commands remain restricted to Chuck's existing admin controls."
    ]
  },
  {
    number: 9,
    key: "conversation",
    title: "Conversation & General Commands",
    aliases: ["conversation", "general", "follow ups", "followups", "social"],
    lines: [
      "• `why?` / `show me` / `what about Equimin?`",
      "• `break that down by account` / `now by SDR`",
      "• `summarize that` / `shorter` / `give me that in 3 lines`",
      "• `only the problems` / `only positives` / `just numbers`",
      "• `give me the management version` / `explain that simply`",
      "• `why does that matter?` / `what should we do next?`",
      "• `show Response ID 329`",
      "• `say hi to @person`",
      "• `autopilot start <task>` — create a scoped five-step run for a workflow that has an autopilot execution adapter.",
      "• `Go next` / `Go next if completed` — execute exactly the current autopilot step, report it, then advance one step.",
      "• `autopilot status` — show the current step and completed count; `cancel autopilot` stops the run without executing another step.",
      "• Casual conversation: `how are you?`, `thanks Chuck`, `tell me a joke`, `roast me`, `motivate me`."
    ]
  },
  {
    number: 10,
    key: "agents",
    title: "Trusted Agents & Learning",
    aliases: ["agents", "agent", "trusted agents", "learning", "claude", "viktor", "claude viktor"],
    lines: [
      "• Claude and Viktor may talk to Chuck only by explicitly mentioning `@Chuck`.",
      "• Their lane is read-only for QFR / SharePoint / Bridge / Drive business data. They cannot run Cleaner, DB_Upsert, admin, upload/delete, pause/resume or official QBO posting.",
      "• Normal per-thread agent turn cap is disabled by default; runaway protection defaults to 30 requests/minute and 300/hour per trusted bot.",
      "• Agent commands: `full record <Response ID>` · `QBOs <period> detail` · `daily qbo post <date>` · `account team for <account>` · `show/no show for <id>` · `show rate by SDR|account|ATL|slot <period>`.",
      "• `learn: phrase -> canonical phrase` — Claude/Viktor can submit evidence/candidates; only the authorized human learning admin can activate a safe language alias immediately.",
      "• Entity/identity aliases are candidates until authoritative approval; business rules never auto-promote.",
      "• `suggest rule: ...` — records a candidate with evidence; deterministic business rules never auto-promote.",
      "• Human controls: `disable learned alias <id>` · `rollback learning version <id>` · `show learned alias <id>` · `learning audit <id>`.",
      "• `learning status` · `show learned aliases` · `learning suggestions` · `learning observations`",
      "• Missing fields in agent records return explicit `NA`; Call Summary is not deliberately truncated for the agent contract."
    ]
  }
]);

export default {
  id: "help",
  label: "help",
  priority: 3000,
  agentAccess: "read",

  match(context) {
    const text = String(context.text || "").trim();
    // Human `agent help` is an alias for Help 10. Trusted bots keep their
    // dedicated agent-contract handler and must not be intercepted here.
    if (!context.isTrustedBot && /^(?:agent\s+help|trusted\s+agent\s+help)$/i.test(text)) return true;
    // Explicit Help grammar owns the turn before social routing. Compact
    // category commands (`Help1`, `help10`) and spaced forms are equivalent.
    return /^(?:chuck\s+)?help\s*\d+$/i.test(text) ||
      /^(?:help|chuck\s+help|commands?)(?:\s+.*)?$/i.test(text) ||
      /^(?:what\s+can\s+you\s+do)$/i.test(text) ||
      /^(?:how\s+(?:do|can)\s+(?:i|we)\s+add\s+(?:an?\s+)?sdr|how\s+to\s+add\s+(?:an?\s+)?sdr)\s*[?.!]*$/i.test(text);
  },

  async run(context) {
    const request = extractHelpRequest(context.text);
    if (!request) {
      await reply(context, buildHelpMenu());
      return;
    }

    const category = resolveCategory(request);
    if (!category) {
      await reply(
        context,
        [
          `I couldn't match Help category *${request}*.`,
          "",
          buildHelpMenu()
        ].join("\n")
      );
      return;
    }

    await reply(context, buildCategoryHelp(category));
  }
};

export function visibleHelpCategories() {
  const visible = helpVisibleCapabilityKeys();
  return HELP_CATEGORIES.filter(category => visible.has(category.key));
}

export function buildHelpMenu() {
  const categories = visibleHelpCategories();
  return [
    `*CHUCK HELP — ${CHUCK_VERSION}*`,
    `Phase ${CHUCK_PHASE.number}: ${CHUCK_PHASE.name}`,
    "",
    "What do you need help with?",
    "",
    ...categories.map(category => `${category.number}. *${category.title}*`),
    "",
    "Reply with the category number or name.",
    "Examples: `Help 6` · `Help COE Cleaner` · `Help Diagnostics`"
  ].join("\n");
}

export function buildCategoryHelp(category) {
  return [
    `*CHUCK HELP — ${category.title.toUpperCase()}*`,
    "",
    ...category.lines,
    "",
    "Use `Help` to return to the category menu."
  ].join("\n");
}

export function resolveCategory(value) {
  const normalized = normalize(value);
  if (!normalized) return null;

  const categories = visibleHelpCategories();
  const number = Number.parseInt(normalized, 10);
  if (Number.isInteger(number)) {
    return categories.find(category => category.number === number) || null;
  }

  return categories.find(category =>
    category.key === normalized ||
    category.title.toLowerCase() === normalized ||
    category.aliases.some(alias => normalize(alias) === normalized)
  ) || null;
}

function extractHelpRequest(text) {
  const source = String(text || "").trim();
  if (/^(?:agent\s+help|trusted\s+agent\s+help)$/i.test(source)) return "agents";
  if (/^(?:what\s+can\s+you\s+do)$/i.test(source)) return "";
  if (/^(?:how\s+(?:do|can)\s+(?:i|we)\s+add\s+(?:an?\s+)?sdr|how\s+to\s+add\s+(?:an?\s+)?sdr)\s*[?.!]*$/i.test(source)) return "admin";
  const match = source.match(/^(?:chuck\s+)?(?:help|commands?)\s*(.*)$/i);
  return String(match?.[1] || "").trim();
}

function normalize(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}
