import {
  isAdminCommand,
  handleAdminDriveCommand
} from "../../admin/drive.js";

import {
  isAdminUserAllowed
} from "../../admin/permissions.js";

import {
  writeAuditLog
} from "../../admin/audit.js";

import {
  reply
} from "../../actions/slack/reply.js";

export default {
  id: "admin-drive",
  label: "admin Drive",
  priority: 2950,
  agentAccess: "deny",
  exposeErrors: true,

  match(context) {
    return isAdminCommand(context.text || context.sanitizedRawText || context.rawText);
  },

  async run(context) {
    const semantic = String(context.text || context.sanitizedRawText || context.rawText || "").trim();
    if (!/^admin\b/i.test(semantic.replace(/<@[^>]+>/g, " ").trim())) {
      await reply(
        context,
        [
          "That is a Drive admin action, not a line-card retrieval request.",
          "Use Chuck's authenticated `admin upload`, `admin replace`, or `admin delete` workflow with the required file/details and admin password.",
          "I did not search for, upload, replace, or delete any file."
        ].join("\n")
      );
      return;
    }

    if (!isAdminUserAllowed(context.env, context.userId)) {
      await reply(
        context,
        "You are not on Chuck's admin-user allow-list."
      );
      return;
    }

    await writeAuditLog(
      context.env,
      {
        action: "admin-command",
        userId: context.userId,
        channelId: context.channelId,
        command: "[REDACTED ADMIN COMMAND]"
      }
    );

    await handleAdminDriveCommand(
      { ...context.event, text: context.text || context.sanitizedRawText || context.event?.text },
      context.env
    );
  }
};
