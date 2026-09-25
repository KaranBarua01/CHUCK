// ======================================================
// CHUCK COE CLEANER - ADMIN PAUSE / RESUME FEATURE
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import {
  beginCleanerControlAuth,
  cancelPendingCleanerControlAuth,
  getCleanerGlobalControl,
  getPendingCleanerControlAuth,
  isCleanerAdmin,
  parseCleanerControlCommand,
  submitCleanerControlPassword
} from "./cleaner/control.js";

export default {
  id: "coe-cleaner-admin-control",
  label: "COE Cleaner admin control",
  priority: 2945,
  agentAccess: "deny",
  exposeErrors: true,

  async match(context) {
    if (parseCleanerControlCommand(context.text)) return true;
    if (!isCleanerAdmin(context.userId)) return false;
    return Boolean(await getPendingCleanerControlAuth(context.env, context.userId));
  },

  async run(context) {
    const action = parseCleanerControlCommand(context.text);

    if (action && !isCleanerAdmin(context.userId)) {
      await reply(context, "Cleaner pause/resume is an admin-only command. I did not change Cleaner state.");
      return;
    }

    if (action) {
      const current = await getCleanerGlobalControl(context.env);
      if (action === "pause" && current.paused) {
        await reply(context, "COE Cleaner is already paused. Send `Resume Cleaning` if you want to turn it back on.");
        return;
      }
      if (action === "resume" && !current.paused) {
        await reply(context, "COE Cleaner is already running. No resume action is needed.");
        return;
      }

      await beginCleanerControlAuth(context.env, context.userId, action);
      await reply(
        context,
        [
          action === "pause"
            ? "Cleaner pause requested."
            : "Cleaner resume requested.",
          "Send the Chuck admin password to confirm.",
          "For safety, DM the password to Chuck if you started this command in a channel. I will not echo the password."
        ].join("\n")
      );
      return;
    }

    const raw = String(context.text || context.sanitizedRawText || "").trim();
    const normalized = raw.toLowerCase();
    if (["cancel", "never mind", "nevermind"].includes(normalized)) {
      await cancelPendingCleanerControlAuth(context.env, context.userId);
      await reply(context, "Cleaner admin action cancelled.");
      return;
    }

    const result = await submitCleanerControlPassword(context.env, context.userId, raw);

    if (result.ok) {
      await reply(
        context,
        result.action === "pause"
          ? "COE Cleaner is now *PAUSED globally*. Existing Cleaner sessions are preserved and can continue after `Resume Cleaning` is authorized."
          : "COE Cleaner is now *RESUMED*. New Cleaner runs and preserved sessions can continue."
      );
      return;
    }

    if (result.reason === "password-not-configured") {
      await reply(context, "Chuck admin password is not configured. Add the existing `CHUCK_ADMIN_PASSWORD` Cloudflare secret first.");
      return;
    }

    if (result.reason === "too-many-attempts") {
      await reply(context, "Incorrect password. I cancelled the Cleaner admin action after 3 failed attempts. Start the pause/resume command again to retry.");
      return;
    }

    if (result.reason === "incorrect-password") {
      await reply(context, `Incorrect password. ${3 - result.attempts} attempt(s) remaining.`);
      return;
    }

    await reply(context, "No Cleaner admin action is waiting for a password.");
  }
};
