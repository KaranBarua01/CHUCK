// ======================================================
// CHUCK 3.3.0-alpha.2.5 - LEGACY CONVERSATION WRAPPER
// ======================================================
// New code should use socialEngine.js. This compatibility export remains for
// extensions that imported buildConversationReply in older Chuck releases.
// ======================================================

import {
  buildSocialReply
} from "./socialEngine.js";

export async function buildConversationReply(context) {
  const built = await buildSocialReply(context);
  return built.text;
}
