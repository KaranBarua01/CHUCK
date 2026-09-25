// ======================================================
// CHUCK V3 - MICROSOFT GRAPH / SHAREPOINT
// App-only authentication using Sites.Selected.
// ======================================================

import {
  getQfrConfig
} from "../../config.js";

let tokenCache = {
  token: "",
  expiresAt: 0
};

export async function getMicrosoftAppToken(env) {
  const now = Date.now();

  if (
    tokenCache.token &&
    tokenCache.expiresAt > now + 120000
  ) {
    return tokenCache.token;
  }

  requireCredential(env, "MS_TENANT_ID");
  requireCredential(env, "MS_CLIENT_ID");
  requireCredential(env, "MS_CLIENT_SECRET");

  const response = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(env.MS_TENANT_ID)}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: {
        "Content-Type":
          "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        client_id: env.MS_CLIENT_ID,
        client_secret: env.MS_CLIENT_SECRET,
        scope: "https://graph.microsoft.com/.default",
        grant_type: "client_credentials"
      }).toString()
    }
  );

  const data = await response.json();

  if (!response.ok || !data.access_token) {
    throw new Error(
      `Microsoft token failed (${response.status}): ${data.error_description || data.error || "Unknown Microsoft error"}`
    );
  }

  tokenCache = {
    token: data.access_token,
    expiresAt:
      now +
      Math.max(60, Number(data.expires_in || 3600)) * 1000
  };

  return tokenCache.token;
}

export async function getQfrSiteMetadata(env) {
  const config = getQfrConfig(env);
  const token = await getMicrosoftAppToken(env);

  return graphJson(
    `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(config.siteId)}?$select=id,displayName,webUrl`,
    token,
    "SharePoint site lookup"
  );
}

export async function getQfrFileMetadata(env) {
  const config = getQfrConfig(env);
  const token = await getMicrosoftAppToken(env);
  const encodedPath = encodeDrivePath(config.filePath);

  return graphJson(
    `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(config.siteId)}/drive/root:/${encodedPath}?$select=id,name,size,eTag,lastModifiedDateTime,webUrl,parentReference`,
    token,
    "QFR workbook lookup"
  );
}

export async function downloadQfrWorkbook(env, metadata = null) {
  const file =
    metadata ||
    await getQfrFileMetadata(env);

  const driveId = file?.parentReference?.driveId;
  const itemId = file?.id;

  if (!driveId || !itemId) {
    throw new Error(
      "QFR workbook metadata did not contain Drive ID and Item ID."
    );
  }

  const token = await getMicrosoftAppToken(env);

  const response = await fetch(
    `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}/content`,
    {
      headers: {
        Authorization: `Bearer ${token}`
      }
    }
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `QFR workbook download failed (${response.status}): ${body || response.statusText}`
    );
  }

  return response.arrayBuffer();
}

export async function testSharePointQfrConnection(env) {
  const [site, workbook] = await Promise.all([
    getQfrSiteMetadata(env),
    getQfrFileMetadata(env)
  ]);

  return {
    success: true,
    site: {
      id: site.id,
      name: site.displayName,
      url: site.webUrl
    },
    workbook: {
      id: workbook.id,
      name: workbook.name,
      size: workbook.size,
      eTag: workbook.eTag,
      lastModified:
        workbook.lastModifiedDateTime,
      driveId:
        workbook.parentReference?.driveId || ""
    }
  };
}

function encodeDrivePath(path) {
  return String(path || "")
    .split("/")
    .filter(Boolean)
    .map(part => encodeURIComponent(part))
    .join("/");
}

async function graphJson(url, token, label) {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      `${label} failed (${response.status}): ${data?.error?.message || "Unknown Microsoft Graph error"}`
    );
  }

  return data;
}

function requireCredential(env, key) {
  if (!String(env?.[key] || "").trim()) {
    throw new Error(`${key} is not configured.`);
  }
}
