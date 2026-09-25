// ======================================================
// CHUCK - GOOGLE DRIVE ADMIN COMMANDS
// ======================================================
//
// Security requirements:
// 1. Command must be sent in ADMIN_CHANNEL_ID.
// 2. Command must include the configured CHUCK_ADMIN_PASSWORD.
// 3. All Drive operations are constrained to GOOGLE_DRIVE_FOLDER_ID.
//
// Example syntax:
// @Chuck admin help password <password>
// @Chuck admin list Line Cards password <password>
// @Chuck admin find Equimin password <password>
// @Chuck admin upload to Line Cards password <password>   + attach file(s)
// @Chuck admin replace LC_Equimin.pdf password <password> + attach one file
// @Chuck admin rename LC_Equimin.pdf to LC_Equimin_2026.pdf password <password>
// @Chuck admin move LC_Equimin.pdf to Archive password <password>
// @Chuck admin archive LC_Equimin.pdf password <password>
// @Chuck admin create folder RFQs/Equimin password <password>
// @Chuck admin delete LC_Equimin.pdf confirm password <password>
//
// Delete means "move to Google Drive trash". It is not permanent deletion.
// ======================================================

import {
  ADMIN_CHANNEL_ID
} from "../config.js";

import {
  postSlackMessage,
  downloadSlackFile
} from "../integrations/slack/client.js";

import {
  listGoogleDriveFolderContents,
  resolveGoogleDriveFolder,
  findGoogleDriveFileForAdmin,
  uploadGoogleDriveFile,
  replaceGoogleDriveFileContent,
  renameGoogleDriveFile,
  moveGoogleDriveFile,
  trashGoogleDriveFile,
  createGoogleDriveFolder
} from "../integrations/google-drive/client.js";


function stripSlackMention(text) {
  return String(text || "")
    .replace(/<@[^>]+>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}


export function isAdminCommand(text) {
  const clean = stripSlackMention(text).toLowerCase();
  return /^admin\b/.test(clean) ||
    /^(?:upload|change|replace|delete|remove|rename|move)\b.*\bline\s*card\b/.test(clean);
}


function extractPassword(text) {
  const clean = stripSlackMention(text);
  const match = clean.match(
    /(?:^|\s)(?:--)?(?:password|pass|pwd)(?:\s*[:=]\s*|\s+)("[^"]+"|'[^']+'|\S+)/i
  );

  if (!match) {
    return {
      password: "",
      commandText: clean
    };
  }

  let password = match[1] || "";

  if (
    (password.startsWith('"') && password.endsWith('"')) ||
    (password.startsWith("'") && password.endsWith("'"))
  ) {
    password = password.slice(1, -1);
  }

  const commandText =
    `${clean.slice(0, match.index)} ${clean.slice((match.index || 0) + match[0].length)}`
      .replace(/\s+/g, " ")
      .trim();

  return {
    password,
    commandText
  };
}


async function secureEquals(left, right) {
  const encoder = new TextEncoder();

  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(String(left || ""))),
    crypto.subtle.digest("SHA-256", encoder.encode(String(right || "")))
  ]);

  const a = new Uint8Array(leftHash);
  const b = new Uint8Array(rightHash);

  let different = a.length ^ b.length;

  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    different |= (a[i] || 0) ^ (b[i] || 0);
  }

  return different === 0;
}


function buildAdminHelp() {
  return [
    "Chuck Drive Admin commands:",
    "",
    "`@Chuck admin list Line Cards password <password>`",
    "`@Chuck admin find Equimin password <password>`",
    "`@Chuck admin upload to Line Cards password <password>` + attach file(s)",
    "`@Chuck admin replace LC_Equimin.pdf password <password>` + attach one file",
    "`@Chuck admin rename LC_Equimin.pdf to LC_Equimin_2026.pdf password <password>`",
    "`@Chuck admin move LC_Equimin.pdf to Archive password <password>`",
    "`@Chuck admin archive LC_Equimin.pdf password <password>`",
    "`@Chuck admin create folder RFQs/Equimin password <password>`",
    "`@Chuck admin delete LC_Equimin.pdf confirm password <password>`",
    "",
    "Delete sends the file to Google Drive trash; it does not permanently erase it."
  ].join("\n");
}


