import {
  handleSayHiCommand
} from "../../personality/sayHi.js";

export default {
  id: "say-hi",
  label: "say hi",
  priority: 90,
  agentAccess: "deny",
  exposeErrors: true,

  match(context) {
    return /\bsay\s+hi(?:\s+to)?\s+(?=<@|[A-Za-z])/i.test(context.text || context.sanitizedRawText || context.rawText);
  },

  async run(context) {
    await handleSayHiCommand(
      context.event,
      context.env
    );
  }
};
