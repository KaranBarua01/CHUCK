import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  parseTruthWorkbook
} from "../src/brains/truth/workbook.js";

const args = process.argv.slice(2);
const input = args.find(value => !value.startsWith("--")) || "QBO Form Results (6).xlsx";
const expectedAugustArg = args.find(value => value.startsWith("--expect-august="));
const expectedAugust = expectedAugustArg
  ? Number(expectedAugustArg.split("=")[1])
  : null;

const path = resolve(input);
const bytes = await readFile(path);

const snapshot = parseTruthWorkbook(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  {
    timezone: "America/Chicago",
    slotMinutes: 30
  }
);

// Structural invariants: these remain valid even when new rows are added.
assert.ok(snapshot.counts.meetingRows > 0, "Expected at least one QBO Form meeting row.");
assert.equal(snapshot.meetings.length, snapshot.counts.meetingRows);
assert.equal(
  snapshot.counts.totalEligibleQbos,
  snapshot.counts.approvedMeetingQbos + snapshot.counts.ndaQbos + snapshot.counts.rfqQbos
);
assert.equal(snapshot.qbos.length, snapshot.counts.totalEligibleQbos);
assert.equal(
  snapshot.counts.callSummaries,
  snapshot.meetings.filter(row => Boolean(row.callSummary)).length
);

// Current identity invariant: Microsoft Forms Response ID is the canonical
// record identity for Meeting/NDA/RFQ records. Worksheet row numbers are not
// allowed as a runtime record identifier or evidence reference.
const allResponseIds = snapshot.allRecords.map(row => String(row.responseId || "").trim());
assert.ok(allResponseIds.every(Boolean), "Found a QFR record without Response ID.");
assert.equal(
  new Set(allResponseIds).size,
  allResponseIds.length,
  "Found duplicate Response IDs across QBO Form / Non_meeting_QBO."
);
assert.ok(
  snapshot.allRecords.every(row => String(row.id || "") === String(row.responseId || "")),
  "Found a runtime record whose id is not its Response ID."
);
assert.ok(
  snapshot.allRecords.every(row => /Response ID/i.test(String(row.sourceRef || ""))),
  "Found a source reference that is not Response-ID based."
);
assert.ok(
  snapshot.allRecords.every(row => !/[A-Za-z_ ]+!\d+/.test(String(row.sourceRef || ""))),
  "Found a worksheet row-number reference in runtime lineage."
);

// Current organization invariant: Slack Member IDs and account-owner
// maps must be usable without AI guessing role or ownership.
const organization = snapshot.organization || {};
const actors = organization.actors || [];
const actorIds = actors.map(actor => String(actor.memberId || "").trim()).filter(Boolean);
assert.ok(actors.length > 0, "Organization graph has no mapped actors.");
assert.equal(new Set(actorIds).size, actorIds.length, "Duplicate Slack Member IDs found in organization graph.");
assert.ok(Object.keys(organization.accountOwnership || {}).length > 0, "Organization graph has no account ownership mappings.");
assert.ok((organization.roleMembers?.SDR || []).length > 0, "Organization graph has no SDR role members.");
assert.ok((organization.roleMembers?.COE || []).length > 0, "Organization graph has no COE role members.");
assert.ok((organization.roleMembers?.APM || []).length > 0, "Organization graph has no APM role members.");
assert.ok(
  snapshot.people.filter(person => person.memberId).every(person => organization.byMemberId?.[person.memberId]?.roles?.includes("SDR")),
  "A mapped SDR Slack Member ID is missing its SDR actor role."
);
for (const ownership of Object.values(organization.accountOwnership || {})) {
  if (ownership.coe?.memberId) {
    assert.ok(organization.byMemberId?.[ownership.coe.memberId]?.roles?.includes("COE"), `COE owner ${ownership.coe.owner} is missing a COE actor role.`);
  }
  if (ownership.apm?.memberId && ownership.apm.memberId !== "0") {
    assert.ok(organization.byMemberId?.[ownership.apm.memberId]?.roles?.includes("APM"), `APM owner ${ownership.apm.owner} is missing an APM actor role.`);
  }
}

assert.ok(
  snapshot.qbos.every(row => ["Meeting", "NDA", "RFQ"].includes(row.qboType)),
  "Found an unsupported QBO type."
);

assert.ok(
  snapshot.meetings
    .filter(row => row.qboEligible)
    .every(row => row.approvedBoolean && row.actualDate),
  "An eligible Meeting QBO violated Approved=Yes + Actual Date."
);

assert.ok(
  snapshot.nonMeetingQbos.every(row =>
    row.qboEligible &&
    row.actualDate === row.bookedDate &&
    row.qboAchievementDate === row.bookedDate &&
    row.qboExecutionDate === row.bookedDate
  ),
  "An NDA/RFQ violated the Booked Date = Actual Date business rule."
);

assert.ok(
  snapshot.qbos.every(row =>
    row.qboAchievementDate === "" || /^\d{4}-\d{2}-\d{2}$/.test(row.qboAchievementDate)
  ),
  "Found an invalid achievement-date key."
);

assert.ok(
  snapshot.qbos.every(row =>
    row.qboExecutionDate === "" || /^\d{4}-\d{2}-\d{2}$/.test(row.qboExecutionDate)
  ),
  "Found an invalid execution-date key."
);

const augustAchievement = snapshot.qbos.filter(row =>
  row.qboAchievementDate >= "2026-08-01" &&
  row.qboAchievementDate <= "2026-08-31"
);
const augustMeetingAchievement = augustAchievement.filter(row => row.qboType === "Meeting");
const augustNonMeetingAchievement = augustAchievement.filter(row =>
  row.qboType === "NDA" || row.qboType === "RFQ"
);
const augustMeetingExecution = snapshot.qbos.filter(row =>
  row.qboType === "Meeting" &&
  row.qboExecutionDate >= "2026-08-01" &&
  row.qboExecutionDate <= "2026-08-31"
);

if (Number.isFinite(expectedAugust)) {
  assert.equal(
    augustAchievement.length,
    expectedAugust,
    `August achievement count did not match --expect-august=${expectedAugust}.`
  );
}

console.log(JSON.stringify({
  validation: "PASS",
  note: "Counts are reported, not hard-coded. New workbook rows will not falsely fail validation.",
  workbook: path,
  meetingRows: snapshot.counts.meetingRows,
  approvedMeetingQbos: snapshot.counts.approvedMeetingQbos,
  ndaQbos: snapshot.counts.ndaQbos,
  rfqQbos: snapshot.counts.rfqQbos,
  totalEligibleQbos: snapshot.counts.totalEligibleQbos,
  callSummaries: snapshot.counts.callSummaries,
  responseIds: snapshot.counts.responseIds,
  august2026: {
    achievementMeetingQbos: augustMeetingAchievement.length,
    achievementNonMeetingQbos: augustNonMeetingAchievement.length,
    achievementTotalQbos: augustAchievement.length,
    executionMeetingQbos: augustMeetingExecution.length
  },
  accounts: snapshot.accounts.length,
  people: snapshot.people.length,
  organization: {
    actors: actors.length,
    ownedAccounts: Object.keys(organization.accountOwnership || {}).length,
    roles: Object.fromEntries(Object.entries(organization.roleMembers || {}).map(([role, members]) => [role, members.length]))
  }
}, null, 2));
