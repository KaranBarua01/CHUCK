import { reply } from "../../actions/slack/reply.js";
import { isLineCardInventoryRequest, lineCardInventory } from "../../brains/documents/assetRegistry.js";
import {
  isLineCardRequest,
  handleLineCardCommand
} from "../../brains/documents/lineCards.js";
import { isPositiveBusinessActionRequest } from "../../core/instructionSemantics.js";
import { recordLifecycleExternalDelivery } from "../../infrastructure/requestLifecycle.js";

export default {
  id: "line-card",
  label: "line card",
  priority: 2250,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    const text = context.text || context.sanitizedRawText || context.rawText;
    if (!isLineCardRequest(text)) return false;
    if (isLineCardAdminHelpRequest(text)) return false;
    return isPositiveBusinessActionRequest(context, /line[- ]?card/i);
  },

  async run(context) {
    if (isLineCardInventoryRequest(context.text || context.sanitizedRawText || context.rawText)) {
      const inventory = lineCardInventory(context.env);
      if (!inventory.available) {
        await reply(context, `${inventory.reason} I did not attempt file delivery or infer readiness from Google Drive search results.`);
        return;
      }
      const missing = inventory.assets.filter(item => item?.available === false);
      const available = inventory.assets.filter(item => item?.available !== false);
      await reply(context, [
        `*Line-card readiness*`,
        `Available: ${available.length}`,
        `Missing: ${missing.length}`,
        ...(missing.length ? ["", "Missing:", ...missing.map(item => `• ${item.account || item.client || "Unknown account"}`)] : [])
      ].join("\n"));
      return;
    }

    const delivered = await handleLineCardCommand(
      { ...context.event, text: context.text || context.sanitizedRawText || context.event?.text },
      context.env
    );
    if (delivered) {
      // Legacy Line Card delivery writes directly through the Slack/Drive
      // integration rather than reply(). Count that successful outward action
      // so the router does not append a false "route finished without reply".
      await recordLifecycleExternalDelivery(context, { responseType: "line-card-delivery", count: 1 });
    }
  }
};

export function isLineCardAdminHelpRequest(text) {
  const value = String(text || "").trim();
  if (isLineCardInventoryRequest(value)) return false;
  const action = "(?:upload|add|replace|change|update|delete|remove|manage|administer)";
  return new RegExp(`\\b(?:how\\s+(?:do|can|should)\\s+(?:i|we)\\s+${action}|how\\s+to\\s+${action}|help\\s+(?:me\\s+)?${action}|${action}\\s+(?:a|the|this)?\\s*line[- ]?card)\\b`, "i").test(value);
}
