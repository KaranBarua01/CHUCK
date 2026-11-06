// Single Workers AI invocation gateway. Structured observability plus a
// privacy-preserving D1 usage ledger; prompts and outputs are never persisted.
const initialized = new WeakMap();
const CREATE = `
  CREATE TABLE IF NOT EXISTS chuck_ai_usage_events (
    event_id TEXT PRIMARY KEY,
    observed_at TEXT NOT NULL,
    category TEXT NOT NULL,
    model TEXT NOT NULL,
    success INTEGER NOT NULL,
    latency_ms INTEGER NOT NULL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    total_tokens INTEGER,
    estimated_cost_usd REAL,
    request_id TEXT,
    error_code TEXT
  )
`;

function tokens(value) {
  if (value === undefined || value === null || value === '') return null;
  const n=Number(value);
  return Number.isFinite(n) && n>=0 ? Math.floor(n) : null;
}

export function parseAiUsage(response) {
  const usage = response && typeof response === 'object' ? response.usage : null;
  const input = tokens(usage?.prompt_tokens ?? usage?.input_tokens ?? usage?.promptTokens);
  const output = tokens(usage?.completion_tokens ?? usage?.output_tokens ?? usage?.completionTokens);
  const total = tokens(usage?.total_tokens ?? ((input !== null && output !== null) ? input+output : null));
  return { inputTokens:input, outputTokens:output, totalTokens:total };
}

export function estimateAiCost(env, {inputTokens,outputTokens}) {
  const inputRate=Number(env?.CHUCK_AI_INPUT_USD_PER_MILLION);
  const outputRate=Number(env?.CHUCK_AI_OUTPUT_USD_PER_MILLION);
  // A missing rate is UNKNOWN, never silently treated as a free model.
  if (!env?.CHUCK_AI_INPUT_USD_PER_MILLION || !env?.CHUCK_AI_OUTPUT_USD_PER_MILLION ||
      !Number.isFinite(inputRate) || !Number.isFinite(outputRate) ||
      inputRate < 0 || outputRate < 0 || inputTokens===null || outputTokens===null) return null;
  return (inputTokens * inputRate + outputTokens * outputRate) / 1_000_000;
}

async function ensureLedger(db) {
  if (!db?.prepare) return false;
  if (!initialized.has(db)) {
    const pending=db.prepare(CREATE).run().then(()=>true).catch(error=>{
      initialized.delete(db);
      throw error;
    });
    initialized.set(db,pending);
  }
  return initialized.get(db);
}

export async function persistAiUsageEvent(env, event) {
  const db=env?.CHUCK_DATA_DB;
  if (!db?.prepare || String(env?.CHUCK_AI_USAGE_PERSIST_ENABLED||'true').toLowerCase()==='false') return false;
  try {
    await ensureLedger(db);
    const id=crypto.randomUUID();
    await db.prepare(`
      INSERT INTO chuck_ai_usage_events
      (event_id, observed_at, category, model, success, latency_ms,
       input_tokens, output_tokens, total_tokens, estimated_cost_usd, request_id, error_code)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    `).bind(id,event.observedAt,event.category,event.model,event.success?1:0,event.elapsedMs,
      event.inputTokens,event.outputTokens,event.totalTokens,event.estimatedCostUsd,
      event.requestId||null,event.errorCode||null).run();
    return true;
  } catch(error) {
    // An accounting failure must not turn a completed AI response into a
    // retried model call, but it is explicitly surfaced to Worker logs.
    console.error(JSON.stringify({event:'chuck_ai_ledger_write_failed',
      category:event.category,error_type:String(error?.name||'Error').slice(0,60)}));
    return false;
  }
}

export async function runAuditedAI(env, model, input, category = 'unclassified', metadata = {}) {
  if (!env?.AI?.run) throw new Error('Workers AI binding unavailable');
  const start=Date.now();
  const observedAt=new Date(start).toISOString();
  let response=null, failure=null;
  try {
    response=await env.AI.run(model,input);
    return response;
  } catch(error) {
    failure=error;
    throw error;
  } finally {
    const counts=parseAiUsage(response);
    const event={
      observedAt,
      category:String(category||'unclassified').slice(0,80),
      model:String(model||'unknown').slice(0,180),
      success:!failure,
      elapsedMs:Date.now()-start,
      inputTokens:counts.inputTokens,
      outputTokens:counts.outputTokens,
      totalTokens:counts.totalTokens,
      estimatedCostUsd:estimateAiCost(env,counts),
      requestId:String(metadata?.requestId||'').slice(0,140),
      errorCode:failure?String(failure?.code||failure?.name||'AI_RUN_FAILED').slice(0,80):null
    };
    console.log(JSON.stringify({
      event:'chuck_ai_invocation',category:event.category,model:event.model,
      success:event.success,elapsed_ms:event.elapsedMs,input_tokens:event.inputTokens,
      output_tokens:event.outputTokens,total_tokens:event.totalTokens,
      estimated_cost_usd:event.estimatedCostUsd
    }));
    await persistAiUsageEvent(env,event);
  }
}

export async function readAiUsageSummary(env,days=1) {
  const db=env?.CHUCK_DATA_DB;
  if (!db?.prepare) throw new Error('CHUCK_DATA_DB is unavailable for AI usage reporting.');
  await ensureLedger(db);
  const dayCount=Math.min(30,Math.max(1,Math.floor(Number(days)||1)));
  const since=new Date(Date.now()-dayCount*86400_000).toISOString();
  const result=await db.prepare(`
    SELECT category,COUNT(*) AS calls,
      SUM(CASE WHEN success=1 THEN 1 ELSE 0 END) AS successful,
      SUM(CASE WHEN success=0 THEN 1 ELSE 0 END) AS failed,
      SUM(COALESCE(input_tokens,0)) AS input_tokens,
      SUM(COALESCE(output_tokens,0)) AS output_tokens,
      SUM(COALESCE(total_tokens,0)) AS total_tokens,
      SUM(CASE WHEN input_tokens IS NULL OR output_tokens IS NULL THEN 1 ELSE 0 END) AS missing_token_usage,
      SUM(COALESCE(estimated_cost_usd,0)) AS estimated_cost_usd,
      SUM(CASE WHEN estimated_cost_usd IS NULL THEN 1 ELSE 0 END) AS missing_cost_estimates
    FROM chuck_ai_usage_events
    WHERE observed_at >= ?
    GROUP BY category ORDER BY calls DESC
  `).bind(since).all();
  return {days:dayCount,rows:Array.isArray(result?.results)?result.results:[]};
}
