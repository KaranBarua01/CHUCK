// ======================================================
// CHUCK — SLACK SECURITY
// ======================================================

const encoder =
  new TextEncoder();


// ======================================================
// VERIFY SLACK REQUEST
// ======================================================

export async function verifySlackRequest(
  request,
  signingSecret,
  rawBody
) {

  if (
    !signingSecret
  ) {

    console.log(
      "SLACK_SIGNING_SECRET is missing"
    );

    return false;
  }


  const timestamp =
    request.headers.get(
      "x-slack-request-timestamp"
    );


  const slackSignature =
    request.headers.get(
      "x-slack-signature"
    );


  if (
    !timestamp ||
    !slackSignature
  ) {

    return false;
  }


  // ==================================================
  // REPLAY PROTECTION
  // ==================================================

  const currentTime =
    Math.floor(
      Date.now() / 1000
    );


  const requestTime =
    Number(
      timestamp
    );


  if (
    !Number.isFinite(
      requestTime
    ) ||
    Math.abs(
      currentTime -
      requestTime
    ) > 300
  ) {

    console.log(
      "Rejected stale Slack request"
    );

    return false;
  }


  // ==================================================
  // CREATE SIGNATURE
  // ==================================================

  const signatureBase =
    `v0:${timestamp}:${rawBody}`;


  const key =
    await crypto.subtle.importKey(
      "raw",

      encoder.encode(
        signingSecret
      ),

      {
        name:
          "HMAC",

        hash:
          "SHA-256"
      },

      false,

      ["sign"]
    );


  const signatureBytes =
    await crypto.subtle.sign(
      "HMAC",

      key,

      encoder.encode(
        signatureBase
      )
    );


  const calculatedSignature =
    "v0=" +
    bytesToHex(
      signatureBytes
    );


  return constantTimeEqual(
    calculatedSignature,
    slackSignature
  );
}


// ======================================================
// ARRAY BUFFER → HEX
// ======================================================

function bytesToHex(
  buffer
) {

  return Array
    .from(
      new Uint8Array(
        buffer
      )
    )
    .map(
      byte =>
        byte
          .toString(16)
          .padStart(
            2,
            "0"
          )
    )
    .join("");
}


// ======================================================
// CONSTANT TIME COMPARISON
// ======================================================

function constantTimeEqual(
  a,
  b
) {

  if (
    typeof a !== "string" ||
    typeof b !== "string"
  ) {

    return false;
  }


  if (
    a.length !==
    b.length
  ) {

    return false;
  }


  let difference =
    0;


  for (
    let i = 0;
    i < a.length;
    i++
  ) {

    difference |=
      a.charCodeAt(i) ^
      b.charCodeAt(i);
  }


  return (
    difference === 0
  );
}