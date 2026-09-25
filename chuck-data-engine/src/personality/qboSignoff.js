// ======================================================
// CHUCK 3.3.0-alpha.2.5.2.3.10 - DAILY QBO SIGN-OFF
// ======================================================
// Deterministic by report date: Preview and Post always use the same line,
// while consecutive calendar dates get a different Chuck shop-floor close.
// No AI call is required, so this adds zero model latency.
// ======================================================

const OPENINGS = Object.freeze([
  "Chuck walked the line",
  "Chuck checked the gauges",
  "Chuck tightened the last bolt",
  "Chuck swept the shop floor",
  "Chuck counted every win",
  "Chuck gave the scoreboard a tap",
  "Chuck shut the tool chest",
  "Chuck signed off the work order",
  "Chuck checked the welds",
  "Chuck gave the machinery one last look",
  "Chuck rang the shift bell",
  "Chuck stacked the day's wins",
  "Chuck put the wrench back on the pegboard",
  "Chuck checked the pressure gauge",
  "Chuck closed the bay doors",
  "Chuck tipped his hat to the crew",
  "Chuck stamped today's production card",
  "Chuck walked the final inspection",
  "Chuck cleared the last station"
]);

const ENDINGS = Object.freeze([
  "and left the scoreboard humming.",
  "and called the shift square.",
  "and sent another good day down the line.",
  "and declared the shop in good order.",
  "and left the numbers bolted down tight.",
  "and sent the crew home with the board looking sharp.",
  "and marked the day's work complete.",
  "and said the line earned its supper.",
  "and left no loose bolts on the board.",
  "and parked the numbers exactly where they belong.",
  "and gave today's output the Texas nod.",
  "and put another clean shift in the books.",
  "and left the shop running true.",
  "and called today's production fit for delivery.",
  "and put the final stamp on the scoreboard.",
  "and sent the day's wins out the loading dock.",
  "and left the crew's numbers standing tall.",
  "and called the machinery officially satisfied.",
  "and closed the books with the bolts still tight.",
  "and left tomorrow a clean bench to work from."
]);

export function qboSignoffForDate(dateKey) {
  const dayNumber = dayIndex(dateKey);
  const openingIndex = modulo(dayNumber, OPENINGS.length);
  const endingIndex = modulo(Math.floor(dayNumber / OPENINGS.length), ENDINGS.length);
  return `${OPENINGS[openingIndex]} ${ENDINGS[endingIndex]}`;
}

function dayIndex(dateKey) {
  const match = String(dateKey || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return Math.floor(Date.now() / 86400000);
  }

  const epoch = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.floor(epoch / 86400000);
}

function modulo(value, divisor) {
  return ((Number(value) % divisor) + divisor) % divisor;
}
