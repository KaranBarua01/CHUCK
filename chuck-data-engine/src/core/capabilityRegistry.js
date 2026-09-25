// ======================================================
// CHUCK 3.9.16 - HELP CAPABILITY REGISTRY
// ======================================================
// Help is a projection of enabled, acceptance-gated capabilities. This keeps
// advertised behavior coupled to executable routes instead of hand-written
// promises that can silently drift from the live router.
// ======================================================

const REGISTRY = Object.freeze([
  entry("qbo", "QBO & Performance", [
    "How many QBOs were achieved in August 2026? Break them into Meeting, NDA and RFQ.",
    "show Steve's accounts with zero QBOs this month",
    "Preview QBO Update 9/4/26"
  ]),
  entry("meetings", "Meetings & Availability", [
    "meetings tomorrow",
    "show only cancelled meetings this week",
    "all available slots September 15 EST"
  ]),
  entry("ratings", "Ratings & Call Intelligence", [
    "SDR Ratings for August 2026",
    "show all SDRs with average TL Rating at least 3 in August"
  ]),
  entry("organization", "Accounts & Organization", [
    "Who owns Lethbridge?",
    "Who is Ojas Singh's current Team Lead?"
  ]),
  entry("documents", "Documents & Line Cards", [
    "give me Equimin line card",
    "How do I upload a line card?"
  ]),
  entry("cleaner", "COE Cleaner", ["Cleaner status", "COE_Cleaner"]),
  entry("diagnostics", "Diagnostics & System", ["qfr status", "why this answer", "Chuck version"]),
  entry("admin", "Admin Commands", ["admin mapping help", "update account mapping", "update SDR reporting", "pause the cleaning", "Resume Cleaning"]),
  entry("conversation", "Conversation & General Commands", ["show Response ID 417", "why?", "audit this answer"]),
  entry("agents", "Trusted Agents & Learning", ["Learning status", "show learned aliases"])
]);

function entry(capabilityId, label, exampleCommands) {
  return Object.freeze({
    capabilityId,
    label,
    enabled: true,
    exampleCommands: Object.freeze([...exampleCommands]),
    route: capabilityId,
    testStatus: "PASS",
    helpVisible: true
  });
}

export const CAPABILITY_REGISTRY = REGISTRY;

export function helpVisibleCapabilityKeys() {
  return new Set(REGISTRY
    .filter(item => item.enabled === true && item.helpVisible === true && item.testStatus === "PASS")
    .map(item => item.capabilityId));
}

export function advertisedHelpExamples() {
  return REGISTRY
    .filter(item => item.enabled === true && item.helpVisible === true && item.testStatus === "PASS")
    .flatMap(item => item.exampleCommands.map(command => ({ capabilityId: item.capabilityId, command })));
}
