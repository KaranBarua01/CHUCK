// Centralized AI invocation audit: records actual calls, not estimated intent.
export async function runAuditedAI(env, model, input, category = "unclassified") {
  if (!env?.AI?.run) throw new Error("Workers AI binding unavailable");
  const start = Date.now();
  try {
    const response = await env.AI.run(model, input);
    console.log(JSON.stringify({
      event: "chuck_ai_invocation",
      category,
      model,
      success: true,
      elapsed_ms: Date.now() - start,
      usage: response?.usage || null
    }));
    return response;
  } catch (error) {
    console.error(JSON.stringify({
      event: "chuck_ai_invocation",
      category,
      model,
      success: false,
      elapsed_ms: Date.now() - start,
      error: String(error?.message || error).slice(0, 200)
    }));
    throw error;
  }
}
