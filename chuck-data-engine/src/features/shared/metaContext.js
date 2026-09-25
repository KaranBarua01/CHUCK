// ======================================================
// CHUCK 3.9.8.5 - META / NO-ACTION GATE
// ======================================================

import { reply } from '../../actions/slack/reply.js';
import { classifyTurnType, TURN_TYPES } from '../../core/turnType.js';

export default {
  id: 'meta-context-no-action',
  label: 'meta context / no business action',
  priority: 2995,
  agentAccess: 'read',
  exposeErrors: true,
  match(context) {
    const turnType = classifyTurnType(context?.text || '');
    if (turnType !== TURN_TYPES.META_CONTEXT) return false;
    context.turnType = turnType;
    return true;
  },
  async run(context) {
    await reply(context, 'Understood — no business action taken.');
  }
};
