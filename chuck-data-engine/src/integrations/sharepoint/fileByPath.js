// ======================================================
// GENERIC SHAREPOINT FILE READ (Sites.Selected, app-only)
// ======================================================

import { getMicrosoftAppToken } from "./graph.js";

export async function getSharePointFileMetadataByPath(env, { siteId, filePath } = {}) {
  const site = clean(siteId);
  const path = clean(filePath);
  if (!site) throw new Error("SharePoint file lookup requires siteId.");
  if (!path) throw new Error("SharePoint file lookup requires filePath.");

  const token = await getMicrosoftAppToken(env);
  const encodedPath = encodeDrivePath(path);
  const url = `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(site)}/drive/root:/${encodedPath}?$select=id,name,size,eTag,lastModifiedDateTime,webUrl,parentReference`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const data = await safeJson(response);
  if (!response.ok) {
    throw new Error(`SharePoint file lookup failed (${response.status}): ${data?.error?.message || response.statusText || "Unknown error"}`);
  }
  return data;
}

export async function downloadSharePointFileByPath(env, options = {}) {
  const metadata = options.metadata || await getSharePointFileMetadataByPath(env, options);
  const driveId = metadata?.parentReference?.driveId || "";
  const itemId = metadata?.id || "";
  if (!driveId || !itemId) {
    throw new Error("SharePoint file metadata did not include Drive ID and Item ID.");
  }

  const token = await getMicrosoftAppToken(env);
  const response = await fetch(
    `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(driveId)}/items/${encodeURIComponent(itemId)}/content`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`SharePoint file download failed (${response.status}): ${body || response.statusText}`);
  }

  return {
    metadata,
    bytes: await response.arrayBuffer()
  };
}

function encodeDrivePath(path) {
  return String(path || "")
    .split("/")
    .filter(Boolean)
    .map(part => encodeURIComponent(part))
    .join("/");
}

async function safeJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

function clean(value) {
  return String(value ?? "").trim();
}
