import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const oldMemory = await import('../src/memory/conversation.js');
const newMemory = await import('../src/conversation/state/conversation.js');
assert.equal(oldMemory.loadConversationMemory, newMemory.loadConversationMemory);
assert.equal(oldMemory.saveConversationMemory, newMemory.saveConversationMemory);

const oldRouter = await import('../src/core/intentRouter.js');
const newRouter = await import('../src/conversation/routing/intentRouter.js');
assert.equal(oldRouter.routeIntent, newRouter.routeIntent);

const oldTurn = await import('../src/core/turnType.js');
const newTurn = await import('../src/conversation/routing/turnType.js');
assert.equal(oldTurn.classifyTurnType, newTurn.classifyTurnType);

const oldContext = await import('../src/core/context.js');
const newContext = await import('../src/conversation/context/context.js');
assert.equal(oldContext.createSlackContext, newContext.createSlackContext);

const oldEnvelope = await import('../src/memory/answerEnvelope.js');
const newEnvelope = await import('../src/conversation/presentation/answerEnvelope.js');
assert.equal(oldEnvelope.prepareAnswerEnvelope, newEnvelope.prepareAnswerEnvelope);

const oldResultContext = await import('../src/intelligence/resultContext.js');
const newResultContext = await import('../src/conversation/followups/resultContext.js');
assert.equal(oldResultContext.bindResultContext, newResultContext.bindResultContext);

console.log('3.9.99 conversation compatibility PASS');
