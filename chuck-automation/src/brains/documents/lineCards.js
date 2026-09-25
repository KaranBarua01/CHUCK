// ======================================================
// CHUCK — LINE CARD FEATURE
// ======================================================
//
// Supported:
//
// From a channel:
//
// @Chuck send Equimin line card to @Karan
//
// From a channel without recipient:
//
// @Chuck give me Equimin line card
//
// Inside Chuck DM:
//
// @Chuck give me Equimin line card
//
// ======================================================

import {
  searchGoogleDriveFiles,
  downloadGoogleDriveFile
} from "../../integrations/google-drive/client.js";

import {
  uploadSlackFile,
  postSlackMessage,
  openSlackDM
} from "../../integrations/slack/client.js";


// ======================================================
// DETECT LINE-CARD REQUEST
// ======================================================

export function isLineCardRequest(
  text
) {

  const normalized =
    String(
      text || ""
    )
      .toLowerCase()
      .replace(
        /&amp;/g,
        "&"
      )
      .replace(
        /<@[^>]+>/g,
        " "
      )
      .replace(
        /[_\-]+/g,
        " "
      )
      .replace(
        /[^a-z0-9\s]/g,
        " "
      )
      .replace(
        /\s+/g,
        " "
      )
      .trim();


  return (
    normalized.includes(
      "line card"
    ) ||

    normalized.includes(
      "linecard"
    ) ||

    /\blc\b/.test(
      normalized
    )
  );
}


// ======================================================
// FIND TARGET USER FROM A CHANNEL COMMAND
// ======================================================
//
// Example:
//
// <@CHUCK_ID> send Equimin line card to <@KARAN_ID>
//
// First mention = Chuck
// Second mention = target person
//
// ======================================================

function findMentionedTargetUserId(
  text
) {

  const mentions = [
    ...String(
      text || ""
    ).matchAll(
      /<@([A-Z0-9]+)(?:\|[^>]+)?>/gi
    )
  ];


  if (
    mentions.length < 2
  ) {

    return null;
  }


  return mentions[1][1];
}


// ======================================================
// BUILD SUGGESTION MESSAGE
// ======================================================

function buildSuggestionMessage(
  result
) {

  const suggestions =
    Array.isArray(
      result?.suggestions
    )
      ? result.suggestions.slice(
          0,
          5
        )
      : [];


  if (
    suggestions.length === 0
  ) {

    return (
      "I couldn't find a matching line card in Chuck's Google Drive directory. " +
      "Try using the company name exactly as it appears in the filename."
    );
  }


  const options =
    suggestions
      .map(
        file =>
          `• \`${file.name}\``
      )
      .join(
        "\n"
      );


  const intro =
    result?.reason ===
    "ambiguous"

      ? "I found more than one possible line card, so I don't want to guess."

      : "I couldn't confidently choose one line card, but these are the closest matches I found.";


  return (
    `${intro}\n\n` +

    `${options}\n\n` +

    "Copy the exact filename you want and ask me again, for example:\n" +

    "`@Chuck give me LC_Company_Name.pdf`"
  );
}


// ======================================================
// LINE CARD COMMAND HANDLER
// ======================================================

