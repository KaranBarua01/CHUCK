// ======================================================
// CHUCK V3 - FEATURE ERROR BOUNDARY
// ======================================================

import {
  logError
} from "./logger.js";

import {
  reply
} from "../actions/slack/reply.js";

import {
  writeRequestLifecycle
} from "../infrastructure/requestLifecycle.js";

export async function runFeatureSafely(feature, context) {
  try {
    await feature.run(context);
    return true;
  } catch (error) {
    logError(
      "feature_failed",
      error,
      {
        feature: feature.id,
        user: context.userId,
        channel: context.channelId
      }
    );

    context.errorStage = context.errorStage || "feature_execution";
    await writeRequestLifecycle(context, {
      error_stage: context.errorStage,
      error_class: "EXECUTION_FAILED",
      delivery_state: "FEATURE_FAILED_USER_MESSAGE_PENDING"
    });

    // Use the normal correlated reply path so feature failures inherit the
    // same retry, test-hook, thread, exactly-once and lifecycle behavior as a
    // successful Chuck answer. A valid accepted event must not disappear just
    // because its selected feature threw.
    await reply(
      context,
      buildFriendlyError(feature, error),
      { responseType: "feature-failure" }
    );

    await writeRequestLifecycle(context, {
      terminal_state: "FAILED_WITH_USER_MESSAGE",
      delivery_state: "FEATURE_FAILED_USER_MESSAGE_POSTED"
    });
    return true;
  }
}

function buildFriendlyError(feature, error) {
  const message =
    error instanceof Error
      ? error.message
      : String(error || "Unknown error");

  if (feature?.exposeErrors === true) {
    return `I couldn't complete that ${feature.label || feature.id} request.\n\n${message}`;
  }

  return `I couldn't complete that ${feature?.label || feature?.id || "Chuck"} request right now.`;
}
