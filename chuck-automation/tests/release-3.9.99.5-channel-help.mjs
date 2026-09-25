import assert from 'node:assert/strict';
import { createSlackContext } from '../src/conversation/context/context.js';
const event={type:'message',channel:'C123',channel_type:'channel',user:'U1',text:'<@U0BQ8FXEX0E> help',ts:'1.0'};
const context=createSlackContext(event,{},{});
assert.equal(context.text,'help');
assert.equal(context.lowerText,'help');
console.log('3.9.99.5 channel mention normalization PASS');
