// ======================================================
// CHUCK 3.3.0-alpha.2.5 - SLACK FILE ACTION
// ======================================================

import {
  uploadSlackFile
} from "../../integrations/slack/client.js";

export function sendFile(
  env,
  channelId,
  fileData,
  fileName,
  contentType,
  title = fileName,
  threadTs = ""
) {
  return uploadSlackFile(
    env.SLACK_BOT_TOKEN,
    channelId,
    fileData,
    fileName,
    contentType,
    title,
    threadTs ? { threadTs } : {}
  );
}
