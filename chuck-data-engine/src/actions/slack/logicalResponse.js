// ======================================================
// CHUCK 3.9.7 - LOGICAL RESPONSE / CHUNK COORDINATOR
// ======================================================

import { reply } from "./reply.js";
import { safeJsonStringify } from "../../core/serialization.js";
import { writeRequestLifecycle } from "../../infrastructure/requestLifecycle.js";

const DEFAULT_MAX_CHARS = 30000;

export function planLogicalResponse({ humanText = "", machinePayload = undefined, maxChars = DEFAULT_MAX_CHARS } = {}) {
  const chunks = [];
  for (const text of splitHumanText(String(humanText || ""), maxChars)) {
    if (text) chunks.push({ kind: "human", text });
  }
  if (machinePayload !== undefined) {
    chunks.push(...machineChunks(machinePayload, maxChars));
  }
  return chunks.map((chunk, index, list) => ({ ...chunk, chunk_index: index + 1, chunk_count: list.length }));
}

export async function deliverLogicalResponse(context, input = {}) {
  // 3.9.8 shared-channel hygiene: whenever a machine payload exists, publish
  // the human summary first and attach machine detail in that message's thread.
  // If the request already lives in a thread, both parts stay in that thread.
  if (input.machinePayload !== undefined) return deliverFullRecord(context, input);
  const chunks = planLogicalResponse(input);
  context.__expectedChunkCount = chunks.length;
  await writeRequestLifecycle(context, { chunk_count: chunks.length, delivery_status: "SENDING" });
  const delivered = [];
  try {
    for (const chunk of chunks) {
      const result = await reply(context, chunk.text, {
        partKey: `logical:${context.logicalResponseId || context.requestId || "response"}:${chunk.chunk_index}/${chunk.chunk_count}`,
        responseType: chunk.kind === "machine" ? "machine-payload" : "human-text",
        chunkIndex: chunk.chunk_index,
        chunkCount: chunk.chunk_count
      });
      delivered.push({ chunk_index: chunk.chunk_index, chunk_count: chunk.chunk_count, kind: chunk.kind, ts: result?.ts || "", duplicate_suppressed: Boolean(result?.duplicateSuppressed) });
    }
    await writeRequestLifecycle(context, { chunk_count: chunks.length, delivered_chunk_count: delivered.length, delivery_status: "DELIVERED" });
    return delivered;
  } catch (error) {
    await writeRequestLifecycle(context, { chunk_count: chunks.length, delivered_chunk_count: delivered.length, delivery_status: "FAILED", delivery_error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

export async function deliverFullRecord(context, input = {}) {
  const chunks = planLogicalResponse(input);
  const humanChunks = chunks.filter(item => item.kind === "human");
  const machine = chunks.filter(item => item.kind === "machine");
  const incomingThreadTs = String(context?.threadTs || "").trim();
  const delivered = [];

  context.__expectedChunkCount = chunks.length;
  context.__deliveryStatus = "SENDING";
  await writeRequestLifecycle(context, {
    chunk_count: chunks.length,
    delivery_status: "SENDING",
    delivery_state: "HUMAN_RENDERED",
    logical_response_id: context?.logicalResponseId || ""
  });

  if (!humanChunks.length) {
    throw new Error("Full Record delivery requires a human-readable message before the machine payload.");
  }

  try {
    // Root request: the first human card remains at root. If the human card ever
    // exceeds Slack's practical size and is split, continuation chunks live in
    // the new human-card thread rather than creating additional root noise.
    const firstHuman = humanChunks[0];
    await writeRequestLifecycle(context, { delivery_state: "HUMAN_POST_STARTED" });
    const first = await reply(context, firstHuman.text, {
      partKey: `logical:${context.logicalResponseId || context.requestId || "response"}:full-record:human:1`,
      responseType: "human-text",
      chunkIndex: firstHuman.chunk_index,
      chunkCount: firstHuman.chunk_count,
      threadTs: incomingThreadTs || ""
    });
    const humanTs = String(first?.ts || "").trim();
    context.__humanMessageTs = humanTs;
    await writeRequestLifecycle(context, { delivery_state: "HUMAN_TS_CAPTURED", human_message_ts: humanTs });
    delivered.push({
      chunk_index: firstHuman.chunk_index,
      chunk_count: firstHuman.chunk_count,
      kind: "human",
      ts: humanTs,
      duplicate_suppressed: Boolean(first?.duplicateSuppressed)
    });

    const payloadThreadTs = incomingThreadTs || humanTs;
    context.__machinePayloadThreadTs = payloadThreadTs;
    await writeRequestLifecycle(context, { delivery_state: "PAYLOAD_RENDERED", machine_payload_thread_ts: payloadThreadTs });

    for (let index = 1; index < humanChunks.length; index += 1) {
      const chunk = humanChunks[index];
      const result = await reply(context, chunk.text, {
        partKey: `logical:${context.logicalResponseId || context.requestId || "response"}:full-record:human:${index + 1}`,
        responseType: "human-text",
        chunkIndex: chunk.chunk_index,
        chunkCount: chunk.chunk_count,
        threadTs: payloadThreadTs
      });
      delivered.push({ chunk_index: chunk.chunk_index, chunk_count: chunk.chunk_count, kind: "human", ts: result?.ts || "", duplicate_suppressed: Boolean(result?.duplicateSuppressed) });
    }

    try {
      for (let index = 0; index < machine.length; index += 1) {
        const chunk = machine[index];
        await writeRequestLifecycle(context, { delivery_state: "PAYLOAD_POST_STARTED", machine_payload_thread_ts: payloadThreadTs });
        const result = await reply(context, chunk.text, {
          partKey: `logical:${context.logicalResponseId || context.requestId || "response"}:full-record:machine:${index + 1}`,
          responseType: "machine-payload",
          chunkIndex: chunk.chunk_index,
          chunkCount: chunk.chunk_count,
          threadTs: payloadThreadTs
        });
        context.__machinePayloadTs = String(result?.ts || context.__machinePayloadTs || "").trim();
        await writeRequestLifecycle(context, { delivery_state: "PAYLOAD_POSTED_IN_THREAD", payload_message_ts: context.__machinePayloadTs || "", machine_payload_thread_ts: payloadThreadTs });
        delivered.push({ chunk_index: chunk.chunk_index, chunk_count: chunk.chunk_count, kind: "machine", ts: result?.ts || "", thread_ts: payloadThreadTs, duplicate_suppressed: Boolean(result?.duplicateSuppressed) });
      }
    } catch (payloadError) {
      context.__deliveryStatus = "PAYLOAD_DELIVERY_FAILED";
      await writeRequestLifecycle(context, {
        chunk_count: chunks.length,
        delivered_chunk_count: delivered.length,
        delivery_status: "PAYLOAD_DELIVERY_FAILED",
        delivery_state: "PAYLOAD_DELIVERY_FAILED",
        payload_delivery_failed: true,
        human_message_ts: context.__humanMessageTs || "",
        machine_payload_thread_ts: payloadThreadTs,
        delivery_error: payloadError instanceof Error ? payloadError.message : String(payloadError)
      });
      // The human record is already authoritative and visible. Do not re-run or
      // repost it. A best-effort concise thread note is safe and separately
      // idempotent.
      try {
        await reply(context, "Machine payload could not be attached.", {
          partKey: `logical:${context.logicalResponseId || context.requestId || "response"}:full-record:payload-failure-note`,
          responseType: "delivery-warning",
          threadTs: payloadThreadTs
        });
      } catch {}
      return {
        ok: false,
        status: "PAYLOAD_DELIVERY_FAILED",
        logical_response_id: context?.logicalResponseId || "",
        human_message_ts: context.__humanMessageTs || "",
        machine_payload_thread_ts: payloadThreadTs,
        delivered,
        error: payloadError instanceof Error ? payloadError.message : String(payloadError)
      };
    }

    context.__deliveryStatus = "DELIVERED";
    await writeRequestLifecycle(context, {
      chunk_count: chunks.length,
      delivered_chunk_count: delivered.length,
      delivery_status: "DELIVERED",
      delivery_state: "COMPLETE",
      human_message_ts: context.__humanMessageTs || "",
      machine_payload_ts: context.__machinePayloadTs || "",
      machine_payload_thread_ts: payloadThreadTs
    });
    return {
      ok: true,
      status: "DELIVERED",
      logical_response_id: context?.logicalResponseId || "",
      human_message_ts: context.__humanMessageTs || "",
      machine_payload_ts: context.__machinePayloadTs || "",
      machine_payload_thread_ts: payloadThreadTs,
      delivered
    };
  } catch (error) {
    context.__deliveryStatus = "FAILED";
    await writeRequestLifecycle(context, {
      chunk_count: chunks.length,
      delivered_chunk_count: delivered.length,
      delivery_status: "FAILED",
      delivery_error: error instanceof Error ? error.message : String(error)
    });
    throw error;
  }
}

function machineChunks(payload, maxChars) {
  const json = safeJsonStringify(payload, { space: 2 });
  const fenced = `*Machine payload*\n\`\`\`json\n${json}\n\`\`\``;
  if (fenced.length <= maxChars) return [{ kind: "machine", text: fenced }];

  // Each large-payload part remains valid parseable JSON rather than exposing
  // an orphan fragment that looks like malformed JSON.
  const size = Math.max(1000, maxChars - 1200);
  const rawParts = [];
  for (let i = 0; i < json.length; i += size) rawParts.push(json.slice(i, i + size));
  return rawParts.map((data, index) => ({
    kind: "machine",
    text: `*Machine payload chunk ${index + 1}/${rawParts.length}*\n\`\`\`json\n${safeJsonStringify({ schema_version: "chuck-machine-chunk-v1", encoding: "utf8-json-fragment", part_index: index + 1, part_count: rawParts.length, data }, { space: 2 })}\n\`\`\``
  }));
}

function splitHumanText(text, maxChars) {
  if (!text) return [];
  if (text.length <= maxChars) return [text];
  const lines = text.split("\n");
  const chunks = [];
  let buffer = "";
  for (const line of lines) {
    const candidate = buffer ? `${buffer}\n${line}` : line;
    if (candidate.length > maxChars && buffer) {
      chunks.push(buffer);
      buffer = line;
    } else if (candidate.length > maxChars) {
      for (let i = 0; i < candidate.length; i += maxChars) chunks.push(candidate.slice(i, i + maxChars));
      buffer = "";
    } else {
      buffer = candidate;
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks;
}