function formatFileOptions(result, heading) {
  const suggestions = Array.isArray(result?.suggestions)
    ? result.suggestions.slice(0, 5)
    : [];

  if (suggestions.length === 0) {
    return `${heading}\n\nI couldn't find a close file match.`;
  }

  return (
    `${heading}\n\n` +
    suggestions.map(file => `- \`${file.name}\` (${file.folderPath || "root"})`).join("\n") +
    "\n\nCopy the exact filename and try the command again."
  );
}


async function requireAdminAccess(event, env) {
  if (event.channel !== (env.ADMIN_CHANNEL_ID || ADMIN_CHANNEL_ID)) {
    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      "Admin commands are only allowed in Chuck's authorized admin channel."
    );

    return {
      allowed: false,
      commandText: ""
    };
  }

  if (!env.CHUCK_ADMIN_PASSWORD) {
    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      "Chuck admin access is not configured. Add the `CHUCK_ADMIN_PASSWORD` secret in Cloudflare."
    );

    return {
      allowed: false,
      commandText: ""
    };
  }

  const parsed = extractPassword(event.text || "");

  if (!parsed.password) {
    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      "Admin password is required. Add `password <password>` to the command."
    );

    return {
      allowed: false,
      commandText: parsed.commandText
    };
  }

  const passwordCorrect = await secureEquals(
    parsed.password,
    env.CHUCK_ADMIN_PASSWORD
  );

  if (!passwordCorrect) {
    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      "Admin authentication failed."
    );

    return {
      allowed: false,
      commandText: parsed.commandText
    };
  }

  return {
    allowed: true,
    commandText: parsed.commandText
  };
}


async function getAdminFileOrReply(query, event, env) {
  const result = await findGoogleDriveFileForAdmin(query, env);

  if (result.file) {
    return result.file;
  }

  await postSlackMessage(
    env.SLACK_BOT_TOKEN,
    event.channel,
    formatFileOptions(
      result,
      result.reason === "ambiguous"
        ? "I found multiple possible files and won't guess for an admin action."
        : "I couldn't safely identify one exact file for that admin action."
    )
  );

  return null;
}


