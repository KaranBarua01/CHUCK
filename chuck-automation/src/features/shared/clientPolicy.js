// ======================================================
// CHUCK 3.9.1 - CLIENT POLICY BRAIN (READ ONLY)
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { loadD1DirectorySnapshot } from "../qbo-d1/operationalReader.js";
import { resolveAccountReference } from "../../identity/accountRegistry.js";
import { policyForAccount } from "../../policies/clientPolicy.js";

export default {
  id: "client-policy",
  label: "client policy",
  priority: 2300,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    const text = String(context.text || "");
    return /\b(?:allowed|permitted|restricted|may\s+target|can\s+target|targeting\s+policy|dnp\s+rules?|booking\s+policy|scheduling\s+policy|booking\s+rules?|scheduling\s+rules?)\b/i.test(text) && /\b(?:account|client|target|industry|industries|booking|schedule|scheduling|dnp|phillips|machinetek)\b/i.test(text);
  },

  async run(context) {
    const snapshot = await loadD1DirectorySnapshot(context.env);
    const resolution = resolveAccountReference(context.text || context.sanitizedRawText, snapshot);
    if (!resolution.matched) {
      await reply(context, `I couldn't resolve a client/account for that policy question. I did not infer policy from QFR activity.`);
      return;
    }

    const { available, policy, error } = policyForAccount(context.env, resolution.account);
    if (!available || !policy) {
      const scope = /book|schedul/i.test(context.text) ? "scheduling" : "targeting";
      await reply(context, `Client ${scope} policy is not loaded for ${resolution.account}. I will not infer what is allowed from QFR history.${error === "invalid_config" ? " The approved policy configuration is invalid and needs admin review." : ""}`);
      return;
    }

    const wantsScheduling = /book|schedul/i.test(context.text);
    const section = wantsScheduling ? policy.scheduling : policy.targeting;
    if (!section) {
      await reply(context, `${wantsScheduling ? "Scheduling" : "Targeting"} policy is not loaded for ${resolution.account}. I will not infer it from QFR history.`);
      return;
    }

    await reply(context, [
      `*Approved ${wantsScheduling ? "scheduling" : "targeting"} policy — ${resolution.account}*`,
      `Source: ${policy.source || "Approved Client Policy Source"}`,
      `Version: ${policy.version || "NA"}`,
      `Effective from: ${policy.effective_from || "NA"}`,
      "",
      "```",
      JSON.stringify(section, null, 2),
      "```"
    ].join("\n"));
  }
};
