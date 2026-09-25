export async function getGoogleAccessToken(
  env,
  scope = "https://www.googleapis.com/auth/drive.readonly"
) {

  // ---------------------------------------------
  // Validate credentials
  // ---------------------------------------------

  if (!env.GOOGLE_CLIENT_EMAIL) {
    throw new Error(
      "GOOGLE_CLIENT_EMAIL is missing."
    );
  }

  if (!env.GOOGLE_PRIVATE_KEY) {
    throw new Error(
      "GOOGLE_PRIVATE_KEY is missing."
    );
  }


  // ---------------------------------------------
  // Current Unix timestamp
  // ---------------------------------------------

  const now =
    Math.floor(Date.now() / 1000);


  // ---------------------------------------------
  // Google JWT header
  // ---------------------------------------------

  const header = {
    alg: "RS256",
    typ: "JWT"
  };


  // ---------------------------------------------
  // Google JWT payload
  // ---------------------------------------------

  const payload = {

    iss:
      env.GOOGLE_CLIENT_EMAIL,

    scope:
      scope,

    aud:
      "https://oauth2.googleapis.com/token",

    iat:
      now,

    exp:
      now + 3600
  };


  // ---------------------------------------------
  // Encode JWT header
  // ---------------------------------------------

  const encodedHeader =
    base64UrlEncodeString(
      JSON.stringify(header)
    );


  // ---------------------------------------------
  // Encode JWT payload
  // ---------------------------------------------

  const encodedPayload =
    base64UrlEncodeString(
      JSON.stringify(payload)
    );


  // ---------------------------------------------
  // Create unsigned JWT
  // ---------------------------------------------

  const unsignedJWT =
    `${encodedHeader}.${encodedPayload}`;


  // ---------------------------------------------
  // Fix private key line breaks
  //
  // Works whether Cloudflare contains:
  //
  // -----BEGIN PRIVATE KEY-----\nABC...
  //
  // OR actual line breaks
  // ---------------------------------------------

  const privateKey =
    env.GOOGLE_PRIVATE_KEY
      .replace(/\\n/g, "\n")
      .trim();


  // ---------------------------------------------
  // Convert PEM private key
  // ---------------------------------------------

  const privateKeyBuffer =
    pemToArrayBuffer(privateKey);


  // ---------------------------------------------
  // Import RSA private key
  // ---------------------------------------------

  let cryptoKey;

  try {

    cryptoKey =
      await crypto.subtle.importKey(
        "pkcs8",

        privateKeyBuffer,

        {
          name:
            "RSASSA-PKCS1-v1_5",

          hash:
            "SHA-256"
        },

        false,

        [
          "sign"
        ]
      );

  } catch (error) {

    console.error(
      "Private Key Import Error:",
      error
    );

    throw new Error(
      "Google private key could not be read. Check GOOGLE_PRIVATE_KEY in Cloudflare."
    );
  }


  // ---------------------------------------------
  // Sign JWT
  // ---------------------------------------------

  const signature =
    await crypto.subtle.sign(
      {
        name:
          "RSASSA-PKCS1-v1_5"
      },

      cryptoKey,

      new TextEncoder().encode(
        unsignedJWT
      )
    );


  // ---------------------------------------------
  // Build signed JWT
  // ---------------------------------------------

  const encodedSignature =
    base64UrlEncodeBytes(
      new Uint8Array(signature)
    );


  const signedJWT =
    `${unsignedJWT}.${encodedSignature}`;


  // ---------------------------------------------
  // Exchange JWT for Google access token
  // ---------------------------------------------

  const tokenResponse =
    await fetch(
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",

        headers: {
          "Content-Type":
            "application/x-www-form-urlencoded"
        },

        body:
          new URLSearchParams({
            grant_type:
              "urn:ietf:params:oauth:grant-type:jwt-bearer",

            assertion:
              signedJWT
          })
      }
    );


  const tokenData =
    await tokenResponse.json();


  // ---------------------------------------------
  // Authentication failed
  // ---------------------------------------------

  if (!tokenResponse.ok) {

    console.error(
      "Google Authentication Error:",
      JSON.stringify(tokenData)
    );

    throw new Error(
      "Google authentication failed: " +
      JSON.stringify(tokenData)
    );
  }


  if (!tokenData.access_token) {

    throw new Error(
      "Google did not return an access token."
    );
  }


  // ---------------------------------------------
  // Authentication successful
  // ---------------------------------------------

  return tokenData.access_token;
}



// ==================================================
// WRITE-CAPABLE GOOGLE ACCESS TOKEN
// ==================================================
//
// Preferred for My Drive admin writes:
// GOOGLE_OAUTH_CLIENT_ID
// GOOGLE_OAUTH_CLIENT_SECRET
// GOOGLE_OAUTH_REFRESH_TOKEN
//
// If those are not configured, Chuck falls back to the
// service account with the full Drive scope. That can edit
// files it has permission to edit, but service accounts
// cannot reliably create/upload new items into a user's
// personal My Drive because they do not have storage quota.
// ==================================================

export async function getGoogleWriteAccessToken(env) {

  if (
    env.GOOGLE_OAUTH_CLIENT_ID &&
    env.GOOGLE_OAUTH_CLIENT_SECRET &&
    env.GOOGLE_OAUTH_REFRESH_TOKEN
  ) {

    const response = await fetch(
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: {
          "Content-Type":
            "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
          client_id:
            env.GOOGLE_OAUTH_CLIENT_ID,
          client_secret:
            env.GOOGLE_OAUTH_CLIENT_SECRET,
          refresh_token:
            env.GOOGLE_OAUTH_REFRESH_TOKEN,
          grant_type:
            "refresh_token"
        })
      }
    );

    const data =
      await response.json();

    if (!response.ok) {
      throw new Error(
        "Google user OAuth refresh failed: " +
        JSON.stringify(data)
      );
    }

    if (!data.access_token) {
      throw new Error(
        "Google user OAuth did not return an access token."
      );
    }

    return data.access_token;
  }

  return getGoogleAccessToken(
    env,
    "https://www.googleapis.com/auth/drive"
  );
}


// ==================================================
// HELPERS
// ==================================================


function pemToArrayBuffer(pem) {

  const pemHeader =
    "-----BEGIN PRIVATE KEY-----";

  const pemFooter =
    "-----END PRIVATE KEY-----";


  let base64 =
    pem
      .replace(pemHeader, "")
      .replace(pemFooter, "")
      .replace(/\s+/g, "");


  if (!base64) {
    throw new Error(
      "Private key is empty."
    );
  }


  const binary =
    atob(base64);


  const bytes =
    new Uint8Array(
      binary.length
    );


  for (
    let i = 0;
    i < binary.length;
    i++
  ) {

    bytes[i] =
      binary.charCodeAt(i);
  }


  return bytes.buffer;
}



function base64UrlEncodeString(text) {

  const bytes =
    new TextEncoder().encode(
      text
    );

  return base64UrlEncodeBytes(
    bytes
  );
}



function base64UrlEncodeBytes(bytes) {

  let binary = "";


  for (
    let i = 0;
    i < bytes.length;
    i++
  ) {

    binary +=
      String.fromCharCode(
        bytes[i]
      );
  }


  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}