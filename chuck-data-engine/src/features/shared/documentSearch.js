import {
  findDocument,
  downloadDocument
} from "../../brains/documents/fileSearch.js";

import {
  findRfq
} from "../../brains/documents/rfqs.js";

import {
  reply
} from "../../actions/slack/reply.js";

import {
  sendFile
} from "../../actions/slack/sendFile.js";

const ACTION_WORDS = /\b(find|get|give|send|fetch|search|share|pull|retrieve)\b/i;
const REPORT_WORDS = /\b(qbos?|how\s+many|count|summary|breakdown|explain|audit|leaderboard|compare|versus|\bvs\b|today|yesterday|tomorrow|week|month|january|february|march|april|may|june|july|august|september|october|november|december|20\d{2})\b/i;

export default {
  id: "document-search",
  label: "document search",
  // Document retrieval must run before the general Jarvis analyst.  The
  // matcher is deliberately narrow so "show RFQs August 2026" remains a
  // QBO-data question. RFQ Drive retrieval requires explicit document/file semantics.
  priority: 2200,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    const text = String(context.text || "");

    if (/\bline\s*card\b|\blinecard\b|\blc\b/i.test(text)) {
      return false;
    }

    const explicitDocument = /\b(documents?|files?)\b/i.test(text) &&
      /\b(find|get|give|send|show|fetch|search|share|pull|retrieve)\b/i.test(text);

    if (explicitDocument) return true;

    const explicitRfqDocument = /\brfq\b/i.test(text) &&
      ACTION_WORDS.test(text) &&
      /\b(?:documents?|files?|pdf|download|attachment)\b/i.test(text) &&
      !REPORT_WORDS.test(text);

    return explicitRfqDocument;
  },

  async run(context) {
    const isRfq = /\brfq\b/i.test(context.text);

    const result = isRfq
      ? await findRfq(context.text, context.env)
      : await findDocument(context.text, context.env);

    if (!result?.file) {
      const suggestions = Array.isArray(result?.suggestions)
        ? result.suggestions.slice(0, 5)
        : [];

      const lines = [
        "I couldn't confidently choose one document."
      ];

      if (suggestions.length > 0) {
        lines.push(
          "",
          ...suggestions.map(file => `• ${file.name}`)
        );
      }

      await reply(
        context,
        lines.join("\n")
      );
      return;
    }

    await reply(
      context,
      `Found ${result.file.name}. Sending it now.`
    );

    const downloaded = await downloadDocument(
      result.file,
      context.env
    );

    await sendFile(
      context.env,
      context.channelId,
      downloaded.fileData,
      downloaded.fileName,
      downloaded.contentType,
      downloaded.fileName,
      context.threadTs
    );
  }
};