export async function handleAdminDriveCommand(event, env) {
  if (!isAdminCommand(event?.text || "")) {
    return false;
  }

  const access = await requireAdminAccess(event, env);

  if (!access.allowed) {
    return true;
  }

  const command = access.commandText
    .replace(/^admin\b/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!command || /^help\b/i.test(command)) {
    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      buildAdminHelp()
    );

    return true;
  }

  // --------------------------------------------------
  // LIST FOLDER
  // --------------------------------------------------
  let match = command.match(/^list(?:\s+(.+))?$/i);

  if (match) {
    const folderPath = (match[1] || "root").trim();
    const result = await listGoogleDriveFolderContents(folderPath, env);

    if (!result.folder) {
      const suggestions = (result.suggestions || [])
        .slice(0, 5)
        .map(folder => `- \`${folder.folderPath}\``)
        .join("\n");

      await postSlackMessage(
        env.SLACK_BOT_TOKEN,
        event.channel,
        suggestions
          ? `I couldn't identify that folder. Closest folders:\n${suggestions}`
          : "I couldn't find that folder inside Chuck's Drive root."
      );

      return true;
    }

    const items = result.items.slice(0, 50);

    const lines = items.length
      ? items.map(item =>
          `${item.mimeType === "application/vnd.google-apps.folder" ? "[Folder]" : "[File]"} ${item.name}`
        )
      : ["(empty folder)"];

    const more = result.items.length > 50
      ? `\n...and ${result.items.length - 50} more item(s).`
      : "";

    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      `Contents of \`${result.folder.folderPath}\`:\n${lines.join("\n")}${more}`
    );

    return true;
  }

  // --------------------------------------------------
  // FIND FILE
  // --------------------------------------------------
  match = command.match(/^find\s+(.+)$/i);

  if (match) {
    const result = await findGoogleDriveFileForAdmin(match[1].trim(), env);

    if (result.file) {
      await postSlackMessage(
        env.SLACK_BOT_TOKEN,
        event.channel,
        `Exact match: \`${result.file.name}\`\nFolder: \`${result.file.folderPath || "root"}\``
      );

      return true;
    }

    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      formatFileOptions(result, "Closest files:")
    );

    return true;
  }

  // --------------------------------------------------
  // UPLOAD ATTACHMENTS
  // --------------------------------------------------
  match = command.match(/^upload\s+to\s+(.+)$/i);

  if (match) {
    const targetPath = match[1].trim();
    const attachments = Array.isArray(event.files) ? event.files : [];

    if (attachments.length === 0) {
      await postSlackMessage(
        env.SLACK_BOT_TOKEN,
        event.channel,
        "Attach at least one Slack file to the same message as the upload command."
      );

      return true;
    }

    const folderResult = await resolveGoogleDriveFolder(targetPath, env);

    if (!folderResult.folder) {
      const options = (folderResult.suggestions || [])
        .slice(0, 5)
        .map(folder => `- \`${folder.folderPath}\``)
        .join("\n");

      await postSlackMessage(
        env.SLACK_BOT_TOKEN,
        event.channel,
        options
          ? `I couldn't safely identify the destination folder. Closest folders:\n${options}`
          : "I couldn't find the destination folder."
      );

      return true;
    }

    const existing = await listGoogleDriveFolderContents(
      folderResult.folder.folderPath,
      env
    );

    const uploadedNames = [];
    const refusedNames = [];

    for (const slackFile of attachments) {
      const slackDownloaded = await downloadSlackFile(
        env.SLACK_BOT_TOKEN,
        slackFile
      );

      const duplicate = (existing.items || []).some(
        item => String(item.name || "").toLowerCase() === String(slackDownloaded.fileName || "").toLowerCase()
      );

      if (duplicate) {
        refusedNames.push(slackDownloaded.fileName);
        continue;
      }

      const created = await uploadGoogleDriveFile(
        folderResult.folder.id,
        slackDownloaded.fileName,
        slackDownloaded.contentType,
        slackDownloaded.fileData,
        env
      );

      uploadedNames.push(created.name || slackDownloaded.fileName);
    }

    const parts = [];

    if (uploadedNames.length) {
      parts.push(
        `Uploaded to \`${folderResult.folder.folderPath}\`:\n` +
        uploadedNames.map(name => `- \`${name}\``).join("\n")
      );
    }

    if (refusedNames.length) {
      parts.push(
        "Not uploaded because a file with the same name already exists:\n" +
        refusedNames.map(name => `- \`${name}\``).join("\n") +
        "\nUse `admin replace <exact filename>` if you intend to replace it."
      );
    }

    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      parts.join("\n\n") || "No files were uploaded."
    );

    return true;
  }

  // --------------------------------------------------
  // REPLACE CONTENT OF EXISTING FILE
  // --------------------------------------------------
  match = command.match(/^replace\s+(.+)$/i);

  if (match) {
    const attachments = Array.isArray(event.files) ? event.files : [];

    if (attachments.length !== 1) {
      await postSlackMessage(
        env.SLACK_BOT_TOKEN,
        event.channel,
        "Replace requires exactly one attached Slack file."
      );

      return true;
    }

    const file = await getAdminFileOrReply(match[1].trim(), event, env);

    if (!file) {
      return true;
    }

    const slackDownloaded = await downloadSlackFile(
      env.SLACK_BOT_TOKEN,
      attachments[0]
    );

    await replaceGoogleDriveFileContent(
      file,
      slackDownloaded.contentType,
      slackDownloaded.fileData,
      env
    );

    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      `Replaced the contents of \`${file.name}\`. The Drive filename was preserved.`
    );

    return true;
  }

  // --------------------------------------------------
  // RENAME
  // --------------------------------------------------
  match = command.match(/^rename\s+(.+?)\s+to\s+(.+)$/i);

  if (match) {
    const file = await getAdminFileOrReply(match[1].trim(), event, env);

    if (!file) {
      return true;
    }

    const renamed = await renameGoogleDriveFile(
      file,
      match[2].trim(),
      env
    );

    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      `Renamed \`${file.name}\` to \`${renamed.name}\`.`
    );

    return true;
  }

  // --------------------------------------------------
  // MOVE
  // --------------------------------------------------
  match = command.match(/^move\s+(.+?)\s+to\s+(.+)$/i);

  if (match) {
    const file = await getAdminFileOrReply(match[1].trim(), event, env);

    if (!file) {
      return true;
    }

    const folderResult = await resolveGoogleDriveFolder(match[2].trim(), env);

    if (!folderResult.folder) {
      const options = (folderResult.suggestions || [])
        .slice(0, 5)
        .map(folder => `- \`${folder.folderPath}\``)
        .join("\n");

      await postSlackMessage(
        env.SLACK_BOT_TOKEN,
        event.channel,
        options
          ? `I couldn't safely identify the destination folder. Closest folders:\n${options}`
          : "I couldn't find the destination folder."
      );

      return true;
    }

    await moveGoogleDriveFile(file, folderResult.folder, env);

    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      `Moved \`${file.name}\` to \`${folderResult.folder.folderPath}\`.`
    );

    return true;
  }

  // --------------------------------------------------
  // ARCHIVE
  // --------------------------------------------------
  match = command.match(/^archive\s+(.+)$/i);

  if (match) {
    const file = await getAdminFileOrReply(match[1].trim(), event, env);

    if (!file) {
      return true;
    }

    let archiveResult = await resolveGoogleDriveFolder("Archive", env);

    if (!archiveResult.folder) {
      const created = await createGoogleDriveFolder("Archive", env);
      archiveResult = {
  folder: {
    ...created,
    folderPath: "Archive"
  },
  suggestions: [],
  reason: undefined
};
    }

    await moveGoogleDriveFile(file, archiveResult.folder, env);

    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      `Archived \`${file.name}\` to \`${archiveResult.folder.folderPath}\`.`
    );

    return true;
  }

  // --------------------------------------------------
  // CREATE FOLDER PATH
  // --------------------------------------------------
  match = command.match(/^(?:create\s+folder|mkdir)\s+(.+)$/i);

  if (match) {
    const created = await createGoogleDriveFolder(match[1].trim(), env);

    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      `Folder ready: \`${created.folderPath || created.name}\``
    );

    return true;
  }

  // --------------------------------------------------
  // DELETE -> TRASH ONLY, CONFIRM REQUIRED
  // --------------------------------------------------
  match = command.match(/^delete\s+(.+?)\s+confirm$/i);

  if (match) {
    const file = await getAdminFileOrReply(match[1].trim(), event, env);

    if (!file) {
      return true;
    }

    await trashGoogleDriveFile(file, env);

    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      `Moved \`${file.name}\` to Google Drive trash.`
    );

    return true;
  }

  if (/^delete\b/i.test(command)) {
    await postSlackMessage(
      env.SLACK_BOT_TOKEN,
      event.channel,
      "Delete requires explicit confirmation. Use: `@Chuck admin delete <exact filename> confirm password <password>`"
    );

    return true;
  }

  await postSlackMessage(
    env.SLACK_BOT_TOKEN,
    event.channel,
    "I don't recognize that admin command. Use `@Chuck admin help password <password>`."
  );

  return true;
}
