import {
  getSlackUsers,
  postSlackMessage,
  openSlackDM
} from "../integrations/slack/client.js";


// ======================================================
// CHUCK FEATURE #1
// SAY HI TO SOMEONE
// ======================================================
//
// Examples:
//
// @Chuck say hi to @Somnath
//
// @Chuck say hi to @Somnath @Pavan
//
// @Chuck say hi to Somnath
//
// @Chuck say hi to Somnath and Pavan
//
// Chuck sends the greeting directly to the person's DM.
//
// ======================================================


export async function handleSayHiCommand(
  event,
  env
) {

  const text =
    String(
      event.text || ""
    );


  // ==================================================
  // DETECT COMMAND
  // ==================================================

  const commandMatch =
    text.match(
      /\bsay\s+hi(?:\s+to)?\s+(.+)$/i
    );


  if (
    !commandMatch
  ) {

    return false;
  }


  const targetText =
    commandMatch[1]
      .trim();


  // ==================================================
  // DIRECT SLACK MENTIONS
  // ==================================================

  const directMentionIds =
    [

      ...targetText.matchAll(
        /<@([A-Z0-9]+)(?:\|[^>]+)?>/gi
      )

    ]

      .map(
        match =>
          match[1]
      );


  // ==================================================
  // FIND PLAIN-TEXT NAMES
  // ==================================================

  const plainTextPart =
    targetText

      .replace(
        /<@[A-Z0-9]+(?:\|[^>]+)?>/gi,
        ""
      )

      .replace(
        /^\s*(?:and|&|,)+\s*/i,
        ""
      )

      .trim();


  let plainNameIds =
    [];


  let unresolvedNames =
    [];


  if (
    plainTextPart
  ) {

    const requestedNames =
      splitRequestedNames(
        plainTextPart
      );


    if (
      requestedNames.length > 0
    ) {

      const resolution =
        await resolveSlackUsersByName(
          env.SLACK_BOT_TOKEN,
          requestedNames
        );


      plainNameIds =
        resolution.userIds;


      unresolvedNames =
        resolution.unresolvedNames;
    }
  }


  // ==================================================
  // COMBINE USERS
  // ==================================================

  let targetUserIds = [

    ...directMentionIds,

    ...plainNameIds

  ];


  // Remove duplicates.

  targetUserIds =
    [
      ...new Set(
        targetUserIds
      )
    ];


  // Do not DM the person who asked Chuck.

  targetUserIds =
    targetUserIds.filter(

      userId =>
        userId &&
        userId !==
          event.user

    );


  // ==================================================
  // NOBODY FOUND
  // ==================================================

  if (
    targetUserIds.length === 0
  ) {

    let message =
      "I couldn't find who you meant. " +

      "Try mentioning them directly, like " +

      "`@Chuck say hi to @Somnath`.";


    if (
      unresolvedNames.length > 0
    ) {

      message =
        `I couldn't find ${unresolvedNames.join(", ")}. ` +

        "Try mentioning them directly with @.";
    }


    await postSlackMessage(
      env.SLACK_BOT_TOKEN,

      event.channel,

      message
    );


    return true;
  }


  // ==================================================
  // SEND DM TO EACH PERSON
  // ==================================================

  const successfulUserIds =
    [];


  const failedTargets =
    [];


  for (
    const userId
    of targetUserIds
  ) {

    try {

      console.log(
        `Opening DM with Slack user ${userId}`
      );


      const dmChannel =
        await openSlackDM(
          env.SLACK_BOT_TOKEN,
          userId
        );


      console.log(
        `Sending say-hi message to DM ${dmChannel}`
      );


      await postSlackMessage(
        env.SLACK_BOT_TOKEN,

        dmChannel,

        "Howdy! 🤠 Chuck says hi."
      );


      successfulUserIds.push(
        userId
      );


      console.log(
        `SUCCESS: Say-hi DM sent to ${userId}`
      );

    } catch (
      error
    ) {

      console.error(
        `FAILED: Could not DM ${userId}:`,
        error
      );


      failedTargets.push({
        userId,
        code: safeSlackFailureCode(error)
      });
    }
  }


  // ==================================================
  // CONFIRMATION IN ORIGINAL CHANNEL
  // ==================================================

  if (
    successfulUserIds.length > 0
  ) {

    let confirmation;


    if (
      successfulUserIds.length === 1
    ) {

      confirmation =
        "Done — I sent them a DM. 🤠";

    } else {

      confirmation =
        `Done — I sent DMs to ${successfulUserIds.length} people. 🤠`;
    }


    if (
      failedTargets.length > 0
    ) {

      confirmation +=
        ` I couldn't DM ${failedTargets.length} person${
          failedTargets.length === 1
            ? ""
            : "s"
        }.`;
      const errorCodes = [...new Set(failedTargets.map(item => item.code).filter(Boolean))];
      if (errorCodes.length > 0) confirmation += ` Slack error: *${errorCodes.join(", ")}*.`;
    }


    await postSlackMessage(
      env.SLACK_BOT_TOKEN,

      event.channel,

      confirmation
    );

  } else {

    const errorCodes = [...new Set(failedTargets.map(item => item.code).filter(Boolean))];
    const detail = errorCodes.length > 0
      ? ` Slack error: *${errorCodes.join(", ")}*.`
      : "";

    await postSlackMessage(
      env.SLACK_BOT_TOKEN,

      event.channel,

      `I couldn't send the DM.${detail} Please check Chuck's Slack permissions/configuration.`
    );
  }


  return true;
}


