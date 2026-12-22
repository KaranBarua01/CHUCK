// ======================================================
// COE DATA INPUT FILE: SLACK FILE OR LYNX UPLOAD
// ======================================================
// Slack file references download from Slack exactly as before. A LYNX upload
// carries an r2Key in the private `coe` bucket under cleaner/lynx-files/.
// ======================================================

import { downloadSlackFile } from '../../../integrations/slack/client.js';

export const LYNX_FILE_PREFIX = 'cleaner/lynx-files/';
const LYNX_FILE_KEY = /^cleaner\/lynx-files\/[0-9a-f-]{36}\/[A-Za-z0-9._() -]{1,200}$/;

export function isLynxFileRef(fileRef) {
  return typeof fileRef?.r2Key === 'string' && LYNX_FILE_KEY.test(fileRef.r2Key);
}

export async function readCoeInputFile(env, fileRef) {
  if (fileRef && Object.hasOwn(fileRef, 'r2Key')) {
    if (!isLynxFileRef(fileRef)) throw Object.assign(new Error('LYNX file reference is invalid.'), { permanent: true });
    const object = await env.CHUCK_COE_CV_R2?.get(fileRef.r2Key);
    if (!object) throw Object.assign(new Error('The uploaded file is no longer available. Upload it again.'), { permanent: true });
    return { fileData: new Uint8Array(await object.arrayBuffer()), fileName: String(fileRef.name || fileRef.r2Key.split('/').pop()) };
  }
  return downloadSlackFile(env.SLACK_BOT_TOKEN, fileRef);
}
