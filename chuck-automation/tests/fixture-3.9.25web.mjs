import { build3916Snapshot, makeLiveHarness3916, joined3916, fakeDurableNamespace3916 } from './live-harness-3.9.16.mjs';
import { planBusinessQuestion } from '../src/ai/planner.js';
import { executeBusinessPlan } from '../src/brains/analysis/index.js';
import { interpretConversationTurn } from '../src/conversation/engine.js';
import { getQfrConfig } from '../src/config.js';

export { build3916Snapshot, makeLiveHarness3916, joined3916, fakeDurableNamespace3916 };

export function build3925Context(snapshot = build3916Snapshot(), overrides = {}) {
  snapshot.organization.byMemberId = Object.fromEntries(
    (snapshot.organization.actors || []).filter(x => x.memberId).map(x => [x.memberId, x])
  );
  const env = {
    CHUCK_AI_ENABLED: 'false',
    CHUCK_DEFAULT_TIMEZONE: 'America/Chicago',
    CHUCK_CURRENT_TEAM_LEAD: 'Pranil P',
    __CHUCK_TEST_TRUTH_SNAPSHOT: snapshot,
    SLACK_BOT_TOKEN: 'x',
    ...overrides.env
  };
  return {
    snapshot,
    env,
    config: getQfrConfig(env),
    baseContext: {
      env,
      channelId: 'D3925',
      actorId: 'U0AVDCE4CNB',
      userId: 'U0AVDCE4CNB',
      teamId: 'T3925',
      ...overrides.context
    }
  };
}

export async function run3925Command(text, memory = {}, setup = build3925Context()) {
  const { snapshot, env, config, baseContext } = setup;
  const context = {
    ...baseContext,
    text,
    rawText: text,
    canonicalHumanText: text,
    activeInstruction: text,
    lowerText: String(text).toLowerCase()
  };
  const turn = interpretConversationTurn({ text, rawText: text, snapshot, memory });
  const plan = await planBusinessQuestion(context, snapshot, memory);
  const result = executeBusinessPlan(snapshot, plan, config, env, memory);
  return { context, turn, plan, result, setup };
}

export function memoryFrom3925(run) {
  const clarification = run?.result?.kind === 'clarification';
  const pending = clarification ? { ...run.plan, pendingField: run.result.pendingField || '' } : null;
  return {
    activePlan: run.plan,
    lastPlan: run.plan,
    lastResult: clarification ? null : run.result,
    pendingClarification: pending,
    pending,
    recentTurns: []
  };
}
