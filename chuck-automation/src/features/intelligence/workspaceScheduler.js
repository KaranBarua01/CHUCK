import {readWorkspaceActivation} from './workspaceAdmission.js';

/**
 * Step 9A deliberately stops at a side-effect-free schedule preview. Later
 * steps may consume this result only after adding an independently reviewed
 * dispatch boundary.
 */
export async function scheduleWorkspaceRefresh({env={},now=new Date()}={}){
  const activation=readWorkspaceActivation(env);
  return {
    schema:'CHUCK_MI09_SCHEDULE_PREVIEW/v1',
    enabled:false,
    reason:activation.scheduledDispatch?'mi09a-preview-only':'scheduled-dispatch-disabled',
    evaluatedAt:validNow(now)
  };
}

function validNow(now){
  const value=now instanceof Date?now:new Date(now);
  if(!Number.isFinite(value.getTime()))throw Error('INVALID_MI09_SCHEDULE_TIME');
  return value.toISOString();
}

