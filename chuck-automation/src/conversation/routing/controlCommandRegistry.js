// ======================================================
// CHUCK 3.9.6 - DETERMINISTIC CONTROL COMMAND REGISTRY
// ======================================================

const COMMANDS = Object.freeze([
  { family: "help", route: "help", re: /^(?:help|chuck\s+help|commands?)(?:\s+(?:[1-9]|10|[a-z][a-z\s-]*))?$|^what\s+can\s+you\s+do$/i },
  { family: "autopilot", route: "autopilot", re: /^(?:go\\s+next(?:\\s+if\\s+completed)?|autopilot(?:\\s+(?:status|cancel|stop))?|(?:cancel|stop)\\s+autopilot|autopilot\\s+(?:start\\s+)?\\S[\\s\\S]*)$/i },
  { family: "version", route: "qfr-health", re: /^(?:chuck\s+version|version|phase\s+status|what\s+phase(?:\s+are\s+we\s+in)?)$/i },
  { family: "diagnostics", route: "self-diagnostics", re: /^(?:chuck\s+)?(?:fast|medium|detailed)\s+test$|^(?:qfr\s+(?:status|health|check|refresh)|(?:test|check)\s+qfr)$/i },
  { family: "provenance", route: "why-this-answer", re: /^(?:why\s+this\s+answer|explain\s+this\s+answer|explain\s+how\s+you\s+got\s+that|why\s+did\s+you\s+answer\s+that\s+way|how\s+did\s+you\s+calculate\s+that)$/i },
  { family: "learning", route: "learning-registry", re: /^(?:learn|teach\s+chuck|correction)\s*:|^(?:suggest\s+rule|learning\s+suggestion|propose\s+rule)\s*:|^(?:learning\s+(?:status|suggestions|observations|audit)(?:\s+.*)?|show\s+(?:learned\s+)?aliases|show\s+learning\s+registry|disable\s+learned\s+alias\b.*|rollback\s+learning\s+version\b.*|show\s+learned\s+alias\b.*)$/i },
  { family: "cleaner", route: "coe-cleaner", re: /^(?:coe[_\s-]*cleaner|cleaner)(?:\s+(?:help|status))?$|^(?:cancel|stop|pause|resume)\s+(?:coe\s+)?cleaner$|^(?:pause|resume)\s+(?:the\s+)?cleaning$|^(?:clean\s+again|send\s+notification|bridge[_\s-]*upsert)$/i },
  { family: "accounts", route: "account-list", re: /^(?:accounts?\s+list|list\s+(?:active\s+)?accounts?|show\s+(?:active\s+)?accounts?|active\s+accounts?)$/i },
  { family: "record", route: "response-id-lookup", re: /^(?:full\s+record\s+(?:for\s+)?<?[a-z0-9_-]{1,80}>?|response\s*id\s*(?:is|=|:|#|-)?\s*[a-z0-9_-]{1,80})$/i },
  { family: "qbo-write", route: "qbo-manual-post", re: /^(?:preview|post)\s+qbo\s+update(?:\s+.+)?$/i }
]);

export function classifyControlCommand(text) {
  const value = normalize(text);
  if (!value) return null;
  for (const command of COMMANDS) {
    if (command.re.test(value)) return { family: command.family, route: command.route, canonicalText: value };
  }
  return null;
}

export function isControlCommand(text) {
  return Boolean(classifyControlCommand(text));
}

export function commandRegistrySnapshot() {
  return COMMANDS.map(item => ({ family: item.family, route: item.route }));
}

function normalize(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}
