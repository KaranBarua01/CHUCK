// ======================================================
// CHUCK 3.3.0-alpha.2.5 - SELF-DIAGNOSTICS SLACK COMMAND
// ======================================================

import {
  detectDiagnosticsLevel,
  runDiagnostics,
  runOperationalDiagnostics
} from "../../diagnostics/engine.js";

import {
  CHUCK_VERSION
} from "../../config.js";

import {
  reply
} from "../../actions/slack/reply.js";

import {
  sendFile
} from "../../actions/slack/sendFile.js";
import { writeRequestLifecycle } from "../../infrastructure/requestLifecycle.js";

const DIAGNOSTIC_EXECUTION_TIMEOUT_MS = 12_000;
const DIAGNOSTIC_REPORT_UPLOAD_TIMEOUT_MS = 5_000;

export default {
  id: "self-diagnostics",
  label: "self diagnostics",
  priority: 2995,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    return Boolean(detectDiagnosticsLevel(context.text));
  },

  async run(context) {
    const level = detectDiagnosticsLevel(context.text) || "fast";
    const diagnosticRunId = `diag_${String(context.requestId || context.messageTs || Date.now()).replace(/[^a-z0-9_-]/gi, "_")}`;
    await writeRequestLifecycle(context, { diagnostic_run_id: diagnosticRunId, started_at: new Date().toISOString(), diagnostic_status: "RUNNING", delivery_state: "DIAGNOSTIC_ACK_PENDING" });

    await reply(
      context,
      `Running Chuck ${level} diagnostics. This is read-only against business data; I won't change QFR, meetings, mappings or Drive files.`
    );

    await writeRequestLifecycle(context, { delivery_state: "DIAGNOSTIC_ACK_POSTED" });
    try {
      const diagnosticsRunner = typeof context?.__testRunDiagnostics === "function"
        ? context.__testRunDiagnostics
        : runOperationalDiagnostics;
      const fileSender = typeof context?.__testSendFile === "function"
        ? context.__testSendFile
        : sendFile;
      const timeoutMs = Math.max(10, Number(context?.__testDiagnosticTimeoutMs || DIAGNOSTIC_EXECUTION_TIMEOUT_MS));
      const result = await withTimeout(
        diagnosticsRunner(context, level),
        timeoutMs,
        `Chuck ${level} diagnostics did not complete within ${Math.ceil(timeoutMs / 1000)} second(s).`
      );
      const bytes = new TextEncoder().encode(result.reportText);

      const terminal = await reply(
        context,
        [
          `*Chuck ${capitalize(level)} Test — COMPLETE*`,
          `Version: ${CHUCK_VERSION}`,
          `PASS: ${result.pass} · WARN: ${result.warn} · FAIL: ${result.fail}`,
          `Health: ${result.health}%`,
          `Verdict: *${result.verdict}*`,
          `Business data: *${result.businessDataQuality?.status || "NOT CHECKED"}* (${result.businessDataQuality?.errors || 0} error(s), ${result.businessDataQuality?.warnings || 0} warning(s))`,
          `Report generated: \`${result.fileName}\` (attachment follows when Slack upload is available).`
        ].join("\n")
      );
      await writeRequestLifecycle(context, { diagnostic_run_id: diagnosticRunId, completed_at: new Date().toISOString(), diagnostic_status: "COMPLETE", final_delivery_ts: terminal?.ts || context.__lastReplyTs || "", delivery_state: "DIAGNOSTIC_COMPLETE" });

      try {
        await withTimeout(
          fileSender(
            context.env,
            context.channelId,
            bytes,
            result.fileName,
            "text/plain; charset=utf-8",
            result.fileName,
            context.threadTs || ""
          ),
          Math.max(10, Number(context?.__testDiagnosticUploadTimeoutMs || DIAGNOSTIC_REPORT_UPLOAD_TIMEOUT_MS)),
          "Diagnostic report upload timed out."
        );
        await writeRequestLifecycle(context, { diagnostic_run_id: diagnosticRunId, diagnostic_status: "COMPLETE", delivery_state: "DIAGNOSTIC_COMPLETE_REPORT_ATTACHED" });
      } catch (uploadError) {
        await writeRequestLifecycle(context, {
          diagnostic_run_id: diagnosticRunId,
          diagnostic_status: "COMPLETE",
          delivery_state: "DIAGNOSTIC_COMPLETE_REPORT_UPLOAD_FAILED",
          attachment_error: uploadError instanceof Error ? uploadError.message : String(uploadError || "unknown upload error")
        });
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error || "unknown error");
      await writeRequestLifecycle(context, {
        diagnostic_run_id: diagnosticRunId,
        completed_at: new Date().toISOString(),
        diagnostic_status: "FAILED",
        error: errorMessage,
        delivery_state: "DIAGNOSTIC_FAILED"
      });

      try {
        const terminal = await reply(
          context,
          [
            `*Chuck ${capitalize(level)} Test — did not complete*`,
            `Version: ${CHUCK_VERSION}`,
            `Reason: ${errorMessage}`,
            `Business data was not changed by this diagnostic run.`
          ].join("\n")
        );
        await writeRequestLifecycle(context, {
          diagnostic_run_id: diagnosticRunId,
          completed_at: new Date().toISOString(),
          diagnostic_status: "FAILED",
          terminal_state: "FAILED_WITH_USER_MESSAGE",
          final_delivery_ts: terminal?.ts || context.__lastReplyTs || "",
          delivery_state: "DIAGNOSTIC_FAILED_WITH_USER_MESSAGE"
        });
        return;
      } catch (deliveryError) {
        await writeRequestLifecycle(context, {
          diagnostic_run_id: diagnosticRunId,
          completed_at: new Date().toISOString(),
          diagnostic_status: "FAILED",
          terminal_state: "FAILED",
          error: `${errorMessage}; terminal diagnostic failure message could not be delivered: ${deliveryError instanceof Error ? deliveryError.message : String(deliveryError || "unknown error")}`,
          delivery_state: "DIAGNOSTIC_FAILURE_DELIVERY_FAILED"
        });
        throw deliveryError;
      }
    }
  }
};

function withTimeout(promise, timeoutMs, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

function capitalize(value) {
  const text = String(value || "");
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}
