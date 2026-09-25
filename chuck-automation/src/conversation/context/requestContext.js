// CHUCK 3.9.16 - one canonical request context for the orchestration chain.
export function buildRequestContext(context = {}, payload = {}) {
  const event = payload?.event || context?.rawEvent || {};
  const request = {
    requestId: String(context?.requestId || ""),
    slackEventId: String(context?.eventId || payload?.event_id || ""),
    workspaceId: String(context?.teamId || payload?.team_id || ""),
    channelId: String(context?.channelId || event?.channel || ""),
    messageTs: String(context?.messageTs || event?.ts || ""),
    threadTs: String(context?.threadTs || event?.thread_ts || ""),
    parentTs: String(context?.threadTs || event?.thread_ts || ""),
    senderId: String(context?.userId || context?.actorId || event?.user || event?.bot_id || ""),
    senderType: String(context?.actorType || (event?.bot_id ? "BOT" : "HUMAN")),
    messageText: String(context?.text || ""),
    conversationKey: String(context?.conversationKey || ""),
    inheritedFromConversationKey: String(context?.inheritedFromConversationKey || ""),
    previousAnswerId: String(context?.previousAnswerId || ""),
    receivedAt: Number(context?.executionStarted || Date.now())
  };
  return Object.freeze(request);
}
