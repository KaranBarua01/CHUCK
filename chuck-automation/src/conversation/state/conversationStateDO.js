// ======================================================
// CHUCK 3.3.0-alpha.2.5 - STRONG CONVERSATION + RUNTIME STATE
// ======================================================

import { DurableObject } from "cloudflare:workers";
import {ensureDailyOpsRoots} from "../../infrastructure/dailyOpsThreads.js";
import { sanitizeLearningText } from "../../learning/textSanitizer.js";
import { decideRuntimeClaim, completeRuntimeClaim } from "../../infrastructure/runtimeClaimLifecycle.js";

import {runCampaignProjection,runCampaignSweep} from "../../features/campaigns/slackCampaignProjection.js";
import {runPrivateListPilot,safePilotError} from "../../features/campaigns/slackListsPilot.js";
import {postSlackMessage} from "../../integrations/slack/client.js";

const STORAGE_KEY = "memory";
const MIN_TTL_SECONDS = 300;

export class ConversationStateDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);

    if(["/infra/campaign-lists-project","/infra/campaign-lists-sweep"].includes(url.pathname)) {
      if(request.method!=="POST")return json({ok:false},405);
      const body=await request.json().catch(()=>null);
      const work=(this.campaignProjectionWork||Promise.resolve()).catch(()=>{}).then(()=>
        url.pathname.endsWith('-sweep')?runCampaignSweep(this.ctx.storage,this.env):runCampaignProjection(this.ctx.storage,this.env,body?.campaignId));
      this.campaignProjectionWork=work;
      try{return json(await work);}
      catch(error){console.warn("Campaign Slack reconciliation failed",String(error?.code||error?.message||"unknown").slice(0,120));return json({ok:false,error:"campaign_projection_not_confirmed",retryAfterSeconds:Math.max(60,Number(error?.retryAfter||error?.retryAfterSeconds)||60)},503);}
    }

    if(url.pathname==="/infra/campaign-lists-pilot") {
      if(request.method!=="POST")return json({ok:false,error:"method_not_allowed"},405);
      const body=await request.json().catch(()=>null);
      // One serialized owner-only pilot object, no TTL or conversation alarm.
      const work=(this.campaignListPilotWork||Promise.resolve()).catch(()=>{}).then(()=>
        runPrivateListPilot(this.ctx.storage,this.env,body,{post:postSlackMessage}));
      this.campaignListPilotWork=work;
      try{return json(await work);}
      catch(error){const diagnostic=safePilotError(error);console.warn("campaign_lists_pilot_failure",diagnostic);return json({ok:false,error:"pilot_not_confirmed",diagnostic},503);}
    }

    if (url.pathname === "/infra/ops-daily-threads") {
      if(request.method!=="POST")return json({error:"Method not allowed"},405);
      const {channel,date}=await request.json();
      // Serialize outbound requests without blocking other conversation DOs.
      const work=(this.opsDailyWork||Promise.resolve()).catch(()=>{}).then(()=>
        ensureDailyOpsRoots(this.ctx.storage,this.env,channel,date));
      this.opsDailyWork=work;
      try{return json({roots:await work});}
      catch(error){return json({error:String(error?.message||error)},503);}
    }

    if (url.pathname === "/infra/claim") {
      return this.handleClaim(request);
    }

    if (url.pathname === "/infra/counter") {
      return this.handleCounter(request);
    }

    if (url.pathname === "/infra/value") {
      return this.handleRuntimeValue(request);
    }

    if (url.pathname === "/infra/timeline") {
      return this.handleTimeline(request, url);
    }

    if (url.pathname === "/infra/learning") {
      return this.handleLearning(request);
    }

    if (url.pathname !== "/state") {
      return json({ error: "Not found" }, 404);
    }

    if (request.method === "GET") {
      const memory = await this.ctx.storage.get(STORAGE_KEY);
      return memory ? json(memory) : json({ error: "No conversation state" }, 404);
    }

    if (request.method === "PUT") {
      const body = await request.json().catch(() => null);
      const incoming = body?.memory;
      if (!incoming || typeof incoming !== "object") {
        return json({ error: "Invalid conversation state" }, 400);
      }

      const current = await this.ctx.storage.get(STORAGE_KEY);
      const currentVersion = Math.max(0, Number(current?.version || 0) || 0);
      const expectedVersion = body?.expectedVersion;

      // Optimistic state mutation: unrelated analytical work may run in
      // parallel, but the tiny state-commit section is version checked so a
      // late save cannot silently destroy a newer conversation turn.
      if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== currentVersion) {
        return json({ ok: false, conflict: true, currentVersion, memory: current || null }, 409);
      }

      // Slack timestamps are monotonically increasing inside one conversation.
      // Reject a late/out-of-order save from an older Slack turn so it cannot
      // overwrite a newer completed answer.
      if (current && compareTurnOrder(incoming, current) < 0) {
        return json({ ok: true, ignoredOlderTurn: true, version: currentVersion, memory: current });
      }

      incoming.version = currentVersion + 1;
      await this.ctx.storage.put(STORAGE_KEY, incoming);

      const ttlSeconds = Math.max(
        MIN_TTL_SECONDS,
        Number(body?.ttlSeconds || 21600)
      );
      await this.ctx.storage.setAlarm(Date.now() + ttlSeconds * 1000);

      return json({ ok: true, version: incoming.version, memory: incoming });
    }

    if (request.method === "DELETE") {
      await this.ctx.storage.deleteAll();
      return json({ ok: true });
    }

    return json({ error: "Method not allowed" }, 405);
  }


  async handleClaim(request) {
    if (request.method !== "POST") {
      return json({ error: "Method not allowed" }, 405);
    }

    const body = await request.json().catch(() => ({}));
    const now = Date.now();
    const ttlSeconds = runtimeTtl(body?.ttlSeconds, 600);
    const action = String(body?.action || "claim").trim().toLowerCase();

    if (action === "complete") {
      const completed = await this.ctx.storage.transaction(async transaction => {
        const existing = await transaction.get("runtime:claim");
        const next = completeRuntimeClaim(existing, {
          now,
          claimOwner: body?.claimOwner,
          requestId: body?.requestId
        });
        await transaction.put("runtime:claim", next);
        return next;
      });
      await this.ctx.storage.setAlarm(now + ttlSeconds * 1000);
      return json({ ok: true, status: completed.status, completedAt: completed.completedAt });
    }

    if (action !== "claim") {
      return json({ error: "Unsupported claim action" }, 400);
    }

    const decision = await this.ctx.storage.transaction(async transaction => {
      const existing = await transaction.get("runtime:claim");
      const next = decideRuntimeClaim(existing, {
        now,
        leaseSeconds: Number(body?.leaseSeconds || 30),
        retryAttempt: Number(body?.retryAttempt || 1),
        claimOwner: body?.claimOwner,
        requestId: body?.requestId
      });
      if (next.acquire) await transaction.put("runtime:claim", next.record);
      return next;
    });

    if (decision.acquire) {
      await this.ctx.storage.setAlarm(now + ttlSeconds * 1000);
    }

    return json({
      duplicate: Boolean(decision.duplicate),
      status: decision.state,
      recovered: Boolean(decision.recovered),
      recoveryReason: String(decision.recoveryReason || ""),
      inFlight: Boolean(decision.inFlight),
      leaseUntil: Number(decision.record?.leaseUntil || decision.leaseUntil || 0),
      claimedAt: Number(decision.record?.claimedAt || decision.prior?.claimedAt || 0)
    });
  }

  async handleCounter(request) {
    if (request.method !== "POST") {
      return json({ error: "Method not allowed" }, 405);
    }

    const body = await request.json().catch(() => ({}));
    const limit = Math.max(1, Number(body?.limit || 1));
    const current = Number(await this.ctx.storage.get("runtime:counter") || 0);

    if (current >= limit) {
      return json({ allowed: false, count: current, limit });
    }

    const next = current + 1;
    await this.ctx.storage.put("runtime:counter", next);
    await this.ctx.storage.setAlarm(Date.now() + runtimeTtl(body?.ttlSeconds, 3600) * 1000);

    return json({ allowed: true, count: next, limit });
  }

  async handleRuntimeValue(request) {
    const key = "runtime:value";

    if (request.method === "GET") {
      const value = await this.ctx.storage.get(key);
      return value === undefined ? json({ error: "No runtime value" }, 404) : json({ value });
    }

    if (request.method === "PUT") {
      const body = await request.json().catch(() => null);
      if (!body || !("value" in body)) {
        return json({ error: "Invalid runtime value" }, 400);
      }

      await this.ctx.storage.put(key, body.value);
      await this.ctx.storage.setAlarm(Date.now() + runtimeTtl(body?.ttlSeconds, 3600) * 1000);
      return json({ ok: true });
    }

    if (request.method === "DELETE") {
      await this.ctx.storage.deleteAll();
      return json({ ok: true });
    }

    return json({ error: "Method not allowed" }, 405);
  }


  async handleTimeline(request, url) {
    const key = "runtime:timeline";

    if (request.method === "GET") {
      const timeline = Array.isArray(await this.ctx.storage.get(key)) ? await this.ctx.storage.get(key) : [];
      const before = String(url?.searchParams?.get("before") || "").trim();
      const eligible = before
        ? timeline.filter(item => compareSlackTs(item?.source_ts, before) < 0)
        : timeline;
      const entry = [...eligible].sort((a, b) => compareSlackTs(a?.source_ts, b?.source_ts)).at(-1) || null;
      return entry ? json({ entry }) : json({ error: "No timeline entry" }, 404);
    }

    if (request.method === "POST") {
      const body = await request.json().catch(() => null);
      const entry = body?.entry;
      if (!entry || typeof entry !== "object" || !String(entry?.source_ts || "").trim()) {
        return json({ error: "Invalid timeline entry" }, 400);
      }
      const current = Array.isArray(await this.ctx.storage.get(key)) ? await this.ctx.storage.get(key) : [];
      const identity = String(entry.logical_response_id || entry.request_id || entry.event_id || entry.source_ts);
      const filtered = current.filter(item => String(item.logical_response_id || item.request_id || item.event_id || item.source_ts) !== identity);
      filtered.push(entry);
      filtered.sort((a, b) => compareSlackTs(a?.source_ts, b?.source_ts));
      const bounded = filtered.slice(-50);
      await this.ctx.storage.put(key, bounded);
      await this.ctx.storage.setAlarm(Date.now() + runtimeTtl(body?.ttlSeconds, 21600) * 1000);
      return json({ ok: true, count: bounded.length });
    }

    if (request.method === "DELETE") {
      await this.ctx.storage.deleteAll();
      return json({ ok: true });
    }

    return json({ error: "Method not allowed" }, 405);
  }


  async handleLearning(request) {
    const key = "learning:registry";

    if (request.method === "GET") {
      const registry = await this.ctx.storage.get(key);
      return json({ registry: normalizeLearningRegistry(registry) });
    }

    if (request.method !== "POST") {
      return json({ error: "Method not allowed" }, 405);
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body?.action || "").trim().toLowerCase();
    const now = Date.now();
    const registry = normalizeLearningRegistry(await this.ctx.storage.get(key));

    if (action === "observe_alias") {
      const pattern = sanitizeLearningText(body?.pattern, 160);
      const replacement = sanitizeLearningText(body?.replacement, 220);
      const sourceAgent = learningText(body?.sourceAgent, 80) || "trusted-agent";
      if (!pattern || !replacement) {
        return json({ error: "pattern and replacement are required" }, 400);
      }

      const normalizedKey = `${pattern.toLowerCase()}=>${replacement.toLowerCase()}`;
      let entry = registry.aliases.find(item => item.key === normalizedKey);
      if (!entry) {
        entry = {
          id: `alias_${hashLearningKey(normalizedKey)}`,
          key: normalizedKey,
          pattern,
          replacement,
          sourceAgent,
          evidenceCount: 0,
          appliedCount: 0,
          successCount: 0,
          failureCount: 0,
          active: body?.active !== false,
          version: 1,
          createdBy: sourceAgent,
          createdAt: now,
          rollbackStatus: body?.active === false ? "inactive-candidate" : "active",
          firstSeen: now,
          lastSeen: now,
          history: []
        };
        entry.history.push({ version: 1, active: entry.active, rollbackStatus: entry.rollbackStatus, at: now, source: sourceAgent });
        registry.aliases.push(entry);
        registry.audit.push({
          id: `audit_${hashLearningKey(`${entry.id}|${now}|create`)}`,
          learningId: entry.id,
          action: entry.active ? "create_activate_alias" : "create_alias_candidate",
          source: sourceAgent,
          version: 1,
          at: now
        });
      }
      entry.evidenceCount = Number(entry.evidenceCount || 0) + 1;
      entry.lastSeen = now;
      if (body?.active === true && !entry.active) {
        entry.active = true;
        entry.rollbackStatus = "active";
        entry.version = Number(entry.version || 1) + 1;
        entry.history = Array.isArray(entry.history) ? entry.history : [];
        entry.history.push({ version: entry.version, active: true, rollbackStatus: "active", at: now, source: sourceAgent });
        registry.audit.push({
          id: `audit_${hashLearningKey(`${entry.id}|${now}|promote`)}`,
          learningId: entry.id,
          action: "activate_alias",
          source: sourceAgent,
          version: entry.version,
          at: now
        });
      }
      if (sourceAgent) entry.sourceAgent = sourceAgent;
      trimLearningRegistry(registry);
      registry.updatedAt = now;
      await this.ctx.storage.put(key, registry);
      return json({ ok: true, entry, registrySummary: learningSummary(registry) });
    }

    if (action === "alias_applied") {
      const id = learningText(body?.id, 120);
      const entry = registry.aliases.find(item => item.id === id);
      if (entry) {
        entry.appliedCount = Number(entry.appliedCount || 0) + 1;
        entry.lastAppliedAt = now;
        registry.updatedAt = now;
        await this.ctx.storage.put(key, registry);
      }
      return json({ ok: true, entry: entry || null });
    }

    if (action === "suggest_rule") {
      const suggestion = learningText(body?.suggestion, 600);
      const sourceAgent = learningText(body?.sourceAgent, 80) || "trusted-agent";
      if (!suggestion) return json({ error: "suggestion is required" }, 400);
      const normalizedKey = suggestion.toLowerCase();
      let entry = registry.candidates.find(item => item.key === normalizedKey);
      if (!entry) {
        entry = {
          id: `candidate_${hashLearningKey(normalizedKey)}`,
          key: normalizedKey,
          suggestion,
          sourceAgent,
          evidenceCount: 0,
          status: "candidate",
          firstSeen: now,
          lastSeen: now
        };
        registry.candidates.push(entry);
      }
      entry.evidenceCount = Number(entry.evidenceCount || 0) + 1;
      entry.lastSeen = now;
      entry.sourceAgent = sourceAgent;
      trimLearningRegistry(registry);
      registry.updatedAt = now;
      await this.ctx.storage.put(key, registry);
      return json({ ok: true, entry, registrySummary: learningSummary(registry) });
    }

    if (action === "record_command") {
      const command = learningText(body?.command, 180) || "unknown";
      const sourceAgent = learningText(body?.sourceAgent, 80) || "trusted-agent";
      const outcome = learningText(body?.outcome, 40) || "observed";
      const keyText = `${sourceAgent.toLowerCase()}|${command.toLowerCase()}|${outcome.toLowerCase()}`;
      let entry = registry.commandPatterns.find(item => item.key === keyText);
      if (!entry) {
        entry = {
          id: `cmd_${hashLearningKey(keyText)}`,
          key: keyText,
          command,
          sourceAgent,
          outcome,
          count: 0,
          firstSeen: now,
          lastSeen: now
        };
        registry.commandPatterns.push(entry);
      }
      entry.count = Number(entry.count || 0) + 1;
      entry.lastSeen = now;
      trimLearningRegistry(registry);
      registry.updatedAt = now;
      await this.ctx.storage.put(key, registry);
      return json({ ok: true, entry, registrySummary: learningSummary(registry) });
    }

    if (action === "set_alias_active") {
      const id = learningText(body?.id, 120);
      const entry = registry.aliases.find(item => item.id === id);
      if (!entry) return json({ error: "alias not found" }, 404);
      entry.active = Boolean(body?.active);
      entry.rollbackStatus = entry.active ? "active" : "disabled";
      entry.version = Number(entry.version || 1) + 1;
      entry.lastSeen = now;
      entry.history = Array.isArray(entry.history) ? entry.history : [];
      entry.history.push({
        version: entry.version,
        active: entry.active,
        rollbackStatus: entry.rollbackStatus,
        at: now,
        source: learningText(body?.sourceAgent, 80) || "authorized-human"
      });
      registry.audit.push({
        id: `audit_${hashLearningKey(`${id}|${now}|active`)}`,
        learningId: id,
        action: entry.active ? "activate_alias" : "disable_alias",
        source: learningText(body?.sourceAgent, 80) || "authorized-human",
        version: entry.version,
        at: now
      });
      registry.updatedAt = now;
      trimLearningRegistry(registry);
      await this.ctx.storage.put(key, registry);
      return json({ ok: true, entry, registrySummary: learningSummary(registry) });
    }

    if (action === "rollback_alias") {
      const id = learningText(body?.id, 120);
      const entry = registry.aliases.find(item => item.id === id);
      if (!entry) return json({ error: "alias not found" }, 404);
      entry.history = Array.isArray(entry.history) ? entry.history : [];
      const currentVersion = Number(entry.version || 1);
      const prior = [...entry.history].reverse().find(item => Number(item.version || 0) < currentVersion);
      if (!prior) return json({ ok: false, reason: "no-prior-version", entry: null }, 409);
      entry.active = Boolean(prior.active);
      entry.rollbackStatus = `rolled-back-to-v${prior.version}`;
      entry.version = currentVersion + 1;
      entry.lastSeen = now;
      entry.history.push({
        version: entry.version,
        active: entry.active,
        rollbackStatus: entry.rollbackStatus,
        restoredFromVersion: prior.version,
        at: now,
        source: learningText(body?.sourceAgent, 80) || "authorized-human"
      });
      registry.audit.push({
        id: `audit_${hashLearningKey(`${id}|${now}|rollback`)}`,
        learningId: id,
        action: "rollback_alias",
        source: learningText(body?.sourceAgent, 80) || "authorized-human",
        version: entry.version,
        restoredFromVersion: prior.version,
        at: now
      });
      registry.updatedAt = now;
      trimLearningRegistry(registry);
      await this.ctx.storage.put(key, registry);
      return json({ ok: true, entry, restoredFromVersion: prior.version, registrySummary: learningSummary(registry) });
    }

    if (action === "record_observation") {
      const observationType = learningText(body?.observationType, 80) || "observation";
      const message = learningText(body?.message, 1000);
      const requestId = learningText(body?.requestId, 180);
      const phrase = learningText(body?.phrase, 500);
      const canonicalIntent = learningText(body?.canonicalIntent, 120);
      const result = learningText(body?.result, 120);
      const sourceType = learningText(body?.sourceType, 80) || "machine";
      const requesterRole = learningText(body?.requesterRole, 80);
      const confidence = Number.isFinite(Number(body?.confidence)) ? Number(body.confidence) : null;
      const evidence = safeLearningEvidence(body?.evidence);
      if (!message) return json({ error: "message is required" }, 400);
      const fingerprint = `${observationType.toLowerCase()}|${canonicalIntent.toLowerCase()}|${phrase.toLowerCase()}|${message.toLowerCase()}`;
      let entry = registry.observations.find(item => item.key === fingerprint);
      if (!entry) {
        entry = {
          id: `obs_${hashLearningKey(fingerprint)}`,
          key: fingerprint,
          type: observationType,
          message,
          phrase,
          canonicalIntent,
          confidence,
          result,
          evidence,
          sourceType,
          requesterRole,
          count: 0,
          requestIds: [],
          firstSeen: now,
          lastSeen: now
        };
        registry.observations.push(entry);
      }
      entry.count = Number(entry.count || 0) + 1;
      entry.lastSeen = now;
      if (phrase) entry.phrase = phrase;
      if (canonicalIntent) entry.canonicalIntent = canonicalIntent;
      if (confidence !== null) entry.confidence = confidence;
      if (result) entry.result = result;
      if (evidence) entry.evidence = evidence;
      if (sourceType) entry.sourceType = sourceType;
      if (requesterRole) entry.requesterRole = requesterRole;
      if (requestId && !entry.requestIds.includes(requestId)) entry.requestIds.push(requestId);
      entry.requestIds = entry.requestIds.slice(-20);
      if (entry.count >= 3 && observationType === "successful_route" && phrase && canonicalIntent) {
        const candidateKey = `routing|${phrase.toLowerCase()}|${canonicalIntent.toLowerCase()}`;
        let candidate = registry.candidates.find(item => item.key === candidateKey);
        if (!candidate) {
          candidate = {
            id: `candidate_${hashLearningKey(candidateKey)}`,
            key: candidateKey,
            candidateType: "routing",
            type: "routingCandidate",
            suggestion: `${phrase} -> ${canonicalIntent}`,
            evidenceCount: 0,
            status: "candidate",
            firstSeen: now,
            lastSeen: now
          };
          registry.candidates.push(candidate);
        }
        candidate.evidenceCount = Math.max(Number(candidate.evidenceCount || 0), Number(entry.count || 0));
        candidate.lastSeen = now;
      }
      registry.updatedAt = now;
      trimLearningRegistry(registry);
      await this.ctx.storage.put(key, registry);
      return json({ ok: true, entry, registrySummary: learningSummary(registry) });
    }

    if (action === "record_feedback") {
      const feedback = learningText(body?.feedback, 1000);
      if (!feedback) return json({ error: "feedback is required" }, 400);
      const entry = {
        id: `feedback_${hashLearningKey(`${learningText(body?.requestId, 180)}|${feedback}|${now}`)}`,
        requestId: learningText(body?.requestId, 180),
        originalInput: learningText(body?.originalInput, 1200),
        originalInterpretation: learningText(body?.originalInterpretation, 1200),
        originalAnswerHash: learningText(body?.originalAnswerHash, 120),
        feedback,
        userId: learningText(body?.userId, 120),
        classification: learningText(body?.classification, 80) || "correction",
        previousIntent: learningText(body?.previousIntent, 120),
        correctedIntent: learningText(body?.correctedIntent, 120),
        previousPlan: safeLearningEvidence(body?.previousPlan),
        correctedPlan: safeLearningEvidence(body?.correctedPlan),
        phrase: learningText(body?.phrase, 500) || feedback,
        evidence: safeLearningEvidence(body?.evidence),
        at: now
      };
      registry.feedbackEvents.push(entry);
      registry.updatedAt = now;
      trimLearningRegistry(registry);
      await this.ctx.storage.put(key, registry);
      return json({ ok: true, entry, registrySummary: learningSummary(registry) });
    }

    if (action === "entity_candidate") {
      const phrase = sanitizeLearningText(body?.pattern, 180);
      const replacement = sanitizeLearningText(body?.replacement, 220);
      const sourceAgent = learningText(body?.sourceAgent, 80) || "trusted-agent";
      if (!phrase || !replacement) return json({ error: "pattern and replacement are required" }, 400);
      const candidateKey = `${phrase.toLowerCase()}=>${replacement.toLowerCase()}`;
      let entry = registry.entityCandidates.find(item => item.key === candidateKey);
      if (!entry) {
        entry = {
          id: `entity_${hashLearningKey(candidateKey)}`,
          key: candidateKey,
          pattern: phrase,
          replacement,
          sourceAgent,
          evidenceCount: 0,
          status: "candidate",
          firstSeen: now,
          lastSeen: now
        };
        registry.entityCandidates.push(entry);
      }
      entry.evidenceCount = Number(entry.evidenceCount || 0) + 1;
      entry.lastSeen = now;
      registry.updatedAt = now;
      trimLearningRegistry(registry);
      await this.ctx.storage.put(key, registry);
      return json({ ok: true, entry, registrySummary: learningSummary(registry) });
    }

    return json({ error: "Unknown learning action" }, 400);
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

function safeLearningEvidence(value) {
  if (value === null || value === undefined) return null;
  try {
    const serialized = JSON.stringify(value);
    if (!serialized || serialized.length > 6000) return null;
    return JSON.parse(serialized);
  } catch {
    return null;
  }
}

function normalizeLearningRegistry(value) {
  const source = value && typeof value === "object" ? value : {};
  return {
    version: 2,
    updatedAt: Number(source.updatedAt || 0),
    aliases: Array.isArray(source.aliases) ? source.aliases : [],
    candidates: Array.isArray(source.candidates) ? source.candidates : [],
    entityCandidates: Array.isArray(source.entityCandidates) ? source.entityCandidates : [],
    observations: Array.isArray(source.observations) ? source.observations : [],
    feedbackEvents: Array.isArray(source.feedbackEvents) ? source.feedbackEvents : [],
    regressionFixtures: Array.isArray(source.regressionFixtures) ? source.regressionFixtures : [],
    audit: Array.isArray(source.audit) ? source.audit : [],
    intentFailures: Array.isArray(source.intentFailures) ? source.intentFailures : [],
    commandPatterns: Array.isArray(source.commandPatterns) ? source.commandPatterns : []
  };
}

function trimLearningRegistry(registry) {
  registry.aliases = registry.aliases
    .sort((a, b) => Number(b.lastSeen || 0) - Number(a.lastSeen || 0))
    .slice(0, 250);
  registry.candidates = registry.candidates
    .sort((a, b) => Number(b.lastSeen || 0) - Number(a.lastSeen || 0))
    .slice(0, 250);
  registry.commandPatterns = registry.commandPatterns
    .sort((a, b) => Number(b.lastSeen || 0) - Number(a.lastSeen || 0))
    .slice(0, 300);
  registry.entityCandidates = registry.entityCandidates
    .sort((a, b) => Number(b.lastSeen || 0) - Number(a.lastSeen || 0))
    .slice(0, 250);
  registry.observations = registry.observations
    .sort((a, b) => Number(b.lastSeen || 0) - Number(a.lastSeen || 0))
    .slice(0, 500);
  registry.feedbackEvents = registry.feedbackEvents.slice(-500);
  registry.regressionFixtures = registry.regressionFixtures.slice(-300);
  registry.audit = registry.audit.slice(-500);
  registry.intentFailures = registry.intentFailures.slice(-300);
}

function learningSummary(registry) {
  return {
    aliases: registry.aliases.length,
    activeAliases: registry.aliases.filter(item => item.active).length,
    candidates: registry.candidates.length,
    entityCandidates: registry.entityCandidates.length,
    observations: registry.observations.length,
    feedbackEvents: registry.feedbackEvents.length,
    auditEvents: registry.audit.length,
    commandPatterns: registry.commandPatterns.length,
    updatedAt: registry.updatedAt
  };
}

function learningText(value, maxLength) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function hashLearningKey(value) {
  let hash = 0x811c9dc5;
  const text = String(value || "");
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function runtimeTtl(value, fallback) {
  return Math.max(60, Number(value || fallback || 600));
}

function compareSlackTs(left, right) {
  const a = String(left || "").trim();
  const b = String(right || "").trim();
  if (a === b) return 0;
  const [ai = "0", af = ""] = a.split(".");
  const [bi = "0", bf = ""] = b.split(".");
  try {
    const av = BigInt(ai || "0");
    const bv = BigInt(bi || "0");
    if (av !== bv) return av > bv ? 1 : -1;
  } catch {
    return a > b ? 1 : -1;
  }
  const width = Math.max(af.length, bf.length, 1);
  const ap = af.padEnd(width, "0");
  const bp = bf.padEnd(width, "0");
  return ap === bp ? 0 : ap > bp ? 1 : -1;
}

function compareTurnOrder(left, right) {
  const leftTurn = turnNumber(left?.turnId);
  const rightTurn = turnNumber(right?.turnId);

  if (leftTurn !== null && rightTurn !== null && leftTurn !== rightTurn) {
    return leftTurn > rightTurn ? 1 : -1;
  }

  const leftTime = Number(left?.updatedAt || 0);
  const rightTime = Number(right?.updatedAt || 0);
  if (leftTime === rightTime) return 0;
  return leftTime > rightTime ? 1 : -1;
}

function turnNumber(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return null;
  try {
    return BigInt(digits);
  } catch {
    return null;
  }
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}
