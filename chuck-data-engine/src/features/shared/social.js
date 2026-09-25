import {
  reply
} from "../../actions/slack/reply.js";

import {
  loadConversationMemory
} from "../../memory/conversation.js";

import {
  classifySocialIntent,
  isHighConfidenceSocialTurn,
  looksLikeSocialContinuation,
  SOCIAL_INTENTS
} from "../../personality/socialIntents.js";

import {
  handleSocialConversation
} from "../../personality/socialEngine.js";

export default {
  id: "social-conversation",
  label: "social conversation",
  priority: 100,
  agentAccess: "read",

  async match(context) {
    const memory = await loadConversationMemory(context);
    const socialContext = memory.socialContext || null;

    const continuationContext = memory.lastTurnKind === "social" ? socialContext : null;
    if (isHighConfidenceSocialTurn(context.text, continuationContext) ||
        (memory.lastTurnKind === "social" && looksLikeSocialContinuation(context.text, socialContext))) {
      return true;
    }

    const classified = classifySocialIntent(context.text, socialContext);
    return classified.intent === SOCIAL_INTENTS.SMALL_TALK && classified.confidence >= 0.7;
  },

  async run(context) {
    const built = await handleSocialConversation(context);
    await reply(context, built.text);
  }
};
