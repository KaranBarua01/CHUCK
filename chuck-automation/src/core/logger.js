// ======================================================
// CHUCK V3 - STRUCTURED LOGGER
// ======================================================

export function logInfo(event, details = {}) {
  console.log(
    JSON.stringify({
      level: "info",
      event,
      ...details
    })
  );
}

export function logError(event, error, details = {}) {
  console.error(
    JSON.stringify({
      level: "error",
      event,
      message:
        error instanceof Error
          ? error.message
          : String(error || "Unknown error"),
      stack:
        error instanceof Error
          ? error.stack || ""
          : "",
      ...details
    })
  );
}
