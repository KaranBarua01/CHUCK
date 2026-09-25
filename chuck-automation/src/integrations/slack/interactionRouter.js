import { handleMeetingStatusInteraction } from "../../features/meetingStatusCheck.js";
import { handleCleanerInteraction } from "../../features/coe-cleaner/review.js";
import { handleResponseActionInteraction } from "./responseActions.js";
import { handleCoeReuseInteraction } from "../../features/coe/reuse.js";
import { handleOutreachInteraction } from "../../features/coe/outreachUpdate.js";

export async function handleSlackInteractionPayload(payload, env, hooks = {}) {
  const meetingHandler = hooks.handleMeetingStatusInteraction || handleMeetingStatusInteraction;
  const cleanerHandler = hooks.handleCleanerInteraction || handleCleanerInteraction;
  const responseHandler = hooks.handleResponseActionInteraction || handleResponseActionInteraction;
  const reuseHandler = hooks.handleCoeReuseInteraction || handleCoeReuseInteraction;
  const outreachHandler = hooks.handleOutreachInteraction || handleOutreachInteraction;

  let handled = await meetingHandler(payload, env);
  if (!handled) handled = await cleanerHandler(payload, env);
  if (!handled) handled = await reuseHandler(payload, env);
  if (!handled) handled = await outreachHandler(payload, env);
  if (!handled) handled = await responseHandler(payload, env);
  return Boolean(handled);
}
