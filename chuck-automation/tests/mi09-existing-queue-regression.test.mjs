import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {handleRequestPipelineMessage} from '../src/infrastructure/requestPipeline.js';

test('Step 9A does not register a scheduled handler or new queue integration',async()=>{
  const source=await readFile(new URL('../src/worker.js',import.meta.url),'utf8');
  assert.match(source,/async fetch\(/);
  assert.match(source,/async queue\(/);
  assert.doesNotMatch(source,/async scheduled\(|workspaceScheduler|MI09_/);
});

test('Step 9 workload types are not accepted by the existing queue consumer',async()=>{
  let hookCalls=0;
  await assert.rejects(
    handleRequestPipelineMessage(
      {schema:'chuck-request-pipeline-v1',type:'MI09_WORKSPACE_JOB',requestId:'fictional-request'},
      {},null,{runJarvisPipelineStage:async()=>{hookCalls++;}}
    ),
    /Unknown Chuck request-pipeline stage/
  );
  assert.equal(hookCalls,0);
});

