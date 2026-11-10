// One-purpose SharePoint write probe. Only the designated operator can invoke it
// in the existing CHUCK bridge. No arbitrary site, path or content is accepted.
import { getMicrosoftAppToken } from "../../integrations/sharepoint/graph.js";
import { reply } from "../../actions/slack/reply.js";

const OPERATOR_ID = "U0AVDCE4CNB";
const BRIDGE_CHANNEL_ID = "C0BH0D13GQK";
const SITE_HOST = "insidejobsales.sharepoint.com";
const SITE_PATH = "/sites/Coe-Form";
const TARGET_FOLDER = "1_General/Call recordings";

export default {
  id: "sharepoint-upload-probe",
  label: "SharePoint call recording folder write test",
  priority: 2992,
  agentAccess: "none",
  exposeErrors: false,
  match(context) {
    return /^sharepoint upload probe$/i.test(String(context.text || "").trim());
  },
  async run(context) {
    if (String(context.userId || "") !== OPERATOR_ID ||
        String(context.channelId || "") !== BRIDGE_CHANNEL_ID ||
        context.isTrustedBot) {
      await reply(context, "This SharePoint upload probe is restricted to the designated operator in the CHUCK bridge.");
      return;
    }
    try {
      const result = await runSharePointUploadProbe(context.env);
      await reply(context, [
        "*CHUCK SharePoint upload probe — SUCCESS*",
        "Site: COE_Communications (Coe-Form)",
        "Folder: Documents / 1_General / Call recordings",
        "Created: `" + result.fileName + "`",
        "Verified file ID: `" + result.itemId + "`",
        "Size: " + result.size + " bytes",
        "Test file was not an audio recording. No QBO records or existing files were changed."
      ].join("\n"));
    } catch (error) {
      const code = Number(error?.httpStatus || 0);
      await reply(context, [
        "*CHUCK SharePoint upload probe — FAILED*",
        code ? "Microsoft Graph HTTP status: " + code : "No Microsoft Graph success response.",
        "Stage: " + String(error?.stage || "unexpected"),
        "No existing SharePoint files were intentionally modified.",
        "Credentials and raw response bodies are not displayed."
      ].join("\n"));
      console.warn("sharepoint_upload_probe_failed", { stage: String(error?.stage || "unexpected"), httpStatus: code });
    }
  }
};

export async function runSharePointUploadProbe(env, fetchImpl = fetch) {
  const token = await getMicrosoftAppToken(env);
  const headers = { Authorization: "Bearer " + token };
  const configuredSiteId = String(env?.QFR_SITE_ID || "").trim();
  if (!configuredSiteId) throw probeError("configured-site-id-missing");
  const siteUrl = "https://graph.microsoft.com/v1.0/sites/" + encodeURIComponent(configuredSiteId) + "?$select=id,displayName,webUrl";
  const siteResponse = await fetchImpl(siteUrl, { headers });
  if (!siteResponse.ok) throw probeError("site-lookup", siteResponse.status);
  const site = await siteResponse.json();
  if (String(site?.webUrl || "").replace(/\/$/, "").toLowerCase() !==
      ("https://" + SITE_HOST + SITE_PATH).toLowerCase()) {
    throw probeError("site-identity-mismatch");
  }
  if (!site?.id) throw probeError("site-id-missing");

  const path = TARGET_FOLDER.split("/").map(encodeURIComponent).join("/");
  const root = "https://graph.microsoft.com/v1.0/sites/" + encodeURIComponent(site.id) + "/drive/root:";
  const folderResponse = await fetchImpl(root + "/" + path + "?$select=id,name,folder,parentReference", { headers });
  if (!folderResponse.ok) throw probeError("folder-lookup", folderResponse.status);
  const folder = await folderResponse.json();
  if (!folder?.id || !folder?.folder || !folder?.parentReference?.driveId) {
    throw probeError("target-not-a-folder");
  }
  const name = "CHUCK_UPLOAD_PROBE_" + crypto.randomUUID() + ".txt";
  const content = "CHUCK app-only SharePoint upload verification. No customer data.\n";
  const encodedName = encodeURIComponent(name);
  const uploadUrl = "https://graph.microsoft.com/v1.0/drives/" +
    encodeURIComponent(folder.parentReference.driveId) + "/items/" +
    encodeURIComponent(folder.id) + ":/" + encodedName + ":/content";
  const response = await fetchImpl(uploadUrl, {
    method: "PUT",
    headers: { ...headers, "Content-Type": "text/plain; charset=utf-8", "If-None-Match": "*" },
    body: content
  });
  if (response.status !== 201) throw probeError("file-create", response.status);
  const created = await response.json();
  if (!created?.id || created?.name !== name || Number(created?.size) !== new TextEncoder().encode(content).length) {
    throw probeError("upload-response-mismatch");
  }
  const verify = await fetchImpl("https://graph.microsoft.com/v1.0/drives/" +
    encodeURIComponent(folder.parentReference.driveId) + "/items/" +
    encodeURIComponent(created.id) + "?$select=id,name,size,parentReference", { headers });
  if (!verify.ok) throw probeError("verify-metadata", verify.status);
  const item = await verify.json();
  if (item?.id !== created.id || item?.name !== name || item?.parentReference?.id !== folder.id) {
    throw probeError("verify-mismatch");
  }
  return { fileName: name, itemId: created.id, size: created.size };
}

function probeError(stage, httpStatus = 0) {
  const error = new Error("SharePoint probe failed at " + stage);
  error.stage = stage;
  error.httpStatus = httpStatus;
  return error;
}
