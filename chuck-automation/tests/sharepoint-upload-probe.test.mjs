import assert from "node:assert/strict";
import { runSharePointUploadProbe } from "../src/features/admin/sharepointUploadProbe.js";

const originalFetch = globalThis.fetch;
const originalRandomUUID = globalThis.crypto.randomUUID;
const siteId = "example-site-id";
const driveId = "example-drive-id";
const folderId = "example-folder-id";
const fileId = "example-item-id";
const filename = "CHUCK_UPLOAD_PROBE_11111111-1111-4111-8111-111111111111.txt";
const body = "CHUCK app-only SharePoint upload verification. No customer data.\n";
const env = { MS_TENANT_ID: "mock-tenant", MS_CLIENT_ID: "mock-client", MS_CLIENT_SECRET: "mock-secret" };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
const requests = [];
const graphFetch = async (url, options = {}) => {
  requests.push({ url, ...options });
  if (url.includes("/sites/insidejobsales.sharepoint.com:/sites/Coe-Form?")) return json({
    id: siteId, webUrl: "https://insidejobsales.sharepoint.com/sites/Coe-Form"
  });
  if (url.includes("/drive/root:/1_General/Call%20recordings?")) return json({
    id: folderId, folder: { childCount: 0 }, parentReference: { driveId }
  });
  if (options.method === "PUT") return json({
    id: fileId, name: filename, size: new TextEncoder().encode(body).length
  }, 201);
  if (url.includes("/items/" + fileId + "?")) return json({
    id: fileId, name: filename, parentReference: { id: folderId }
  });
  return json({ error: "Unexpected request" }, 404);
};
try {
  globalThis.fetch = async url => {
    assert.match(String(url), /login\.microsoftonline\.com/);
    return json({ access_token: "mock-token", expires_in: 300 });
  };
  globalThis.crypto.randomUUID = () => "11111111-1111-4111-8111-111111111111";
  const result = await runSharePointUploadProbe(env, graphFetch);
  assert.equal(result.fileName, filename);
  assert.equal(requests.length, 4);
  const upload = requests.find(req => req.method === "PUT");
  assert.ok(upload, "must create file via PUT");
  assert.match(upload.url, /drives\/example-drive-id\/items\/example-folder-id:\/CHUCK_UPLOAD_PROBE_/);
  assert.equal(upload.headers["If-None-Match"], "*");
  assert.equal(upload.body, body);
  assert.equal(requests.filter(req => req.method === "PUT").length, 1);

  requests.length = 0;
  await assert.rejects(() => runSharePointUploadProbe(env, async (url, opts) => {
    if (url.includes("insidejobsales.sharepoint.com:/sites/Coe-Form?")) return json({
      id: siteId, webUrl: "https://insidejobsales.sharepoint.com/sites/OTHER"
    });
    return graphFetch(url, opts);
  }), { stage: "site-identity-mismatch" });
  assert.equal(requests.filter(req => req.method === "PUT").length, 0);
  console.log("SharePoint write probe: isolated success and wrong-site refusal PASS");
} finally {
  globalThis.fetch = originalFetch;
  globalThis.crypto.randomUUID = originalRandomUUID;
}
