// ======================================================
// CHUCK 3.9.1 - LEARNING / FEEDBACK / ROLLBACK SURFACE
// ======================================================

import { reply } from "../../actions/slack/reply.js";
import { hasDurableRuntimeState } from "../../infrastructure/durableRuntimeState.js";
import { loadConversationMemory } from "../../memory/conversation.js";
import {
  getLearningRegistry,
  learningSummary,
  observeTrustedAgentLearning,
  parseLearningControl,
  parseLearningInstruction,
  recordLearningFeedback,
  rollbackLearnedAlias,
  setLearnedAliasActive
} from "../../learning/registry.js";

const HUMAN_LEARNING_ADMIN = "U0AVDCE4CNB";
const FEEDBACK_PATTERN = /^(?:chuck[,:]?\s*)?(?:that answer is wrong|you misunderstood me|that(?:'s| is) wrong|wrong answer|you got that wrong)\b/i;

export default {
  id: "learning-registry",
  label: "Chuck learning registry",
  priority: 2960,
  agentAccess: "read",
  exposeErrors: true,

  match(context) {
    const text = String(context.text || "").trim();
    return Boolean(
      /^(?:learn|teach\s+chuck|correction)\s*:/i.test(text) ||
      parseLearningInstruction(text) ||
      parseLearningControl(text) ||
      FEEDBACK_PATTERN.test(text) ||
      /^(?:learning\s+status|show\s+(?:learned\s+)?aliases|learning\s+suggestions|show\s+learning\s+registry|learning\s+observations)$/i.test(text)
    );
  },

  async run(context) {
    const text = String(context.text || "").trim();
    const instruction = parseLearningInstruction(text);
    const control = parseLearningControl(text);

    if (!hasDurableRuntimeState(context.env)) {
      await reply(context, "Chuck learning is unavailable because `CONVERSATION_STATE` is not bound. I will not pretend a learning was saved. No workbook was changed.");
      return;
    }

    if (FEEDBACK_PATTERN.test(text)) {
      const memory = await loadConversationMemory(context).catch(() => ({}));
      await recordLearningFeedback(context.env, {
        requestId: context.requestId || "",
        originalInput: memory?.activePlan?.question || memory?.lastPlan?.question || "",
        originalInterpretation: JSON.stringify(memory?.lastPlan?.requestContract || { intent: memory?.lastPlan?.intent || "" }).slice(0, 1200),
        originalAnswerHash: simpleHash(memory?.lastResponse || ""),
        feedback: text,
        userId: context.userId || context.actorId || "",
        classification: "correction"
      });
      await reply(context, "Correction captured as learning evidence. I did not change any workbook, ownership mapping, policy, or deterministic business rule.");
      return;
    }

    if (control) {
      if (context.userId !== HUMAN_LEARNING_ADMIN) {
        await reply(context, "Learning activation/rollback controls are restricted to the Chuck learning admin. Claude and Viktor can inspect and suggest, but cannot promote or disable learned behavior.");
        return;
      }
      const registry = await getLearningRegistry(context.env);
      const entry = (registry.aliases || []).find(item => item.id === control.id);
      if (!entry) {
        await reply(context, `No learned alias found for ${control.id}.`);
        return;
      }
      if (control.action === "disable") {
        await setLearnedAliasActive(context.env, entry.id, false, "Karan");
        await reply(context, `Disabled learned alias ${entry.id}: ${entry.pattern} → ${entry.replacement}. No code deployment or workbook change was required.`);
        return;
      }
      if (control.action === "show") {
        await reply(context, formatAlias(entry));
        return;
      }
      if (control.action === "rollback") {
        const rolled = await rollbackLearnedAlias(context.env, entry.id, "Karan");
        if (!rolled?.entry) {
          await reply(context, `Alias ${entry.id} has no earlier version to restore.`);
          return;
        }
        await reply(context, `Rolled back learned alias ${entry.id} to version ${rolled.entry.version}. Active: ${rolled.entry.active ? "Yes" : "No"}.`);
        return;
      }
      const audit = (registry.audit || []).filter(item => item.learningId === entry.id).slice(-20);
      await reply(context, [formatAlias(entry), "", `*Audit events — ${audit.length}*`, ...(audit.length ? audit.map(item => `• ${new Date(item.at).toISOString()} · ${item.action} · ${item.source}`) : ["No audit events recorded yet."])].join("\n"));
      return;
    }

    if (!instruction && /^(?:learn|teach\s+chuck|correction)\s*:/i.test(text)) {
      const body = text.replace(/^(?:learn|teach\s+chuck|correction)\s*:\s*/i, "").trim();
      if (/\b(?:owns?|ownership|owned\s+by|allowed|permitted|may\s+target|policy|playbook|dnp|approval\s+rule|meeting\s+limit|cancelled|canceled|no\s*show|show\s+rate|qbo\s+(?:definition|rule)|date\s+basis|source\s+authority)\b/i.test(body)) {
        await reply(context, "That would change authoritative business truth, not just language. I will not activate it through `learn:`. Use `suggest rule: <proposal>` for the approved review path; the current canonical rule remains unchanged.");
      } else {
        await reply(context, "I did not run that as a business query. Use `learn: <phrase> -> <canonical phrase>` for safe language learning.");
      }
      return;
    }

    if (instruction) {
      if (!context.isTrustedBot && context.userId !== HUMAN_LEARNING_ADMIN) {
        await reply(context, "Only Claude/Viktor or the Chuck learning admin can submit persistent learning evidence.");
        return;
      }

      const source = context.isTrustedBot ? (context.trustedAgentName || "Trusted Agent") : "Karan";
      const result = await observeTrustedAgentLearning(context.env, text, source, {
        // Trusted agents improve Chuck by supplying evidence/candidates; only
        // the authorized human can immediately activate a safe language alias.
        activateSafeAlias: !context.isTrustedBot && context.userId === HUMAN_LEARNING_ADMIN
      });

      if (!result) {
        await reply(context, "I couldn't parse that learning instruction.");
        return;
      }

      if (result.type === "alias-learned") {
        await reply(context, [
          "*Learning captured — safe language alias active*",
          `alias_id: ${result.entry?.id || "NA"}`,
          `source_phrase: ${result.entry?.pattern || "NA"}`,
          `canonical_phrase: ${result.entry?.replacement || "NA"}`,
          `version: ${result.entry?.version || 1}`,
          `status: ${result.entry?.active ? "active" : "inactive"}`,
          "Storage: Chuck Durable Object learning registry only; no workbook was changed."
        ].join("\n"));
        return;
      }

      if (result.type === "alias-candidate-recorded") {
        await reply(context, [
          "*Safe-language learning evidence recorded*",
          `alias_id: ${result.entry?.id || "NA"}`,
          `source_phrase: ${result.entry?.pattern || "NA"}`,
          `canonical_phrase: ${result.entry?.replacement || "NA"}`,
          `version: ${result.entry?.version || 1}`,
          "status: inactive_candidate",
          "No workbook was changed."
        ].join("\n"));
        return;
      }

      if (result.type === "entity-candidate-recorded") {
        await reply(context, ["*Authoritative/entity learning candidate recorded*", `ID: ${result.entry?.id || "NA"}`, `${result.entry?.pattern || "NA"} → ${result.entry?.replacement || "NA"}`, "Status: candidate only. Ownership, identity, account mapping and policy truth were not changed."].join("\n"));
        return;
      }

      if (result.type === "candidate-recorded") {
        await reply(context, ["*Business/process rule candidate recorded*", `ID: ${result.entry?.id || "NA"}`, `Suggestion: ${result.entry?.suggestion || "NA"}`, `Evidence count: ${result.entry?.evidenceCount || 1}`, "Status: candidate only. Deterministic business rules do not auto-promote."].join("\n"));
        return;
      }

      if (result.type === "alias-rejected") {
        await reply(context, `I did not activate that learning: ${result.reason}`);
        return;
      }
    }

    const registry = await getLearningRegistry(context.env);
    const summary = learningSummary(registry);

    if (/observations/i.test(text)) {
      const observations = (registry.observations || []).slice(0, 50);
      await reply(context, [
        `*Machine observations — ${summary.observations}*`,
        ...(observations.length ? observations.map(item => `• ${item.id} · ${item.type} · x${item.count || 1} · ${item.message}`) : ["No machine observations yet."])
      ].join("\n"));
      return;
    }

    if (/aliases/i.test(text)) {
      const aliases = (registry.aliases || []).filter(item => item.active).slice(0, 50);
      await reply(context, [`*Active learned aliases — ${summary.activeAliases}*`, ...(aliases.length ? aliases.map(item => `• ${item.id} · ${item.pattern} → ${item.replacement} · evidence ${item.evidenceCount || 0} · applied ${item.appliedCount || 0}`) : ["No active aliases yet."])].join("\n"));
      return;
    }

    if (/suggestions/i.test(text)) {
      const candidates = (registry.candidates || []).slice(0, 50);
      const entities = (registry.entityCandidates || []).slice(0, 50);
      await reply(context, [
        `*Rule candidates — ${summary.candidates}*`,
        ...(candidates.length ? candidates.map(item => `• ${item.id} · evidence ${item.evidenceCount || 0} · ${item.suggestion}`) : ["No rule candidates yet."]),
        "",
        `*Entity alias candidates — ${summary.entityCandidates}*`,
        ...(entities.length ? entities.map(item => `• ${item.id} · evidence ${item.evidenceCount || 0} · ${item.pattern} → ${item.replacement}`) : ["No entity alias candidates yet."])
      ].join("\n"));
      return;
    }

    await reply(context, [
      "*Chuck Learning Registry*",
      `Learning version: ${summary.version}`,
      `Machine observations: ${summary.observations}`,
      `Feedback events: ${summary.feedbackEvents}`,
      `Alias candidates: ${summary.aliasCandidates}`,
      `Routing candidates: ${summary.routingCandidates}`,
      `Approved learned aliases: ${summary.activeAliases}`,
      `Rejected candidates: ${summary.rejectedCandidates}`,
      `Entity alias candidates: ${summary.entityCandidates}`,
      `Rule candidates: ${summary.candidates}`,
      `Audit events: ${summary.auditEvents}`,
      `Observed agent command patterns: ${summary.commandPatterns}`,
      `Last learning update: ${summary.updatedAt ? new Date(summary.updatedAt).toISOString() : "NA"}`,
      "",
      "Authorized humans may activate safe language aliases. Claude/Viktor contribute read-only evidence and candidates. Business truth and workbooks are never mutated by learning."
    ].join("\n"));
  }
};

function formatAlias(entry) {
  return [
    `*Learned alias — ${entry.id}*`,
    `Pattern: ${entry.pattern}`,
    `Canonical form: ${entry.replacement}`,
    `Active: ${entry.active ? "Yes" : "No"}`,
    `Version: ${entry.version || 1}`,
    `Created by: ${entry.createdBy || entry.sourceAgent || "NA"}`,
    `Evidence: ${entry.evidenceCount || 0}`,
    `Applied: ${entry.appliedCount || 0}`,
    `Rollback status: ${entry.rollbackStatus || (entry.active ? "active" : "disabled")}`
  ].join("\n");
}

function simpleHash(value) {
  let hash = 0x811c9dc5;
  for (const char of String(value || "")) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}
