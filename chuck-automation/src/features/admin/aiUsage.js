// Read-only token/cost operational usage. No prompt/response content stored.
import { reply } from '../../actions/slack/reply.js';
import { readAiUsageSummary } from '../../ai/usageAudit.js';

export default {
  id:'ai-usage',
  label:'Workers AI usage',
  priority:2991,
  agentAccess:'read',
  exposeErrors:true,
  match(context) {
    return /^(?:chuck\s+)?ai\s+(?:usage|cost|spend)(?:\s+(?:today|7d|30d))?$/i.test(String(context?.text||'').trim());
  },
  async run(context) {
    if (!context.isDM) {
      await reply(context,'Use your personal CHUCK DM to view AI usage and cost monitoring.');
      return;
    }
    const text=String(context.text||'');
    const days=/\b30d\b/i.test(text)?30:/\b7d\b/i.test(text)?7:1;
    const report=await readAiUsageSummary(context.env,days);
    const total=report.rows.reduce((out,row)=>({
      calls:out.calls+Number(row.calls||0),
      success:out.success+Number(row.successful||0),
      errors:out.errors+Number(row.failed||0),
      input:out.input+Number(row.input_tokens||0),
      output:out.output+Number(row.output_tokens||0),
      estimatedCost:out.estimatedCost+Number(row.estimated_cost_usd||0),
      missingCost:out.missingCost+Number(row.missing_cost_estimates||0),
      missingTokens:out.missingTokens+Number(row.missing_token_usage||0)
    }),{calls:0,success:0,errors:0,input:0,output:0,estimatedCost:0,missingCost:0,missingTokens:0});
    const cost = total.calls === 0 ? 'No recorded invocations' :
      total.missingCost ? 'Incomplete: model rates or usage metrics not configured' :
      `$${total.estimatedCost.toFixed(5)} estimated`;
    const lines=[
      `*CHUCK Workers AI — last ${days} day(s)*`,
      `Recorded calls: ${total.calls} (${total.success} successful, ${total.errors} failed)`,
      `Input tokens: ${total.input.toLocaleString('en-US')}`,
      `Output tokens: ${total.output.toLocaleString('en-US')}`,
      `Estimated cost: ${cost}`,
      `Missing token metrics: ${total.missingTokens}`,
      ...report.rows.slice(0,12).map(row=>`• ${row.category}: ${row.calls} calls · ${row.input_tokens||0} input / ${row.output_tokens||0} output`)
    ];
    await reply(context,lines.join('\n'));
  }
};
