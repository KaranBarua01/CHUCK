// ======================================================
// CHUCK 3.9.93ph1 - LEARNING TEXT SANITIZER
// ======================================================
// Removes Slack transport/mention noise before phrases enter or leave
// the learning registry. Business wording is otherwise preserved.
// ======================================================

export function sanitizeLearningText(value, maxLength = 600) {
  const limit = Math.max(1, Number(maxLength || 600));
  return String(value ?? "")
    .replace(/<@[A-Z0-9]+(?:\|[^>]+)?>/gi, " ")
    .replace(/(^|\s)@chuck\b/gi, "$1")
    .replace(/\b(?:sent\s+from\s+slack|via\s+slack)\b.*$/i, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“”']+|["“”']+$/g, "")
    .trim()
    .slice(0, limit)
    .trim();
}
