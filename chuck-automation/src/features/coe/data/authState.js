import { readRuntimeValue, writeRuntimeValue, deleteRuntimeValue } from '../../../infrastructure/durableRuntimeState.js';

const TTL_SECONDS = 30 * 60;
const PREFIX = 'coe-data:pending:';

export async function createPendingCoeDataAction(env, context = {}, action = {}) {
  const userId = clean(context.userId || context.actorId || action.requesterSlackId);
  if (!userId) throw new Error('COE data action requires a Slack user ID.');
  const id = randomId();
  const pending = {
    id,
    userId,
    channelId: clean(context.channelId || action.channelId),
    threadTs: clean(context.threadTs || action.threadTs),
    createdAt: new Date().toISOString(),
    command: clean(action.command).toUpperCase(),
    payload: clone(action.payload || {}),
    preview: clone(action.preview || {}),
    metadata: clone(action.metadata || {})
  };
  const ok = await writeRuntimeValue(env, key(id), pending, TTL_SECONDS);
  if (!ok) throw new Error('COE data authorization requires CONVERSATION_STATE durable runtime state.');
  return pending;
}

export async function getPendingCoeDataAction(env, id, userId = '') {
  const pendingId = clean(id);
  if (!pendingId) return null;
  const pending = await readRuntimeValue(env, key(pendingId));
  if (!pending || typeof pending !== 'object') return null;
  if (clean(userId) && clean(pending.userId) !== clean(userId)) return null;
  return pending;
}

export async function deletePendingCoeDataAction(env, id) {
  const pendingId = clean(id);
  if (!pendingId) return false;
  return deleteRuntimeValue(env, key(pendingId));
}

function key(id){ return `${PREFIX}${clean(id)}`; }
function randomId(){ try { return crypto.randomUUID(); } catch { return `coe-data-${Date.now()}-${Math.random().toString(36).slice(2)}`; } }
function clone(value){ try { return structuredClone(value); } catch { return JSON.parse(JSON.stringify(value)); } }
function clean(value){ return String(value ?? '').trim(); }