function safeSlackFailureCode(error) {
  const direct = String(error?.slackError || "").trim().toLowerCase();
  if (/^[a-z0-9_]+$/.test(direct)) return direct;

  const message = String(error?.message || "");
  if (/SLACK_BOT_TOKEN\s+is\s+missing/i.test(message)) return "not_configured";
  const match = message.match(/Slack\s+[a-z0-9_.]+\s+failed:\s*([a-z0-9_]+)/i);
  if (match) return String(match[1] || "").toLowerCase();
  return "unknown_error";
}


// ======================================================
// SPLIT MULTIPLE NAMES
// ======================================================

function splitRequestedNames(
  text
) {

  return String(
    text || ""
  )

    .split(
      /\s*(?:,|&|\band\b)\s*/i
    )

    .map(
      name =>
        name.trim()
    )

    .filter(
      Boolean
    );
}


// ======================================================
// FIND SLACK USERS BY NAME
// ======================================================

async function resolveSlackUsersByName(
  botToken,
  requestedNames
) {

  const users =
    await getSlackUsers(
      botToken
    );


  const userIds =
    [];


  const unresolvedNames =
    [];


  for (
    const requestedName
    of requestedNames
  ) {

    const wanted =
      normalizeName(
        requestedName
      );


    const user =
      users.find(
        member => {

          if (
            !member ||
            member.deleted ||
            member.is_bot
          ) {

            return false;
          }


          const displayName =
            normalizeName(
              member.profile
                ?.display_name ||
              ""
            );


          const displayNameNormalized =
            normalizeName(
              member.profile
                ?.display_name_normalized ||
              ""
            );


          const realName =
            normalizeName(
              member.profile
                ?.real_name ||
              ""
            );


          const realNameNormalized =
            normalizeName(
              member.profile
                ?.real_name_normalized ||
              ""
            );


          const username =
            normalizeName(
              member.name ||
              ""
            );


          return (

            displayName ===
              wanted ||

            displayNameNormalized ===
              wanted ||

            realName ===
              wanted ||

            realNameNormalized ===
              wanted ||

            username ===
              wanted

          );
        }
      );


    if (
      user
    ) {

      userIds.push(
        user.id
      );

    } else {

      unresolvedNames.push(
        requestedName
      );
    }
  }


  return {

    userIds,

    unresolvedNames

  };
}


// ======================================================
// NORMALIZE NAME
// ======================================================

function normalizeName(
  value
) {

  return String(
    value || ""
  )

    .replace(
      /^@/,
      ""
    )

    .trim()

    .toLowerCase()

    .replace(
      /\s+/g,
      " "
    );
}