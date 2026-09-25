// ======================================================
// CHUCK V3 - INTENT ROUTER
// ======================================================
// Every feature owns its own matcher and execution logic.
// Adding a feature normally means:
//   1. create one feature file
//   2. add one entry in features/registry.js
// ======================================================

import {
  FEATURES
} from "../../features/registry.js";

import {
  runFeatureSafely
} from "../../core/errors.js";

import {
  logInfo
} from "../../core/logger.js";

import {
  reply
} from "../../actions/slack/reply.js";

const ACTION_ROUTING_FEATURES = new Set([
  "qbo-manual-post",
  "coe-cleaner-admin-control",
  "admin-drive",
  "mapping-admin",
  "bridge-upsert",
  "coe-cleaner",
  "line-card"
]);

export async function routeIntent(context) {
  for (const feature of FEATURES) {
    if (context.actionRoutingBlocked && ACTION_ROUTING_FEATURES.has(feature.id)) {
      logInfo("negated_or_meta_action_ignored", {
        feature: feature.id,
        requestId: context.requestId || "",
        actor: context.actorId || context.userId || ""
      });
      continue;
    }
    let matched = false;

    try {
      matched = await feature.match(context);
    } catch (error) {
      // A matcher must never break the entire bot.
      matched = false;
      console.error(
        `Feature matcher failed (${feature.id}):`,
        error
      );
    }

    if (!matched) {
      continue;
    }

    if (context.isTrustedBot && feature.agentAccess !== "read") {
      logInfo("trusted_agent_write_denied", {
        feature: feature.id,
        agent: context.trustedAgentName || "trusted-agent",
        user: context.userId,
        channel: context.channelId
      });

      await reply(
        context,
        `${context.trustedAgentName || "Trusted agent"} is on Chuck's fail-closed read-only agent lane. This feature is not explicitly marked read-safe, so I will not execute it for an agent.`
      );
      return true;
    }

    context.selectedRoute = feature.id;
    logInfo("intent_matched", {
      feature: feature.id,
      requestId: context.requestId || "",
      executionId: context.executionId || "",
      logicalResponseId: context.logicalResponseId || "",
      user: context.userId,
      channel: context.channelId
    });

    return runFeatureSafely(
      feature,
      context
    );
  }

  return false;
}
