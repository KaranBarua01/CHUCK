// ======================================================
// CHUCK V3 - DOCUMENT FILE SEARCH BRAIN
// ======================================================

import {
  searchGoogleDriveFiles,
  downloadGoogleDriveFile
} from "../../integrations/google-drive/client.js";

export async function findDocument(requestText, env, options = {}) {
  const result = await searchGoogleDriveFiles(
    requestText,
    env,
    {
      preferLineCards: false,
      ...options
    }
  );

  return result;
}

export function downloadDocument(file, env) {
  return downloadGoogleDriveFile(
    file,
    env
  );
}
