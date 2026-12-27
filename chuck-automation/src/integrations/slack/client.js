// ======================================================
// CHUCK — SLACK CLIENT
// ======================================================



// ======================================================
// TEST SLACK TOKEN / BOT IDENTITY (READ-ONLY)
// ======================================================

export async function testSlackConnection(botToken) {
  if (!botToken) {
    throw new Error("SLACK_BOT_TOKEN is missing.");
  }

  const response = await fetch(
    "https://slack.com/api/auth.test",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${botToken}`,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({})
    }
  );

  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(`Slack auth.test failed: ${data?.error || response.statusText || "unknown_error"}`);
  }

  return {
    ok: true,
    team: data.team || "",
    teamId: data.team_id || "",
    user: data.user || "",
    userId: data.user_id || "",
    botId: data.bot_id || ""
  };
}

// ======================================================
// GET SLACK USERS
// ======================================================

export async function getSlackUsers(
  botToken
) {

  const response =
    await fetch(
      "https://slack.com/api/users.list",
      {
        method: "GET",

        headers: {
          Authorization:
            `Bearer ${botToken}`
        }
      }
    );


  const data =
    await response.json();


  if (
    !data.ok
  ) {

    throw new Error(
      `Slack users.list failed: ${
        data.error ||
        "unknown_error"
      }`
    );
  }


  return (
    data.members || []
  );
}


// ======================================================
// GET ONE SLACK USER PROFILE
// ======================================================

export async function getSlackUserProfile(botToken, userId) {
  if (!botToken) throw new Error("SLACK_BOT_TOKEN is missing.");
  const memberId = String(userId || "").trim();
  if (!memberId) throw new Error("Slack user ID is missing.");

  const url = new URL("https://slack.com/api/users.info");
  url.searchParams.set("user", memberId);
  const response = await fetch(url.toString(), {
    method: "GET",
    headers: { Authorization: `Bearer ${botToken}` }
  });
  const data = await response.json();
  if (!response.ok || !data?.ok || !data?.user) {
    throw new Error(`Slack users.info failed: ${data?.error || response.statusText || "unknown_error"}`);
  }
  const user = data.user;
  const profile = user.profile || {};
  const name = String(profile.real_name || user.real_name || profile.display_name || user.name || "").trim();
  const email = String(profile.email || "").trim();
  return { memberId: String(user.id || memberId).trim(), name, email };
}

// ======================================================
// OPEN SLACK MODAL
// ======================================================

export const openSlackModal = (botToken, triggerId, view) =>
  sendSlackModal(botToken, triggerId, view, "views.open");
// Stacks a view on the modal the user clicked in.
export const pushSlackModal = (botToken, triggerId, view) =>
  sendSlackModal(botToken, triggerId, view, "views.push");
async function sendSlackModal(botToken, triggerId, view, method) {
  if (!botToken) throw new Error("SLACK_BOT_TOKEN is missing.");
  if (!String(triggerId || "").trim()) throw new Error("Slack trigger_id is missing.");
  const response = await fetch("https://slack.com/api/" + method, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${botToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ trigger_id: String(triggerId), view })
  });
  const data = await response.json();
  if (!response.ok || !data?.ok) {
    throw new Error(`Slack ${method} failed: ${data?.error || response.statusText || "unknown_error"}`);
  }
  return data;
}

// ======================================================
// OPEN / RESUME 1-TO-1 DM
// ======================================================
//
// Requires Slack scope:
// im:write
//
// Slack returns the existing DM if one already exists,
// or opens a new DM between Chuck and the user.
//
// ======================================================

export async function openSlackDM(
  botToken,
  userId
) {

  if (
    !botToken
  ) {

    throw new Error(
      "SLACK_BOT_TOKEN is missing."
    );
  }


  if (
    !userId
  ) {

    throw new Error(
      "Slack user ID is missing."
    );
  }


  console.log(
    `Opening/resuming Slack DM with user ${userId}`
  );


  const response =
    await fetch(
      "https://slack.com/api/conversations.open",
      {
        method: "POST",

        headers: {
          Authorization:
            `Bearer ${botToken}`,

          "Content-Type":
            "application/json"
        },

        body:
          JSON.stringify({
            users:
              userId
          })
      }
    );


  const data =
    await response.json();


  console.log(
    "Slack conversations.open response:",
    JSON.stringify(data)
  );


  if (
    !data.ok
  ) {

    throw new Error(
      `Slack conversations.open failed: ${
        data.error ||
        "unknown_error"
      }`
    );
  }


  if (
    !data.channel ||
    !data.channel.id
  ) {

    throw new Error(
      "Slack did not return a DM channel ID."
    );
  }


  console.log(
    `DM channel: ${data.channel.id}`
  );


  return data.channel.id;
}


// ======================================================
// POST SLACK MESSAGE
// ======================================================

export async function postSlackMessage(
  botToken,
  channelId,
  text,
  options = {}
) {

  const threadTs =
    typeof options === "string"
      ? String(options || "").trim()
      : String(options?.threadTs || options?.thread_ts || "").trim();
  const blocks = typeof options === "object" && Array.isArray(options?.blocks)
    ? options.blocks
    : null;
  const clientMsgId = typeof options === "object" ? String(options?.clientMsgId||'').trim() : '';

  const response =
    await fetch(
      "https://slack.com/api/chat.postMessage",
      {
        method: "POST",

        headers: {
          Authorization:
            `Bearer ${botToken}`,

          "Content-Type":
            "application/json"
        },

        body:
          JSON.stringify({
            channel:
              channelId,

            text:
              text,

            ...(threadTs
              ? { thread_ts: threadTs }
              : {}),

            ...(blocks
              ? { blocks }
              : {}),
            ...(Array.isArray(options?.attachments) ? { attachments: options.attachments } : {}),
            ...(clientMsgId ? { client_msg_id: clientMsgId } : {})
          })
      }
    );


  const data =
    await response.json();


  if (!response.ok || !data.ok) {
    const error = new Error(`Slack chat.postMessage failed: ${data.error || response.statusText || "unknown_error"}`);
    error.status = response.status;
    error.slackError = data.error || "";
    const retryAfter = Number(response.headers.get("Retry-After") || 0);
    if (Number.isFinite(retryAfter) && retryAfter >= 0) error.retryAfter = retryAfter;
    throw error;
  }


  return data;
}


// ======================================================
// UPDATE CHUCK'S OWN SLACK MESSAGE
// ======================================================

export async function updateSlackMessage(botToken, channelId, ts, text, options = {}) {
  const blocks = Array.isArray(options?.blocks) ? options.blocks : undefined;
  const response = await fetch("https://slack.com/api/chat.update", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${botToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      channel: channelId,
      ts,
      text: String(text || ""),
      ...(blocks ? { blocks } : {})
    })
  });

  const data = await response.json();
  if (!response.ok || !data.ok) {
    const error=new Error(`Slack chat.update failed: ${data?.error || response.statusText || "unknown_error"}`);
    error.status=response.status;error.slackError=data?.error||"";
    const retryAfter=Number(response.headers.get("Retry-After")||0);
    if(Number.isFinite(retryAfter)&&retryAfter>0)error.retryAfter=retryAfter;
    throw error;
  }
  return data;
}

export async function postSlackEphemeral(botToken, channelId, userId, text) {
  const response = await fetch("https://slack.com/api/chat.postEphemeral", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${botToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      channel: channelId,
      user: userId,
      text: String(text || "")
    })
  });

  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(`Slack chat.postEphemeral failed: ${data?.error || response.statusText || "unknown_error"}`);
  }
  return data;
}

// ======================================================
// UPLOAD FILE TO SLACK
// ======================================================
//
// Slack external upload flow:
//
// 1. getUploadURLExternal
// 2. POST file bytes
// 3. completeUploadExternal
//
// channelId can be:
//
// CXXXXXXXX = normal channel
// DXXXXXXXX = direct message
//
// ======================================================

export async function uploadSlackFile(
  botToken,
  channelId,
  fileData,
  fileName,
  contentType,
  title,
  options = {}
) {

  const threadTs =
    typeof options === "string"
      ? String(options || "").trim()
      : String(options?.threadTs || options?.thread_ts || "").trim();

  // ====================================================
  // STEP 1 — GET UPLOAD URL
  // ====================================================

  const fileSize =
    getByteLength(
      fileData
    );


  console.log(
    `Getting Slack upload URL for ${fileName}`
  );


  const uploadUrlResponse =
    await fetch(
      "https://slack.com/api/files.getUploadURLExternal",
      {
        method: "POST",

        headers: {
          Authorization:
            `Bearer ${botToken}`,

          "Content-Type":
            "application/x-www-form-urlencoded"
        },

        body:
          new URLSearchParams({
            filename:
              fileName,

            length:
              String(fileSize)
          })
      }
    );


  const uploadUrlData =
    await uploadUrlResponse.json();


  console.log(
    "Slack getUploadURLExternal:",
    JSON.stringify(uploadUrlData)
  );


  if (
    !uploadUrlData.ok
  ) {

    throw new Error(
      `Slack getUploadURLExternal failed: ${
        uploadUrlData.error ||
        "unknown_error"
      }`
    );
  }


  // ====================================================
  // STEP 2 — UPLOAD BINARY FILE
  // ====================================================

  const uploadResponse =
    await fetch(
      uploadUrlData.upload_url,
      {
        method: "POST",

        headers: {
          "Content-Type":
            contentType ||
            "application/octet-stream"
        },

        body:
          fileData
      }
    );


  if (
    !uploadResponse.ok
  ) {

    const errorText =
      await uploadResponse.text();


    throw new Error(
      `Slack file upload failed: ${
        uploadResponse.status
      } ${
        errorText
      }`
    );
  }


  // ====================================================
  // STEP 3 — COMPLETE UPLOAD
  // ====================================================

  const completeResponse =
    await fetch(
      "https://slack.com/api/files.completeUploadExternal",
      {
        method: "POST",

        headers: {
          Authorization:
            `Bearer ${botToken}`,

          "Content-Type":
            "application/json"
        },

        body:
          JSON.stringify({
            files: [
              {
                id:
                  uploadUrlData.file_id,

                title:
                  title ||
                  fileName
              }
            ],

            channel_id:
              channelId,

            ...(threadTs
              ? { thread_ts: threadTs }
              : {})
          })
      }
    );


  const completeData =
    await completeResponse.json();


  console.log(
    "Slack completeUploadExternal:",
    JSON.stringify(completeData)
  );


  if (
    !completeData.ok
  ) {

    throw new Error(
      `Slack completeUploadExternal failed: ${
        completeData.error ||
        "unknown_error"
      }`
    );
  }


  return {
    ...completeData,
    // Preserve the file ID returned by files.getUploadURLExternal even if
    // Slack omits file metadata from completeUploadExternal. file-retry workflows use
    // this ID to re-download the already-generated Cleaner workbook.
    uploaded_file_id: uploadUrlData.file_id
  };
}


// ======================================================
// GET BYTE LENGTH
// ======================================================

function getByteLength(
  data
) {

  if (
    data instanceof ArrayBuffer
  ) {

    return data.byteLength;
  }


  if (
    ArrayBuffer.isView(data)
  ) {

    return data.byteLength;
  }


  throw new Error(
    "Unsupported binary file format."
  );
}


// ======================================================
// DOWNLOAD A FILE ATTACHED IN SLACK
// ======================================================
//
// Requires:
// files:read
//
// ======================================================

export async function downloadSlackFile(
  botToken,
  slackFile
) {

  if (
    !botToken
  ) {

    throw new Error(
      "SLACK_BOT_TOKEN is missing."
    );
  }


  if (
    !slackFile?.id
  ) {

    throw new Error(
      "Slack attachment is missing its file ID."
    );
  }


  let file =
    slackFile;


  // ====================================================
  // GET FULL FILE INFORMATION IF NECESSARY
  // ====================================================

  if (
    !file.url_private_download &&
    !file.url_private
  ) {

    const infoResponse =
      await fetch(
        "https://slack.com/api/files.info?file=" +
        encodeURIComponent(
          file.id
        ),
        {
          method: "GET",

          headers: {
            Authorization:
              `Bearer ${botToken}`
          }
        }
      );


    const infoData =
      await infoResponse.json();


    if (
      !infoData.ok
    ) {

      throw new Error(
        `Slack files.info failed: ${
          infoData.error ||
          "unknown_error"
        }`
      );
    }


    file =
      infoData.file ||
      file;
  }


  const downloadUrl =
    file.url_private_download ||
    file.url_private;


  if (
    !downloadUrl
  ) {

    throw new Error(
      `Slack did not provide a private download URL for ${
        file.name ||
        file.id
      }.`
    );
  }


  // ====================================================
  // DOWNLOAD FILE
  // ====================================================

  const response =
    await fetch(
      downloadUrl,
      {
        method: "GET",

        headers: {
          Authorization:
            `Bearer ${botToken}`
        }
      }
    );


  if (
    !response.ok
  ) {

    const errorText =
      await response.text();


    throw new Error(
      `Slack file download failed: HTTP ${
        response.status
      } ${
        errorText
      }`
    );
  }


  const fileData =
    await response.arrayBuffer();


  return {

    fileData,

    fileName:
      file.name ||
      `slack-file-${file.id}`,

    contentType:
      file.mimetype ||
      response.headers.get(
        "content-type"
      ) ||
      "application/octet-stream",

    slackFileId:
      file.id

  };
}