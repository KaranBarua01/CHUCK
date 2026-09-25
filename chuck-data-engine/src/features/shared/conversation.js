import {
  reply
} from "../../actions/slack/reply.js";

import {
  handleSocialConversation
} from "../../personality/socialEngine.js";

export default {
  id: "conversation",
  label: "conversation fallback",
  priority: -1000,
  agentAccess: "read",

  match() {
    return true;
  },

  async run(context) {
    const built = await handleSocialConversation(context);
    await reply(context, built.text);
  }
};