export async function handleLineCardCommand(
  event,
  env
) {

  const text =
    event?.text || "";


  // ==================================================
  // CHECK REQUEST
  // ==================================================

  if (
    !isLineCardRequest(
      text
    )
  ) {

    return false;
  }


  // ==================================================
  // CHECK SLACK TOKEN
  // ==================================================

  if (
    !env.SLACK_BOT_TOKEN
  ) {

    throw new Error(
      "SLACK_BOT_TOKEN is missing."
    );
  }


  // ==================================================
  // CHECK GOOGLE DRIVE
  // ==================================================

  if (
    !env.GOOGLE_DRIVE_FOLDER_ID
  ) {

    throw new Error(
      "GOOGLE_DRIVE_FOLDER_ID is missing."
    );
  }


  // ==================================================
  // DETERMINE DESTINATION
  // ==================================================
  //
  // CASE 1:
  //
  // Already inside a 1-to-1 DM:
  //
  // event.channel = DXXXXXXXX
  //
  // Keep using that DM.
  //
  //
  // CASE 2:
  //
  // Channel command contains another user:
  //
  // @Chuck send Equimin line card to @Karan
  //
  // Open Chuck ↔ Karan DM.
  //
  //
  // CASE 3:
  //
  // No recipient:
  //
  // Send to original channel.
  //
  // ==================================================

  let destinationChannel =
    event.channel;


  let destinationIsDM =
    event.channel_type ===
      "im" ||

    String(
      event.channel || ""
    ).startsWith(
      "D"
    );


  let targetUserId =
    null;


  // ==================================================
  // CHANNEL → TARGET USER DM
  // ==================================================

  if (
    !destinationIsDM
  ) {

    targetUserId =
      findMentionedTargetUserId(
        text
      );


    if (
      targetUserId
    ) {

      console.log(
        `Opening DM with target user ${targetUserId}`
      );


      destinationChannel =
        await openSlackDM(
          env.SLACK_BOT_TOKEN,
          targetUserId
        );


      destinationIsDM =
        true;


      console.log(
        `Target DM channel: ${destinationChannel}`
      );
    }
  }


  const destinationThreadTs =
    destinationChannel === event.channel && !targetUserId
      ? String(event.thread_ts || "").trim()
      : "";

  const destinationOptions = destinationThreadTs
    ? { threadTs: destinationThreadTs }
    : {};


  // ==================================================
  // LOG DESTINATION
  // ==================================================

  console.log(
    "LINE CARD DESTINATION:",
    JSON.stringify({

      originalChannel:
        event.channel,

      channelType:
        event.channel_type || "",

      requester:
        event.user || "",

      targetUserId:
        targetUserId || "",

      destinationChannel:
        destinationChannel,

      destinationIsDM:
        destinationIsDM

    })
  );


  // ==================================================
  // ACKNOWLEDGEMENT
  // ==================================================

  await postSlackMessage(
    env.SLACK_BOT_TOKEN,

    destinationChannel,

    "One moment — I'm finding the line card for you.",

    destinationOptions
  );


  // ==================================================
  // SEARCH GOOGLE DRIVE
  // ==================================================

  console.log(
    `Searching Google Drive for line card: ${text}`
  );


  const result =
    await searchGoogleDriveFiles(
      text,
      env,
      {
        preferLineCards:
          true
      }
    );


  // ==================================================
  // NO FILE / AMBIGUOUS
  // ==================================================

  if (
    !result.file
  ) {

    await postSlackMessage(
      env.SLACK_BOT_TOKEN,

      destinationChannel,

      buildSuggestionMessage(
        result
      ),

      destinationOptions
    );


    return true;
  }


  // ==================================================
  // FILE SELECTED
  // ==================================================

  const file =
    result.file;


  console.log(
    "SELECTED GOOGLE DRIVE LINE CARD:",
    JSON.stringify({

      reason:
        result.reason,

      id:
        file.id,

      name:
        file.name,

      folderPath:
        file.folderPath || "",

      mimeType:
        file.mimeType

    })
  );


  // ==================================================
  // DOWNLOAD FILE
  // ==================================================

  console.log(
    `Downloading ${file.name}`
  );


  const downloaded =
    await downloadGoogleDriveFile(
      file,
      env
    );


  console.log(
    "DOWNLOAD COMPLETE:",
    JSON.stringify({

      fileName:
        downloaded.fileName,

      contentType:
        downloaded.contentType,

      size:
        downloaded.fileData?.byteLength ||
        0

    })
  );


  // ==================================================
  // SEND FILE
  // ==================================================
  //
  // destinationChannel is either:
  //
  // CXXXXXXXX = channel
  //
  // DXXXXXXXX = DM
  //
  // ==================================================

  console.log(
    `Sending ${downloaded.fileName} to ${destinationChannel}`
  );


  await uploadSlackFile(
    env.SLACK_BOT_TOKEN,

    destinationChannel,

    downloaded.fileData,

    downloaded.fileName,

    downloaded.contentType,

    downloaded.fileName,

    destinationOptions
  );


  // ==================================================
  // SUCCESS
  // ==================================================

  console.log(
    "LINE CARD SENT SUCCESSFULLY:",
    JSON.stringify({

      file:
        downloaded.fileName,

      destination:
        destinationChannel,

      dm:
        destinationIsDM,

      targetUser:
        targetUserId || ""

    })
  );


  // ==================================================
  // CONFIRMATION
  // ==================================================

  await postSlackMessage(
    env.SLACK_BOT_TOKEN,

    destinationChannel,

    `Done — here is the ${downloaded.fileName}. 🤠`,

    destinationOptions
  );


  return true;
}