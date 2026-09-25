// ======================================================
// CHUCK 3.9.6 - SCOPED CONVERSATION / WORKFLOW IDENTITY
// ======================================================

export function scopedStateKey(contextOrEvent, workflowType, prefix = "state") {
  const value = contextOrEvent || {};
  const isContext = Boolean(value.channelId || value.userId || value.teamId);
  const team = clean(isContext ? value.teamId : value.team || value.team_id) || "unknown-team";
  const channel = clean(isContext ? value.channelId : value.channel);
  const user = clean(isContext ? value.userId : value.user);
  if (!channel || !user) return "";

  const actualThreadTs = clean(isContext ? value.threadTs : value.thread_ts);
  const messageTs = clean(isContext ? (value.messageTs || value.timestamp) : value.ts);
  const rootTs = clean(isContext ? value.threadRootTs : value.thread_root_ts) || actualThreadTs || messageTs;
  const channelType = clean(isContext ? value.channelType : value.channel_type);
  const isDm = channelType === "im" || channel.startsWith("D");
  // Real Slack threads are isolated by their root. Channel-root analytical tasks
  // are isolated by the root message so unrelated posts cannot share an ACTIVE_PLAN.
  // Unthreaded DMs intentionally remain one conversational session.
  const conversationScope = actualThreadTs ? `thread:${rootTs}` : isDm ? "dm-session" : `root:${rootTs || "channel-main"}`;
  return `${prefix}:${team}:${channel}:${conversationScope}:${user}:${clean(workflowType) || "general"}`;
}

export function scopedStateMetadata(contextOrEvent, workflowType) {
  const key = scopedStateKey(contextOrEvent, workflowType);
  const value = contextOrEvent || {};
  return {
    key,
    workflowType,
    teamId: clean(value.teamId || value.team || value.team_id),
    channelId: clean(value.channelId || value.channel),
    userId: clean(value.userId || value.user),
    threadRootTs: clean(value.threadRootTs || value.threadTs || value.thread_root_ts || value.thread_ts || value.messageTs || value.timestamp || "")
  };
}

function clean(value) { return String(value || "").trim(); }
